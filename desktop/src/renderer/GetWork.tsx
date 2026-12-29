import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import type {
  Counts,
  Problem,
  ReadProgress,
  ReadResult,
  ReadSource,
  RecordKind,
  Start,
} from '../shared/types';
import { type CardProps, type Plan, styles as card, type Work } from './Card';
import { GitHubCard } from './GitHubCard';
import { GoogleDocsCard } from './GoogleDocsCard';
import { JiraCard } from './JiraCard';
import { SlackCard } from './SlackCard';
import { color } from './tokens.stylex';
import { Button, Select } from './ui';
import { KINDS, SOURCES } from './words';

const styles = stylex.create({
  body: {
    display: 'grid',
    flexGrow: 1,
    gridTemplateColumns: 'minmax(0, 1fr) minmax(340px, 40%)',
    minHeight: 0,
  },
  left: { overflowY: 'auto', padding: '26px 32px 32px' },
  column: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    maxWidth: '520px',
  },
  right: {
    backgroundColor: color.bar,
    borderInlineStartColor: color.lineStrong,
    borderInlineStartStyle: 'solid',
    borderInlineStartWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  arrived: { flexGrow: 1, overflowY: 'auto', padding: '26px 24px' },
  foot: {
    borderTopColor: color.lineStrong,
    borderTopStyle: 'solid',
    borderTopWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '14px 24px 18px',
  },
  h1: { fontSize: '19px', fontWeight: 650, letterSpacing: '-0.01em' },
  h2: { fontSize: '15px', fontWeight: 650, marginBottom: '10px' },
  source: { fontSize: '14px', fontWeight: 650 },
  dim: { color: color.mid },
  small: { color: color.mid, fontSize: '12px' },
  warn: { color: color.warn },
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
  row: { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '10px' },
  place: { alignItems: 'center', display: 'flex', gap: '9px' },
  list: { display: 'flex', flexDirection: 'column', gap: '8px' },
  steps: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    listStyleType: 'decimal',
    paddingInlineStart: '18px',
  },
  totals: { display: 'flex', gap: '28px', marginBottom: '18px' },
  total: { fontSize: '24px', fontWeight: 650, letterSpacing: '-0.02em' },
  item: {
    borderTopColor: color.line,
    borderTopStyle: 'solid',
    borderTopWidth: '1px',
    display: 'flex',
    gap: '12px',
    justifyContent: 'space-between',
    paddingBlock: '7px',
  },
  name: { overflowWrap: 'anywhere' },
  bar: { accentColor: color.accent, width: '100%' },
});

const HOW = [
  ['Your work comes together here.', 'It stays on this Mac.'],
  [
    'Your own AI agent sorts it into projects.',
    'You can read every line it gets first.',
  ],
  [
    'You check it and leave things out.',
    'Then your agent writes a draft from what is left.',
  ],
];
const THEN = [
  ['New work joins your log.', 'What has changed at its source is updated.'],
  ['You sort what is new.', 'It can join the projects you have.'],
  [
    'You look at it before the next draft.',
    'Nothing new goes into one until you have.',
  ],
];

/** In the order they are read */
const CARDS: [ReadSource, (props: CardProps) => React.ReactNode][] = [
  ['github', GitHubCard],
  ['jira', JiraCard],
  ['slack', SlackCard],
  ['google-docs', GoogleDocsCard],
];

const total = (counts: Counts) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/**
 * Connect the places work is in and read a quarter from them: the first thing
 * somebody without a log sees, and the way back for anyone who has one.
 */
export function GetWork({
  personId,
  period,
  done,
  back,
}: {
  personId?: string;
  period?: string;
  /** Something came in. What went wrong with another source comes along. */
  done: (period: string, results: ReadResult[], problems: Problem[]) => void;
  /** Without it there is no log to go back to */
  back?: (changed: boolean) => void;
}) {
  const [start, setStart] = useState<Start | null>(null);
  const [quarter, setQuarter] = useState('');
  const [work, setWork] = useState<Work>('idle');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [problems, setProblems] = useState<
    Partial<Record<ReadSource, Problem | null>>
  >({});
  const [plans, setPlans] = useState<Partial<Record<ReadSource, Plan>>>({});
  const [progress, setProgress] = useState<ReadProgress[]>([]);
  const [reading, setReading] = useState<ReadSource | null>(null);
  /** Something may have come in, also from a read that was stopped */
  const [changed, setChanged] = useState(false);

  useEffect(
    () =>
      window.chronicler.onProgress((now) =>
        setProgress((all) => [
          ...all.filter(({ source }) => source !== now.source),
          now,
        ]),
      ),
    [],
  );
  useEffect(() => {
    void window.chronicler.start(personId).then((reply) => {
      if (!reply.ok) return setProblem(reply.problem);
      const { quarters, suggested } = reply.value;
      setStart(reply.value);
      setQuarter(quarters.some((q) => q.id === period) ? period! : suggested);
    });
  }, [personId, period]);

  const setSourceProblem = useCallback(
    (source: ReadSource, value: Problem | null) =>
      setProblems((now) => ({ ...now, [source]: value })),
    [],
  );
  const setPlan = useCallback(
    (source: ReadSource, plan: Plan) =>
      setPlans((now) => ({ ...now, [source]: plan })),
    [],
  );

  const chosen = start?.quarters.find((q) => q.id === quarter);
  const when = chosen ? `${chosen.months} ${chosen.id.slice(0, 4)}` : '';
  const ready = CARDS.map(([source]) => source).filter(
    (source) => plans[source]?.ready,
  );

  const read = async () => {
    setWork('reading');
    setChanged(true);
    setProblem(null);
    setProblems({});
    setProgress([]);
    const results: ReadResult[] = [];
    const failed: [ReadSource, Problem][] = [];
    let stopped = false;
    // One after the other: each holds the log while it writes
    for (const source of ready) {
      setReading(source);
      const reply = await window.chronicler.read(
        source,
        quarter,
        plans[source]?.add ?? [],
        results[0]?.personId ?? personId,
      );
      if (reply.ok) results.push(reply.value);
      else failed.push([source, reply.problem]);
      stopped = !reply.ok && reply.problem.kind === 'cancelled';
      if (stopped) break;
    }
    setReading(null);
    setWork('idle');
    if (!stopped && results.some(({ counts }) => total(counts) > 0))
      return done(
        quarter,
        results,
        failed.map(([, why]) => why),
      );
    setProblems(Object.fromEntries(failed));
    const missed = results.reduce((sum, result) => sum + result.missed, 0);
    if (!stopped && results.length > 0)
      setProblem({
        kind: 'failed',
        title:
          missed > 0
            ? `${missed} found, but none could be read`
            : `Nothing was found for ${when}`,
        detail: [
          missed > 0
            ? 'Reading again may help. If it doesn’t, what you connected may not cover them.'
            : 'If that’s wrong, what you connected may not cover the place your work is in.',
          ...results.flatMap((result) => result.problems),
        ].join(' '),
      });
    // The profile may have been made by now
    const again = await window.chronicler.start(personId);
    if (again.ok) setStart(again.value);
  };

  const now = progress.find(({ source }) => source === reading);
  const counts = progress.reduce<Counts>((sum, one) => {
    for (const [kind, n] of Object.entries(one.counts) as [
      RecordKind,
      number,
    ][])
      sum[kind] = (sum[kind] ?? 0) + n;
    return sum;
  }, {});
  const whose = start?.report ? `${start.name}’s` : 'your';

  return (
    <main {...stylex.props(styles.body)}>
      <div {...stylex.props(styles.left)}>
        <div {...stylex.props(styles.column)}>
          <div>
            <h1 {...stylex.props(styles.h1)}>
              {back ? 'Get more work' : 'Where is your work?'}
            </h1>
            <p {...stylex.props(card.dim)}>
              {back
                ? `Whatever is new joins ${whose} log. Projects, marks and drafts stay as they are.`
                : 'Connect GitHub, and your changes and reviews are read into a log on this Mac.'}
            </p>
          </div>
          {start && (
            <>
              <label {...stylex.props(card.row)}>
                <span>From</span>
                <Select
                  value={quarter}
                  disabled={work !== 'idle'}
                  onChange={(e) => {
                    setQuarter(e.target.value);
                    setProgress([]);
                    setProblem(null);
                    setProblems({});
                  }}
                >
                  {start.quarters.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.months} {q.id.slice(0, 4)}
                    </option>
                  ))}
                </Select>
              </label>
              {CARDS.map(([source, SourceCard]) => (
                <Source
                  key={source}
                  source={source}
                  card={SourceCard}
                  setSourceProblem={setSourceProblem}
                  setSourcePlan={setPlan}
                  start={start}
                  personId={personId}
                  quarter={quarter}
                  when={when}
                  work={work}
                  setWork={setWork}
                  problem={problems[source] ?? null}
                  progress={progress.find((one) => one.source === source)}
                  setStart={setStart}
                />
              ))}
            </>
          )}
          {problem && (
            <p role="alert" {...stylex.props(card.warn)}>
              <strong>{problem.title}.</strong> {problem.detail}
            </p>
          )}
        </div>
      </div>
      <section aria-label="What has arrived" {...stylex.props(styles.right)}>
        <div {...stylex.props(styles.arrived)}>
          {work === 'reading' || total(counts) > 0 ? (
            <>
              <h2 {...stylex.props(styles.h2)}>{when}</h2>
              <div {...stylex.props(styles.totals)}>
                {(Object.keys(counts) as RecordKind[]).map((kind) => (
                  <div key={kind}>
                    <div {...stylex.props(styles.total)}>
                      {counts[kind]?.toLocaleString('en-US')}
                    </div>
                    <span {...stylex.props(card.small)}>
                      {KINDS[kind][counts[kind] === 1 ? 0 : 1]}
                    </span>
                  </div>
                ))}
              </div>
              {progress.map(({ source, places }) =>
                places.map(([name, n]) => (
                  <div key={`${source} ${name}`} {...stylex.props(styles.item)}>
                    <span {...stylex.props(styles.name)}>{name}</span>
                    <span {...stylex.props(card.dim)}>{n}</span>
                  </div>
                )),
              )}
            </>
          ) : (
            <>
              <h2 {...stylex.props(styles.h2)}>
                {back ? 'What happens then' : 'How this works'}
              </h2>
              <ol {...stylex.props(styles.steps)}>
                {(back ? THEN : HOW).map(([lead, rest]) => (
                  <li key={lead}>
                    <strong>{lead}</strong> {rest}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
        <div {...stylex.props(styles.foot)}>
          {reading ? (
            <>
              <p role="status">
                {!now
                  ? `Looking for work in ${SOURCES[reading]}…`
                  : now.total === null
                    ? `Reading from ${SOURCES[reading]}, ${now.done.toLocaleString('en-US')} so far.`
                    : now.inChannels
                      ? `Reading channel ${Math.min(Math.floor(now.done) + 1, now.total)} of ${now.total} from ${SOURCES[reading]}.`
                      : `Reading ${now.done.toLocaleString('en-US')} of ${now.total.toLocaleString('en-US')} from ${SOURCES[reading]}.`}
              </p>
              <progress
                aria-label={`Read from ${SOURCES[reading]}`}
                value={now?.total === null ? undefined : now?.done}
                max={now?.total || undefined}
                {...stylex.props(styles.bar)}
              />
            </>
          ) : (
            <p {...stylex.props(card.dim)}>
              {ready.length > 0
                ? `This reads ${new Intl.ListFormat('en-US').format(ready.map((source) => SOURCES[source]))}. Nothing is sorted or written yet.`
                : 'Nothing is read until you connect a place.'}
            </p>
          )}
          <div {...stylex.props(card.row)}>
            {reading || work === 'looking' ? (
              <Button onClick={() => window.chronicler.stopReading()}>
                Stop
              </Button>
            ) : (
              <>
                <Button
                  primary
                  disabled={work !== 'idle' || ready.length === 0}
                  onClick={read}
                >
                  {back ? 'Read what’s new' : 'Start reading'}
                </Button>
                {back && (
                  <Button
                    disabled={work !== 'idle'}
                    onClick={() => back(changed)}
                  >
                    Back to {start?.report ? 'the log' : 'my work'}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

/** Ties a card to its source, so that its callbacks stay the same */
function Source({
  source,
  card: SourceCard,
  setSourceProblem,
  setSourcePlan,
  ...props
}: Omit<CardProps, 'setProblem' | 'setPlan'> & {
  source: ReadSource;
  card: (props: CardProps) => React.ReactNode;
  setSourceProblem: (source: ReadSource, problem: Problem | null) => void;
  setSourcePlan: (source: ReadSource, plan: Plan) => void;
}) {
  const setProblem = useCallback(
    (problem: Problem | null) => setSourceProblem(source, problem),
    [source, setSourceProblem],
  );
  const setPlan = useCallback(
    (plan: Plan) => setSourcePlan(source, plan),
    [source, setSourcePlan],
  );
  return <SourceCard {...props} setProblem={setProblem} setPlan={setPlan} />;
}
