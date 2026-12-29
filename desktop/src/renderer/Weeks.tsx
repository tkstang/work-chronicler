import * as stylex from '@stylexjs/stylex';

import { color } from './tokens.stylex';

const styles = stylex.create({
  row: {
    alignItems: 'flex-end',
    borderBottomColor: color.lineStrong,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    columnGap: '4px',
    display: 'grid',
    gridTemplateColumns: 'repeat(14, 1fr)',
    height: '24px',
  },
  bar: { backgroundColor: color.mark, borderRadius: '1px 1px 0 0' },
  quiet: { backgroundColor: color.lineStrong },
  height: (height: string) => ({ height }),
});

/** When the work happened: one bar a week, the root of its count high */
export function Weeks({
  weeks,
  max,
  quiet = false,
}: {
  weeks: number[];
  max: number;
  quiet?: boolean;
}) {
  return (
    <div aria-hidden {...stylex.props(styles.row)}>
      {weeks.map((n, week) => (
        <div
          // Weeks never move
          // oxlint-disable-next-line react/no-array-index-key
          key={week}
          {...stylex.props(
            styles.bar,
            quiet && styles.quiet,
            styles.height(
              n === 0 ? '0' : `${Math.max(3, Math.sqrt(n / max) * 21)}px`,
            ),
          )}
        />
      ))}
    </div>
  );
}
