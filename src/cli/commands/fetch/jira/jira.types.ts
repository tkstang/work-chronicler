/**
 * JIRA fetch types
 *
 * Types specific to the JIRA fetching logic.
 * Core types like JiraTicket remain in @core/types.
 */

import type { Config } from '@core/index';

/** Result of fetching tickets from a single JIRA project */
export interface JiraFetchResult {
  instance: string;
  project: string;
  ticketsWritten: number;
  ticketsSkipped: number;
  ticketsCached: number;
  /**
   * Why the project's fetch stopped early. The counts above still cover the
   * tickets written before the failure, but the project is incomplete.
   */
  error?: string;
}

/** Options for fetching JIRA tickets */
export interface FetchJiraOptions {
  config: Config;
  outputDir: string;
  verbose?: boolean;
  useCache?: boolean;
}
