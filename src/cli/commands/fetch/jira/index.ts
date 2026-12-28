/**
 * fetch jira subcommand
 *
 * Fetches tickets from JIRA for the configured user and instances.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { toCliError } from '@cli/errors';
import {
  formatReportOutcome,
  getReportById,
  loadManagerConfigForFetch,
  resolveReportIds,
  resolveReportOutputDir,
} from '@commands/fetch/fetch-manager.utils';
import { buildReportConfig } from '@core/config/report-config';
import { RateLimitError } from '@core/github/errors';
import {
  DIRECTORIES,
  findConfigPath,
  getOutputDirectory,
  loadConfig,
} from '@core/index';
import { promptUseCache } from '@prompts';
import { getActiveProfile } from '@workspace/global-config';
import { isManagerMode } from '@workspace/resolver';
import chalk from 'chalk';
import { Command } from 'commander';

import { fetchJiraTickets } from './jira.utils';

interface FetchJiraOptions {
  config?: string;
  verbose?: boolean;
  cache?: boolean;
  report?: string;
  allReports?: boolean;
}

/**
 * Fetch Jira tickets in IC mode
 */
async function fetchJiraICMode(options: FetchJiraOptions): Promise<void> {
  const configPath = findConfigPath(options.config);
  const config = await loadConfig(options.config);
  const outputDir = getOutputDirectory(config, configPath ?? undefined);

  // Determine cache behavior - prompt if data exists and --cache not specified
  let useCache = options.cache;
  if (!options.cache) {
    const jiraDir = join(outputDir, DIRECTORIES.JIRA);
    if (existsSync(jiraDir)) {
      useCache = await promptUseCache();
    }
  }

  const results = await fetchJiraTickets({
    config,
    outputDir,
    verbose: options.verbose,
    useCache,
  });

  const totalWritten = results.reduce((sum, r) => sum + r.ticketsWritten, 0);

  console.log(
    `\n${process.exitCode ? chalk.yellow('⚠') : chalk.green('✓')} Fetched ${chalk.cyan(totalWritten)} tickets to ${chalk.gray(outputDir)}`,
  );
}

/**
 * Fetch Jira tickets in manager mode
 */
async function fetchJiraManagerMode(options: FetchJiraOptions): Promise<void> {
  const reportIds = await resolveReportIds(options);

  console.log(
    chalk.blue(
      `\n📥 Fetching Jira tickets for ${reportIds.length} report(s)...\n`,
    ),
  );

  // Load manager config
  const managerConfig = loadManagerConfigForFetch();

  for (let i = 0; i < reportIds.length; i++) {
    const reportId = reportIds[i]!;
    const report = getReportById(reportId);

    console.log(
      chalk.blue(
        `\nFetching data for ${report.name} (${i + 1}/${reportIds.length})...`,
      ),
    );

    try {
      const outputDir = resolveReportOutputDir(reportId);

      // Build IC-compatible config from manager config + report
      const reportConfig = buildReportConfig(managerConfig, report);

      // Determine cache behavior - prompt if data exists and --cache not specified
      let useCache = options.cache;
      if (!options.cache) {
        const jiraDir = join(outputDir, DIRECTORIES.JIRA);
        if (existsSync(jiraDir)) {
          useCache = await promptUseCache();
        }
      }

      const results = await fetchJiraTickets({
        config: reportConfig, // Use report-specific config
        outputDir,
        verbose: options.verbose,
        useCache,
      });

      const totalWritten = results.reduce(
        (sum, r) => sum + r.ticketsWritten,
        0,
      );

      console.log(
        formatReportOutcome(
          report.name,
          `${totalWritten} tickets fetched`,
          results,
        ),
      );
    } catch (error) {
      // Later reports share the same credentials, so a rate limit stops the run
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

export const jiraCommand = new Command('jira')
  .description('Fetch tickets from JIRA')
  .option('-c, --config <path>', 'Path to config file')
  .option('-v, --verbose', 'Show detailed output')
  .option('--cache', 'Skip tickets that already exist in work log')
  .option('--report <id>', 'Report ID (manager mode only)')
  .option('--all-reports', 'Fetch for all reports (manager mode only)')
  .action(async (options) => {
    try {
      const activeProfile = getActiveProfile();

      // Check for manager mode
      if (isManagerMode(activeProfile)) {
        await fetchJiraManagerMode(options);
        return;
      }

      // IC mode - existing logic
      await fetchJiraICMode(options);
    } catch (error) {
      throw toCliError(error, chalk.red('\n❌ Error:'));
    }
  });
