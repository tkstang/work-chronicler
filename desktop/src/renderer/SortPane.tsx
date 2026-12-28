import * as stylex from '@stylexjs/stylex';
import { useEffect, useState } from 'react';

import {
  AGENT_LABEL,
  type AgentName,
  type Agents,
  type Preview,
  type Problem,
  type SortMode,
} from '../shared/types';
import { color } from './tokens.stylex';
import { Button, Link, Select } from './ui';
import { count } from './words';

const styles = stylex.create({
  head: { padding: '16px 20px 10px' },
  title: { fontSize: '15px', fontWeight: 650 },
  dim: { color: color.mid, marginTop: '4px' },
  scroll: { flexGrow: 1, overflowY: 'auto', padding: '0 20px 16px' },
  details: { marginBottom: '8px' },
  lines: {
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: '11px',
    userSelect: 'text',
  },
  line: {
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    contentVisibility: 'auto',
    containIntrinsicSize: 'auto 21px',
    overflowWrap: 'anywhere',
    paddingBlock: '3px',
  },
  intro: {
    color: color.mid,
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: '11px',
    marginBlock: '8px',
    overflowWrap: 'anywhere',
    userSelect: 'text',
    whiteSpace: 'pre-wrap',
  },
  foot: {
    backgroundColor: color.bar,
    borderTopColor: color.lineStrong,
    borderTopStyle: 'solid',
    borderTopWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    gap: '10px',
    padding: '12px 20px 14px',
  },
  actions: { alignItems: 'center', display: 'flex', gap: '8px' },
});

const seconds = (n: number) =>
  n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`;

/** Exactly what the agent gets, and the button that sends it */
export function SortPane({
  revision,
  sorted,
  agents,
  chooseAgent,
  lookAgain,
  running,
  sort,
  cancel,
  busy,
  goOn,
}: {
  revision: number;
  sorted: boolean;
  agents: Agents | null;
  chooseAgent: (agent: AgentName) => void;
  lookAgain: () => void;
  running: boolean;
  sort: (previewId: string, agent: AgentName) => void;
  cancel: () => void;
  busy: boolean;
  goOn: () => void;
}) {
  const [mode, setMode] = useState<SortMode>('new');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    // What is being sent stays on show until the answer is in
    if (running) return undefined;
    let current = true;
    void window.chronicler.preview(mode).then((reply) => {
      if (!current) return;
      setPreview(reply.ok ? reply.value : null);
      setProblem(reply.ok ? null : reply.problem);
    });
    return () => {
      current = false;
    };
  }, [mode, revision, running]);

  useEffect(() => {
    if (!running) return undefined;
    setElapsed(0);
    const began = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - began) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [running]);

  const agent = agents?.found.find((a) => a.name === agents.chosen);
  const label = agent && AGENT_LABEL[agent.name];
  const lines = preview?.lines.length ?? 0;

  return (
    <>
      <header {...stylex.props(styles.head)}>
        <h2 {...stylex.props(styles.title)}>
          What {label?.name ?? 'the agent'} gets to sort
        </h2>
        <p {...stylex.props(styles.dim)}>
          {problem
            ? problem.detail
            : lines === 0
              ? 'Nothing. Everything that’s ticked is sorted.'
              : `${count(lines, 'line')}, and the instructions. To keep a repository or channel out, untick it on the left. That holds for this quarter.`}
        </p>
        {sorted && (
          <p {...stylex.props(styles.dim)}>
            {mode === 'new' ? (
              <Link disabled={running} onClick={() => setMode('all')}>
                Sort everything again instead
              </Link>
            ) : (
              <>
                Projects you renamed or merged, records you moved, and
                everything you left out stay as they are. You see the result
                before it replaces anything.{' '}
                <Link disabled={running} onClick={() => setMode('new')}>
                  Only sort what’s new
                </Link>
              </>
            )}
          </p>
        )}
      </header>
      <div {...stylex.props(styles.scroll)}>
        {preview && lines > 0 && (
          <>
            <details {...stylex.props(styles.details)}>
              <summary>The instructions, word for word</summary>
              <p {...stylex.props(styles.intro)}>{preview.intro}</p>
            </details>
            <ul aria-label="Lines" {...stylex.props(styles.lines)}>
              {preview.lines.map((line) => (
                <li key={line} {...stylex.props(styles.line)}>
                  {line}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <footer {...stylex.props(styles.foot)}>
        {agents && !agent ? (
          <>
            <p>
              Sorting needs Codex or Claude Code, and neither is on this Mac.
              Install one and sign in there.
            </p>
            <div {...stylex.props(styles.actions)}>
              <Button onClick={() => lookAgain()}>Look again</Button>
              {!sorted && (
                <Button disabled={busy} onClick={goOn}>
                  Leave it unsorted
                </Button>
              )}
            </div>
          </>
        ) : (
          label && (
            <>
              <p>
                {running
                  ? `${label.name} is sorting ${count(lines, 'record')}. A full quarter takes a minute or two.`
                  : `${label.name} sorts these on the account it’s signed in to. The lines go to ${label.to}.`}
                {!agent.tested &&
                  !running &&
                  ` This app hasn’t been tried with version ${agent.version ?? 'unknown'}.`}
              </p>
              <div {...stylex.props(styles.actions)}>
                {running ? (
                  <>
                    <Button onClick={cancel}>Stop</Button>
                    <span>{seconds(elapsed)}</span>
                  </>
                ) : (
                  <Button
                    primary
                    disabled={!preview || lines === 0 || busy}
                    onClick={() => preview && sort(preview.id, agent.name)}
                  >
                    Sort into projects
                  </Button>
                )}
                {!running && !sorted && (
                  <Button disabled={busy} onClick={goOn}>
                    Leave it unsorted
                  </Button>
                )}
                {!running && agents && agents.found.length > 1 && (
                  <Select
                    aria-label="Who sorts"
                    value={agent.name}
                    onChange={(e) => chooseAgent(e.target.value as AgentName)}
                  >
                    {agents.found.map((a) => (
                      <option key={a.name} value={a.name}>
                        {AGENT_LABEL[a.name].name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </>
          )
        )}
      </footer>
    </>
  );
}
