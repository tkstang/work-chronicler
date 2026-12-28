/** The reviews one person gave on a pull request, as records */

import { existsSync } from 'node:fs';

import type { Octokit } from '@octokit/rest';
import { getPRReviewFilePath } from '@storage/paths';
import { readPRReview } from '@storage/reader';
import { writeMarkdownFile } from '@storage/writer';
import type {
  GivenReview,
  GivenReviewComment,
  PRReviewRecord,
} from '@wc-types/pr-review';

import { handleRateLimitError } from './errors';
import { mapPRState, type SearchItem } from './pull-requests';

const PER_PAGE = 100;

const REVIEW_STATES = new Set<GivenReview['state']>([
  'APPROVED',
  'CHANGES_REQUESTED',
  'COMMENTED',
  'DISMISSED',
]);

/** When a review or comment has to be from */
export interface Range {
  since: Date;
  until: Date;
}

function inRange(timestamp: string, range: Range): boolean {
  const date = new Date(timestamp);
  return date >= range.since && date <= range.until;
}

export function sameLogin(a: string | undefined, b: string): boolean {
  return a?.toLowerCase() === b.toLowerCase();
}

async function listAllPages<T>(
  request: (page: number) => Promise<{ data: T[] }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    let data: T[];
    try {
      ({ data } = await request(page));
    } catch (error) {
      handleRateLimitError(error);
    }
    all.push(...data);
    if (data.length < PER_PAGE) return all;
  }
}

/**
 * Keep stored entries the current fetch could not have seen (outside its
 * range), and take everything inside the range from the fetch. Entries are
 * matched by their own ID, so repeated fetches never duplicate them.
 */
function mergeEntries<T>(
  existing: T[],
  fetched: T[],
  id: (entry: T) => number,
  time: (entry: T) => string,
  range: Range,
): T[] {
  const fetchedIds = new Set(fetched.map(id));
  return [
    ...existing.filter(
      (entry) => !fetchedIds.has(id(entry)) && !inRange(time(entry), range),
    ),
    ...fetched,
  ].sort((a, b) => new Date(time(a)).getTime() - new Date(time(b)).getTime());
}

function quoteBody(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/**
 * Human-readable view of a review record. The frontmatter is the source of
 * truth; this body only makes the file easy to read and search.
 */
export function renderReviewRecordBody(record: PRReviewRecord): string {
  const { pr } = record;
  const lines = [
    `Review work by @${record.reviewer} on ${pr.org}/${pr.repository}#${pr.prNumber} (${pr.url}), a PR by @${pr.author}. This is not an authored PR.`,
  ];

  if (record.reviews.length > 0) {
    lines.push('', '## Reviews');
    for (const review of record.reviews) {
      lines.push('', `### ${review.state} on ${review.submittedAt}`);
      if (review.body) lines.push('', quoteBody(review.body));
    }
  }

  if (record.comments.length > 0) {
    lines.push('', '## Inline comments');
    for (const comment of record.comments) {
      const location =
        comment.line === null
          ? comment.path
          : `${comment.path}:${comment.line}`;
      lines.push(
        '',
        `### ${location} on ${comment.createdAt}`,
        '',
        quoteBody(comment.body),
      );
    }
  }

  return lines.join('\n');
}

/**
 * Whether a stored record already holds everything this fetch would find:
 * the PR has not changed since the record was written, and the record's
 * range covers this one. Every review and comment updates the PR, so when
 * the record was written after the PR's last update, nothing can exist
 * after the record's range end and an open-ended range is covered too.
 */
function isRecordCurrent(
  existing: PRReviewRecord,
  item: SearchItem,
  range: Range,
): boolean {
  const fetched = existing.fetchedRange;
  if (!fetched) return false;
  const prUpdatedAt = new Date(existing.prUpdatedAt);
  if (prUpdatedAt.getTime() !== new Date(item.updated_at).getTime()) {
    return false;
  }
  const fetchedUntil = new Date(fetched.until);
  return (
    new Date(fetched.since) <= range.since &&
    (fetchedUntil >= range.until || fetchedUntil >= prUpdatedAt)
  );
}

interface FetchPRReviewsParams {
  octokit: Octokit;
  item: SearchItem;
  owner: string;
  repo: string;
  username: string;
  range: Range;
  outputDir: string;
  /** The name the repository's records are stored under, if it had another */
  storedAs?: { owner: string; repo: string };
  useCache?: boolean;
}

type PRReviewOutcome =
  | { kind: 'unchanged' }
  | { kind: 'empty' }
  | { kind: 'written'; reviews: number; comments: number };

/**
 * Fetch the user's reviews and inline comments on one PR and upsert its
 * review record. Stored records all belong to this user:
 * callers check that before they fetch any PR.
 */
export async function fetchPRReviews(
  params: FetchPRReviewsParams,
): Promise<PRReviewOutcome> {
  const { octokit, item, owner, repo, username, range, outputDir, useCache } =
    params;
  const name = params.storedAs ?? { owner, repo };
  const filePath = getPRReviewFilePath(
    outputDir,
    name.owner,
    name.repo,
    item.number,
  );
  const stored = await readPRReview(filePath);
  if (!stored && existsSync(filePath)) {
    // Rewriting it would keep only this range's entries and lose the rest
    throw new Error(
      `${filePath} is not a valid review record and was left unchanged. Fix or remove it, then fetch again.`,
    );
  }
  const existing = stored?.frontmatter;

  if (useCache && existing && isRecordCurrent(existing, item, range)) {
    return { kind: 'unchanged' };
  }

  const pullNumber = item.number;
  const allReviews = await listAllPages((page) =>
    octokit.pulls.listReviews({
      owner,
      repo,
      pull_number: pullNumber,
      per_page: PER_PAGE,
      page,
    }),
  );
  const allComments = await listAllPages((page) =>
    octokit.pulls.listReviewComments({
      owner,
      repo,
      pull_number: pullNumber,
      per_page: PER_PAGE,
      page,
    }),
  );

  const ownReviews = allReviews.filter((r) =>
    sameLogin(r.user?.login, username),
  );
  // Comments in a pending (unsubmitted) review are drafts nobody else sees
  const pendingReviewIds = new Set(
    ownReviews.filter((r) => r.state === 'PENDING').map((r) => r.id),
  );

  const reviews: GivenReview[] = [];
  for (const review of ownReviews) {
    const state = review.state as GivenReview['state'];
    if (!REVIEW_STATES.has(state) || !review.submitted_at) continue;
    if (!inRange(review.submitted_at, range)) continue;
    reviews.push({
      reviewId: review.id,
      state,
      submittedAt: review.submitted_at,
      url: review.html_url,
      body: review.body ?? '',
    });
  }

  const comments: GivenReviewComment[] = [];
  for (const comment of allComments) {
    if (!sameLogin(comment.user?.login, username)) continue;
    if (pendingReviewIds.has(comment.pull_request_review_id ?? -1)) continue;
    // The endpoint's `since` filters by last update, so filter creation
    // locally: an old comment edited inside the range is not new review work
    if (!inRange(comment.created_at, range)) continue;
    comments.push({
      commentId: comment.id,
      reviewId: comment.pull_request_review_id ?? null,
      inReplyToId: comment.in_reply_to_id ?? null,
      path: comment.path,
      line: comment.line ?? comment.original_line ?? null,
      createdAt: comment.created_at,
      updatedAt: comment.updated_at,
      url: comment.html_url,
      body: comment.body,
    });
  }

  const mergedReviews = mergeEntries(
    existing?.reviews ?? [],
    reviews,
    (r) => r.reviewId,
    (r) => r.submittedAt,
    range,
  );
  const mergedComments = mergeEntries(
    existing?.comments ?? [],
    comments,
    (c) => c.commentId,
    (c) => c.createdAt,
    range,
  );
  if (mergedReviews.length === 0 && mergedComments.length === 0) {
    return { kind: 'empty' };
  }

  const record: PRReviewRecord = {
    type: 'pr-review',
    reviewer: username,
    pr: {
      url: `https://github.com/${owner}/${repo}/pull/${item.number}`,
      org: name.owner,
      repository: name.repo,
      prNumber: item.number,
      title: item.title,
      author: item.user?.login ?? 'unknown',
      state: mapPRState(item.state, item.pull_request?.merged_at ?? null),
    },
    prUpdatedAt: item.updated_at,
    fetchedRange: {
      since: range.since.toISOString(),
      until: range.until.toISOString(),
    },
    reviews: mergedReviews,
    comments: mergedComments,
  };
  writeMarkdownFile(filePath, record, renderReviewRecordBody(record));
  return {
    kind: 'written',
    reviews: reviews.length,
    comments: comments.length,
  };
}
