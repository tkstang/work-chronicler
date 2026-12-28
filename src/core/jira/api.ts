/** Asking JIRA's REST API, and what a refusal means */

import { RateLimitError } from '@core/github/errors';

/** Where to ask, and as whom */
export interface JiraAccess {
  baseUrl: string;
  email: string;
  token: string;
}

/** JIRA issue from API response */
export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    project?: { key: string; name: string };
    issuetype?: { name: string };
    status?: { name: string };
    created: string;
    resolutiondate: string | null;
    customfield_10016?: number; // Story points
    description?: string | { content: unknown[] };
  };
}

/** JIRA search API response */
export interface JiraSearchResponse {
  issues: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
  /** Why some results may be missing, when Jira cut the search short */
  warnings?: unknown[];
}

/**
 * A failed JIRA API response, keeping the HTTP status and `Retry-After` header
 */
export class JiraApiError extends Error {
  override name = 'JiraApiError';

  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: string | null,
  ) {
    super(message);
  }
}

/** When a `Retry-After` value (seconds or an HTTP date) allows a retry */
export function parseRetryAfter(retryAfter: string | null): Date | null {
  const trimmed = retryAfter?.trim();
  if (!trimmed) return null;
  const date = /^\d+$/.test(trimmed)
    ? new Date(Date.now() + Number.parseInt(trimmed, 10) * 1000)
    : new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function describeRetryAfter(retryAfter: string | null): string {
  if (!retryAfter) return '';
  const trimmed = retryAfter.trim();
  const at = parseRetryAfter(retryAfter);
  if (!at) return ` Retry-After: ${trimmed}.`;
  return /^\d+$/.test(trimmed)
    ? ` Retry after ${Number.parseInt(trimmed, 10)} seconds (${at.toLocaleString()}).`
    : ` Retry after ${at.toLocaleString()}.`;
}

/**
 * Thrown when JIRA rate limits the credentials. Every project shares them, so
 * callers rethrow it instead of treating it as a per-project failure.
 */
export class JiraRateLimitError extends RateLimitError {
  override name = 'JiraRateLimitError';

  constructor(readonly retryAfter: string | null) {
    super(
      `JIRA API rate limit exceeded.${describeRetryAfter(retryAfter)}\nTip: Use --cache flag to avoid re-fetching existing tickets.`,
      parseRetryAfter(retryAfter),
    );
  }
}

/**
 * Make authenticated request to JIRA API
 */
export async function jiraFetch<T>(
  { baseUrl, email, token }: JiraAccess,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const auth = Buffer.from(`${email}:${token}`).toString('base64');

  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const retryAfter = response.headers.get('retry-after');
    if (response.status === 429) throw new JiraRateLimitError(retryAfter);
    const errorText = await response.text();
    throw new JiraApiError(
      `JIRA API error ${response.status}: ${errorText}`,
      response.status,
      retryAfter,
    );
  }

  return response.json() as Promise<T>;
}

/** The last page of a search can't be reached, so results are incomplete */
export class JiraPagingError extends Error {
  override name = 'JiraPagingError';
}

/**
 * Upper bound on pages per search. It only guards against a server that keeps
 * returning fresh page tokens without ever reaching the end, so it sits far
 * above any real history (pages can be small or even empty).
 */
export const MAX_PAGES = 20_000;

const PAGE_SIZE = 50;

/** JQL for whose tickets to find; the authenticated account's when absent */
export const assignedTo = (assignee?: string): string =>
  `assignee = ${
    assignee ? `"${assignee.replace(/["\\]/g, '\\$&')}"` : 'currentUser()'
  }`;

/**
 * Walk through the results of a search, page by page.
 *
 * @param send - Makes the request (POST) for each page
 * @throws Error when the last page can't be reached; the pages before that
 *   have been handed out by then
 */
export async function* searchIssues(
  send: (path: string, options: RequestInit) => Promise<JiraSearchResponse>,
  jql: string,
  fields: string[],
): AsyncGenerator<JiraIssue[]> {
  let nextPageToken: string | undefined;
  const seenPageTokens = new Set<string>();

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) {
      throw new JiraPagingError(
        `JIRA pagination error: no last page after ${MAX_PAGES} pages, so results are incomplete`,
      );
    }
    const response = await send('/rest/api/3/search/jql', {
      method: 'POST',
      body: JSON.stringify({
        jql,
        maxResults: PAGE_SIZE,
        fields,
        nextPageToken,
      }),
    });

    // A page can be empty while more pages follow, so only the pagination
    // fields below decide when to stop.
    yield response.issues || [];

    // Use token-based pagination. A token already sent would fetch the same
    // page again forever, and the pages after it are unreachable, so the
    // results are incomplete.
    if (response.isLast || !response.nextPageToken) return;
    if (seenPageTokens.has(response.nextPageToken)) {
      throw new JiraPagingError(
        `JIRA pagination error: the server repeated page token "${response.nextPageToken}" before the last page, so results are incomplete`,
      );
    }
    seenPageTokens.add(response.nextPageToken);
    nextPageToken = response.nextPageToken;
  }
}
