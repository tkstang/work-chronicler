import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { ReadSource } from '../shared/types';
import { longDay } from './folder';
import type { Person } from './log';

/** What each source calls itself and what it holds, for a list of gaps */
const SOURCES: Record<ReadSource, { name: string; one: string; many: string }> =
  {
    github: {
      name: 'GitHub',
      one: 'change or review',
      many: 'changes or reviews',
    },
    jira: { name: 'Jira', one: 'ticket', many: 'tickets' },
    'google-docs': { name: 'Google Docs', one: 'document', many: 'documents' },
    slack: { name: 'Slack', one: 'message', many: 'messages' },
  };

/** How reading a source ended the last time, by source and quarter */
const ReadSchema = z.object({
  /** ISO time */
  at: z.string(),
  /** False from the start of a read until it has got to its end */
  finished: z.boolean(),
  /** What was found and couldn't be read */
  missed: z.number(),
  /** Why something may not have been found */
  problems: z.array(z.string()),
});
type Read = z.infer<typeof ReadSchema>;
const ReadsSchema = z.record(z.string(), z.record(z.string(), ReadSchema));
type Reads = z.infer<typeof ReadsSchema>;

type Kept = Pick<Person, 'choicesDir'>;
const fileOf = (person: Kept) => join(person.choicesDir, 'reads.json');

function loadReads(person: Kept): Reads {
  try {
    return ReadsSchema.parse(JSON.parse(readFileSync(fileOf(person), 'utf-8')));
  } catch {
    // Losing this costs a remark about gaps, and the next read writes it again
    return {};
  }
}

export function saveRead(
  person: Kept,
  source: ReadSource,
  period: string,
  read: Omit<Read, 'at'>,
): void {
  const reads = loadReads(person);
  const next: Reads = {
    ...reads,
    [source]: {
      ...reads[source],
      [period]: { ...read, at: new Date().toISOString() },
    },
  };
  mkdirSync(person.choicesDir, { recursive: true, mode: 0o700 });
  const draft = `${fileOf(person)}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(next, null, 1)}\n`, { mode: 0o600 });
  renameSync(draft, fileOf(person));
}

/** What the last read of each source left out, for the folder's gaps */
export function readGaps(
  person: Kept,
  period: { id: string; end: string },
  off: string[],
): string[] {
  const reads = loadReads(person);
  return (Object.keys(SOURCES) as ReadSource[]).flatMap((source) => {
    const read = reads[source]?.[period.id];
    if (!read || off.includes(source)) return [];
    const { name, one, many } = SOURCES[source];
    const day = longDay(read.at);
    if (!read.finished)
      return [`${name}: reading stopped before the end on ${day}`];
    return [
      ...(read.missed > 0
        ? [
            `${name}: ${read.missed} ${read.missed === 1 ? one : many} couldn’t be read on ${day}`,
          ]
        : []),
      ...(read.problems.length > 0
        ? [`${name}: the search on ${day} may have missed something`]
        : []),
      ...(read.at.slice(0, 10) <= period.end
        ? [`${name}: last read on ${day}`]
        : []),
    ];
  });
}

/** Sources the app has read to the end itself, so it knows when that was */
export const readHere = (person: Kept, period: { id: string }): string[] =>
  Object.entries(loadReads(person)).flatMap(([source, reads]) =>
    reads[period.id]?.finished ? [source] : [],
  );
