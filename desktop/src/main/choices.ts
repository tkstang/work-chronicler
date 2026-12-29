import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { MARKS, ROUTINE } from '../shared/types';
import type { Person } from './log';
import { ProblemError } from './problem';

/**
 * What one person decided about one quarter: the projects, where each record
 * goes, and what stays out of sorting. Kept apart from the records, which
 * this app never changes.
 */
const ChoicesSchema = z.strictObject({
  version: z.literal(1),
  projects: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      about: z.string(),
      /** Renamed or merged by the person: sorting again leaves it alone */
      kept: z.boolean(),
      /** The person chose this name, so it may be used whatever is left out */
      named: z.boolean().default(false),
      /** The records the agent named it after */
      from: z.array(z.string()).optional(),
    }),
  ),
  /** Record key to project ID, `routine`, or null for "no project yet" */
  placed: z.record(z.string(), z.string().nullable()),
  /** Records the person put where they are */
  moved: z.array(z.string()),
  /** Unticked sources, and places by their lasting identity */
  off: z.array(z.string()),
  // Files from before there was a folder don't have the rest
  /** Records left out one by one */
  out: z.array(z.string()).default([]),
  /** Rows left out as a whole */
  rowsOut: z.array(z.string()).default([ROUTINE]),
  credit: z
    .record(
      z.string(),
      z.enum(['delivered', 'reviewed', 'helped', 'background']).nullable(),
    )
    .default({}),
  /** What the person says they did, by project */
  said: z.record(z.string(), z.string()).default({}),
  questions: z.string().default(''),
  /** Files the person added, as the text that was read then */
  files: z
    .array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        text: z.string(),
        /** There was more than the app keeps */
        cut: z.boolean(),
        mark: z.enum(MARKS),
        inFolder: z.boolean(),
      }),
    )
    .default([]),
  /** What each record was like when the person last looked */
  seen: z.record(z.string(), z.string()).optional(),
});
export type Choices = z.infer<typeof ChoicesSchema>;
export type AddedFile = Choices['files'][number];

export const NO_CHOICES: Choices = {
  version: 1,
  projects: [],
  placed: {},
  moved: [],
  off: [],
  out: [],
  rowsOut: [ROUTINE],
  credit: {},
  said: {},
  questions: '',
  files: [],
};

const fileFor = (person: Pick<Person, 'choicesDir'>, period: string) =>
  join(person.choicesDir, `${period}.json`);

/**
 * @throws {ProblemError} When the file is there but can't be understood, so
 *   the person's work is never replaced by an empty start
 */
export function loadChoices(
  person: Pick<Person, 'choicesDir'>,
  period: string,
): Choices {
  const file = fileFor(person, period);
  let text: string;
  try {
    text = readFileSync(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return NO_CHOICES;
    throw new ProblemError(
      'Your projects couldn’t be read',
      `${file}: ${(error as Error).message}`,
      'failed',
      { cause: error },
    );
  }
  try {
    const choices = ChoicesSchema.parse(JSON.parse(text));
    // Files from before there was a folder don't say what a project was named
    // after. What is in it now is the closest there is.
    for (const project of choices.projects)
      project.from ??= Object.keys(choices.placed).filter(
        (key) => choices.placed[key] === project.id,
      );
    return choices;
  } catch (error) {
    throw new ProblemError(
      'Your projects couldn’t be read',
      `${file} is damaged, or a newer version of this app wrote it. It hasn’t been changed. Move it away to start this quarter again.`,
      'failed',
      { cause: error },
    );
  }
}

/**
 * Replace the file in one step, so a crash leaves the old one. One that has
 * been damaged since it was read is left as it is.
 */
export function saveChoices(
  person: Pick<Person, 'choicesDir'>,
  period: string,
  choices: Choices,
): void {
  loadChoices(person, period);
  const file = fileFor(person, period);
  const draft = `${file}.${process.pid}.tmp`;
  try {
    // Not its parents: a profile that was deleted meanwhile stays deleted
    if (!existsSync(person.choicesDir))
      mkdirSync(person.choicesDir, { mode: 0o700 });
    const fd = openSync(draft, 'w', 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(choices, null, 1)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(draft, file);
  } catch (error) {
    rmSync(draft, { force: true });
    throw new ProblemError(
      'That change couldn’t be saved',
      (error as Error).message,
      'failed',
      { cause: error },
    );
  }
}
