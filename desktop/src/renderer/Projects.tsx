import * as stylex from '@stylexjs/stylex';

import {
  type Edit,
  NONE,
  ROUTINE,
  type Snapshot,
  UNSORTED,
  type ViewRecord,
} from '../shared/types';
import { color } from './tokens.stylex';
import { Check } from './ui';
import { Weeks } from './Weeks';
import { count, perWeek, summarize } from './words';

/** Rows that can never be in the folder */
export const OUT = 'out';
export const HIDDEN = 'hidden';

const FIXED: Record<string, string> = {
  [NONE]: 'No project yet',
  [ROUTINE]: 'Routine upkeep',
  [UNSORTED]: 'Not sorted yet',
  [OUT]: 'Kept out of sorting',
  [HIDDEN]: 'Hidden by your saved filter',
};

export interface Row {
  id: string;
  name: string;
  about: string;
  records: ViewRecord[];
  isProject: boolean;
}

/** Every record in exactly one row */
export function toRows(snapshot: Snapshot): Row[] {
  const rows = new Map<string, Row>(
    snapshot.projects.map((p) => [
      p.id,
      { ...p, records: [], isProject: true },
    ]),
  );
  for (const [id, name] of Object.entries(FIXED)) {
    rows.set(id, { id, name, about: '', records: [], isProject: false });
  }
  for (const record of snapshot.records) {
    const id =
      record.status === 'hidden'
        ? HIDDEN
        : record.project === undefined
          ? record.status === 'off'
            ? OUT
            : UNSORTED
          : (record.project ?? NONE);
    (rows.get(id) ?? rows.get(NONE)!).records.push(record);
  }
  return [...rows.values()].filter((r) => r.isProject || r.records.length > 0);
}

const styles = stylex.create({
  head: {
    borderBottomColor: color.lineStrong,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    color: color.mid,
    fontSize: '12px',
    fontWeight: 600,
    paddingBlock: '4px',
  },
  group: { marginBottom: '14px' },
  line: {
    alignItems: 'center',
    display: 'grid',
    gridTemplateColumns: '23px minmax(0, 1fr)',
  },
  row: {
    alignItems: 'center',
    backgroundColor: {
      default: 'transparent',
      ':hover': color.bar,
    },
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderWidth: '0 0 1px 0',
    display: 'grid',
    gap: '12px',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 200px',
    minHeight: '33px',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.mark}` },
    outlineOffset: '-2px',
    paddingBlock: '4px',
    paddingInline: '8px',
    textAlign: 'start',
    width: '100%',
  },
  chosen: { backgroundColor: color.wash },
  name: { fontWeight: 600 },
  quiet: { color: color.mid, fontWeight: 500 },
  count: { color: color.mid, fontSize: '12px' },
});

/** "131 changes, 3 left out" */
function describe(row: Row, rowsOut: string[]): string {
  const all = summarize(row.records) || 'Empty';
  if (rowsOut.includes(row.id)) return `${all}. Left out`;
  const out = row.records.filter((r) => !r.inFolder).length;
  return out > 0 && row.id !== HIDDEN && row.id !== OUT
    ? `${all}, ${count(out, 'left out', 'left out')}`
    : all;
}

export function Projects({
  rows,
  start,
  chosen,
  choose,
  rowsOut,
  edit,
  disabled,
}: {
  rows: Row[];
  start: string;
  chosen: string | null;
  choose: (id: string) => void;
  rowsOut: string[];
  edit: (edit: Edit) => void;
  disabled: boolean;
}) {
  const withWeeks = rows.map((row) => ({
    ...row,
    weeks: perWeek(row.records, start),
  }));
  const max = Math.max(1, ...withWeeks.flatMap((r) => r.weeks));
  const isDelivered = (row: Row) => {
    const delivered = row.records.filter(
      (r) => r.credit === 'delivered',
    ).length;
    const reviewed = row.records.filter((r) => r.credit === 'reviewed').length;
    return delivered > 0 && delivered >= reviewed;
  };
  const size = (a: Row, b: Row) => b.records.length - a.records.length;
  const groups = [
    {
      title: 'Delivered',
      rows: withWeeks.filter((r) => r.isProject && isDelivered(r)).sort(size),
    },
    {
      title: 'Reviewed, helped or still open',
      rows: withWeeks.filter((r) => r.isProject && !isDelivered(r)).sort(size),
    },
    { title: 'Everything else', rows: withWeeks.filter((r) => !r.isProject) },
  ].filter((g) => g.rows.length > 0);

  return groups.map((group) => (
    <section key={group.title} {...stylex.props(styles.group)}>
      <h2 {...stylex.props(styles.head)}>{group.title}</h2>
      <ul>
        {group.rows.map((row) => (
          <li key={row.id} {...stylex.props(styles.line)}>
            {row.isProject || row.id === NONE || row.id === ROUTINE ? (
              <Check
                aria-label={`${row.name} in the folder`}
                checked={!rowsOut.includes(row.id)}
                disabled={disabled}
                onChange={(e) =>
                  edit({ type: 'row', id: row.id, on: e.target.checked })
                }
              />
            ) : (
              <span />
            )}
            <button
              type="button"
              aria-pressed={row.id === chosen}
              onClick={() => choose(row.id)}
              {...stylex.props(styles.row, row.id === chosen && styles.chosen)}
            >
              <span
                {...stylex.props(
                  styles.name,
                  (!row.isProject || rowsOut.includes(row.id)) && styles.quiet,
                )}
              >
                {row.name}
              </span>
              <span {...stylex.props(styles.count)}>
                {describe(row, rowsOut)}
              </span>
              <Weeks
                weeks={row.weeks}
                max={max}
                quiet={!row.isProject || rowsOut.includes(row.id)}
              />
            </button>
          </li>
        ))}
      </ul>
    </section>
  ));
}
