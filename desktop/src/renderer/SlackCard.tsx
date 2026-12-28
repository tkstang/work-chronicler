import * as stylex from '@stylexjs/stylex';
import { useEffect, useState } from 'react';

import type { FoundChannel } from '../shared/types';
import { Card, type CardProps, styles } from './Card';
import { Button, Check, Input, Link } from './ui';
import { count } from './words';

const list = new Intl.ListFormat('en-US');
const names = (channels: { name: string }[]) =>
  list.format(channels.map(({ name }) => `#${name}`));

/** Choose the channels Slack is read from. The person's own Codex reads it. */
export function SlackCard({
  start,
  personId,
  quarter,
  when,
  work,
  setWork,
  problem,
  progress,
  setProblem,
  setStart,
  setPlan,
}: CardProps) {
  const { codex, channels } = start.slack;
  const [found, setFound] = useState<FoundChannel[] | null>(null);
  /** Why each ticked channel belongs in a review */
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [on, setOn] = useState(true);
  const [unreadable, setUnreadable] = useState(0);
  const open = channels.filter((channel) => !channel.private);
  const hidden = channels.filter((channel) => channel.private);
  const possible = start.name !== null && !start.report && codex;
  const busy = work !== 'idle';
  const ready = possible && open.length > 0 && on && !found;
  useEffect(() => setPlan({ ready, add: [] }), [ready, setPlan]);
  useEffect(() => setFound(null), [quarter]);

  const look = async () => {
    setWork('looking');
    setProblem(null);
    setFound(null);
    const reply = await window.chronicler.findChannels(quarter, personId);
    setWork('idle');
    if (!reply.ok) {
      if (reply.problem.kind !== 'cancelled') setProblem(reply.problem);
      return;
    }
    setFound(reply.value.channels);
    setUnreadable(reply.value.unreadable);
    setReasons({});
  };
  const add = async () => {
    setWork('busy');
    const reply = await window.chronicler.addFoundChannels(
      Object.entries(reasons).map(([id, reason]) => ({ id, reason })),
      personId,
    );
    setWork('idle');
    setProblem(reply.ok ? null : reply.problem);
    if (!reply.ok) return;
    setFound(null);
    setStart(reply.value);
  };

  if (!possible)
    return (
      <Card name="Slack" problem={null}>
        <p {...stylex.props(styles.dim)}>
          {start.name === null
            ? 'You can add it once GitHub has started your log.'
            : start.report
              ? 'Not read for somebody else yet. The import skill can, for channels you’re both in.'
              : 'The app reads Slack through Codex, and Codex isn’t on this Mac.'}
        </p>
      </Card>
    );
  const fresh = found?.filter((channel) => !channel.known) ?? [];
  const ticked = Object.keys(reasons);
  return (
    <Card name="Slack" problem={problem}>
      <p>
        Your Codex reads it for you, on the account it’s signed in to. Only what
        you wrote yourself, in public channels you choose. It passes through
        OpenAI on its way to this Mac.
      </p>
      {open.length > 0 && (
        <label {...stylex.props(styles.tick)}>
          <Check
            checked={on}
            disabled={busy}
            onChange={(e) => setOn(e.target.checked)}
          />
          <span>Read {names(open)}</span>
        </label>
      )}
      {hidden.length > 0 && (
        <p {...stylex.props(styles.small)}>
          Private channels aren’t read here: {names(hidden)}.
        </p>
      )}
      {found && (
        <div {...stylex.props(styles.list)}>
          <p>
            {fresh.length > 0
              ? `You${open.length > 0 ? ' also' : ''} wrote in these public channels in ${when}. Tick the ones that belong in a review, and say why in a line:`
              : `No ${open.length > 0 ? 'other ' : ''}public channels were found for ${when}.`}
          </p>
          {unreadable > 0 && (
            <p {...stylex.props(styles.warn)}>
              {count(unreadable, 'result')} couldn’t be read, so a channel may
              be missing.
            </p>
          )}
          {fresh.map(({ id, name, messages }) => (
            <div key={id} {...stylex.props(styles.list)}>
              <label {...stylex.props(styles.tick)}>
                <Check
                  checked={id in reasons}
                  disabled={busy}
                  onChange={(e) =>
                    setReasons(({ [id]: _gone, ...others }) =>
                      e.target.checked
                        ? { ...others, [id]: `My work in ${when}` }
                        : others,
                    )
                  }
                />
                <span>
                  #{name}{' '}
                  <span {...stylex.props(styles.small)}>
                    {count(messages, 'message')}
                  </span>
                </span>
              </label>
              {id in reasons && (
                <Input
                  wide
                  aria-label={`Why #${name} belongs in a review`}
                  maxLength={200}
                  value={reasons[id]}
                  disabled={busy}
                  onChange={(e) =>
                    setReasons((now) => ({ ...now, [id]: e.target.value }))
                  }
                />
              )}
            </div>
          ))}
          <div {...stylex.props(styles.row)}>
            {fresh.length > 0 && (
              <Button
                disabled={
                  busy ||
                  ticked.length === 0 ||
                  Object.values(reasons).some((reason) => !reason.trim())
                }
                onClick={add}
              >
                Add{' '}
                {ticked.length > 0
                  ? count(ticked.length, 'channel')
                  : 'channels'}
              </Button>
            )}
            <Link onClick={() => setFound(null)}>
              {fresh.length > 0 ? 'Cancel' : 'Close'}
            </Link>
          </div>
        </div>
      )}
      {work === 'looking' && progress && (
        <p role="status" {...stylex.props(styles.dim)}>
          Looking at day {progress.done} of {progress.total}…
        </p>
      )}
      {!busy && !found && (
        <>
          <div>
            <Button onClick={look}>Find my channels</Button>
          </div>
          <p {...stylex.props(styles.small)}>
            It goes through your own public messages from {when} and keeps only
            the channel names. Direct messages are never read. You can also add
            a channel by its link, in Settings.
          </p>
        </>
      )}
    </Card>
  );
}
