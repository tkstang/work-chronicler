/** What the window and the main process say to each other. */

export type RecordKind =
  | 'change'
  | 'review'
  | 'ticket'
  | 'message'
  | 'document';
export type Source = 'github' | 'jira' | 'slack' | 'google-docs';
export type AgentName = 'codex' | 'claude';

/** Where a record sits when it is routine upkeep rather than a project */
export const ROUTINE = 'routine';

/**
 * - `in`: may go to the agent
 * - `off`: the person unticked its source, repository or channel
 * - `hidden`: the command line's saved filter leaves it out
 */
export type RecordStatus = 'in' | 'off' | 'hidden';

export interface ViewRecord {
  /** The record's lasting identity */
  key: string;
  kind: RecordKind;
  source: Source;
  /** The place's lasting identity, for {@link Edit} `tick` */
  place: string;
  /** What the repository, channel or ticket project is called */
  where: string;
  /** Day in UTC, `YYYY-MM-DD` */
  date: string;
  title: string;
  hasLink: boolean;
  /** Merged or resolved */
  done: boolean;
  status: RecordStatus;
  /**
   * Project ID, `routine`, null when nobody could say, or undefined when it
   * has not been sorted yet
   */
  project?: string | null;
}

export interface ViewProject {
  id: string;
  name: string;
  about: string;
}

export interface Snapshot {
  people: { id: string; name: string; note: string }[];
  personId: string;
  periods: { id: string; label: string; count: number }[];
  period: { id: string; label: string; months: string; start: string };
  records: ViewRecord[];
  projects: ViewProject[];
  /** Sources (`slack`) and places that are unticked */
  off: string[];
  sorted: boolean;
  /** A new suggestion is shown that has not replaced the old one yet */
  proposal: boolean;
  canUndo: boolean;
  /** Files in the log that could not be read */
  unreadable: number;
  /** Profiles that could not be opened */
  brokenProfiles: string[];
  /** Changes whenever anything a request is built from changes */
  revision: number;
}

export type SortMode = 'new' | 'all';

/** Exactly what a sort would send */
export interface Preview {
  id: string;
  intro: string;
  lines: string[];
}

export type Edit =
  | { type: 'move'; key: string; to: string | null }
  | { type: 'move-to-new'; key: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'merge'; from: string; into: string }
  | { type: 'tick'; place: string; on: boolean };

export interface AgentInfo {
  name: AgentName;
  version: string | null;
  tested: boolean;
}

export interface Agents {
  found: AgentInfo[];
  chosen: AgentName | null;
}

export interface Problem {
  kind: 'no-log' | 'cancelled' | 'failed';
  title: string;
  detail: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; problem: Problem };

export interface SortResult {
  snapshot: Snapshot;
  /** Records the agent left out or named twice */
  unclear: number;
}

export interface Bridge {
  open(personId?: string, periodId?: string): Promise<Reply<Snapshot>>;
  edit(edit: Edit): Promise<Reply<Snapshot>>;
  undo(): Promise<Reply<Snapshot>>;
  preview(mode: SortMode): Promise<Reply<Preview>>;
  sort(previewId: string, agent: AgentName): Promise<Reply<SortResult>>;
  cancel(): Promise<Reply<null>>;
  settle(use: boolean): Promise<Reply<Snapshot>>;
  agents(choose?: AgentName): Promise<Reply<Agents>>;
  openLink(key: string): Promise<Reply<null>>;
}

export const AGENT_LABEL: Record<AgentName, { name: string; to: string }> = {
  codex: { name: 'Codex', to: 'OpenAI' },
  claude: { name: 'Claude Code', to: 'Anthropic' },
};
