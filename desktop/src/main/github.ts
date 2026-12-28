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
import { getPRFilePath, getPRReviewFilePath } from '@storage/paths';
import { readAllPRReviews, readAllPRs, readPRReview } from '@storage/reader';
import { writeMarkdownFile } from '@storage/writer';
import type { PullRequest } from '@wc-types/pr';
import { getReviewActivityDates } from '@wc-types/pr-review';

import type { ReadProgress } from '../shared/types';
import { type describeQuarter, quarterOf } from './period';
import { ProblemError } from './problem';

type Quarter = ReturnType<typeof describeQuarter>;

/** One pull request a search found */
export interface FoundItem {
  kind: 'change' | 'review';
  owner: string;
  repo: string;
  /** What the log calls the repository: the name it had when it was first read */
  storedAs: { owner: string; repo: string };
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
  wanted: { reviews: boolean },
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
  if (wanted.reviews)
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
      return place ? [{ kind, ...place, storedAs: place, item }] : [];
    });
  return {
    items: [...items('change', changes), ...items('review', reviews)],
    problems,
  };
}

type Logged = Awaited<ReturnType<typeof readLogged>>;

/** What a log has from GitHub, before anything is added to it */
export async function readLogged(workLog: string) {
  return {
    // One that can't be opened could be somebody else's
    changes: await readAllPRs(workLog, { strict: true }),
    reviews: await readAllPRReviews(workLog, { strict: true }),
  };
}

const nameOf = (owner: string, repo: string) =>
  `${owner}/${repo}`.toLowerCase();

/**
 * Call each repository what the log calls it. A search only knows today's
 * name, and under that one, work the person left out would come back as new.
 * GitHub still answers to an earlier name, and says what it is now.
 */
export async function asStored(
  octokit: Octokit,
  items: FoundItem[],
  { changes, reviews }: Logged,
): Promise<FoundItem[]> {
  const logged = new Map<
    string,
    { owner: string; repo: string; numbers: Set<number> }
  >();
  for (const { org, repository, prNumber } of [
    ...changes.map((file) => file.frontmatter),
    ...reviews.map((file) => file.frontmatter.pr),
  ]) {
    const name = nameOf(org, repository);
    const known = logged.get(name) ?? {
      owner: org,
      repo: repository,
      numbers: new Set(),
    };
    logged.set(name, known);
    known.numbers.add(prNumber);
  }
  const has = ({ owner, repo }: FoundItem['storedAs'], number: number) =>
    logged.get(nameOf(owner, repo))?.numbers.has(number) ?? false;
  const today = new Set(items.map(({ owner, repo }) => nameOf(owner, repo)));
  /** Numbers of what the log doesn't have under today's name */
  const unknown = new Set(
    items
      .filter((found) => !has(found, found.item.number))
      .map(({ item }) => item.number),
  );
  /** What the log calls a repository, by today's name */
  const earlier = new Map<string, FoundItem['storedAs'][]>();
  for (const [name, { owner, repo, numbers }] of logged) {
    if (today.has(name)) continue;
    // Only one that has a record in common could bring it back
    if (![...numbers].some((number) => unknown.has(number))) continue;
    try {
      const { data } = await octokit.repos
        .get({ owner, repo })
        .catch(handleRateLimitError);
      const now = data.full_name.toLowerCase();
      earlier.set(now, [...(earlier.get(now) ?? []), { owner, repo }]);
    } catch (error) {
      // Gone, or out of this token's reach, so none of these is it
      if (!isAccessError(error) || (error as { status: number }).status === 401)
        throw error;
    }
  }
  return items.map((found) => {
    const { number } = found.item;
    const own = logged.get(nameOf(found.owner, found.repo));
    const before = earlier.get(nameOf(found.owner, found.repo)) ?? [];
    // The log can have both names, when it was read again after the renaming
    const place = own?.numbers.has(number)
      ? own
      : (before.find((name) => has(name, number)) ?? own ?? before[0]);
    return place
      ? { ...found, storedAs: { owner: place.owner, repo: place.repo } }
      : found;
  });
}

/** Somebody else's work in this log would pass for this person's */
export function checkOwner({ changes, reviews }: Logged, login: string): void {
  const others = new Set(
    [
      ...changes.map((file) => file.frontmatter.author),
      ...reviews.map((file) => file.frontmatter.reviewer),
    ].filter(
      (name) =>
        name !== 'unknown' && name.toLowerCase() !== login.toLowerCase(),
    ),
  );
  if (others.size > 0)
    throw new ProblemError(
      'This log has somebody else’s work in it',
      `It’s by ${[...others].join(', ')}, and this would add work by ${login}. Nothing was read. Two people need two profiles.`,
    );
}

/**
 * Whether something belongs in a quarter: a change by the day it was merged.
 * When a review was given, only reading it tells. It can't be older than what
 * was reviewed.
 */
export const isIn = (
  quarter: { id: string },
  { kind, item }: FoundItem,
): boolean =>
  kind === 'review'
    ? quarterOf(item.created_at) <= quarter.id
    : quarterOf(item.pull_request?.merged_at ?? item.created_at) === quarter.id;

/** Whether a change can be told from the one in the log without asking */
function isCurrent(item: SearchItem, have: Logged['changes'][number]): boolean {
  const plain = (text: string | null | undefined) =>
    (text ?? '').replace(/\r\n?/g, '\n');
  const labels = item.labels.map((l) => (typeof l === 'string' ? l : l.name));
  const state = mapPRState(item.state, item.pull_request?.merged_at ?? null);
  return (
    state !== 'open' &&
    state === have.frontmatter.state &&
    item.title === have.frontmatter.title &&
    plain(item.body) === plain(have.body) &&
    labels.sort().join('\n') === [...have.frontmatter.labels].sort().join('\n')
  );
}

/** Keep what the command line's `link` and `analyze` found out, while it holds */
function withAnalysis(pr: PullRequest, before?: PullRequest): PullRequest {
  if (!before) return pr;
  const { impact, jiraTickets, ...rest } = before;
  const decides = ({
    title,
    labels,
    additions,
    deletions,
    changedFiles,
  }: Omit<PullRequest, 'impact' | 'jiraTickets'>) =>
    JSON.stringify([title, labels, additions, deletions, changedFiles]);
  return {
    ...pr,
    jiraTickets,
    ...(impact && decides(pr) === decides(rest) && { impact }),
  };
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
  items: found,
  logged,
  workLog,
  signal,
  progress,
}: {
  octokit: Octokit;
  login: string;
  quarter: Quarter;
  items: FoundItem[];
  logged: Logged;
  workLog: string;
  signal: AbortSignal;
  progress: (now: Omit<ReadProgress, 'source'>) => void;
}): Promise<number> {
  const numbered = (owner: string, repo: string, number: number) =>
    `${nameOf(owner, repo)}#${number}`;
  const stored = new Map(
    logged.changes.map((file) => {
      const { org, repository, prNumber } = file.frontmatter;
      return [numbered(org, repository, prNumber), file];
    }),
  );
  const named = ({ storedAs, item }: FoundItem) =>
    stored.get(numbered(storedAs.owner, storedAs.repo, item.number));
  // To the minute: a log may have no seconds
  const minute = (date: string) => date.slice(0, 'yyyy-mm-ddThh:mm'.length);
  const inLog = (one: FoundItem) => {
    const file = named(one);
    return file &&
      minute(file.frontmatter.createdAt) === minute(one.item.created_at)
      ? file
      : undefined;
  };
  // One that was merged in a later quarter belongs there. In the log it has
  // to move there too.
  const items = found.filter((one) => isIn(quarter, one) || inLog(one));
  const range = {
    since: new Date(`${quarter.start}T00:00:00.000Z`),
    // A record says up to when it's complete, and that can't be tomorrow
    until: new Date(
      Math.min(Date.now(), new Date(`${quarter.end}T23:59:59.999Z`).getTime()),
    ),
  };
  const places = new Map<string, number>();
  const now: Omit<ReadProgress, 'source'> = {
    done: 0,
    total: items.length,
    counts: {},
    places: [],
  };
  const count = (kind: FoundItem['kind'], where: string) => {
    now.counts = { ...now.counts, [kind]: (now.counts[kind] ?? 0) + 1 };
    places.set(where, (places.get(where) ?? 0) + 1);
    now.places = [...places].sort(([, a], [, b]) => b - a);
  };
  let missed = 0;
  progress(now);
  for (const one of items) {
    signal.throwIfAborted();
    const { kind, owner, repo, storedAs, item } = one;
    const where = `${storedAs.owner}/${storedAs.repo}`;
    try {
      if (kind === 'review') {
        await fetchPRReviews({
          octokit,
          item,
          owner,
          repo,
          username: login,
          range,
          outputDir: workLog,
          storedAs,
          useCache: true,
        });
        // The search only knows that there is a review, not when it was
        const record = await readPRReview(
          getPRReviewFilePath(
            workLog,
            storedAs.owner,
            storedAs.repo,
            item.number,
          ),
        );
        const dates = record ? getReviewActivityDates(record.frontmatter) : [];
        if (
          dates.some(
            (date) => quarterOf(new Date(date).toISOString()) === quarter.id,
          )
        )
          count(kind, where);
      } else {
        const have = inLog(one);
        // A new repository can have the name of one that was renamed. Its
        // change must not replace the one the log has.
        const taken = !have && named(one) !== undefined;
        if (taken) missed += 1;
        else if (!have || !isCurrent(item, have)) {
          const { data } = await octokit.pulls
            .get({ owner, repo, pull_number: item.number })
            .catch(handleRateLimitError);
          writeMarkdownFile(
            have?.filePath ??
              getPRFilePath(
                workLog,
                storedAs.owner,
                storedAs.repo,
                new Date(data.created_at),
                data.number,
              ),
            withAnalysis(
              {
                ...toPullRequest(storedAs.owner, data, data),
                repository: storedAs.repo,
              },
              have?.frontmatter,
            ),
            data.body ?? '',
          );
        }
        if (!taken && isIn(quarter, one)) count(kind, where);
      }
    } catch (error) {
      const { status, response, code } = error as {
        status?: number;
        response?: unknown;
        code?: string;
      };
      if (status === undefined && code && !signal.aborted)
        throw new ProblemError(
          'Your log couldn’t be written to',
          `${(error as Error).message}. What was read before that is kept.`,
          'failed',
          { cause: error },
        );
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
