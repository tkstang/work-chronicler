import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import type { Place } from '../shared/types';
import { Card, type CardProps, styles } from './Card';
import { TokenForm } from './Token';
import { Check, Link } from './ui';
import { count } from './words';

const list = new Intl.ListFormat('en-US');

/** Connect GitHub, and tick the places the person worked in */
export function GitHubCard({
  start,
  personId,
  quarter,
  when,
  work,
  setWork,
  problem,
  setProblem,
  setStart,
  setPlan,
}: CardProps) {
  const { login, connected, places } = start.github;
  const [found, setFound] = useState<Place[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [replacing, setReplacing] = useState(false);
  const [looking, setLooking] = useState(false);
  const first = places.length === 0;
  const fresh = found?.filter((place) => !place.known) ?? [];
  const add = ticked.filter((id) => fresh.some((place) => place.id === id));
  const asking = !connected || replacing || problem?.kind === 'token';
  const busy = work !== 'idle';

  const look = useCallback(async () => {
    setWork('looking');
    setLooking(true);
    setProblem(null);
    setFound(null);
    const reply = await window.chronicler.look(quarter, personId);
    setWork('idle');
    setLooking(false);
    if (!reply.ok) {
      if (reply.problem.kind !== 'cancelled') setProblem(reply.problem);
      return;
    }
    setFound(reply.value.places);
    setNotes(reply.value.problems);
    // Somebody who starts wants their work. Later on, a new place is new.
    setTicked(first ? reply.value.places.map((place) => place.id) : []);
  }, [quarter, personId, first, setWork, setProblem]);

  // Without any place yet, what there is to tick depends on the quarter
  useEffect(() => {
    setFound(null);
    if (connected && first) void look();
  }, [connected, first, look]);

  const ready = !asking && (!first || add.length > 0);
  const adding = add.join(' ');
  useEffect(
    () => setPlan({ ready, add: adding ? adding.split(' ') : [] }),
    [ready, adding, setPlan],
  );

  return (
    <Card name="GitHub" problem={asking ? null : problem}>
      {asking ? (
        <>
          {problem && (
            <p role="alert" {...stylex.props(styles.warn)}>
              <strong>{problem.title}.</strong> {problem.detail}
            </p>
          )}
          <TokenForm
            personId={personId}
            checking={work === 'busy'}
            disabled={work !== 'idle'}
            setChecking={(on) => setWork(on ? 'busy' : 'idle')}
            connected={(now) => {
              setReplacing(false);
              setProblem(null);
              setStart(now);
              // Another token may see other places
              if (connected && first) void look();
            }}
          />
        </>
      ) : (
        <>
          <p>
            Connected{login && `, for ${login}’s work`}.
            {!first && ` Reads from ${list.format(places)}.`}
          </p>
          {start.report && (
            <p {...stylex.props(styles.small)}>
              Changes only, from where the profile’s settings say. Reviews
              aren’t read for somebody else’s log.
            </p>
          )}
          {looking && (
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
                <label key={place.id} {...stylex.props(styles.tick)}>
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
                          count(place.repos, 'repository', 'repositories'),
                        place.changes > 0 && count(place.changes, 'change'),
                        // Only reading them shows whose quarter they were in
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
              {!start.report && (!found || fresh.length === 0) && (
                <Link onClick={look}>
                  {first ? 'Look again' : 'Look for work in other places'}
                </Link>
              )}
              <Link onClick={() => setReplacing(true)}>Use another token</Link>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
