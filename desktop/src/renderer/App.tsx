import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import type {
  AgentName,
  Agents,
  Edit,
  Problem,
  Reply,
  Snapshot,
} from '../shared/types';
import { FolderNav, FolderPane, type FolderView } from './FolderPane';
import { Places } from './Places';
import { ProjectPane } from './ProjectPane';
import { Projects, toRows } from './Projects';
import { SortPane } from './SortPane';
import { color } from './tokens.stylex';
import { Button, HiddenLabel, Link, Notice, Select } from './ui';
import { count } from './words';

const styles = stylex.create({
  app: {
    backgroundColor: color.bg,
    color: color.ink,
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
  },
  bar: {
    WebkitAppRegion: 'drag',
    alignItems: 'center',
    backgroundColor: color.bar,
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'flex',
    flexShrink: 0,
    gap: '10px',
    height: '52px',
    paddingInlineEnd: '16px',
    // Room for the window's own three buttons
    paddingInlineStart: '88px',
  },
  controls: {
    WebkitAppRegion: 'no-drag',
    alignItems: 'center',
    display: 'flex',
    gap: '10px',
  },
  grow: { flexGrow: 1 },
  name: { fontSize: '14px', fontWeight: 650 },
  body: {
    display: 'grid',
    flexGrow: 1,
    gridTemplateColumns: 'minmax(0, 1fr) minmax(340px, 40%)',
    minHeight: 0,
  },
  left: { overflowY: 'auto', padding: '14px 16px 24px' },
  right: {
    borderInlineStartColor: color.lineStrong,
    borderInlineStartStyle: 'solid',
    borderInlineStartWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  title: {
    alignItems: 'baseline',
    display: 'flex',
    gap: '12px',
    marginBottom: '12px',
  },
  h1: { fontSize: '19px', fontWeight: 650, letterSpacing: '-0.01em' },
  dim: { color: color.mid, fontSize: '12px' },
  tabs: { display: 'flex', gap: '4px' },
  tab: {
    backgroundColor: { default: 'transparent', ':hover': color.line },
    borderRadius: '6px',
    borderWidth: 0,
    color: color.mid,
    outline: { default: 'none', ':focus-visible': `2px solid ${color.mark}` },
    padding: '5px 10px',
  },
  tabOn: { backgroundColor: color.wash, color: color.accent, fontWeight: 600 },
  foot: {
    backgroundColor: color.bar,
    borderTopColor: color.lineStrong,
    borderTopStyle: 'solid',
    borderTopWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    gap: '8px',
    overflowWrap: 'anywhere',
    padding: '12px 20px 14px',
  },
  message: {
    alignItems: 'flex-start',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    margin: 'auto',
    maxWidth: '460px',
    padding: '24px',
    userSelect: 'text',
  },
});

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agents | null>(null);
  const [tab, setTab] = useState<'projects' | 'sorting'>('projects');
  /** The project on the right, or a view of the whole folder */
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<FolderView>('folder');
  /** Went on without sorting */
  const [asItIs, setAsItIs] = useState(false);
  /** What became of the last Save or Copy */
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [running, setRunning] = useState(false);

  /** Show what came back: the new state, or why there is none */
  const take = useCallback((reply: Reply<Snapshot>) => {
    setNote(null);
    setDone(null);
    setProblem(reply.ok ? null : reply.problem);
    if (reply.ok) setSnapshot(reply.value);
  }, []);

  const open = useCallback(
    async (person?: string, period?: string) => {
      setBusy(true);
      const reply = await window.chronicler.open(person, period);
      // A later one took over, and shows its own result
      if (!reply.ok && reply.problem.kind === 'cancelled') return;
      take(reply);
      // Nothing else ends it: one log is opened at a time
      setBusy(false);
    },
    [take],
  );
  const findAgents = useCallback(async () => {
    const reply = await window.chronicler.agents();
    if (reply.ok) setAgents(reply.value);
    else setProblem(reply.problem);
  }, []);
  const chooseAgent = async (chosen: AgentName) => {
    // At once, so a sort right after it goes to the one that was picked
    setAgents((now) => now && { ...now, chosen });
    const reply = await window.chronicler.agents(chosen);
    if (!reply.ok) setProblem(reply.problem);
  };

  useEffect(() => {
    void open();
    void findAgents();
  }, [open, findAgents]);

  const edit = async (change: Edit) => {
    const reply = await window.chronicler.edit(change);
    if (reply.ok && change.type === 'merge') setChosen(change.into);
    take(reply);
    return reply.ok;
  };
  const sort = async (previewId: string, agent: AgentName) => {
    setRunning(true);
    setProblem(null);
    setNote(null);
    const reply = await window.chronicler.sort(previewId, agent);
    setRunning(false);
    if (reply.ok) {
      setSnapshot(reply.value.snapshot);
      setChosen(null);
      setTab('projects');
      if (reply.value.unclear > 0) {
        setNote(
          `${count(reply.value.unclear, 'record')} came back without one clear place, so you’ll find ${reply.value.unclear === 1 ? 'it' : 'them'} under “No project yet”.`,
        );
      }
    } else if (reply.problem.kind !== 'cancelled') {
      setProblem(reply.problem);
    }
  };

  if (!snapshot) {
    return (
      <div {...stylex.props(styles.app)}>
        <div {...stylex.props(styles.bar)}>
          <span {...stylex.props(styles.name)}>Work Chronicler</span>
        </div>
        <main {...stylex.props(styles.message)}>
          {problem ? (
            <>
              <h1 {...stylex.props(styles.h1)}>{problem.title}</h1>
              <p>{problem.detail}</p>
              <Button disabled={busy} onClick={() => open()}>
                Look again
              </Button>
            </>
          ) : (
            <p>Reading your log…</p>
          )}
        </main>
      </div>
    );
  }

  const { period } = snapshot;
  const rows = toRows(snapshot);
  const sorting =
    (!snapshot.sorted && !asItIs) || (tab === 'sorting' && !snapshot.proposal);
  const row = rows.find((r) => r.id === chosen);
  const fresh = snapshot.records.filter(
    (r) => r.status === 'in' && r.project === undefined,
  ).length;
  const locked = busy || snapshot.proposal;
  const nothing = !snapshot.records.some((r) => r.inFolder);
  const handOver = async (how: 'save' | 'copy') => {
    const { revision } = snapshot;
    const reply =
      how === 'save'
        ? await window.chronicler.saveFolder(revision)
        : await window.chronicler.copyFolder(revision);
    if (!reply.ok) setProblem(reply.problem);
    else if (how === 'copy') setDone('Copied. Paste it into any agent.');
    else if (reply.value) setDone(`Saved in ${reply.value}`);
  };

  return (
    <div {...stylex.props(styles.app)}>
      <header {...stylex.props(styles.bar)}>
        <div {...stylex.props(styles.controls)}>
          <label>
            <HiddenLabel>Whose work</HiddenLabel>
            <Select
              value={snapshot.personId}
              disabled={busy}
              onChange={(e) => {
                setChosen(null);
                setView('folder');
                setAsItIs(false);
                void open(e.target.value);
              }}
            >
              {snapshot.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.note})
                </option>
              ))}
            </Select>
          </label>
          <label>
            <HiddenLabel>Which quarter</HiddenLabel>
            <Select
              value={period.id}
              disabled={busy}
              onChange={(e) => {
                setChosen(null);
                setView('folder');
                setAsItIs(false);
                void open(snapshot.personId, e.target.value);
              }}
            >
              {snapshot.periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </label>
          {(snapshot.sorted || asItIs) && !snapshot.proposal && (
            <nav aria-label="View" {...stylex.props(styles.tabs)}>
              {(['projects', 'sorting'] as const).map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-current={tab === name}
                  onClick={() => setTab(name)}
                  {...stylex.props(styles.tab, tab === name && styles.tabOn)}
                >
                  {name === 'projects' ? 'Projects' : 'What gets sorted'}
                </button>
              ))}
            </nav>
          )}
        </div>
        <div {...stylex.props(styles.grow)} />
        <div {...stylex.props(styles.controls)}>
          {snapshot.canUndo && (
            <Button
              disabled={busy}
              onClick={async () => take(await window.chronicler.undo())}
            >
              Undo
            </Button>
          )}
          <Button
            disabled={busy || running}
            onClick={() => open(snapshot.personId, period.id)}
          >
            Read the log again
          </Button>
        </div>
      </header>

      {problem && (
        <Notice
          warn
          actions={<Link onClick={() => setProblem(null)}>Close</Link>}
        >
          <strong>{problem.title}.</strong> {problem.detail}
        </Notice>
      )}
      {note && (
        <Notice actions={<Link onClick={() => setNote(null)}>Close</Link>}>
          {note}
        </Notice>
      )}
      {snapshot.unreadable > 0 && (
        <Notice warn>
          {count(snapshot.unreadable, 'file')} in this log couldn’t be read, so
          the numbers here are too low.
        </Notice>
      )}
      {snapshot.brokenProfiles.length > 0 && (
        <Notice warn>
          Settings that can’t be read: {snapshot.brokenProfiles.join(', ')}.
        </Notice>
      )}
      {snapshot.proposal && (
        <Notice
          actions={
            <>
              <Button
                primary
                disabled={busy}
                onClick={async () => take(await window.chronicler.settle(true))}
              >
                Use this
              </Button>
              <Button
                disabled={busy}
                onClick={async () =>
                  take(await window.chronicler.settle(false))
                }
              >
                Keep what I had
              </Button>
            </>
          }
        >
          <strong>This is the new suggestion.</strong> Nothing has changed yet.
        </Notice>
      )}
      {!sorting && !snapshot.proposal && fresh > 0 && (
        <Notice
          actions={
            <Button onClick={() => setTab('sorting')}>See what’s new</Button>
          }
        >
          {count(fresh, 'record')} {fresh === 1 ? 'isn’t' : 'aren’t'} sorted
          yet.
        </Notice>
      )}

      <main {...stylex.props(styles.body)}>
        <div {...stylex.props(styles.left)}>
          <div {...stylex.props(styles.title)}>
            <h1 {...stylex.props(styles.h1)}>{period.months}</h1>
            <span {...stylex.props(styles.dim)}>
              {sorting
                ? count(snapshot.records.length, 'record')
                : `${count(snapshot.projects.length, 'project')}, ${count(snapshot.records.length, 'record')}`}
            </span>
          </div>
          {sorting ? (
            <Places
              snapshot={snapshot}
              edit={edit}
              disabled={locked || running}
            />
          ) : (
            <Projects
              rows={rows}
              start={period.start}
              chosen={row?.id ?? null}
              choose={setChosen}
              rowsOut={snapshot.rowsOut}
              edit={edit}
              disabled={locked}
            />
          )}
        </div>
        <section
          aria-label={sorting ? 'What gets sorted' : 'The folder'}
          {...stylex.props(styles.right)}
        >
          {sorting ? (
            <SortPane
              revision={snapshot.revision}
              sorted={snapshot.sorted}
              agents={agents}
              chooseAgent={chooseAgent}
              lookAgain={findAgents}
              running={running}
              sort={sort}
              cancel={() => window.chronicler.cancel()}
              busy={busy}
              goOn={() => {
                setAsItIs(true);
                setTab('projects');
              }}
            />
          ) : (
            <>
              <FolderNav
                view={row ? null : view}
                show={(next) => {
                  setChosen(null);
                  setView(next);
                }}
                snapshot={snapshot}
              />
              {row ? (
                <ProjectPane
                  // An unfinished rename belongs to one person's quarter
                  key={`${snapshot.personId} ${period.id} ${row.id} ${snapshot.said[row.id] ?? ''}`}
                  row={row}
                  rows={rows}
                  edit={edit}
                  openLink={(key) => window.chronicler.openLink(key)}
                  said={snapshot.said[row.id] ?? ''}
                  disabled={locked}
                />
              ) : (
                <FolderPane
                  view={view}
                  snapshot={snapshot}
                  rows={rows}
                  edit={edit}
                  show={setView}
                  choose={setChosen}
                  disabled={locked}
                />
              )}
              <footer {...stylex.props(styles.foot)}>
                <p {...stylex.props(styles.dim)}>
                  {done ??
                    `About ${count(Math.max(100, Math.round(snapshot.words / 100) * 100), 'word')}. It stays on this Mac until you hand it to an agent.`}
                </p>
                <div {...stylex.props(styles.controls)}>
                  <Button
                    primary
                    disabled={locked || nothing}
                    onClick={() => handOver('save')}
                  >
                    Save folder
                  </Button>
                  <Button
                    disabled={locked || nothing}
                    onClick={() => handOver('copy')}
                  >
                    Copy as one text
                  </Button>
                </div>
              </footer>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
