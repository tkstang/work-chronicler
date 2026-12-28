/**
 * fetch all subcommand
 *
 * Fetches both GitHub PRs and JIRA tickets, then links them.
 */

import { toCliError } from '@cli/errors';
import { buildReportConfig } from '@core/config/report-config';
import { RateLimitError } from '@core/github/errors';
import { findConfigPath, getOutputDirectory, loadConfig } from '@core/index';
import { linkPRsToTickets } from '@linker/index';
import { getActiveProfile } from '@workspace/global-config';
import { isManagerMode } from '@workspace/resolver';
import chalk from 'chalk';
import { Command } from 'commander';

import {
  formatReportOutcome,
  getReportById,
  loadManagerConfigForFetch,
  resolveReportIds,
  resolveReportOutputDir,
} from './fetch-manager.utils';
import { resolveCacheBehavior } from './fetch.utils';
import {
  assertReviewRecordsBelongTo,
  fetchGitHubReviews,
  MANAGER_REVIEWS_SKIPPED,
} from './github/github-reviews.utils';
import { fetchGitHubPRs } from './github/github.utils';
import { fetchJiraTickets } from './jira/jira.utils';

interface FetchAllOptions {
  config?: string;
  verbose?: boolean;
  cache?: boolean;
  link: boolean;
  report?: string;
  allReports?: boolean;
  reviews?: boolean;
}

/**
 * Fetch all data in IC mode
 */
async function fetchAllICMode(options: FetchAllOptions): Promise<void> {
  const configPath = findConfigPath(options.config);
  const config = await loadConfig(options.config);
  const outputDir = getOutputDirectory(config, configPath ?? undefined);

  // Refuse a review fetch into another user's review records before
  // anything is fetched, so the refused run writes nothing
  if (options.reviews && config.github.orgs.length > 0) {
    await assertReviewRecordsBelongTo(outputDir, config.github.username);
  }

  // Determine cache behavior - prompt if data exists and --cache not specified
  const useCache = await resolveCacheBehavior({
    outputDir,
    cacheFlag: options.cache,
    checkDirectories: ['github', 'jira'],
  });

  console.log(chalk.bold('\n📥 Fetching Work History\n'));
  console.log(`${chalk.gray('Output directory:')} ${outputDir}`);
  if (useCache) {
    console.log(
      `${chalk.gray('Cache mode:')} ${chalk.cyan('enabled')} (skipping existing items)`,
    );
  }
  console.log();

  // Fetch GitHub PRs
  console.log(chalk.bold.underline('Step 1/3: GitHub PRs\n'));
  const githubResults = await fetchGitHubPRs({
    config,
    outputDir,
    verbose: options.verbose,
    useCache,
  });
  const totalPRs = githubResults.reduce((sum, r) => sum + r.prsWritten, 0);

  // PR reviews given, only when asked: they cost extra API requests
  let reviewedPRs: number | null = null;
  if (options.reviews) {
    console.log();
    const reviewResults = await fetchGitHubReviews({
      config,
      outputDir,
      verbose: options.verbose,
      useCache,
    });
    reviewedPRs = reviewResults.reduce((sum, r) => sum + r.recordsWritten, 0);
  }

  // Fetch JIRA tickets
  let totalTickets = 0;
  if (config.jira?.instances.length) {
    console.log(chalk.bold.underline('\nStep 2/3: JIRA Tickets\n'));
    const jiraResults = await fetchJiraTickets({
      config,
      outputDir,
      verbose: options.verbose,
      useCache,
    });
    totalTickets = jiraResults.reduce((sum, r) => sum + r.ticketsWritten, 0);
  } else {
    console.log(chalk.bold.underline('\nStep 2/3: JIRA Tickets\n'));
    console.log(chalk.gray('No JIRA instances configured, skipping...\n'));
  }

  // Link PRs to tickets
  let linksCreated = 0;
  if (options.link !== false && totalPRs > 0) {
    console.log(chalk.bold.underline('\nStep 3/3: Linking\n'));
    const linkResult = await linkPRsToTickets({
      config,
      outputDir,
      verbose: options.verbose,
    });
    linksCreated = linkResult.linksFound;
  } else if (options.link === false) {
    console.log(chalk.bold.underline('\nStep 3/3: Linking\n'));
    console.log(chalk.gray('Linking skipped (--no-link flag)\n'));
  }

  // Summary
  const separator = '═'.repeat(40);
  console.log(chalk.bold(`\n${separator}`));
  console.log(chalk.bold('📊 Summary'));
  console.log(separator);
  console.log(`  ${chalk.cyan('PRs fetched:')}      ${chalk.green(totalPRs)}`);
  if (reviewedPRs !== null) {
    console.log(
      `  ${chalk.cyan('PRs reviewed:')}     ${chalk.green(reviewedPRs)}`,
    );
  }
  console.log(
    `  ${chalk.cyan('Tickets fetched:')} ${chalk.green(totalTickets)}`,
  );
  console.log(
    `  ${chalk.cyan('Links created:')}   ${chalk.green(linksCreated)}`,
  );
  console.log(`${separator}\n`);

  console.log(
    process.exitCode
      ? `${chalk.yellow('⚠')} Done, with warnings (see above). Data saved to ${chalk.cyan(outputDir)}`
      : `${chalk.green('✓')} Done! Data saved to ${chalk.cyan(outputDir)}`,
  );
}

/**
 * Fetch all data in manager mode
 */
async function fetchAllManagerMode(options: FetchAllOptions): Promise<void> {
  const reportIds = await resolveReportIds(options);

  if (options.reviews) {
    console.log(chalk.yellow(`\n${MANAGER_REVIEWS_SKIPPED}`));
  }

  console.log(
    chalk.blue(`\n📥 Fetching all data for ${reportIds.length} report(s)...\n`),
  );

  // Load manager config once outside loop (for efficiency)
  const managerConfig = loadManagerConfigForFetch();

  for (let i = 0; i < reportIds.length; i++) {
    const reportId = reportIds[i]!;
    const report = getReportById(reportId);

    console.log(
      chalk.blue(
        `\n=== Fetching data for ${report.name} (${i + 1}/${reportIds.length}) ===\n`,
      ),
    );

    try {
      const outputDir = resolveReportOutputDir(reportId);

      // Build IC-compatible config from manager config + report
      const reportConfig = buildReportConfig(managerConfig, report);

      // Determine cache behavior - prompt if data exists and --cache not specified
      const useCache = await resolveCacheBehavior({
        outputDir,
        cacheFlag: options.cache,
        checkDirectories: ['github', 'jira'],
      });

      // Fetch GitHub PRs
      console.log(chalk.blue('📥 Fetching GitHub PRs...'));
      const githubResults = await fetchGitHubPRs({
        config: reportConfig,
        outputDir,
        verbose: options.verbose,
        useCache,
      });
      const totalPRs = githubResults.reduce((sum, r) => sum + r.prsWritten, 0);

      // Fetch Jira tickets
      console.log(chalk.blue('📥 Fetching Jira tickets...'));
      const jiraResults = await fetchJiraTickets({
        config: reportConfig,
        outputDir,
        verbose: options.verbose,
        useCache,
      });
      const totalTickets = jiraResults.reduce(
        (sum, r) => sum + r.ticketsWritten,
        0,
      );

      // Link PRs and tickets
      if (options.link !== false) {
        console.log(chalk.blue('🔗 Linking PRs to tickets...'));
        await linkPRsToTickets({
          config: reportConfig,
          outputDir,
          verbose: options.verbose,
        });
      }

      console.log(
        formatReportOutcome(
          report.name,
          `${totalPRs} PRs, ${totalTickets} tickets`,
          jiraResults,
        ),
      );
    } catch (error) {
      // Later reports share the same token, so a rate limit stops the run
      if (error instanceof RateLimitError) throw error;
      process.exitCode = 1;
      console.error(
        chalk.red(`✗ ${report.name} failed:`),
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  console.log(
    process.exitCode
      ? chalk.yellow('\n⚠ All reports processed, with warnings (see above)')
      : chalk.green('\n✓ All reports complete'),
  );
}

export const allCommand = new Command('all')
  .description('Fetch both GitHub PRs and JIRA tickets, then link them')
  .option('-c, --config <path>', 'Path to config file')
  .option('-v, --verbose', 'Show detailed output')
  .option('--no-link', 'Skip linking PRs to tickets')
  .option('--cache', 'Skip items that already exist in work log')
  .option(
    '--reviews',
    'Also fetch the PR reviews you gave inside the date range (IC profiles only)',
  )
  .option('--report <id>', 'Report ID (manager mode only)')
  .option('--all-reports', 'Fetch for all reports (manager mode only)')
  .action(async (options) => {
    try {
      const activeProfile = getActiveProfile();

      // Check for manager mode
      if (isManagerMode(activeProfile)) {
        await fetchAllManagerMode(options);
        return;
      }

      // IC mode - existing logic
      await fetchAllICMode(options);
    } catch (error) {
      throw toCliError(error, chalk.red('\n❌ Error:'));
    }
  });
