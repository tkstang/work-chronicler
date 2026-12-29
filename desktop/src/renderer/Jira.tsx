import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';

import type { JiraLogin, Problem, Start } from '../shared/types';
import { styles as rows } from './Settings';
import { color } from './tokens.stylex';
import { Button, Input, Link } from './ui';

const list = new Intl.ListFormat('en-US');

const styles = stylex.create({
  form: { display: 'flex', flexDirection: 'column', gap: '10px' },
  field: { display: 'flex', flexDirection: 'column', gap: '4px' },
  row: { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '8px' },
  grow: { flexGrow: 1, minWidth: '180px' },
  small: { color: color.mid, fontSize: '12px' },
  warn: { color: color.warn },
});

/** Whether the settings say where to read: a report's are the manager's */
export const missesJira = ({ report, jira }: Start) =>
  report && jira.projects.length === 0;

/** Sign in to Jira. The site is asked about the token before it is kept. */
export function JiraForm({
  start,
  personId,
  connected,
  checking,
  setChecking,
  disabled = false,
}: {
  start: Start;
  personId?: string;
  connected: (start: Start) => void;
  checking: boolean;
  setChecking: (checking: boolean) => void;
  /** Something else is under way */
  disabled?: boolean;
}) {
  const [login, setLogin] = useState<JiraLogin>({
    ...start.jira.login,
    token: '',
  });
  const [problem, setProblem] = useState<Problem | null>(null);
  const field = (key: keyof JiraLogin) => ({
    value: login[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setLogin({ ...login, [key]: e.target.value }),
  });
  const typed = login.site.trim().toLowerCase();
  const address = typed.includes('://') ? typed : `https://${typed}`;
  const here = URL.canParse(address) ? new URL(address).host : '';
  const others = start.jira.shares.filter((host) => host !== here);
  const known = [...new Set([...start.jira.sites, ...start.jira.shares])];
  const another =
    here.includes('.') && known.length > 0 && !known.includes(here);
  // The manager's settings say which Jira a report's tickets are in
  const locked = checking || disabled;
  const fixed = locked || start.report;
  return (
    <form
      {...stylex.props(styles.form)}
      onSubmit={async (e) => {
        e.preventDefault();
        setChecking(true);
        setProblem(null);
        const reply = await window.chronicler.connectJira(login, personId);
        setChecking(false);
        if (!reply.ok) return setProblem(reply.problem);
        setLogin({ ...login, token: '' });
        connected(reply.value);
      }}
    >
      <label {...stylex.props(styles.field)}>
        <span>Address of your Jira</span>
        <Input
          wide
          placeholder="acorn.atlassian.net"
          disabled={fixed}
          {...field('site')}
        />
      </label>
      {another && !fixed && (
        <p {...stylex.props(styles.small)}>
          This adds a second Jira next to {list.format(known)}. If yours only
          has a new address, change it in the settings file instead. Otherwise
          its tickets come in again as new ones, also those you left out.
        </p>
      )}
      <label {...stylex.props(styles.field)}>
        <span>Email you sign in to it with</span>
        <Input wide disabled={fixed} {...field('email')} />
      </label>
      <p>
        Jira needs an API token, which is like a password for one app.{' '}
        <Link onClick={() => window.chronicler.tokenPage('jira')}>
          Get a Jira token
        </Link>{' '}
        opens the page that makes one. Choose “Create API token”, not the one
        with scopes.
      </p>
      <div {...stylex.props(styles.row)}>
        <span {...stylex.props(styles.grow)}>
          <Input
            wide
            type="password"
            aria-label="Jira token"
            autoComplete="off"
            placeholder="Paste it here"
            disabled={locked}
            {...field('token')}
          />
        </span>
        <Button
          primary
          type="submit"
          aria-label={checking ? undefined : 'Connect Jira'}
          disabled={locked || Object.values(login).some((s) => !s.trim())}
        >
          {checking ? 'Checking…' : 'Connect'}
        </Button>
      </div>
      {problem && (
        <p role="alert" {...stylex.props(styles.warn)}>
          <strong>{problem.title}.</strong> {problem.detail}
        </p>
      )}
      <p {...stylex.props(styles.small)}>
        It stays on this Mac and goes only to that address
        {others.length > 0 &&
          `, and to ${list.format(others)}: one token serves every Jira this log reads`}
        . Jira gives a token everything you can do there; Work Chronicler only
        reads.
      </p>
    </form>
  );
}

/** Which Jira is connected, and a way to use another token */
export function JiraSettings({
  start,
  personId,
  setStart,
}: {
  start: Start;
  personId?: string;
  setStart: (start: Start) => void;
}) {
  const { sites, login, projects } = start.jira;
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  return (
    <section aria-label="Jira" {...stylex.props(rows.row)}>
      <h2 {...stylex.props(rows.h2)}>Jira</h2>
      <div>
        <p>
          {sites.length > 0
            ? `There’s a token for ${sites.join(', ')}`
            : 'Not connected'}
        </p>
        <p {...stylex.props(rows.dim)}>
          {missesJira(start)
            ? `Your manager profile has no Jira projects for ${start.name}`
            : projects.length > 0
              ? `Reads ${projects.join(', ')}${login.email && `, as ${login.email}`}`
              : 'No projects are chosen yet'}
        </p>
      </div>
      {!missesJira(start) && (
        <Button
          aria-label={
            open
              ? 'Close Jira'
              : sites.length > 0
                ? 'Replace the Jira token'
                : undefined
          }
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close' : sites.length > 0 ? 'Replace' : 'Connect Jira'}
        </Button>
      )}
      {open && (
        <div {...stylex.props(rows.wide)}>
          <JiraForm
            start={start}
            personId={personId}
            checking={checking}
            setChecking={setChecking}
            connected={(now) => {
              setStart(now);
              setOpen(false);
            }}
          />
        </div>
      )}
    </section>
  );
}
