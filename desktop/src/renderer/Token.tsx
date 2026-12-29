import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';

import type { Problem, Start } from '../shared/types';
import { color } from './tokens.stylex';
import { Button, Input, Link } from './ui';

const styles = stylex.create({
  form: { display: 'flex', flexDirection: 'column', gap: '10px' },
  row: { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '8px' },
  field: { flexGrow: 1, minWidth: '180px' },
  small: { color: color.mid, fontSize: '12px' },
  warn: { color: color.warn },
});

/** Paste a GitHub token. GitHub is asked about it before it is kept. */
export function TokenForm({
  personId,
  connected,
  checking,
  setChecking,
  disabled = false,
}: {
  personId?: string;
  connected: (start: Start) => void;
  checking: boolean;
  setChecking: (checking: boolean) => void;
  /** Something else is under way */
  disabled?: boolean;
}) {
  const [token, setToken] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  return (
    <form
      {...stylex.props(styles.form)}
      onSubmit={async (e) => {
        e.preventDefault();
        setChecking(true);
        setProblem(null);
        const reply = await window.chronicler.connectGitHub(token, personId);
        setChecking(false);
        if (!reply.ok) return setProblem(reply.problem);
        setToken('');
        connected(reply.value);
      }}
    >
      <p>
        GitHub needs a token, which is like a password for one app.{' '}
        <Link onClick={() => window.chronicler.tokenPage('one')}>
          Get a token
        </Link>{' '}
        opens the page that makes one, with only reading ticked. Choose where
        your work is under “Resource owner”, and “All repositories”.
      </p>
      <div {...stylex.props(styles.row)}>
        <span {...stylex.props(styles.field)}>
          <Input
            wide
            type="password"
            aria-label="GitHub token"
            autoComplete="off"
            placeholder="Paste it here"
            value={token}
            disabled={checking || disabled}
            onChange={(e) => setToken(e.target.value)}
          />
        </span>
        <Button
          primary
          type="submit"
          disabled={!token.trim() || checking || disabled}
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
        It stays on this Mac. That kind covers one organization, which may have
        to approve it. For work in several,{' '}
        <Link onClick={() => window.chronicler.tokenPage('all')}>
          get a classic token
        </Link>{' '}
        instead. GitHub gives that kind more than reading; Work Chronicler still
        only reads.
      </p>
    </form>
  );
}
