import { type TimelineMonth, type TimelineWeek } from '@core/index';
import { z } from 'zod';

import { pageInput, paged, type Position } from './pagination';
import {
  defineTool,
  jsonResult,
  readAnalysisFile,
  TIMELINE_COVERAGE,
} from './types';

interface TimelineFile {
  months: TimelineMonth[];
  summary: {
    totalWeeks: number;
    totalMonths: number;
    busiestWeek?: { weekStart: string; prCount: number };
    busiestMonth?: { month: string; prCount: number };
  };
}

const TOOL = 'get_timeline';

export const getTimelineTool = defineTool({
  name: TOOL,
  title: 'Get work timeline',
  description:
    'Get chronological timeline of authored PRs and tickets grouped by week or month, with imported Google Docs the subject owns listed apart by modified time (PR reviews given and imported messages are not included)',
  inputSchema: {
    granularity: z
      .enum(['week', 'month'])
      .optional()
      .describe('Time grouping (default: week)'),
    since: z.string().optional().describe('Start date (ISO format)'),
    until: z.string().optional().describe('End date (ISO format)'),
    ...pageInput('periods'),
  },
  handler: async (input, { outputDir }) => {
    const timelineData = JSON.parse(
      await readAnalysisFile(
        outputDir,
        'timeline',
        'timeline.json not found. Run `work-chronicler analyze --timeline` first.',
      ),
    ) as TimelineFile;

    const granularity = input.granularity || 'week';

    let periods: (TimelineWeek | TimelineMonth)[];
    let totalCount: number;

    if (granularity === 'week') {
      periods = timelineData.months.flatMap((m) => m.weeks);
      totalCount = timelineData.summary.totalWeeks;
    } else {
      periods = timelineData.months;
      totalCount = timelineData.summary.totalMonths;
    }

    // Compare period starts as strings: weeks carry weekStart (YYYY-MM-DD),
    // months carry month (YYYY-MM). Oldest first: every position has the
    // same time, so the order is by period start.
    const matches = periods
      .map((period) => ({
        period,
        start: 'weekStart' in period ? period.weekStart : `${period.month}-01`,
      }))
      .filter(({ start }) => {
        if (input.since && start < input.since) return false;
        if (input.until && start > input.until) return false;
        return true;
      })
      .map(({ period, start }) => ({
        period,
        position: [0, start] as Position,
      }));
    const page = paged(
      TOOL,
      [granularity, input.since, input.until],
      input,
      matches,
      ({ period }) => period,
    );

    return jsonResult({
      granularity,
      periods: page.results,
      total: totalCount,
      returned: page.returned,
      nextCursor: page.nextCursor,
      summary: timelineData.summary,
      coverage: TIMELINE_COVERAGE,
    });
  },
});
