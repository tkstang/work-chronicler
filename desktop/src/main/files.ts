import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';

import type { Problem } from '../shared/types';
import type { AddedFile } from './choices';
import { oneLine } from './log';
import { ProblemError } from './problem';

/** About 5,000 words: a long review, and room for others beside it */
export const MAX_FILE_TEXT = 30_000;
const MAX_BYTES = 20_000_000;
const MAX_NAME = 120;
const PLAIN = ['.txt', '.md', '.markdown'];
const CONVERTED = ['.rtf', '.doc', '.docx', '.html', '.htm'];
const WORKS =
  'Text, Markdown, RTF, Word and HTML files work. From anything else, such as a PDF, copy the words into a text file and add that.';

/** What was read of a file. The file itself isn't needed again. */
export type ReadFile = Pick<AddedFile, 'name' | 'text' | 'cut'>;

/** Its text, or null when it isn't in UTF-8 */
function decode(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** macOS's own converter. It says what went wrong only by giving no text. */
const convert = (path: string, utf8: boolean) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      '/usr/bin/textutil',
      [
        '-convert',
        'txt',
        '-stdout',
        // A page may name pictures on the web: leave them there
        '-noload',
        // A page that doesn't say how it's written is taken for an old one
        ...(utf8 ? ['-inputencoding', 'UTF-8'] : []),
        path,
      ],
      { maxBuffer: MAX_BYTES, timeout: 30_000, killSignal: 'SIGKILL' },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });

/** Paragraphs with one empty line between them, and nothing that isn't shown */
const tidy = (text: string) =>
  text
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n')
    // Where a picture was, and everything else without a shape
    .replace(/\uFFFC|(?![\n\t])\p{Cc}/gu, '')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function readOne(path: string): Promise<ReadFile> {
  const type = extname(path).toLowerCase();
  if (![...PLAIN, ...CONVERTED].includes(type))
    throw new ProblemError('The app can’t read this kind of file.');
  if ((await stat(path)).size > MAX_BYTES)
    throw new ProblemError('It’s larger than 20 MB.');
  const plain = decode(await readFile(path));
  const raw = PLAIN.includes(type)
    ? plain
    : await convert(path, plain !== null);
  // No text has that character, so it's something else under a wrong name
  if (raw === null || raw.includes('\0'))
    throw new ProblemError('What’s in it isn’t text.');
  const text = tidy(raw);
  if (!text) throw new ProblemError('There’s no text in it.');
  const chars = [...text];
  return {
    name: oneLine(basename(path), MAX_NAME),
    text: chars.slice(0, MAX_FILE_TEXT).join('').trimEnd(),
    cut: chars.length > MAX_FILE_TEXT,
  };
}

/** Read what can be read, and say why the rest can't */
export async function readFiles(
  paths: string[],
): Promise<{ files: ReadFile[]; problem: Problem | null }> {
  const files: ReadFile[] = [];
  const refused: { name: string; why: string }[] = [];
  for (const path of paths) {
    try {
      files.push(await readOne(path));
    } catch (error) {
      refused.push({
        name: `“${oneLine(basename(path), MAX_NAME)}”`,
        why:
          error instanceof ProblemError
            ? error.problem.title
            : 'It couldn’t be opened.',
      });
    }
  }
  const [first] = refused;
  if (!first) return { files, problem: null };
  const why =
    refused.length === 1
      ? first.why
      : refused.map((r) => `${r.name}: ${r.why}`).join(' ');
  return {
    files,
    problem: {
      kind: 'failed',
      title:
        refused.length === 1
          ? `${first.name} wasn’t added`
          : `${refused.length} files weren’t added`,
      detail: `${why} ${WORKS}`,
    },
  };
}
