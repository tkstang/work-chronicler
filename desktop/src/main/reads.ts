import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { longDay } from './folder';
import type { Person } from './log';

/** How reading GitHub ended the last time, by quarter */
const ReadsSchema = z.record(
  z.string(),
  z.object({
    /** ISO time */
    at: z.string(),
    /** False from the start of a read until it has got to its end */
    finished: z.boolean(),
    /** Changes and reviews that were found and couldn't be read */
    missed: z.number(),
    /** Why the search may have missed something */
    problems: z.array(z.string()),
  }),
);
type Reads = z.infer<typeof ReadsSchema>;

const fileOf = (dir: string) => join(dir, 'github-reads.json');

function loadReads(dir: string): Reads {
  try {
    return ReadsSchema.parse(JSON.parse(readFileSync(fileOf(dir), 'utf-8')));
  } catch {
    // Losing this costs a remark about gaps, and the next read writes it again
    return {};
  }
}

export function saveRead(
  dir: string,
  period: string,
  read: Omit<Reads[string], 'at'>,
): void {
  const reads = {
    ...loadReads(dir),
    [period]: { ...read, at: new Date().toISOString() },
  };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const draft = `${fileOf(dir)}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(reads, null, 1)}\n`, { mode: 0o600 });
  renameSync(draft, fileOf(dir));
}

/** What the last read left out, for the folder's list of gaps */
export function readGaps(
  person: Pick<Person, 'choicesDir'>,
  period: { id: string; end: string },
): string[] {
  const read = loadReads(person.choicesDir)[period.id];
  if (!read) return [];
  const day = longDay(read.at);
  if (!read.finished)
    return [`GitHub: reading stopped before the end on ${day}`];
  return [
    ...(read.missed > 0
      ? [
          `GitHub: ${read.missed} ${read.missed === 1 ? 'change or review' : 'changes or reviews'} couldn’t be read on ${day}`,
        ]
      : []),
    ...(read.problems.length > 0
      ? [`GitHub: the search on ${day} may have missed some work`]
      : []),
    ...(read.at.slice(0, 10) <= period.end
      ? [`GitHub: last read on ${day}`]
      : []),
  ];
}
