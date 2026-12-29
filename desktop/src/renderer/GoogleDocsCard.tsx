import * as stylex from '@stylexjs/stylex';
import { useEffect, useState } from 'react';

import { Card, type CardProps, styles } from './Card';
import { Button, Check, Select } from './ui';

export function GoogleDocsCard({
  start,
  personId,
  work,
  setWork,
  when,
  problem,
  setProblem,
  setPlan,
}: CardProps) {
  const { account, codex } = start.googleDocs;
  const [linked, setLinked] = useState<string[]>([]);
  const [choice, setChoice] = useState('');
  const [on, setOn] = useState(false);
  const owner = account ?? choice;
  const possible = !!start.name && !start.report && codex;
  const busy = work !== 'idle';
  useEffect(
    () =>
      setPlan({ ready: possible && !!owner && on, add: owner ? [owner] : [] }),
    [owner, possible, on, setPlan],
  );

  const find = async () => {
    setWork('looking');
    setProblem(null);
    const reply = await window.chronicler.driveAccounts(personId);
    setWork('idle');
    if (!reply.ok) {
      if (reply.problem.kind !== 'cancelled') setProblem(reply.problem);
      return;
    }
    setLinked(reply.value);
    if (reply.value.length === 1) setChoice(reply.value[0]!);
  };

  return (
    <Card name="Google Docs" problem={problem}>
      {!possible ? (
        <p {...stylex.props(styles.dim)}>
          {!start.name
            ? 'Start your log with GitHub first.'
            : start.report
              ? 'Use the import skill for Docs a report owns and has shared with you.'
              : 'Install Codex and link Google Drive in ChatGPT to read your Docs.'}
        </p>
      ) : (
        <>
          <p>
            Read Docs you own that changed in {when}. Their text passes through
            OpenAI via Codex. Your log keeps up to 16 KiB per Doc and marks you
            as the owner. Others may have written it.
          </p>
          {!account &&
            (linked.length === 0 ? (
              <div {...stylex.props(styles.row)}>
                <Button disabled={busy} onClick={find}>
                  Find Google accounts
                </Button>
                <span {...stylex.props(styles.small)}>
                  Lists linked accounts without opening Docs.
                </span>
              </div>
            ) : (
              linked.length > 1 && (
                <label {...stylex.props(styles.row)}>
                  Google account
                  <Select
                    value={choice}
                    disabled={busy}
                    onChange={(e) => {
                      setChoice(e.target.value);
                      setOn(false);
                    }}
                  >
                    <option value="">Choose an account</option>
                    {linked.map((email) => (
                      <option key={email} value={email}>
                        {email}
                      </option>
                    ))}
                  </Select>
                </label>
              )
            ))}
          {owner && (
            <label {...stylex.props(styles.tick)}>
              <Check
                checked={on}
                disabled={busy}
                onChange={(e) => setOn(e.target.checked)}
              />
              <span>Read Docs owned by {owner}</span>
            </label>
          )}
          {owner && !account && (
            <p {...stylex.props(styles.small)}>
              Reading saves this account for your log. Use a separate profile
              for another owner.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
