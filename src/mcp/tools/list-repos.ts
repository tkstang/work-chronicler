import { readAllPRs } from '@core/index';

import { pageInput, paged, type Position } from './pagination';
import { defineTool, jsonResult } from './types';

const TOOL = 'list_repos';

interface RepoStats {
  org: string;
  repo: string;
  prCount: number;
  additions: number;
  deletions: number;
  earliestPR: string | null;
  latestPR: string | null;
  impactBreakdown: Record<string, number>;
}

export const listReposTool = defineTool({
  name: TOOL,
  title: 'List repositories',
  description: 'List all repositories with data and their statistics',
  inputSchema: pageInput('repositories'),
  handler: async (input, { outputDir }) => {
    const allPRs = await readAllPRs(outputDir);
    const repoStats: Record<string, RepoStats> = {};

    for (const pr of allPRs) {
      const repoKey = pr.frontmatter.repository;
      repoStats[repoKey] ??= {
        org: pr.frontmatter.org,
        repo: repoKey.split('/')[1] || repoKey,
        prCount: 0,
        additions: 0,
        deletions: 0,
        earliestPR: null,
        latestPR: null,
        impactBreakdown: {},
      };

      const stats = repoStats[repoKey];
      stats.prCount++;
      stats.additions += pr.frontmatter.additions;
      stats.deletions += pr.frontmatter.deletions;

      const createdAt = pr.frontmatter.createdAt;
      if (!stats.earliestPR || createdAt < stats.earliestPR) {
        stats.earliestPR = createdAt;
      }
      if (!stats.latestPR || createdAt > stats.latestPR) {
        stats.latestPR = createdAt;
      }

      const impact = pr.frontmatter.impact || 'standard';
      stats.impactBreakdown[impact] = (stats.impactBreakdown[impact] || 0) + 1;
    }

    // Most PRs first, then by repository
    const matches = Object.entries(repoStats).map(([repository, stats]) => ({
      stats,
      position: [stats.prCount, repository] as Position,
    }));
    const page = paged(TOOL, [], input, matches, ({ stats }) => stats);

    return jsonResult({
      repos: page.results,
      totalRepos: page.total,
      returned: page.returned,
      nextCursor: page.nextCursor,
    });
  },
});
