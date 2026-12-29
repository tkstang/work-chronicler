import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import type {
  Place,
  Problem,
  ReadProgress,
  ReadResult,
  Start,
} from '../shared/types';
import { TokenForm } from './Token';
import { color } from './tokens.stylex';
import { Button, Check, Link, Select } from './ui';
import { count } from './words';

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
  ['New work joins your log.', 'What GitHub has changed is updated.'],
  ['You sort what is new.', 'It can join the projects you have.'],
  [
    'You look at it before the next draft.',
    'Nothing new goes into one until you have.',
  ],
];

const list = new Intl.ListFormat('en-US');

/**
 * Connect GitHub and read a quarter from it: the first thing somebody
 * without a log sees, and the way back for anyone who has one.
 */
export function GetWork({
  personId,
  period,
  done,
  back,
}: {
  personId?: string;
  period?: string;
  done: (period: string, result: ReadResult) => void;
  /** Without it there is no log to go back to */
  back?: (changed: boolean) => void;
}) {
  const [start, setStart] = useState<Start | null>(null);
  const [quarter, setQuarter] = useState('');
  const [found, setFound] = useState<Place[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [state, setState] = useState<
    'idle' | 'checking' | 'looking' | 'reading'
  >('idle');
  const [replacing, setReplacing] = useState(false);
  /** Something may have come in, also from a read that was stopped */
  const [changed, setChanged] = useState(false);
  const [progress, setProgress] = useState<ReadProgress | null>(null);

  useEffect(() => window.chronicler.onProgress(setProgress), []);
  useEffect(() => {
    void window.chronicler.start(personId).then((reply) => {
      if (!reply.ok) return setProblem(reply.problem);
      const { quarters, suggested } = reply.value;
      setStart(reply.value);
      setQuarter(quarters.some((q) => q.id === period) ? period! : suggested);
    });
  }, [personId, period]);

  const look = useCallback(
    async (when: string, first: boolean) => {
      setState('looking');
      setProblem(null);
      setFound(null);
      setProgress(null);
      const reply = await window.chronicler.look(when, personId);
      setState('idle');
      if (!reply.ok) {
        if (reply.problem.kind !== 'cancelled') setProblem(reply.problem);
        return;
      }
      const { places, problems } = reply.value;
      setFound(places);
      setNotes(problems);
      // Somebody who starts wants their work. Later on, a new place is new.
      setTicked(first ? places.map((place) => place.id) : []);
    },
    [personId],
  );

  const months = start?.quarters.find((q) => q.id === quarter);
  const when = months ? `${months.months} ${months.id.slice(0, 4)}` : '';
  const fresh = found?.filter((place) => !place.known) ?? [];
  const first = start?.places.length === 0;
  const add = ticked.filter((id) => fresh.some((place) => place.id === id));
  const busy = state !== 'idle';

  const read = async () => {
    setState('reading');
    setChanged(true);
    setProblem(null);
    setProgress(null);
    const reply = await window.chronicler.read(quarter, add, personId);
    setState('idle');
    if (reply.ok && reply.value.changes + reply.value.reviews > 0)
      return done(quarter, reply.value);
    setProblem(
      reply.ok
        ? {
            kind: 'failed',
            title:
              reply.value.missed > 0
                ? `${count(reply.value.missed, 'change or review', 'changes and reviews')} couldn’t be read`
                : `Nothing was found for ${when}`,
            detail: [
              reply.value.missed > 0
                ? 'Reading again may help. If it doesn’t, the token may not cover them.'
                : 'If that’s wrong, the token may not cover the place your work is in.',
              ...reply.value.problems,
            ].join(' '),
          }
        : reply.problem,
    );
    // The profile may have been made by now
    const again = await window.chronicler.start(personId);
    if (again.ok) setStart(again.value);
    setFound(null);
  };

  return (
    <main {...stylex.props(styles.body)}>
      <div {...stylex.props(styles.left)}>
        <div {...stylex.props(styles.column)}>
          <div>
            <h1 {...stylex.props(styles.h1)}>
              {back ? 'Get more work' : 'Where is your work?'}
            </h1>
            <p {...stylex.props(styles.dim)}>
              {back
                ? 'Whatever is new joins your log. Your projects, marks and drafts stay as they are.'
                : 'Connect GitHub, and your changes and reviews are read into a log on this Mac.'}
            </p>
          </div>
          {start && (
            <>
              <label {...stylex.props(styles.row)}>
                <span>From</span>
                <Select
                  value={quarter}
                  disabled={busy}
                  onChange={(e) => {
                    setQuarter(e.target.value);
                    setFound(null);
                    setProgress(null);
                    setProblem(null);
                    if (start.connected && first)
                      void look(e.target.value, true);
                  }}
                >
                  {start.quarters.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.months} {q.id.slice(0, 4)}
                    </option>
                  ))}
                </Select>
              </label>
              <section aria-label="GitHub" {...stylex.props(styles.card)}>
                <h2 {...stylex.props(styles.source)}>GitHub</h2>
                {!start.connected || replacing || problem?.kind === 'token' ? (
                  <TokenForm
                    personId={personId}
                    checking={state === 'checking'}
                    setChecking={(on) => setState(on ? 'checking' : 'idle')}
                    connected={(now) => {
                      setReplacing(false);
                      setStart(now);
                      setProblem(null);
                      if (now.places.length === 0) void look(quarter, true);
                    }}
                  />
                ) : (
                  <>
                    <p>
                      Connected{start.login && `, for ${start.login}’s work`}.
                      {!first && ` Reads from ${list.format(start.places)}.`}
                    </p>
                    {state === 'looking' && (
                      <p role="status" {...stylex.props(styles.dim)}>
                        Looking for where you worked…
                      </p>
                    )}
                    {found && (
                      <div {...stylex.props(styles.list)}>
                        <p>
                          {fresh.length > 0
                            ? `${first ? 'You worked' : 'You also worked'} here in ${when}. Tick what belongs in your log:`
                            : `No ${first ? '' : 'other '}places were found for ${when}.`}
                        </p>
                        {fresh.map((place) => (
                          <label key={place.id} {...stylex.props(styles.place)}>
                            <Check
                              checked={ticked.includes(place.id)}
                              disabled={busy}
                              onChange={(e) =>
                                setTicked((now) =>
                                  e.target.checked
                                    ? [...now, place.id]
                                    : now.filter((id) => id !== place.id),
                                )
                              }
                            />
                            <span>
                              {place.id}{' '}
                              <span {...stylex.props(styles.small)}>
                                {[
                                  !place.id.includes('/') &&
                                    count(
                                      place.repos,
                                      'repository',
                                      'repositories',
                                    ),
                                  place.changes > 0 &&
                                    count(place.changes, 'change'),
                                  // Only reading them shows whose quarter
                                  // they were in
                                  place.reviews > 0 && 'maybe reviews',
                                ]
                                  .filter(Boolean)
                                  .join(', ')}
                              </span>
                            </span>
                          </label>
                        ))}
                        {notes.map((note) => (
                          <p key={note} {...stylex.props(styles.warn)}>
                            {note}
                          </p>
                        ))}
                      </div>
                    )}
                    {!busy && (
                      <div {...stylex.props(styles.row)}>
                        {(!found || fresh.length === 0) && (
                          <Link onClick={() => look(quarter, first)}>
                            {first
                              ? 'Look again'
                              : 'Look for work in other places'}
                          </Link>
                        )}
                        <Link onClick={() => setReplacing(true)}>
                          Use another token
                        </Link>
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}
          {problem && problem.kind !== 'token' && (
            <p role="alert" {...stylex.props(styles.warn)}>
              <strong>{problem.title}.</strong> {problem.detail}
            </p>
          )}
        </div>
      </div>
      <section aria-label="What has arrived" {...stylex.props(styles.right)}>
        <div {...stylex.props(styles.arrived)}>
          {progress && (state === 'reading' || progress.done > 0) ? (
            <>
              <h2 {...stylex.props(styles.h2)}>{when}</h2>
              <div {...stylex.props(styles.totals)}>
                {(
                  [
                    [progress.changes, 'changes'],
                    [progress.reviews, 'reviews'],
                  ] as const
                ).map(([n, word]) => (
                  <div key={word}>
                    <div {...stylex.props(styles.total)}>
                      {n.toLocaleString('en-US')}
                    </div>
                    <span {...stylex.props(styles.small)}>{word}</span>
                  </div>
                ))}
              </div>
              {progress.repos.map(([name, n]) => (
                <div key={name} {...stylex.props(styles.item)}>
                  <span {...stylex.props(styles.name)}>{name}</span>
                  <span {...stylex.props(styles.dim)}>{n}</span>
                </div>
              ))}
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
          {state === 'reading' ? (
            <>
              <p role="status">
                {progress
                  ? `Reading ${progress.done.toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')} from GitHub.`
                  : 'Looking for your work on GitHub…'}{' '}
                Nothing goes to an AI agent yet.
              </p>
              <progress
                aria-label="Read from GitHub"
                value={progress?.done}
                max={progress?.total || undefined}
                {...stylex.props(styles.bar)}
              />
            </>
          ) : (
            <p {...stylex.props(styles.dim)}>
              {start?.connected
                ? 'This only reads from GitHub. Nothing goes to an AI agent yet.'
                : 'Nothing is read until you connect GitHub.'}
            </p>
          )}
          <div {...stylex.props(styles.row)}>
            {state === 'reading' || state === 'looking' ? (
              <Button onClick={() => window.chronicler.stopReading()}>
                Stop
              </Button>
            ) : (
              <>
                <Button
                  primary
                  disabled={
                    busy ||
                    replacing ||
                    !start?.connected ||
                    problem?.kind === 'token' ||
                    (first && add.length === 0)
                  }
                  onClick={read}
                >
                  {back ? 'Read what’s new' : 'Start reading'}
                </Button>
                {back && (
                  <Button disabled={busy} onClick={() => back(changed)}>
                    Back to my work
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
