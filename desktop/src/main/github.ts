import { setTimeout } from 'node:timers/promises';

import {
  handleRateLimitError,
  isAccessError,
  isRateLimitError,
  RateLimitError,
} from '@core/github/errors';
import {
  formatDate,
  mapPRState,
  parseRepository,
  type SearchItem,
  searchPullRequests,
  toPullRequest,
} from '@core/github/pull-requests';
import { fetchPRReviews } from '@core/github/reviews';
import { Octokit } from '@octokit/rest';
import { getPRFilePath } from '@storage/paths';
import { readAllPRReviews, readAllPRs } from '@storage/reader';
import { writeMarkdownFile } from '@storage/writer';
import { splitReviewRecordsByReviewer } from '@wc-types/pr-review';

import type { ReadProgress } from '../shared/types';
import type { describeQuarter } from './period';
import { ProblemError } from './problem';

type Quarter = ReturnType<typeof describeQuarter>;

/** A repository somebody worked in, and what a search found there */
export interface FoundItem {
  kind: 'change' | 'review';
  owner: string;
  repo: string;
  item: SearchItem;
}

export interface FoundWork {
  items: FoundItem[];
  /** Why the search may have missed something */
  problems: string[];
}

/**
 * GitHub answers only so many searches a minute, and a full quarter can need
 * more. That is over before anyone has read a message about it, so wait. The
 * limit on everything else is by the hour, and is not waited for.
 */
const MAX_WAIT_MS = 90_000;
const MAX_WAITS = 5;

export function connect(token?: string, signal?: AbortSignal): Octokit {
  const octokit = new Octokit({
    auth: token,
    userAgent: 'work-chronicler',
    request: { signal },
  });
  octokit.hook.wrap('request', async (request, options) => {
    for (let waits = 0; ; waits++) {
      try {
        return await request(options);
      } catch (error) {
        const { response } = error as {
          response?: { headers: Record<string, string | undefined> };
        };
        const reset = response?.headers['x-ratelimit-reset'];
        const wait = Number(reset) * 1000 - Date.now() + 1000;
        if (
          !isRateLimitError(error) ||
          response?.headers['x-ratelimit-resource'] !== 'search' ||
          !(wait <= MAX_WAIT_MS) ||
          waits === MAX_WAITS
        )
          throw error;
        await setTimeout(Math.max(wait, 0), undefined, { signal });
      }
    }
  });
  return octokit;
}

/** What went wrong at GitHub, in words the person can act on */
export function explain(error: unknown, signal?: AbortSignal): ProblemError {
  if (error instanceof ProblemError) return error;
  if (signal?.aborted)
    return new ProblemError(
      'Stopped',
      'What was read so far is kept.',
      'cancelled',
    );
  const cause = { cause: error };
  if (error instanceof RateLimitError) {
    const at = error.resetsAt;
    return new ProblemError(
      'GitHub won’t answer more questions for now',
      `What was read so far is kept. Try again ${at ? `after ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : 'in a while'}.`,
      'failed',
      cause,
    );
  }
  const { status, response } = error as { status?: number; response?: unknown };
  if (status !== undefined && !response)
    return new ProblemError(
      'GitHub couldn’t be reached',
      'Check the connection, then try again. What was read so far is kept.',
      'failed',
      cause,
    );
  if (status === 401)
    return new ProblemError(
      'GitHub didn’t accept the token',
      'It may have expired, or part of it is missing. Make a new one and paste it here.',
      'token',
      cause,
    );
  return new ProblemError(
    'GitHub couldn’t be read',
    error instanceof Error ? error.message : String(error),
    'failed',
    cause,
  );
}

export const whoseToken = async (octokit: Octokit): Promise<string> =>
  (await octokit.users.getAuthenticated().catch(handleRateLimitError)).data
    .login;

/**
 * Everything one person changed or reviewed in a quarter, wherever the token
 * can see it. Search answers this in a few requests, where walking through
 * every repository of a large organization takes thousands.
 */
export async function findWork(
  octokit: Octokit,
  login: string,
  quarter: Quarter,
): Promise<FoundWork> {
  const problems: string[] = [];
  octokit.hook.after('request', ({ headers }) => {
    const problem =
      'An organization with single sign-on hides its work from this token until you allow it there, on the token’s page on GitHub.';
    if (
      String(headers['x-github-sso'] ?? '').startsWith('partial-results') &&
      !problems.includes(problem)
    )
      problems.push(problem);
  });
  const today = formatDate(new Date());
  const changes = new Map<string, SearchItem>();
  // The app counts a change on the day it was merged, or else created
  for (const [more, by] of [
    ['', 'created'],
    [` created:<${quarter.start}`, 'merged'],
  ] as const)
    await searchPullRequests(
      octokit,
      `is:pr author:${login}${more}`,
      { by, from: quarter.start, to: quarter.end },
      today,
      changes,
      problems,
    );
  const reviews = new Map<string, SearchItem>();
  // A review updates its pull request, so none in the quarter is older
  await searchPullRequests(
    octokit,
    `is:pr reviewed-by:${login} -author:${login}`,
    { by: 'updated', from: quarter.start, to: null },
    today,
    reviews,
    problems,
  );
  const items = (kind: FoundItem['kind'], found: Map<string, SearchItem>) =>
    [...found.values()].flatMap((item) => {
      const place = parseRepository(item);
      return place ? [{ kind, ...place, item }] : [];
    });
  return {
    items: [...items('change', changes), ...items('review', reviews)],
    problems,
  };
}

/** Reviews by somebody else in this log would pass for this person's */
export async function checkReviewer(
  workLog: string,
  login: string,
): Promise<void> {
  const { foreignReviewers } = splitReviewRecordsByReviewer(
    await readAllPRReviews(workLog),
    login,
  );
  if (foreignReviewers.length > 0)
    throw new ProblemError(
      'This log has somebody else’s reviews in it',
      `They are by ${foreignReviewers.join(', ')}, and this would add reviews by ${login}. Nothing was read.`,
    );
}

/**
 * Read what was found into a work log, one at a time. What is in it already
 * and can't have changed is left alone, so going on after a stop is quick.
 *
 * @returns How many changes and reviews could not be read
 */
export async function readWork({
  octokit,
  login,
  quarter,
  items,
  workLog,
  signal,
  progress,
}: {
  octokit: Octokit;
  login: string;
  quarter: Quarter;
  items: FoundItem[];
  workLog: string;
  signal: AbortSignal;
  progress: (now: ReadProgress) => void;
}): Promise<number> {
  const nameOf = (owner: string, repo: string, number: number) =>
    `${owner}/${repo}#${number}`.toLowerCase();
  const stored = new Map(
    (await readAllPRs(workLog)).map((file) => [
      nameOf(
        file.frontmatter.org,
        file.frontmatter.repository,
        file.frontmatter.prNumber,
      ),
      file,
    ]),
  );
  const range = {
    since: new Date(`${quarter.start}T00:00:00.000Z`),
    // A record says up to when it's complete, and that can't be tomorrow
    until: new Date(
      Math.min(Date.now(), new Date(`${quarter.end}T23:59:59.999Z`).getTime()),
    ),
  };
  const repos = new Map<string, number>();
  const now: ReadProgress = {
    done: 0,
    total: items.length,
    changes: 0,
    reviews: 0,
    repos: [],
  };
  const count = (kind: FoundItem['kind'], where: string) => {
    if (kind === 'change') now.changes += 1;
    else now.reviews += 1;
    repos.set(where, (repos.get(where) ?? 0) + 1);
    now.repos = [...repos].sort(([, a], [, b]) => b - a);
  };
  let missed = 0;
  progress(now);
  for (const { kind, owner, repo, item } of items) {
    signal.throwIfAborted();
    const where = `${owner}/${repo}`;
    try {
      if (kind === 'review') {
        const outcome = await fetchPRReviews({
          octokit,
          item,
          owner,
          repo,
          username: login,
          range,
          outputDir: workLog,
          useCache: true,
        });
        if (outcome.kind !== 'empty') count(kind, where);
      } else {
        const have = stored.get(nameOf(owner, repo, item.number));
        const state = mapPRState(
          item.state,
          item.pull_request?.merged_at ?? null,
        );
        if (
          !have ||
          state === 'open' ||
          state !== have.frontmatter.state ||
          item.title !== have.frontmatter.title
        ) {
          const { data } = await octokit.pulls
            .get({ owner, repo, pull_number: item.number })
            .catch(handleRateLimitError);
          writeMarkdownFile(
            have?.filePath ??
              getPRFilePath(
                workLog,
                owner,
                data.base.repo.name,
                new Date(data.created_at),
                data.number,
              ),
            {
              ...toPullRequest(owner, data, data),
              // Found by the command line's `link`, and still true
              jiraTickets: have?.frontmatter.jiraTickets ?? [],
            },
            data.body ?? '',
          );
        }
        count(kind, where);
      }
    } catch (error) {
      const { status, response } = error as {
        status?: number;
        response?: unknown;
      };
      // These would go wrong for everything that is left as well
      if (
        signal.aborted ||
        error instanceof RateLimitError ||
        status === 401 ||
        (status !== undefined && !response)
      )
        throw error;
      missed += 1;
      if (!isAccessError(error)) console.error(error);
    }
    now.done += 1;
    progress({ ...now });
  }
  return missed;
}
