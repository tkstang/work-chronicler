import type { Counts, RecordKind, Source, ViewRecord } from '../shared/types';

export const KINDS: Record<RecordKind, [string, string]> = {
  change: ['change', 'changes'],
  review: ['review', 'reviews'],
  ticket: ['ticket', 'tickets'],
  message: ['message', 'messages'],
  document: ['document', 'documents'],
};

export const SOURCES: Record<Source, string> = {
  github: 'GitHub',
  jira: 'Jira',
  slack: 'Slack',
  'google-docs': 'Google Docs',
};

export const kindWord = (kind: RecordKind) => KINDS[kind][0];

/** "1,204 records" */
export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "131 changes, 14 reviews" */
export const summarize = (records: ViewRecord[]): string =>
  inWords(
    records.reduce<Counts>(
      (sum, { kind }) => ({ ...sum, [kind]: (sum[kind] ?? 0) + 1 }),
      {},
    ),
  );

/** The same from the numbers alone */
export function inWords(counts: Counts): string {
  return (Object.keys(KINDS) as RecordKind[])
    .map((kind) => ({ kind, n: counts[kind] ?? 0 }))
    .filter(({ n }) => n > 0)
    .map(({ kind, n }) => count(n, ...KINDS[kind]))
    .join(', ');
}

export const day = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

const DAY = 86_400_000;

/** Records per week, Mondays first, over the 14 weeks a quarter can touch */
export function perWeek(records: ViewRecord[], start: string): number[] {
  const first = new Date(`${start}T00:00:00Z`);
  const monday = first.getTime() - ((first.getUTCDay() + 6) % 7) * DAY;
  const weeks = Array.from({ length: 14 }, () => 0);
  for (const { date } of records) {
    const week = Math.floor(
      (new Date(`${date}T00:00:00Z`).getTime() - monday) / (7 * DAY),
    );
    weeks[week] = (weeks[week] ?? 0) + 1;
  }
  return weeks;
}
