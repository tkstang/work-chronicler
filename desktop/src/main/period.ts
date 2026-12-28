const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The calendar quarter an ISO date is in, in UTC: `2026-Q3` */
export function quarterOf(date: string): string {
  return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
}

/** What a quarter is called and the day it starts */
export function describeQuarter(id: string): {
  id: string;
  label: string;
  months: string;
  start: string;
  end: string;
} {
  const [year, quarter] = id.split('-Q') as [string, string];
  const first = (Number(quarter) - 1) * 3;
  return {
    id,
    label: `Q${quarter} ${year}`,
    months: `${MONTHS[first]} to ${MONTHS[first + 2]}`,
    start: `${year}-${String(first + 1).padStart(2, '0')}-01`,
    end: new Date(Date.UTC(Number(year), first + 3, 0))
      .toISOString()
      .slice(0, 10),
  };
}

/** The quarters somebody may want to read, the running one first */
export function recentQuarters(now: Date): {
  quarters: ReturnType<typeof describeQuarter>[];
  /** The one that was under way a month ago: early on, people look back */
  suggested: string;
} {
  const first = now.getUTCFullYear() * 4 + Math.floor(now.getUTCMonth() / 3);
  return {
    quarters: Array.from({ length: 8 }, (_, i) =>
      describeQuarter(
        `${Math.floor((first - i) / 4)}-Q${((first - i) % 4) + 1}`,
      ),
    ),
    suggested: quarterOf(
      new Date(now.getTime() - 30 * 86_400_000).toISOString(),
    ),
  };
}
