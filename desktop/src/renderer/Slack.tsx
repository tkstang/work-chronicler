import * as stylex from '@stylexjs/stylex';
import { useEffect, useState } from 'react';

import type { NewChannel, Problem, Slack } from '../shared/types';
import { styles as rows } from './Settings';
import { Button, Check, Input, Link } from './ui';
import { count } from './words';

const styles = stylex.create({
  stack: { display: 'flex', flexDirection: 'column', gap: '10px' },
  channel: {
    alignItems: 'baseline',
    display: 'flex',
    gap: '12px',
    justifyContent: 'space-between',
  },
  text: { minWidth: 0, overflowWrap: 'anywhere' },
  field: { display: 'flex', flexDirection: 'column', gap: '4px' },
  tick: { alignItems: 'center', display: 'flex', gap: '8px' },
  buttons: { display: 'flex', gap: '8px' },
});

const EMPTY: NewChannel = {
  link: '',
  name: '',
  reason: '',
  private: false,
  user: '',
  shared: false,
};

/** The same channel list as `slack channels` on the command line */
export function SlackSettings({ personId }: { personId: string }) {
  const [slack, setSlack] = useState<Slack | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<NewChannel | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void window.chronicler.slack(personId).then((reply) => {
      if (reply.ok) setSlack(reply.value);
      else setProblem(reply.problem);
    });
  }, [personId]);

  const field = (
    key: 'link' | 'name' | 'reason' | 'user',
    label: string,
    hint: string,
  ) =>
    adding && (
      <label {...stylex.props(styles.field)}>
        <span>{label}</span>
        <Input
          wide
          value={adding[key]}
          disabled={saving}
          onChange={(e) => setAdding({ ...adding, [key]: e.target.value })}
        />
        <span {...stylex.props(rows.dim)}>{hint}</span>
      </label>
    );
  const channels = slack?.channels ?? [];
  const whose = slack?.report ? `${slack.name}’s` : 'your';

  return (
    <section aria-label="Slack" {...stylex.props(rows.row)}>
      <h2 {...stylex.props(rows.h2)}>Slack</h2>
      <div>
        <p>
          {channels.length > 0
            ? `${count(channels.length, 'channel')} in ${slack?.workspace}`
            : 'No channels yet'}
        </p>
        <p {...stylex.props(rows.dim)}>
          Only {whose} own messages from these channels may come into the log.{' '}
          {slack?.report
            ? 'The import skill reads them.'
            : 'Get more work reads the public ones, and the import skill all of them.'}
        </p>
      </div>
      <Button
        aria-expanded={open}
        disabled={!slack}
        onClick={() => {
          setOpen(!open);
          setAdding(!open && channels.length === 0 ? EMPTY : null);
          setProblem(null);
        }}
      >
        {open ? 'Close channels' : 'Channels'}
      </Button>
      {problem && (
        <p role="alert" {...stylex.props(rows.wide, rows.warn)}>
          <strong>{problem.title}.</strong> {problem.detail}
        </p>
      )}
      {open && (
        <div {...stylex.props(rows.wide, styles.stack)}>
          {channels.map((channel) => (
            <div key={channel.id} {...stylex.props(styles.channel)}>
              <div {...stylex.props(styles.text)}>
                <p>
                  #{channel.name}
                  {channel.private && ' (private)'}
                </p>
                <p {...stylex.props(rows.dim)}>{channel.reason}</p>
              </div>
              <Link
                aria-label={`Remove #${channel.name}`}
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  const reply = await window.chronicler.removeChannel(
                    personId,
                    channel.id,
                  );
                  setSaving(false);
                  setProblem(reply.ok ? null : reply.problem);
                  if (reply.ok) setSlack(reply.value);
                }}
              >
                Remove
              </Link>
            </div>
          ))}
          {adding ? (
            <form
              {...stylex.props(styles.stack)}
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                const reply = await window.chronicler.addChannel(
                  personId,
                  adding,
                );
                setSaving(false);
                setProblem(reply.ok ? null : reply.problem);
                if (!reply.ok) return;
                setSlack(reply.value);
                setAdding(null);
              }}
            >
              {field(
                'link',
                'Link to the channel',
                'In Slack, right-click the channel, then Copy and Copy link.',
              )}
              {field('name', 'Its name', 'Like checkout.')}
              {field(
                'reason',
                'Why it belongs in a review',
                'One line, like “Design reviews for the new checkout”.',
              )}
              {!slack?.user &&
                field(
                  'user',
                  slack?.report
                    ? `${slack.name}’s member ID`
                    : 'Your member ID',
                  'Asked once. In Slack, open the profile, then ⋮ and Copy member ID.',
                )}
              <label {...stylex.props(styles.tick)}>
                <Check
                  checked={adding.private}
                  disabled={saving}
                  onChange={(e) =>
                    setAdding({ ...adding, private: e.target.checked })
                  }
                />
                It’s a private channel, and its messages may be in the log
              </label>
              {slack?.report && (
                <label {...stylex.props(styles.tick)}>
                  <Check
                    checked={adding.shared}
                    disabled={saving}
                    onChange={(e) =>
                      setAdding({ ...adding, shared: e.target.checked })
                    }
                  />
                  I checked that {slack.name} and I are both in it
                </label>
              )}
              <div {...stylex.props(styles.buttons)}>
                <Button
                  primary
                  type="submit"
                  disabled={
                    saving ||
                    !adding.link.trim() ||
                    !adding.name.trim() ||
                    !adding.reason.trim()
                  }
                >
                  Add channel
                </Button>
                {channels.length > 0 && (
                  <Button
                    onClick={() => {
                      setAdding(null);
                      setProblem(null);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          ) : (
            <div>
              <Button onClick={() => setAdding(EMPTY)}>Add a channel</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
