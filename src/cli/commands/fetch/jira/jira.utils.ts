/**
 * JIRA fetching utilities
 *
 * Contains the core logic for fetching tickets from JIRA.
 */

import { RateLimitError } from '@core/github/errors';
import {
  getTicketFilePath,
  type JiraInstanceConfig,
  readAllTickets,
  writeMarkdownFile,
} from '@core/index';
import {
  assignedTo,
  jiraFetch,
  type JiraSearchResponse,
  searchIssues,
} from '@core/jira/api';
import { TICKET_FIELDS, toTicket, toTicketBody } from '@core/jira/tickets';
import chalk from 'chalk';
import ora, { type Ora } from 'ora';

import type { FetchJiraOptions, JiraFetchResult } from './jira.types';

/**
 * Get JIRA token from instance config or environment
 */
function getJiraToken(instance: JiraInstanceConfig): string | undefined {
  return instance.token || process.env.JIRA_TOKEN;
}

/**
 * Get JIRA email from instance config or environment
 */
function getJiraEmail(instance: JiraInstanceConfig): string | undefined {
  return instance.email || process.env.JIRA_EMAIL;
}

/**
 * Parse date string to Date object
 */
function parseDate(dateStr: string): Date {
  return new Date(dateStr);
}

/**
 * Format date for JQL query (YYYY-MM-DD)
 */
function formatJqlDate(date: Date): string {
  const iso = date.toISOString();
  const dateStr = iso.split('T')[0];
  return dateStr ?? iso.slice(0, 10);
}

interface FetchProjectTicketsParams {
  baseUrl: string;
  email: string;
  token: string;
  /** Whose tickets to fetch; the authenticated account when absent */
  assignee?: string;
  instanceName: string;
  project: string;
  since: Date;
  until: Date;
  outputDir: string;
  spinner: Ora;
  cachedTickets: Set<string>;
  verbose?: boolean;
}

interface ProjectTicketCounts {
  written: number;
  skipped: number;
  cached: number;
}

/**
 * Fetch tickets for a single project.
 *
 * A failure partway through returns the counts so far with `error` set, so
 * tickets already written still count. A rate limit is rethrown because every
 * other project would hit it too.
 */
async function fetchProjectTickets(
  params: FetchProjectTicketsParams,
): Promise<ProjectTicketCounts & { error?: string }> {
  const counts: ProjectTicketCounts = { written: 0, skipped: 0, cached: 0 };
  try {
    await fetchProjectPages(params, counts);
    return counts;
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    return {
      ...counts,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Page through one project's search results, writing each ticket and
 * updating `counts` as it goes.
 */
async function fetchProjectPages(
  params: FetchProjectTicketsParams,
  counts: ProjectTicketCounts,
): Promise<void> {
  const {
    baseUrl,
    email,
    token,
    assignee,
    instanceName,
    project,
    since,
    until,
    outputDir,
    spinner,
    cachedTickets,
    verbose,
  } = params;

  const sinceStr = formatJqlDate(since);
  const untilStr = formatJqlDate(until);

  // JQL to find the assignee's tickets within the date range
  const jql = `project = "${project}" AND ${assignedTo(assignee)} AND created >= "${sinceStr}" AND created <= "${untilStr}" ORDER BY created DESC`;

  const send = (path: string, options: RequestInit) => {
    spinner.text = `Fetching ${chalk.gray(instanceName)}/${chalk.cyan(project)}...`;
    return jiraFetch<JiraSearchResponse>(
      { baseUrl, email, token },
      path,
      options,
    );
  };

  for await (const issues of searchIssues(send, jql, TICKET_FIELDS)) {
    for (const issue of issues) {
      if (!issue.fields) {
        counts.skipped++;
        continue;
      }

      // Skip if already cached
      const cacheKey = `${instanceName}/${issue.key}`;
      if (cachedTickets.has(cacheKey)) {
        counts.cached++;
        continue;
      }

      spinner.text = `${chalk.gray(instanceName)}/${chalk.cyan(project)} - Fetching ${issue.key}...`;

      writeMarkdownFile(
        getTicketFilePath(outputDir, instanceName, project, issue.key),
        toTicket(issue, { org: instanceName, project, baseUrl }),
        toTicketBody(issue),
      );
      counts.written++;

      if (verbose) {
        spinner.stop();
        console.log(
          `  ${chalk.green('✓')} ${issue.key}: ${issue.fields.summary}`,
        );
        spinner.start();
      }
    }
  }
}

interface FetchInstanceTicketsParams {
  instanceConfig: JiraInstanceConfig;
  since: Date;
  until: Date;
  outputDir: string;
  spinner: Ora;
  cachedTickets: Set<string>;
  verbose?: boolean;
}

/**
 * Fetch tickets for a JIRA instance
 */
async function fetchInstanceTickets(
  params: FetchInstanceTicketsParams,
): Promise<JiraFetchResult[]> {
  const {
    instanceConfig,
    since,
    until,
    outputDir,
    spinner,
    cachedTickets,
    verbose,
  } = params;

  const results: JiraFetchResult[] = [];
  const instanceName = instanceConfig.name;

  const token = getJiraToken(instanceConfig);
  const email = getJiraEmail(instanceConfig);

  if (!token) {
    throw new Error(
      `JIRA token not found for instance "${instanceName}". Set JIRA_TOKEN env var or add token to config.`,
    );
  }

  if (!email) {
    throw new Error(
      `JIRA email not found for instance "${instanceName}". Set JIRA_EMAIL env var or add email to config.`,
    );
  }

  for (const project of instanceConfig.projects) {
    spinner.text = `Fetching ${chalk.gray(instanceName)}/${chalk.cyan(project)}...`;

    // A rate limit propagates: the next project would hit it too.
    const { written, skipped, cached, error } = await fetchProjectTickets({
      baseUrl: instanceConfig.url,
      email,
      token,
      assignee: instanceConfig.assignee,
      instanceName,
      project,
      since,
      until,
      outputDir,
      spinner,
      cachedTickets,
      verbose,
    });

    results.push({
      instance: instanceName,
      project,
      ticketsWritten: written,
      ticketsSkipped: skipped,
      ticketsCached: cached,
      ...(error === undefined ? {} : { error }),
    });

    if (error !== undefined) {
      // Keep fetching the other projects, but fail the run so a missing or
      // partial project is never mistaken for a complete work log.
      process.exitCode = 1;
      spinner.stop();
      const partial =
        written > 0
          ? chalk.gray(` (${written} tickets written before the failure)`)
          : '';
      console.log(
        `  ${chalk.red('✗')} ${chalk.gray(instanceName)}/${chalk.cyan(project)}: ${chalk.red(error)}${partial}`,
      );
      spinner.start();
    } else if (written > 0 || cached > 0) {
      spinner.stop();
      const cacheInfo = cached > 0 ? chalk.gray(` (${cached} cached)`) : '';
      console.log(
        `  ${chalk.green('✓')} ${chalk.gray(instanceName)}/${chalk.cyan(project)}: ${chalk.green(written)} tickets${cacheInfo}`,
      );
      spinner.start();
    }
  }

  return results;
}

/**
 * Build a set of cached ticket keys from existing work log
 */
async function buildCacheSet(outputDir: string): Promise<Set<string>> {
  const cached = new Set<string>();
  const tickets = await readAllTickets(outputDir);

  for (const ticket of tickets) {
    const key = `${ticket.frontmatter.org}/${ticket.frontmatter.key}`;
    cached.add(key);
  }

  return cached;
}

/**
 * Fetch all JIRA tickets based on config
 *
 * @param options - Fetch options including config, output directory, and flags
 * @returns Array of fetch results per project
 */
export async function fetchJiraTickets(
  options: FetchJiraOptions,
): Promise<JiraFetchResult[]> {
  const { config, outputDir, verbose, useCache } = options;

  if (!config.jira?.instances.length) {
    console.log(chalk.gray('No JIRA instances configured'));
    return [];
  }

  const since = parseDate(config.fetch.since);
  const until = config.fetch.until ? parseDate(config.fetch.until) : new Date();

  const sinceStr = since.toISOString().split('T')[0] ?? '';
  const untilStr = until.toISOString().split('T')[0] ?? '';

  console.log(`${chalk.cyan('JIRA')} - Fetching tickets assigned to you`);
  console.log(`${chalk.gray('Date range:')} ${sinceStr} to ${untilStr}`);

  // Build cache if enabled
  let cachedTickets = new Set<string>();
  if (useCache) {
    const spinner = ora('Loading cached tickets...').start();
    cachedTickets = await buildCacheSet(outputDir);
    spinner.succeed(`Loaded ${chalk.cyan(cachedTickets.size)} cached tickets`);
  }
  console.log();

  const spinner = ora();
  const allResults: JiraFetchResult[] = [];

  for (const instanceConfig of config.jira.instances) {
    console.log(`${chalk.cyan('Instance:')} ${instanceConfig.name}`);
    spinner.start(`Fetching from ${instanceConfig.name}...`);

    const results = await fetchInstanceTickets({
      instanceConfig,
      since,
      until,
      outputDir,
      spinner,
      cachedTickets,
      verbose,
    });
    allResults.push(...results);

    spinner.stop();
  }

  return allResults;
}
