import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useState } from 'react';

import type { JiraProject } from '../shared/types';
import { Card, type CardProps, styles } from './Card';
import { JiraForm, missesJira } from './Jira';
import { Check, Link } from './ui';
import { count } from './words';

const list = new Intl.ListFormat('en-US');

/** Connect Jira, and tick the projects the person has tickets in */
export function JiraCard({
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
  const { sites, projects } = start.jira;
  const [found, setFound] = useState<JiraProject[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [replacing, setReplacing] = useState(false);
  const [looking, setLooking] = useState(false);
  // Jira's tickets go in a log that is there
  const possible = start.name !== null && !missesJira(start);
  const connected = sites.length > 0;
  const first = projects.length === 0;
  const fresh = found?.filter((project) => !project.known) ?? [];
  const add = ticked.filter((id) => fresh.some((project) => project.id === id));
  const asking = !connected || replacing || problem?.kind === 'token';
  const busy = work !== 'idle';

  const look = useCallback(async () => {
    setWork('looking');
    setLooking(true);
    setProblem(null);
    setFound(null);
    const reply = await window.chronicler.lookInJira(quarter, personId);
    setWork('idle');
    setLooking(false);
    if (!reply.ok) {
      if (reply.problem.kind !== 'cancelled') setProblem(reply.problem);
      return;
    }
    setFound(reply.value.projects);
    setNotes(reply.value.problems);
    // Somebody who starts wants their tickets. Later on, a project is new.
    setTicked(first ? reply.value.projects.map((project) => project.id) : []);
  }, [quarter, personId, first, setWork, setProblem]);

  // Only one source can be asked at a time, and GitHub's card does the same
  // while it has no places
  const github = start.github.connected && start.github.places.length === 0;
  const alone = possible && connected && first && !github;
  useEffect(() => {
    setFound(null);
    if (alone) void look();
  }, [alone, look]);

  const ready = possible && !asking && (!first || add.length > 0);
  // A site's name can have a space in it
  const adding = add.join('\n');
  useEffect(
    () => setPlan({ ready, add: adding ? adding.split('\n') : [] }),
    [ready, adding, setPlan],
  );

  if (!possible)
    return (
      <Card name="Jira" problem={null}>
        <p {...stylex.props(styles.dim)}>
          {start.report
            ? `Your manager profile doesn’t say which Jira projects ${start.name}’s tickets are in. Add them to its settings to read them here.`
            : 'Comes after GitHub. Once your log is there, choose “Get more work” to add your tickets.'}
        </p>
      </Card>
    );
  return (
    <Card name="Jira" problem={asking ? null : problem}>
      {asking ? (
        <>
          {problem && (
            <p role="alert" {...stylex.props(styles.warn)}>
              <strong>{problem.title}.</strong> {problem.detail}
            </p>
          )}
          <JiraForm
            start={start}
            personId={personId}
            checking={work === 'busy'}
            disabled={work !== 'idle'}
            setChecking={(on) => setWork(on ? 'busy' : 'idle')}
            connected={(now) => {
              setReplacing(false);
              setProblem(null);
              setStart(now);
              // Another token may see other projects
              if (alone) void look();
            }}
          />
        </>
      ) : (
        <>
          <p>
            Connected to {list.format(sites)}.
            {!first && ` Reads ${list.format(projects)}.`}
          </p>
          {start.report && (
            <p {...stylex.props(styles.small)}>
              Tickets assigned to {start.name}, from the projects in your
              manager profile.
            </p>
          )}
          {looking && (
            <p role="status" {...stylex.props(styles.dim)}>
              Looking for your tickets…
            </p>
          )}
          {found && (
            <div {...stylex.props(styles.list)}>
              <p>
                {fresh.length > 0
                  ? `You have tickets here in ${when}. Tick what belongs in your log:`
                  : `No ${first ? '' : 'other '}projects with your tickets were found for ${when}.`}
              </p>
              {found.map(({ id, label, name, tickets, known }) => (
                <label key={id} {...stylex.props(styles.tick)}>
                  <Check
                    checked={known || ticked.includes(id)}
                    disabled={busy || known}
                    onChange={(e) =>
                      setTicked((now) =>
                        e.target.checked
                          ? [...now, id]
                          : now.filter((other) => other !== id),
                      )
                    }
                  />
                  <span>
                    {label}{' '}
                    <span {...stylex.props(styles.small)}>
                      {name}, {count(tickets, 'ticket')}
                      {known && ', always read'}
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
                  {first ? 'Look for your tickets' : 'Look in other projects'}
                </Link>
              )}
              <Link onClick={() => setReplacing(true)}>
                Use another Jira token
              </Link>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
