import { AnalysisConfigSchema, type Config } from '@config/schema';
import type { ManagerConfig, ReportConfig } from '@wc-types/manager';

/**
 * Build an IC-compatible Config from a manager config and a specific report.
 *
 * The fetch utilities (fetchGitHubPRs, fetchJiraTickets, linkPRsToTickets)
 * all expect a Config (IC schema). This function bridges the gap by
 * constructing one from the manager config + per-report overrides.
 *
 * @param managerConfig - The manager profile config
 * @param report - The specific report to build the config for
 * @returns A Config object compatible with IC fetch utilities
 */
export function buildReportConfig(
  managerConfig: ManagerConfig,
  report: ReportConfig,
): Config {
  // Build GitHub orgs array from manager org + report repos
  const orgs = [
    {
      name: managerConfig.github.org,
      repos: report.repos.length > 0 ? report.repos : ['*'],
    },
  ];

  // Build JIRA instances from manager's JIRA config + report's projects
  const jira =
    managerConfig.jira && report.jiraProjects.length > 0
      ? {
          instances: [
            {
              name: managerConfig.jira.host,
              url: managerConfig.jira.host.startsWith('https://')
                ? managerConfig.jira.host
                : `https://${managerConfig.jira.host}`,
              // Authenticate as the manager (an API token belongs to the
              // account that created it) and select the report's tickets.
              email: managerConfig.jira.email,
              token: managerConfig.jira.token,
              assignee: report.email,
              projects: report.jiraProjects,
            },
          ],
        }
      : undefined;

  return {
    github: {
      username: report.github,
      token: managerConfig.github.token,
      orgs,
    },
    jira,
    output: { directory: './work-log' },
    fetch: {
      since: managerConfig.fetch.since,
      until: managerConfig.fetch.until,
    },
    analysis: managerConfig.analysis ?? AnalysisConfigSchema.parse({}),
  };
}
