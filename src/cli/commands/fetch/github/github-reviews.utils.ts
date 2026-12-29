/**
 * Fetching the PR reviews a user gave
 *
 * Finds pull requests the user reviewed through the search API, then lists
 * each PR's reviews and inline review comments and keeps the user's own,
 * submitted inside the fetch range. Results are stored as review records
 * under `pr-reviews/`, separate from authored PRs.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { CliError } from '@cli/errors';
import { isAccessError, RateLimitError } from '@core/github/errors';
import {
  formatDate,
  parseRepository,
  type SearchItem,
  searchPullRequests,
} from '@core/github/pull-requests';
import { fetchPRReviews, type Range, sameLogin } from '@core/github/reviews';
import {
  type Config,
  DIRECTORIES,
  type GitHubOrgConfig,
  readAllPRReviews,
  splitReviewRecordsByReviewer,
} from '@core/index';
import { Octokit } from '@octokit/rest';
import chalk from 'chalk';
import ora, { type Ora } from 'ora';

import { getGitHubToken, isUser, parseDate } from './github.utils';

/** Printed when `--reviews` is used with a manager profile */
export const MANAGER_REVIEWS_SKIPPED =
  'PR reviews given (--reviews) are only fetched for IC profiles; skipping them for this manager profile.';

/** Options for fetching the reviews a user gave */
export interface FetchGitHubReviewsOptions {
  config: Config;
  outputDir: string;
  verbose?: boolean;
  /** Skip PRs unchanged since their record was written for this range */
  useCache?: boolean;
}

/** Result of fetching reviews in one configured org */
export interface GitHubReviewFetchResult {
  org: string;
  /** Review records written or updated */
  recordsWritten: number;
  /** PRs skipped by `--cache` because nothing changed */
  recordsUnchanged: number;
  /** Reviews and inline comments in the written records, inside the range */
  reviews: number;
  comments: number;
  /** Why the org's results may be incomplete; empty when complete */
  problems: string[];
}

interface FetchOrgReviewsParams {
  octokit: Octokit;
  orgConfig: GitHubOrgConfig;
  username: string;
  range: Range;
  outputDir: string;
  spinner: Ora;
  useCache?: boolean;
  verbose?: boolean;
}

async function fetchOrgReviews(
  params: FetchOrgReviewsParams,
): Promise<GitHubReviewFetchResult> {
  const { octokit, orgConfig, username, range, outputDir, spinner } = params;
  const org = orgConfig.name;
  const result: GitHubReviewFetchResult = {
    org,
    recordsWritten: 0,
    recordsUnchanged: 0,
    reviews: 0,
    comments: 0,
    problems: [],
  };

  const allRepos = orgConfig.repos.length === 1 && orgConfig.repos[0] === '*';
  const repoFilter = allRepos
    ? null
    : new Set(orgConfig.repos.map((r) => r.toLowerCase()));

  spinner.text = `Searching ${chalk.cyan(org)} for PRs reviewed by ${username}...`;
  // The search qualifier depends on the account kind, so an unavailable
  // lookup stops this org rather than guessing; a rate limit stops the run.
  let ownerQualifier: string;
  try {
    ownerQualifier = (await isUser(octokit, org))
      ? `user:${org}`
      : `org:${org}`;
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const advice = isAccessError(error)
      ? ' Check that your token is valid and can access it.'
      : '';
    result.problems.push(
      `Could not check whether "${org}" is a GitHub user or org (${message}).${advice}`,
    );
    return result;
  }
  // Submitting a review or a review comment updates the PR, so a PR reviewed
  // inside the fetch range always has `updated_at` on or after `fetch.since`,
  // however old the PR itself is
  const found = new Map<string, SearchItem>();
  try {
    await searchPullRequests(
      octokit,
      `is:pr reviewed-by:${username} -author:${username} ${ownerQualifier}`,
      { by: 'updated', from: formatDate(range.since), to: null },
      formatDate(new Date()),
      found,
      result.problems,
    );
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const advice = isAccessError(error)
      ? ` Check that "${org}" is the exact GitHub org or user name and that your token can access it.`
      : '';
    result.problems.push(
      `Could not search for reviewed PRs (${message}).${advice}`,
    );
    return result;
  }

  let failed = 0;
  for (const item of found.values()) {
    const location = parseRepository(item);
    if (!location || !sameLogin(location.owner, org)) continue;
    if (repoFilter && !repoFilter.has(location.repo.toLowerCase())) continue;
    // Replies in threads on the user's own PR are not reviews given
    if (sameLogin(item.user?.login, username)) continue;

    const label = `${location.owner}/${location.repo}#${item.number}`;
    spinner.text = `Fetching reviews on ${chalk.cyan(label)}...`;
    try {
      const outcome = await fetchPRReviews({
        octokit,
        item,
        owner: location.owner,
        repo: location.repo,
        username,
        range,
        outputDir,
        useCache: params.useCache,
      });
      if (outcome.kind === 'unchanged') {
        result.recordsUnchanged++;
      } else if (outcome.kind === 'written') {
        result.recordsWritten++;
        result.reviews += outcome.reviews;
        result.comments += outcome.comments;
        if (params.verbose) {
          spinner.stop();
          console.log(
            `  ${chalk.green('✓')} ${label}: ${outcome.reviews} reviews, ${outcome.comments} inline comments`,
          );
          spinner.start();
        }
      }
    } catch (error) {
      if (error instanceof RateLimitError) throw error;
      failed++;
      spinner.stop();
      console.log(
        `  ${chalk.red('✗')} ${label}: ${chalk.red(error instanceof Error ? error.message : String(error))}`,
      );
      spinner.start();
    }
  }
  if (failed > 0) {
    result.problems.push(`Reviews could not be fetched for ${failed} PRs.`);
  }

  return result;
}

/**
 * Refuse to fetch reviews into a work log whose `pr-reviews/` already holds
 * records for a different GitHub user, e.g. after `github.username` changed.
 * Fetching would mix two people's review work, and tools that read the work
 * log would present the other person's reviews as this user's. Reads only.
 *
 * @throws CliError naming the other reviewers and how to proceed
 */
export async function assertReviewRecordsBelongTo(
  outputDir: string,
  username: string,
): Promise<void> {
  const { foreign, foreignReviewers } = splitReviewRecordsByReviewer(
    await readAllPRReviews(outputDir),
    username,
  );
  if (foreign.length === 0) return;
  const reviewsDir = join(outputDir, DIRECTORIES.PR_REVIEWS);
  throw new CliError(
    `${reviewsDir} holds ${foreign.length} review record(s) for another GitHub user (${foreignReviewers.join(', ')}), but github.username is ${username}. ` +
      "Fetching would mix two people's review work, so nothing was fetched. " +
      `Use a separate profile or output directory for ${username}, or remove ${reviewsDir} if those records are no longer needed.`,
  );
}

/**
 * Fetch the reviews and inline review comments the configured user gave
 * inside the fetch range, on any PR in the configured orgs and repos, and
 * store them as review records.
 *
 * Refuses, before any request, when the work log holds review records for a
 * different user. Requests run one at a time. A rate limit stops the run;
 * any other failure is reported per org, the run continues, and the exit
 * code is set to 1.
 */
export async function fetchGitHubReviews(
  options: FetchGitHubReviewsOptions,
): Promise<GitHubReviewFetchResult[]> {
  const { config, outputDir, verbose, useCache } = options;

  if (!config.github.orgs.length) {
    console.log(chalk.dim('No GitHub orgs configured, skipping PR reviews.'));
    return [];
  }

  const username = config.github.username;
  await assertReviewRecordsBelongTo(outputDir, username);

  const token = getGitHubToken(config);
  if (!token) {
    throw new Error(
      'GitHub token not found. Set GITHUB_TOKEN env var or add token to config.',
    );
  }

  const octokit = new Octokit({ auth: token });
  const range: Range = {
    since: parseDate(config.fetch.since),
    until: config.fetch.until ? parseDate(config.fetch.until) : new Date(),
  };

  console.log(
    `${chalk.cyan('GitHub')} - Fetching PR reviews given by ${chalk.green(username)}`,
  );
  console.log(
    `${chalk.gray('Date range:')} ${formatDate(range.since)} to ${formatDate(range.until)}\n`,
  );

  const spinner = ora();
  const results: GitHubReviewFetchResult[] = [];

  for (const orgConfig of config.github.orgs) {
    console.log(`${chalk.cyan('Org:')} ${orgConfig.name}`);
    spinner.start(`Searching ${orgConfig.name}...`);
    const result = await fetchOrgReviews({
      octokit,
      orgConfig,
      username,
      range,
      outputDir,
      spinner,
      useCache,
      verbose,
    });
    spinner.stop();
    results.push(result);

    const unchanged =
      result.recordsUnchanged > 0
        ? chalk.gray(` (${result.recordsUnchanged} unchanged)`)
        : '';
    console.log(
      `  ${chalk.green(result.recordsWritten)} reviewed PRs: ${result.reviews} reviews, ${result.comments} inline comments${unchanged}`,
    );
    if (result.problems.length > 0) {
      for (const problem of result.problems) {
        console.log(`  ${chalk.yellow('⚠')} ${chalk.yellow(problem)}`);
      }
      console.log(
        `  ${chalk.yellow('⚠')} ${chalk.yellow(`PR reviews for ${chalk.bold(orgConfig.name)} may be incomplete.`)}`,
      );
      process.exitCode = 1;
    }
    console.log();
  }

  // A complete run that found nothing still leaves pr-reviews/, so
  // consumers can tell "no reviews in range" from "never fetched"
  if (results.every((result) => result.problems.length === 0)) {
    mkdirSync(join(outputDir, DIRECTORIES.PR_REVIEWS), { recursive: true });
  }

  return results;
}
