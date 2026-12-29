import * as stylex from '@stylexjs/stylex';

import type { Edit, Snapshot, Source, ViewRecord } from '../shared/types';
import { color } from './tokens.stylex';
import { Check } from './ui';
import { Weeks } from './Weeks';
import { count, perWeek, SOURCES, summarize } from './words';

const styles = stylex.create({
  group: { marginBottom: '18px' },
  head: {
    alignItems: 'center',
    borderBottomColor: color.lineStrong,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'flex',
    fontSize: '13px',
    fontWeight: 650,
    gap: '8px',
    paddingBlock: '6px',
  },
  row: {
    alignItems: 'center',
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'grid',
    gap: '8px',
    gridTemplateColumns: '15px minmax(0, 1fr) minmax(0, 1fr) 200px',
    minHeight: '33px',
    paddingBlock: '4px',
  },
  name: {
    fontWeight: 500,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  count: { color: color.mid, fontSize: '12px' },
  off: { color: color.dim },
  label: { alignItems: 'center', display: 'flex', gap: '8px' },
});

/** Everything by where it came from, to untick what the agent shouldn't get */
export function Places({
  snapshot,
  edit,
  disabled,
}: {
  snapshot: Snapshot;
  edit: (edit: Edit) => void;
  disabled: boolean;
}) {
  const records = snapshot.records.filter((r) => r.status !== 'hidden');
  const hidden = snapshot.records.length - records.length;
  const sources = new Map<Source, Map<string, ViewRecord[]>>();
  for (const record of records) {
    const places =
      sources.get(record.source) ?? new Map<string, ViewRecord[]>();
    const inPlace = places.get(record.place);
    if (inPlace) inPlace.push(record);
    else places.set(record.place, [record]);
    sources.set(record.source, places);
  }
  const rows = [...sources].map(([source, places]) => ({
    source,
    places: [...places]
      .map(([place, inPlace]) => ({
        place,
        // Records are in order of date: the latest name counts
        where: inPlace.at(-1)?.where ?? '',
        inPlace,
        weeks: perWeek(inPlace, snapshot.period.start),
      }))
      .sort((a, b) => b.inPlace.length - a.inPlace.length),
  }));
  const max = Math.max(
    1,
    ...rows.flatMap((r) => r.places.flatMap((p) => p.weeks)),
  );

  const groups = rows.map(({ source, places }) => {
    const sourceOn = !snapshot.off.includes(source);
    return (
      <section key={source} {...stylex.props(styles.group)}>
        <h2 {...stylex.props(styles.head)}>
          <label {...stylex.props(styles.label)}>
            <Check
              checked={sourceOn}
              disabled={disabled}
              onChange={(e) =>
                edit({ type: 'tick', place: source, on: e.target.checked })
              }
            />
            {SOURCES[source]}
          </label>
        </h2>
        <ul>
          {places.map(({ place, where, inPlace, weeks }) => {
            const on = sourceOn && !snapshot.off.includes(place);
            return (
              <li key={place} {...stylex.props(styles.row)}>
                <Check
                  aria-label={where}
                  checked={on}
                  disabled={disabled || !sourceOn}
                  onChange={(e) =>
                    edit({ type: 'tick', place, on: e.target.checked })
                  }
                />
                <span
                  title={where}
                  {...stylex.props(styles.name, !on && styles.off)}
                >
                  {where}
                </span>
                <span {...stylex.props(styles.count, !on && styles.off)}>
                  {on ? summarize(inPlace) : `${summarize(inPlace)}. Stays out`}
                </span>
                <Weeks weeks={weeks} max={max} quiet={!on} />
              </li>
            );
          })}
        </ul>
      </section>
    );
  });

  return (
    <>
      {groups}
      {hidden > 0 && (
        <p {...stylex.props(styles.off)}>
          {count(hidden, 'more record')} {hidden === 1 ? 'is' : 'are'} hidden by
          the filter you saved in Terminal, and never sent.
        </p>
      )}
    </>
  );
}
