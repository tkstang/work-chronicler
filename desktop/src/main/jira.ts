import { setTimeout } from 'node:timers/promises';

import { ConfigUpdateError } from '@config/config-file';
import { RateLimitError } from '@core/github/errors';
import {
  type JiraAccess,
  JiraApiError,
  jiraFetch,
  type JiraIssue,
  JiraPagingError,
  JiraRateLimitError,
  type JiraSearchResponse,
  parseRetryAfter,
  searchIssues,
} from '@core/jira/api';
import type { JiraTicketFile } from '@wc-types/ticket';

import { type describeQuarter, quarterOf } from './period';
import { ProblemError } from './problem';

type Quarter = ReturnType<typeof describeQuarter>;
/** One question to one site, as one account */
export type Ask = <T>(path: string, options?: RequestInit) => Promise<T>;

/** Jira says how long to wait, and mostly it's seconds. A long wait is said. */
const MAX_WAIT_MS = 90_000;
const MAX_WAITS = 5;

export const connect =
  (access: JiraAccess, signal?: AbortSignal): Ask =>
  async (path, options) => {
    for (let waits = 0; ; waits++) {
      try {
        return await jiraFetch(access, path, {
          ...options,
          signal,
          // The token is for this address and no other
          redirect: 'manual',
        });
      } catch (error) {
        const until =
          error instanceof JiraRateLimitError ||
          (error instanceof JiraApiError && error.status === 503)
            ? parseRetryAfter(error.retryAfter)
            : null;
        const wait = until ? until.getTime() - Date.now() : Infinity;
        if (wait > MAX_WAIT_MS || waits === MAX_WAITS) throw error;
        await setTimeout(Math.max(wait, 0), undefined, { signal });
      }
    }
  };

/**
 * What went wrong at Jira, in words the person can act on. Never what the
 * site answered: that could be anything, even what it was sent.
 */
export function explain(
  error: unknown,
  signal?: AbortSignal,
  who = 'Jira',
): ProblemError {
  if (error instanceof ProblemError) return error;
  if (signal?.aborted)
    return new ProblemError(
      'Stopped',
      'What was read so far is kept.',
      'cancelled',
    );
  const say = (title: string, detail: string, kind?: 'token') =>
    new ProblemError(title, detail, kind, { cause: error });
  if (error instanceof ConfigUpdateError)
    return say('Your settings couldn’t be changed', error.message);
  if (error instanceof RateLimitError) {
    const at = error.resetsAt;
    return say(
      `${who} won’t answer more questions for now`,
      `What was read so far is kept. Try again ${at ? `after ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : 'in a while'}.`,
    );
  }
  if (error instanceof JiraPagingError)
    return say(
      `${who} didn’t give the rest of the tickets`,
      'What was read so far is kept. Try again in a while.',
    );
  const status = error instanceof JiraApiError ? error.status : null;
  if (status === 401)
    return say(
      `${who} didn’t accept the token`,
      'It may have expired, or belong to another email address. A token with scopes doesn’t work here. Make a new one and paste it.',
      'token',
    );
  if (status === 403)
    return say(
      `${who} didn’t let that account in`,
      'Check that you can open Jira there in a browser.',
    );
  if (
    error instanceof SyntaxError ||
    status === 404 ||
    (status !== null && status < 400)
  )
    return say(
      `${who} didn’t answer the way Jira does`,
      'Open Jira in a browser and copy the address from there.',
    );
  if (status !== null)
    return say(
      `${who} had a problem`,
      `It answered with error ${status}. What was read so far is kept. Try again in a while.`,
    );
  // How `fetch` says that nobody answered
  if (error instanceof TypeError && error.cause)
    return say(
      `${who} couldn’t be reached`,
      'Check the address and the connection, then try again. What was read so far is kept.',
    );
  return say(
    `${who} couldn’t be read`,
    error instanceof Error ? error.message : String(error),
  );
}

/**
 * Make sure that the site takes the token. Only this question tells: a search
 * with a token that has expired is answered as for a stranger, with nothing.
 */
export async function checkToken(ask: Ask): Promise<void> {
  const me = await ask<{ accountId?: string } | null>('/rest/api/3/myself');
  if (!me?.accountId) throw new SyntaxError('no account in the answer');
}

/** @param problems - Gets a line when Jira says it left something out */
export const search = (
  ask: Ask,
  jql: string,
  fields: string[],
  problems: string[],
) =>
  searchIssues(
    async (path, options) => {
      const page = await ask<JiraSearchResponse>(path, options);
      const line = 'Jira cut a search short, so tickets may be missing.';
      if (page.warnings?.length && !problems.includes(line))
        problems.push(line);
      return page;
    },
    jql,
    fields,
  );

const addDays = (day: string, days: number) =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/**
 * Tickets that were created or resolved around a quarter. A day here starts
 * when it does in the time zone of the person's Jira profile, so this asks for
 * a day more on both sides, and {@link isIn} decides.
 */
export function aroundQuarter({ start, end }: Quarter): string {
  const within = (field: string) =>
    `(${field} >= "${addDays(start, -1)}" AND ${field} < "${addDays(end, 2)}")`;
  return `(${within('created')} OR ${within('resolved')})`;
}

/** The app shows a ticket on the day it was resolved, or else created */
export const isIn = (
  quarter: { id: string },
  resolved: string | null,
  created: string,
): boolean =>
  quarterOf(new Date(resolved ?? created).toISOString()) === quarter.id;

/** As many as Jira takes in one question, whatever else is asked */
const MAX_ISSUES = 100;
export const inParts = <T>(all: T[]): T[][] =>
  Array.from({ length: Math.ceil(all.length / MAX_ISSUES) }, (_, i) =>
    all.slice(i * MAX_ISSUES, (i + 1) * MAX_ISSUES),
  );

/**
 * Find out which issue each stored ticket is, by Jira's own ID. A ticket gets
 * another key when it's moved to another project, and under that one, work the
 * person left out would come back as new. Jira still answers to the old key.
 *
 * `fetch` doesn't ask, so the log can have one ticket under two keys, and
 * {@link whichOf} tells which one to update.
 */
export async function recognize(
  ask: Ask,
  stored: JiraTicketFile[],
  who: string,
): Promise<Map<string, JiraTicketFile[]>> {
  const byId = new Map<string, JiraTicketFile[]>();
  const found = ({ id, fields }: JiraIssue, file: JiraTicketFile) => {
    // Another site can have the same key. Not from the same moment, though.
    const made = new Date(file.frontmatter.createdAt).getTime();
    if (new Date(fields.created).getTime() !== made) return;
    byId.set(id, [...(byId.get(id) ?? []), file]);
  };
  const old: [key: string, file: JiraTicketFile][] = [];
  for (const part of inParts(stored)) {
    const waiting = new Map(
      part.map((file) => [file.frontmatter.key.toUpperCase(), file]),
    );
    const { issues, issueErrors = [] } = await ask<{
      issues: JiraIssue[];
      issueErrors?: unknown[];
    }>('/rest/api/3/issue/bulkfetch', {
      method: 'POST',
      body: JSON.stringify({
        issueIdsOrKeys: [...waiting.keys()],
        fields: ['created'],
      }),
    });
    if (issueErrors.length > 0)
      throw new ProblemError(
        `${who} couldn’t say which tickets you have already`,
        'Try again in a while. Nothing from there was added, because something you left out could come back.',
      );
    for (const issue of issues) {
      const key = issue.key.toUpperCase();
      const file = waiting.get(key);
      if (file) found(issue, file);
      waiting.delete(key);
    }
    old.push(...waiting);
  }
  // The answer has today's keys only, so ask which ticket an old one is
  for (const [key, file] of old) {
    try {
      found(
        await ask<JiraIssue>(
          `/rest/api/3/issue/${encodeURIComponent(key)}?fields=created`,
        ),
        file,
      );
    } catch (error) {
      // Deleted, or out of this account's reach, so none of these is it
      if (!(error instanceof JiraApiError && error.status === 404)) throw error;
    }
  }
  return byId;
}

/**
 * The one of a ticket's files to update: the one in the quarter it belongs to
 * now, with what was decided about it there, or else the one in the quarter
 * that is read. Another one would move in beside it.
 */
export function whichOf(
  files: JiraTicketFile[] = [],
  { fields }: JiraIssue,
  quarter: { id: string },
): JiraTicketFile | undefined {
  const within = (id: string) =>
    files.find(({ frontmatter: ticket }) =>
      isIn({ id }, ticket.resolvedAt, ticket.createdAt),
    );
  const day = new Date(fields.resolutiondate ?? fields.created);
  return within(quarterOf(day.toISOString())) ?? within(quarter.id) ?? files[0];
}
