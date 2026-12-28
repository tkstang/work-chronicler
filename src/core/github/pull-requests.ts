/** Finding pull requests on GitHub and turning them into records */

import type { Octokit } from '@octokit/rest';
import type { PullRequest } from '@wc-types/pr';

import { handleRateLimitError } from './errors';

/** The search API returns at most this many results per query */
const SEARCH_RESULT_CAP = 1000;
const PER_PAGE = 100;

export type SearchItem = Awaited<
  ReturnType<Octokit['search']['issuesAndPullRequests']>
>['data']['items'][number];

/** An inclusive date window; `to: null` is open-ended */
export interface SearchWindow {
  /** The date that has to be in it */
  by: 'created' | 'merged' | 'updated';
  from: string;
  to: string | null;
}

/**
 * Format date for display (YYYY-MM-DD)
 */
export function formatDate(date: Date): string {
  return date.toISOString().split('T')[0] ?? '';
}

/**
 * Map GitHub PR state to our state
 */
export function mapPRState(
  state: string,
  mergedAt: string | null,
): 'open' | 'closed' | 'merged' {
  if (mergedAt) return 'merged';
  if (state === 'open') return 'open';
  return 'closed';
}

/** The fields of a PR that both the list and the detail endpoint return */
type ListedPullRequest = Pick<
  Awaited<ReturnType<Octokit['pulls']['list']>>['data'][number],
  | 'title'
  | 'number'
  | 'state'
  | 'user'
  | 'created_at'
  | 'merged_at'
  | 'closed_at'
  | 'html_url'
> & { base: { repo: { name: string } }; labels: { name: string }[] };

/** The record of a PR, as it is stored in the work log */
export function toPullRequest(
  org: string,
  pr: ListedPullRequest,
  size: { additions: number; deletions: number; changed_files: number },
): PullRequest {
  return {
    title: pr.title,
    prNumber: pr.number,
    repository: pr.base.repo.name,
    org,
    author: pr.user?.login ?? 'unknown',
    state: mapPRState(pr.state, pr.merged_at),
    createdAt: pr.created_at,
    mergedAt: pr.merged_at,
    closedAt: pr.closed_at,
    url: pr.html_url,
    additions: size.additions,
    deletions: size.deletions,
    changedFiles: size.changed_files,
    jiraTickets: [],
    labels: pr.labels.map((l) => l.name),
  };
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() -
      new Date(`${from}T00:00:00Z`).getTime()) /
      86_400_000,
  );
}

function windowQualifier(window: SearchWindow): string {
  return window.to
    ? `${window.by}:${window.from}..${window.to}`
    : `${window.by}:>=${window.from}`;
}

/**
 * Find every PR that matches a query and has a date inside a window.
 *
 * A query matching more than the search API's 1000-result cap is split into
 * smaller windows until each fits; a single day that still does
 * not fit is reported as incomplete.
 */
export async function searchPullRequests(
  octokit: Octokit,
  baseQuery: string,
  window: SearchWindow,
  today: string,
  found: Map<string, SearchItem>,
  problems: string[],
): Promise<void> {
  const query = `${baseQuery} ${windowQualifier(window)}`;
  const search = async (page: number) => {
    try {
      const { data } = await octokit.search.issuesAndPullRequests({
        q: query,
        sort: 'created',
        order: 'asc',
        per_page: PER_PAGE,
        page,
      });
      return data;
    } catch (error) {
      handleRateLimitError(error);
    }
  };

  const first = await search(1);
  if (first.total_count > SEARCH_RESULT_CAP) {
    const end = window.to ?? today;
    const span = daysBetween(window.from, end);
    if (span >= 1) {
      const middle = addDays(window.from, Math.floor(span / 2));
      for (const half of [
        { ...window, to: middle },
        { ...window, from: addDays(middle, 1) },
      ]) {
        await searchPullRequests(
          octokit,
          baseQuery,
          half,
          today,
          found,
          problems,
        );
      }
      return;
    }
    const what =
      window.by === 'updated'
        ? 'reviewed PRs were updated'
        : `PRs were ${window.by}`;
    problems.push(
      `More than ${SEARCH_RESULT_CAP} ${what} on ${window.from}; only the first ${SEARCH_RESULT_CAP} were checked.`,
    );
  }

  let data = first;
  let seen = 0;
  for (let page = 1; ; page++) {
    if (page > 1) data = await search(page);
    // Once per org, however many pages or date windows report it
    const incomplete = 'GitHub search returned incomplete results.';
    if (data.incomplete_results && !problems.includes(incomplete)) {
      problems.push(incomplete);
    }
    for (const item of data.items) {
      found.set(item.html_url, item);
    }
    seen += data.items.length;
    const reachable = Math.min(data.total_count, SEARCH_RESULT_CAP);
    if (data.items.length < PER_PAGE || seen >= reachable) break;
  }
}

/**
 * Owner and repository of a search result, from its `repository_url`
 * (`https://api.github.com/repos/<owner>/<repo>`).
 */
export function parseRepository(
  item: SearchItem,
): { owner: string; repo: string } | null {
  const match = /\/repos\/([^/]+)\/([^/]+)$/.exec(item.repository_url);
  if (!match?.[1] || !match[2]) return null;
  return { owner: match[1], repo: match[2] };
}
