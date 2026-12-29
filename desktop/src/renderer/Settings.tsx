import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState } from 'react';

import {
  AGENT_LABEL,
  type AgentName,
  type Agents,
  type Problem,
  type Start,
} from '../shared/types';
import { AgentPick, chosenAgent } from './Agent';
import { JiraSettings } from './Jira';
import { SlackSettings } from './Slack';
import { TokenForm } from './Token';
import { color } from './tokens.stylex';
import { Button } from './ui';

export const styles = stylex.create({
  dialog: {
    backgroundColor: { default: color.bg, '::backdrop': 'rgb(0 0 0 / 0.3)' },
    borderColor: color.lineStrong,
    borderRadius: '12px',
    borderStyle: 'solid',
    borderWidth: '1px',
    color: color.ink,
    margin: 'auto',
    maxHeight: 'calc(100% - 40px)',
    maxWidth: '600px',
    overflowY: 'auto',
    padding: '20px 24px',
    width: 'calc(100% - 40px)',
  },
  h1: { fontSize: '18px', fontWeight: 650 },
  h2: { fontSize: '13px', fontWeight: 600 },
  dim: { color: color.mid, fontSize: '12px', overflowWrap: 'anywhere' },
  warn: { color: color.warn },
  row: {
    alignItems: 'start',
    borderTopColor: color.line,
    borderTopStyle: 'solid',
    borderTopWidth: '1px',
    display: 'grid',
    gap: '14px',
    gridTemplateColumns: '92px minmax(0, 1fr) auto',
    marginTop: '14px',
    paddingTop: '14px',
  },
  wide: { gridColumn: '2 / -1' },
  end: { display: 'flex', justifyContent: 'end', marginTop: '18px' },
});

export function Settings({
  personId,
  agents,
  chooseAgent,
  close,
}: {
  personId?: string;
  agents: Agents | null;
  chooseAgent: (agent: AgentName) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [start, setStart] = useState<Start | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    void window.chronicler.start(personId).then((reply) => {
      if (reply.ok) setStart(reply.value);
      else setProblem(reply.problem);
    });
  }, [personId]);
  const agent = chosenAgent(agents);

  return (
    <dialog
      ref={dialog}
      aria-label="Settings"
      onClose={close}
      {...stylex.props(styles.dialog)}
    >
      <h1 {...stylex.props(styles.h1)}>Settings</h1>
      <p {...stylex.props(styles.dim)}>Tokens and your log stay on this Mac.</p>
      <section aria-label="GitHub" {...stylex.props(styles.row)}>
        <h2 {...stylex.props(styles.h2)}>GitHub</h2>
        {problem ? (
          <p {...stylex.props(styles.wide, styles.warn)}>
            {problem.title}. {problem.detail}
          </p>
        ) : start && (!start.github.connected || replacing) ? (
          <div {...stylex.props(styles.wide)}>
            <TokenForm
              personId={personId}
              checking={checking}
              setChecking={setChecking}
              connected={(now) => {
                setStart(now);
                setReplacing(false);
              }}
            />
          </div>
        ) : (
          start && (
            <>
              <div>
                <p>
                  There’s a token
                  {start.github.login && ` for ${start.github.login}’s work`}
                </p>
                <p {...stylex.props(styles.dim)}>
                  {start.github.places.length > 0
                    ? `Reads from ${start.github.places.join(', ')}`
                    : 'No places are chosen yet'}
                </p>
              </div>
              <Button onClick={() => setReplacing(true)}>Replace</Button>
            </>
          )
        )}
      </section>
      {start && (
        <JiraSettings start={start} personId={personId} setStart={setStart} />
      )}
      {personId && <SlackSettings key={personId} personId={personId} />}
      <section aria-label="Agent" {...stylex.props(styles.row)}>
        <h2 {...stylex.props(styles.h2)}>Agent</h2>
        <div>
          <p>
            {agent
              ? `${AGENT_LABEL[agent.name].name}${agent.version ? ` ${agent.version}` : ''}`
              : agents
                ? 'None was found on this Mac'
                : 'Looking for it…'}
          </p>
          <p {...stylex.props(styles.dim)}>
            {agent
              ? 'Sorts your work and writes drafts, on the account it’s signed in to'
              : 'Install Codex or Claude Code and sign in there'}
          </p>
        </div>
        {agents && (
          <AgentPick label="Agent" agents={agents} choose={chooseAgent} />
        )}
      </section>
      <section aria-label="Your logs" {...stylex.props(styles.row)}>
        <h2 {...stylex.props(styles.h2)}>Your logs</h2>
        <p {...stylex.props(styles.dim)}>{start?.folder}</p>
        <Button disabled={!start} onClick={() => window.chronicler.showLogs()}>
          Show in Finder
        </Button>
      </section>
      <div {...stylex.props(styles.end)}>
        <Button primary onClick={() => dialog.current?.close()}>
          Done
        </Button>
      </div>
    </dialog>
  );
}
