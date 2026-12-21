import { readAllTickets } from '@core/index';
import { z } from 'zod';

import { pageInput, paged, type Position } from './pagination';
import { defineTool, jsonResult, parseAndValidateDate } from './types';

const TOOL = 'search_tickets';

export const searchTicketsTool = defineTool({
  name: TOOL,
  title: 'Search JIRA tickets',
  description: 'Search JIRA tickets by project, status, or keywords',
  inputSchema: {
    query: z
      .string()
      .optional()
      .describe('Search term for key, summary, and body'),
    org: z.string().optional().describe('Filter by organization name'),
    project: z.string().optional().describe('Filter by JIRA project key'),
    status: z.string().optional().describe('Filter by ticket status'),
    since: z.string().optional().describe('Start date (ISO format)'),
    until: z.string().optional().describe('End date (ISO format)'),
    ...pageInput('tickets'),
  },
  handler: async (input, { outputDir }) => {
    const since = input.since
      ? parseAndValidateDate(input.since, 'since')
      : null;
    const until = input.until
      ? parseAndValidateDate(input.until, 'until')
      : null;
    const status = input.status?.toLowerCase();
    const queryLower = input.query?.toLowerCase();
    // What selects the results (not the page size): a cursor carries it
    const filters = [
      input.org,
      input.project,
      status,
      since?.getTime(),
      until?.getTime(),
      queryLower,
    ];

    const matches = (await readAllTickets(outputDir))
      .filter(({ frontmatter: fm, body }) => {
        if (input.org && fm.org !== input.org) return false;
        if (input.project && fm.project !== input.project) return false;
        if (status && !fm.status.toLowerCase().includes(status)) return false;
        const createdAt = new Date(fm.createdAt);
        // Positive checks: a date that does not parse is outside any range
        if (since && !(createdAt >= since)) return false;
        if (until && !(createdAt <= until)) return false;
        if (
          queryLower &&
          !fm.summary.toLowerCase().includes(queryLower) &&
          !fm.key.toLowerCase().includes(queryLower) &&
          !body.toLowerCase().includes(queryLower)
        ) {
          return false;
        }
        return true;
      })
      // Newest first, then by org and key. A createdAt that does not parse
      // (the schema allows any string) sorts last rather than as NaN, which
      // no cursor can hold.
      .map((t) => {
        const time = new Date(t.frontmatter.createdAt).getTime();
        return {
          t,
          position: [
            Number.isFinite(time) ? time : Number.MIN_SAFE_INTEGER,
            `${t.frontmatter.org}/${t.frontmatter.key}`,
          ] as Position,
        };
      });

    return jsonResult(
      paged(TOOL, filters, input, matches, ({ t }) => ({
        key: t.frontmatter.key,
        summary: t.frontmatter.summary,
        url: t.frontmatter.url,
        project: t.frontmatter.project,
        status: t.frontmatter.status,
        issueType: t.frontmatter.issueType,
        createdAt: t.frontmatter.createdAt,
        storyPoints: t.frontmatter.storyPoints,
        linkedPRs: t.frontmatter.linkedPRs,
        body: t.body.slice(0, 500) + (t.body.length > 500 ? '...' : ''),
      })),
    );
  },
});
