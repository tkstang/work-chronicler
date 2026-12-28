import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import {
  AGENT_LABEL,
  type AgentInfo,
  type AgentName,
  type Agents,
  type Edit,
  type Problem,
  type ReadResult,
  type Reply,
  type Snapshot,
} from '../shared/types';
import { AgentPick, chosenAgent, Elapsed } from './Agent';
import { FolderNav, FolderPane, type FolderView } from './FolderPane';
import { GetWork } from './GetWork';
import { Places } from './Places';
import { ProjectPane } from './ProjectPane';
import { Projects, toRows } from './Projects';
import { Settings } from './Settings';
import { SortPane } from './SortPane';
import { color } from './tokens.stylex';
import { Button, HiddenLabel, Link, Notice, Select } from './ui';
import { count, inWords, SOURCES } from './words';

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
    // Two rows of controls in the smallest window
    minHeight: '52px',
    paddingBlock: '10px',
    paddingInlineEnd: '16px',
    // Room for the window's own three buttons
    paddingInlineStart: '88px',
  },
  controls: {
    flexWrap: 'wrap',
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

/** What Write draft does with the folder, said before it's clicked */
function about(
  { words, gaps, fresh }: Snapshot,
  agent: AgentInfo | undefined,
): string {
  const size = `About ${count(Math.max(100, Math.round(words / 100) * 100), 'word')}`;
  if (fresh.length > 0)
    return `${count(fresh.length, 'record')} ${fresh.length === 1 ? 'is' : 'are'} new or changed since you last looked.`;
  if (!agent)
    return `${size}. To write here, install Codex or Claude Code and sign in there. Or hand the folder to any other agent.`;
  const { name, to } = AGENT_LABEL[agent.name];
  return `${name} writes it on the account it’s signed in to. ${size} go to ${to}${gaps.length > 0 ? `, with ${count(gaps.length, 'gap')} named` : ''}.`;
}

const QUESTIONS = 'questions';
/** What saving makes of it: a sentence is one line, questions keep theirs */
const asSaved = (id: string, text: string) =>
  (id === QUESTIONS ? text : text.replace(/\s+/g, ' ')).trim();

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
  const [goneOn, setGoneOn] = useState(false);
  /** What became of the last Save or Copy */
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  /**
   * What has been typed and not saved, by person, quarter and field. Kept
   * here so that looking at something else doesn't lose it.
   */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState(false);
  const [running, setRunning] = useState<'sort' | 'write' | null>(null);
  /** Whose work to get more of, instead of looking at what there is */
  const [getting, setGetting] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);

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
      if (!reply.ok && reply.problem.kind === 'no-log' && person) {
        // Somebody whose log is still empty: the way to fill it
        setGetting(person);
        setBusy(false);
        return;
      }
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
    if (reply.ok && (change.type === 'say' || change.type === 'ask')) {
      // It's saved, so what is saved is what counts from now on
      const id = change.type === 'say' ? change.id : QUESTIONS;
      const { personId, period } = reply.value;
      setTyped(
        ({ [`${personId} ${period.id} ${id}`]: _saved, ...rest }) => rest,
      );
    }
    take(reply);
    return reply.ok;
  };
  const addFiles = async () => {
    const reply = await window.chronicler.addFiles();
    if (!reply.ok) setProblem(reply.problem);
    else if (reply.value) {
      take({ ok: true, value: reply.value.snapshot });
      setProblem(reply.value.problem);
    }
  };
  const sort = async (previewId: string, agent: AgentName) => {
    setRunning('sort');
    setProblem(null);
    setNote(null);
    const reply = await window.chronicler.sort(previewId, agent);
    setRunning(null);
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

  const write = async (agent: AgentName) => {
    if (!snapshot) return;
    setRunning('write');
    setProblem(null);
    setDone(null);
    const reply = await window.chronicler.write(snapshot.revision, agent);
    setRunning(null);
    if (reply.ok) {
      setSnapshot(reply.value);
      setTab('projects');
      setChosen(null);
      setView('draft');
    } else if (reply.problem.kind === 'cancelled') {
      setDone('Stopped. No draft was saved.');
    } else {
      setProblem(reply.problem);
    }
  };

  /** A quarter has been read: show it, and say how that went */
  const arrived = async (
    quarter: string,
    results: ReadResult[],
    problems: Problem[],
  ) => {
    setGetting(null);
    setProblem(null);
    setChosen(null);
    setView('folder');
    setGoneOn(false);
    await open(results[0]!.personId, quarter);
    const missed = results.reduce((sum, result) => sum + result.missed, 0);
    setNote(
      [
        ...results.map(
          ({ source, counts }) =>
            `${SOURCES[source]} has ${inWords(counts) || 'nothing'} for this quarter.`,
        ),
        missed > 0 &&
          `${missed} more couldn’t be read. Reading again may help.`,
        ...results.flatMap((result) => result.problems),
        ...problems.map(({ title, detail }) => `${title}. ${detail}`),
        results.some(({ filtered }) => filtered) &&
          'Your saved filter hides what it hasn’t seen. Run “work-chronicler filter” again to change that.',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  if (!snapshot || getting) {
    const starting = problem?.kind === 'no-log' && !busy;
    return (
      <div {...stylex.props(styles.app)}>
        <div {...stylex.props(styles.bar)}>
          <span {...stylex.props(styles.name)}>Work Chronicler</span>
        </div>
        {getting || starting ? (
          <GetWork
            key={getting}
            personId={getting ?? undefined}
            period={snapshot?.period.id}
            done={arrived}
            back={
              snapshot
                ? (changed) => {
                    setGetting(null);
                    if (changed)
                      void open(snapshot.personId, snapshot.period.id);
                  }
                : undefined
            }
          />
        ) : (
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
        )}
      </div>
    );
  }

  const { period } = snapshot;
  const rows = toRows(snapshot);
  const asItIs = goneOn || snapshot.drafts.length > 0;
  const sorting =
    (!snapshot.sorted && !asItIs) || (tab === 'sorting' && !snapshot.proposal);
  const row = rows.find((r) => r.id === chosen);
  const fresh = snapshot.records.filter(
    (r) => r.inFolder && r.project === undefined,
  ).length;
  const locked = busy || snapshot.proposal;
  const field = (id: string) => `${snapshot.personId} ${period.id} ${id}`;
  const type = (id: string, text: string) =>
    setTyped((now) => ({ ...now, [field(id)]: text }));
  /** Where there is something typed that isn't saved */
  const unsaved = [
    { id: QUESTIONS, name: 'Questions to answer', saved: snapshot.questions },
    ...snapshot.projects.map(({ id, name }) => ({
      id,
      name,
      saved: snapshot.said[id] ?? '',
    })),
  ].filter(({ id, saved }) => {
    const text = typed[field(id)];
    return text !== undefined && asSaved(id, text) !== saved;
  });
  const agent = chosenAgent(agents);
  const nothing =
    !snapshot.records.some((r) => r.inFolder) &&
    !snapshot.files.some((f) => f.inFolder);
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
              disabled={busy || running === 'write'}
              onChange={(e) => {
                setChosen(null);
                setView('folder');
                setGoneOn(false);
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
              disabled={busy || running === 'write'}
              onChange={(e) => {
                setChosen(null);
                setView('folder');
                setGoneOn(false);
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
                  disabled={running === 'write'}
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
              disabled={busy || running === 'write'}
              onClick={async () => take(await window.chronicler.undo())}
            >
              Undo
            </Button>
          )}
          <Button
            disabled={locked || running !== null}
            onClick={() => setGetting(snapshot.personId)}
          >
            Get more work
          </Button>
          <Button
            disabled={busy || running !== null}
            onClick={() => open(snapshot.personId, period.id)}
          >
            Read the log again
          </Button>
          <Button onClick={() => setSettings(true)}>Settings</Button>
        </div>
      </header>

      {settings && (
        <Settings
          personId={snapshot.personId}
          agents={agents}
          chooseAgent={chooseAgent}
          close={() => setSettings(false)}
        />
      )}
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
            <Button
              disabled={running === 'write'}
              onClick={() => setTab('sorting')}
            >
              Sort them
            </Button>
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
              disabled={locked || running === 'sort'}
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
              running={running === 'sort'}
              sort={sort}
              cancel={() => window.chronicler.cancel()}
              busy={busy || running === 'write'}
              goOn={() => {
                setGoneOn(true);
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
                  key={field(row.id)}
                  row={row}
                  rows={rows}
                  edit={edit}
                  openLink={(key) => window.chronicler.openLink(key)}
                  said={typed[field(row.id)] ?? snapshot.said[row.id] ?? ''}
                  type={(text) => type(row.id, text)}
                  unsaved={unsaved.some(({ id }) => id === row.id)}
                  renaming={setRenaming}
                  disabled={locked}
                />
              ) : (
                <FolderPane
                  view={view}
                  snapshot={snapshot}
                  rows={rows}
                  edit={edit}
                  addFiles={addFiles}
                  show={setView}
                  choose={setChosen}
                  questions={typed[field(QUESTIONS)] ?? snapshot.questions}
                  typeQuestions={(text) => type(QUESTIONS, text)}
                  disabled={locked}
                />
              )}
              <footer {...stylex.props(styles.foot)}>
                {running === 'write' && agent ? (
                  <>
                    <p>
                      {AGENT_LABEL[agent.name].name} is writing. A full quarter
                      takes a few minutes.
                    </p>
                    <div {...stylex.props(styles.controls)}>
                      <Button onClick={() => window.chronicler.cancel()}>
                        Stop
                      </Button>
                      <Elapsed />
                    </div>
                  </>
                ) : (
                  <>
                    <p {...stylex.props(styles.dim)}>
                      {renaming || unsaved.length > 0
                        ? `Save what you typed${unsaved.length > 0 ? ` under “${unsaved.map(({ name }) => name).join('”, “')}”` : ''} first, or it won’t be in the draft.`
                        : (done ?? about(snapshot, agent))}
                    </p>
                    <div {...stylex.props(styles.controls)}>
                      {snapshot.fresh.length > 0 ? (
                        <Button
                          primary
                          onClick={() => {
                            setChosen(null);
                            setView('new');
                          }}
                        >
                          Look at what’s new
                        </Button>
                      ) : (
                        agent && (
                          <Button
                            primary
                            disabled={
                              locked ||
                              nothing ||
                              renaming ||
                              unsaved.length > 0 ||
                              running !== null
                            }
                            onClick={() => write(agent.name)}
                          >
                            Write draft
                          </Button>
                        )
                      )}
                      {agents && (
                        <AgentPick
                          label="Who writes"
                          agents={agents}
                          choose={chooseAgent}
                        />
                      )}
                      <Button
                        disabled={locked || nothing}
                        onClick={() => handOver('save')}
                      >
                        Save folder
                      </Button>
                      <Button
                        disabled={locked || nothing}
                        onClick={() => handOver('copy')}
                      >
                        Copy text
                      </Button>
                    </div>
                  </>
                )}
              </footer>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
