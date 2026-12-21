import { type ProjectGrouping } from '@core/index';
import { z } from 'zod';

import { pageInput, paged, type Position } from './pagination';
import {
  defineTool,
  jsonResult,
  readAnalysisFile,
  PR_TICKET_COVERAGE,
} from './types';

const TOOL = 'get_projects';

export const getProjectsTool = defineTool({
  name: TOOL,
  title: 'Get detected projects',
  description:
    'Get detected project groupings that cluster related authored PRs and tickets (PR reviews given, imported messages and imported Google Docs are not included)',
  inputSchema: {
    confidence: z
      .enum(['high', 'medium', 'low'])
      .optional()
      .describe('Filter by confidence level'),
    ...pageInput('projects'),
  },
  handler: async (input, { outputDir }) => {
    const projectsData = JSON.parse(
      await readAnalysisFile(
        outputDir,
        'projects',
        'projects.json not found. Run `work-chronicler analyze --projects` first.',
      ),
    );

    const projects: ProjectGrouping[] = projectsData.projects || [];
    // In the file's order (most PRs first, as analyze writes it)
    const matches = projects
      .map((project, index) => ({
        project,
        position: [-index, project.projectId] as Position,
      }))
      .filter(
        ({ project }) =>
          !input.confidence || project.confidence === input.confidence,
      );
    const page = paged(
      TOOL,
      [input.confidence],
      input,
      matches,
      ({ project }) => project,
    );

    return jsonResult({
      projects: page.results,
      total: projects.length,
      returned: page.returned,
      nextCursor: page.nextCursor,
      summary: projectsData.summary,
      coverage: PR_TICKET_COVERAGE,
    });
  },
});
