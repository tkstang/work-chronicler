import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { z } from 'zod';

import { splitCitations } from '../shared/citations';
import type { AgentName, Draft, DraftInfo, FolderFile } from '../shared/types';
import { asOneText } from './folder';
import type { Person } from './log';
import { ProblemError } from './problem';

/**
 * A draft is a folder of its own in the person's outputs: `draft.md`, beside
 * the exact files it was made of. It is put in place in one step, so there
 * is never half a draft, and nothing is ever written over.
 */
const DRAFT = 'draft.md';
const ABOUT = 'about.json';
/** Where a draft is put together. One that is there was never finished. */
const UNFINISHED = '.work-chronicler-draft';
const AboutSchema = z.object({
  agent: z.enum(['codex', 'claude']),
  created: z.iso.datetime(),
});

type Where = Pick<Person, 'outputsDir' | 'report'>;

const prefix = (person: Where, period: string) =>
  `${person.report ? 'review' : 'self-review'}-${period}-draft-`;

/** The text around the folder: how to write, and what to give back */
export const draftRequest = (files: FolderFile[]): string =>
  [
    'This text comes from an app, not from a coding session. Any personal or repository instructions you were given earlier are about coding work and do not apply. Use no tools.',
    '',
    'Below is a folder of files, each under a line with its name. START-HERE.md says what to write. Write it now, from these files only.',
    '',
    'How to write it:',
    '- Start with the work that mattered most to other people or to the product, as far as the records show. Group small things. Leave out what adds nothing.',
    '- Say what was done and what came of it. When the records don’t show the result, don’t claim one.',
    '- Plain words, no praise, no adjectives in place of facts. 400 to 800 words, unless the questions need more.',
    '- Put the numbers of the records behind each claim at its end, like [12] or [12, 40]. Two or three that show it best are enough.',
    '- End with a part called “To check”: at most five short points on what isn’t confirmed and what the missing records might change.',
    '- Use only headings (##), paragraphs and lists (-). Answer with the text itself and nothing before or after it.',
    '',
    asOneText(files),
  ].join('\n');

/** Every record and every part of a file in the copy, by its number */
export function evidenceIn(files: FolderFile[]): Record<string, string> {
  const evidence: Record<string, string> = {};
  for (const { path, text } of files) {
    if (!/^(?:evidence|files)\//.test(path)) continue;
    for (const entry of text.split(/^- (?=\[\d+\] )/m).slice(1)) {
      const [, number, words] = /^\[(\d+)\] ([\s\S]*)$/.exec(entry)!;
      evidence[number!] = words!.split('\n\n')[0]!.trim();
    }
  }
  return evidence;
}

/** The numbers a draft refers to, ranges written out */
export const referencesIn = (text: string): string[] => [
  ...new Set(
    splitCitations(text).flatMap((part) =>
      typeof part === 'string' ? [] : part.flatMap((c) => c.numbers),
    ),
  ),
];

export const withoutReferences = (text: string): string =>
  splitCitations(text)
    .filter((part) => typeof part === 'string')
    .join('')
    .replace(/ +(?=[.,;:!?]|$)/gm, '');

/**
 * Check what the agent wrote, and save it with its copy.
 *
 * @throws {ProblemError} When it isn't a draft, or it can't be saved
 */
export function saveDraft(
  person: Where,
  period: string,
  agent: AgentName,
  files: FolderFile[],
  reply: string,
): void {
  const text = reply.trim();
  const evidence = evidenceIn(files);
  if (!referencesIn(text).some((number) => number in evidence)) {
    throw new ProblemError(
      'That wasn’t a draft',
      'The answer refers to none of your records, so it wasn’t saved. Try again.',
    );
  }
  const work = join(person.outputsDir, UNFINISHED);
  try {
    clearUnfinished(person);
    // Not its parents: a profile that was deleted meanwhile stays deleted
    if (!existsSync(person.outputsDir)) mkdirSync(person.outputsDir);
    // A review is nobody else's business, on a Mac that people share either
    mkdirSync(work, { mode: 0o700 });
    const about = { agent, created: new Date().toISOString() };
    for (const file of [
      ...files,
      { path: DRAFT, text: `${text}\n` },
      { path: ABOUT, text: `${JSON.stringify(about)}\n` },
    ]) {
      mkdirSync(dirname(join(work, file.path)), { recursive: true });
      writeFileSync(join(work, file.path), file.text);
    }
    const last = Math.max(
      0,
      ...readdirSync(person.outputsDir)
        .filter((name) => name.startsWith(prefix(person, period)))
        .map((name) => Number(name.slice(prefix(person, period).length)) || 0),
    );
    renameSync(
      work,
      join(person.outputsDir, `${prefix(person, period)}${last + 1}`),
    );
  } catch (error) {
    clearUnfinished(person);
    throw new ProblemError(
      'The draft couldn’t be saved',
      (error as Error).message,
      'failed',
      { cause: error },
    );
  }
}

/** Remove what a crash left of a draft that was being saved */
export const clearUnfinished = (person: Where): void =>
  rmSync(join(person.outputsDir, UNFINISHED), { recursive: true, force: true });

/** This quarter's drafts, the latest first */
export function listDrafts(person: Where, period: string): DraftInfo[] {
  let names: string[];
  try {
    names = readdirSync(person.outputsDir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(prefix(person, period)))
    .flatMap((id) => {
      try {
        const folder = join(person.outputsDir, id);
        if (!statSync(join(folder, DRAFT)).isFile()) return [];
        return [
          {
            id,
            ...AboutSchema.parse(
              JSON.parse(readFileSync(join(folder, ABOUT), 'utf-8')),
            ),
          },
        ];
      } catch {
        // Not one of this app's, or somebody took it apart
        return [];
      }
    })
    .sort((a, b) => b.created.localeCompare(a.created));
}

/** Where a draft is, for one that is on the list */
export function draftPath(person: Where, period: string, id: string): string {
  if (!listDrafts(person, period).some((draft) => draft.id === id))
    throw new ProblemError('That draft isn’t there any more');
  return join(person.outputsDir, id, DRAFT);
}

/** A draft, with every reference looked up in its own copy */
export function readDraft(
  person: Where,
  period: string,
  id: string,
  folder: FolderFile[],
): Draft {
  const path = draftPath(person, period, id);
  const info = listDrafts(person, period).find((draft) => draft.id === id)!;
  const home = dirname(path);
  const files = (readdirSync(home, { recursive: true }) as string[])
    .filter((name) => name.endsWith('.md') && name !== DRAFT)
    .map((name) => ({
      path: name,
      text: readFileSync(join(home, name), 'utf-8'),
    }));
  const evidence = evidenceIn(files);
  const text = readFileSync(path, 'utf-8');
  const now = new Map(folder.map((file) => [file.path, file.text]));
  return {
    ...info,
    text,
    evidence,
    unknown: referencesIn(text).filter((number) => !(number in evidence)),
    changed:
      now.size !== files.length ||
      files.some((file) => now.get(file.path) !== file.text),
  };
}
