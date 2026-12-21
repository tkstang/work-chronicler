import { readAllPRs } from '@core/index';
import { z } from 'zod';

import { pageInput, paged, type Position } from './pagination';
import { defineTool, jsonResult, parseAndValidateDate } from './types';

const TOOL = 'search_prs';

export const searchPrsTool = defineTool({
  name: TOOL,
  title: 'Search pull requests',
  description:
    'Search pull requests by date range, repository, keywords, or impact level',
  inputSchema: {
    query: z.string().optional().describe('Search term for title and body'),
    org: z.string().optional().describe('Filter by organization name'),
    repo: z.string().optional().describe('Filter by repository name'),
    impact: z
      .enum(['flagship', 'major', 'standard', 'minor'])
      .optional()
      .describe('Filter by impact level'),
    state: z
      .enum(['merged', 'open', 'closed'])
      .optional()
      .describe('Filter by PR state'),
    since: z
      .string()
      .optional()
      .describe('Start date (ISO format, e.g., 2025-01-01)'),
    until: z
      .string()
      .optional()
      .describe('End date (ISO format, e.g., 2025-12-31)'),
    ...pageInput('pull requests'),
  },
  handler: async (input, { outputDir }) => {
    const since = input.since
      ? parseAndValidateDate(input.since, 'since')
      : null;
    const until = input.until
      ? parseAndValidateDate(input.until, 'until')
      : null;
    const queryLower = input.query?.toLowerCase();
    // What selects the results (not the page size): a cursor carries it
    const filters = [
      input.org,
      input.repo,
      input.impact,
      input.state,
      since?.getTime(),
      until?.getTime(),
      queryLower,
    ];

    const matches = (await readAllPRs(outputDir))
      .filter(({ frontmatter: fm, body }) => {
        if (input.org && fm.org !== input.org) return false;
        if (input.repo && !fm.repository.includes(input.repo)) return false;
        if (input.impact && fm.impact !== input.impact) return false;
        if (input.state && fm.state !== input.state) return false;
        const createdAt = new Date(fm.createdAt);
        // Positive checks: a date that does not parse is outside any range
        if (since && !(createdAt >= since)) return false;
        if (until && !(createdAt <= until)) return false;
        if (
          queryLower &&
          !fm.title.toLowerCase().includes(queryLower) &&
          !body.toLowerCase().includes(queryLower)
        ) {
          return false;
        }
        return true;
      })
      // Newest first, then by URL
      .map((pr) => ({
        pr,
        position: [
          new Date(pr.frontmatter.createdAt).getTime(),
          pr.frontmatter.url,
        ] as Position,
      }));

    return jsonResult(
      paged(TOOL, filters, input, matches, ({ pr }) => ({
        title: pr.frontmatter.title,
        url: pr.frontmatter.url,
        repository: pr.frontmatter.repository,
        state: pr.frontmatter.state,
        impact: pr.frontmatter.impact,
        createdAt: pr.frontmatter.createdAt,
        mergedAt: pr.frontmatter.mergedAt,
        additions: pr.frontmatter.additions,
        deletions: pr.frontmatter.deletions,
        jiraTickets: pr.frontmatter.jiraTickets,
        body: pr.body.slice(0, 500) + (pr.body.length > 500 ? '...' : ''),
      })),
    );
  },
});
