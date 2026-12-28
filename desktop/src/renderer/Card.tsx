import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';

import type { Problem, ReadProgress, Start } from '../shared/types';
import { color } from './tokens.stylex';

export const styles = stylex.create({
  card: {
    borderColor: color.line,
    borderRadius: '10px',
    borderStyle: 'solid',
    borderWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '14px 16px',
  },
  source: { fontSize: '14px', fontWeight: 650 },
  dim: { color: color.mid },
  small: { color: color.mid, fontSize: '12px' },
  warn: { color: color.warn },
  row: { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '10px' },
  list: { display: 'flex', flexDirection: 'column', gap: '8px' },
  tick: { alignItems: 'center', display: 'flex', gap: '9px' },
});

/** What the screen is doing. `busy` is one card's own work, like connecting. */
export type Work = 'idle' | 'busy' | 'looking' | 'reading';

/** What a source on the screen gets, and tells it */
export interface CardProps {
  start: Start;
  personId: string | undefined;
  quarter: string;
  /** The quarter in words */
  when: string;
  work: Work;
  setWork: (work: Work) => void;
  problem: Problem | null;
  /** How far the source is, while it looks or reads */
  progress: ReadProgress | undefined;
  setProblem: (problem: Problem | null) => void;
  /** Something was connected, so what the main process knows has changed */
  setStart: (start: Start) => void;
  /** Whether it can be read now, and the places to add before that */
  setPlan: (plan: Plan) => void;
}
export interface Plan {
  ready: boolean;
  add: string[];
}

export const Card = ({
  name,
  problem,
  children,
}: {
  name: string;
  problem: Problem | null;
  children: ReactNode;
}) => (
  <section aria-label={name} {...stylex.props(styles.card)}>
    <h2 {...stylex.props(styles.source)}>{name}</h2>
    {children}
    {problem && (
      <p role="alert" {...stylex.props(styles.warn)}>
        <strong>{problem.title}.</strong> {problem.detail}
      </p>
    )}
  </section>
);
