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
/** Rows for records that nobody could place, and that aren't sorted yet */
export const NONE = 'none';
export const UNSORTED = 'unsorted';

/** What the person did in a record. Null is "not confirmed". */
export type Credit = 'delivered' | 'reviewed' | 'helped' | 'background';

/** Whose work a file is that the person added */
export const MARKS = ['wrote', 'contributed', 'background'] as const;
export type Mark = (typeof MARKS)[number];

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
  credit: Credit | null;
  /** Left out by itself, not with its project, source or place */
  out: boolean;
  /** Whether it is in the folder */
  inFolder: boolean;
}

export interface ViewProject {
  id: string;
  name: string;
  about: string;
}

/** A file the person added. Its text stays in the main process. */
export interface ViewFile {
  /** Never the same as a record's key */
  id: string;
  name: string;
  mark: Mark;
  /** Kept apart until the person ticks it */
  inFolder: boolean;
  /** Only the start of it was kept */
  cut: boolean;
  words: number;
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
  /** Rows that are left out as a whole. Routine upkeep is, to begin with. */
  rowsOut: string[];
  /** What the person says they did, by project */
  said: Record<string, string>;
  /** What the draft has to answer, in the person's own words */
  questions: string;
  files: ViewFile[];
  /** Records in the folder that are new or changed since the person looked */
  fresh: string[];
  drafts: DraftInfo[];
  /** What the log doesn't have, as the request says it */
  gaps: string[];
  /** Records and files in the folder that name something that was left out */
  mentions: { key: string; of: string }[];
  /** Projects the agent named after something that isn't in any more */
  unnamed: string[];
  /** About how many words the folder has */
  words: number;
  /** Too long for one request, however short its texts are cut */
  tooLong: boolean;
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
  | { type: 'tick'; place: string; on: boolean }
  /** Records by key, and files by ID */
  | { type: 'leave-out'; keys: string[]; out: boolean }
  | { type: 'row'; id: string; on: boolean }
  | { type: 'credit'; key: string; credit: Credit | null }
  | { type: 'say'; id: string; text: string }
  | { type: 'ask'; text: string }
  | { type: 'mark'; id: string; mark: Mark }
  | { type: 'remove-file'; id: string }
  /** The person has looked at what is new */
  | { type: 'seen' };

export interface DraftInfo {
  id: string;
  /** ISO time */
  created: string;
  agent: AgentName;
}

export interface Draft extends DraftInfo {
  text: string;
  /** What each reference stands for, from the copy the draft was made of */
  evidence: Record<string, string>;
  /** References that aren't in that copy */
  unknown: string[];
  /** The folder is no longer the one this was made of */
  changed: boolean;
}

export interface FolderFile {
  path: string;
  text: string;
}

export interface Found {
  /** A record's key, or a file's ID */
  key: string;
  /** The words around the match */
  text: string;
}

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
  /** `token`: the source has to be connected again */
  kind: 'no-log' | 'cancelled' | 'failed' | 'token';
  title: string;
  detail: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; problem: Problem };

export interface SortResult {
  snapshot: Snapshot;
  /** Records the agent left out or named twice */
  unclear: number;
}

export interface FilesAdded {
  snapshot: Snapshot;
  /** Why some or all of them weren't */
  problem: Problem | null;
}

/** The sources the app reads itself */
export type ReadSource = Source;

/** What there is to read work with, before anything is read */
export interface Start {
  /** Null when there is no profile yet */
  name: string | null;
  /** Somebody who reports to the person using the app */
  report: boolean;
  github: {
    /** Whose work is read: the profile's GitHub name, or the token's */
    login: string | null;
    connected: boolean;
    /** The accounts in the settings, and how much of each */
    places: string[];
  };
  jira: {
    /** The addresses there is a token for */
    sites: string[];
    /** Those that use the saved token, so a new one goes to them too */
    shares: string[];
    /** What to fill in for the one to connect next, as far as it's known */
    login: Omit<JiraLogin, 'token'>;
    /** The projects in the settings */
    projects: string[];
  };
  googleDocs: { account: string | null; codex: boolean };
  slack: {
    /** Codex is on this Mac: it has the connection to Slack */
    codex: boolean;
    channels: { id: string; name: string; private: boolean }[];
  };
  quarters: { id: string; label: string; months: string }[];
  suggested: string;
  /** Where the logs are kept */
  folder: string;
}

/** An account or repository somebody worked in */
export interface Place {
  /** `acorn`, or `acorn/shop` when only some of an account is read */
  id: string;
  changes: number;
  reviews: number;
  repos: number;
  /** In the settings already */
  known: boolean;
}

export interface JiraLogin {
  /** `acorn.atlassian.net`, or a link to a page there */
  site: string;
  email: string;
  token: string;
}

/** A project somebody has tickets in */
export interface JiraProject {
  id: string;
  /** Its key, with the site when there are several */
  label: string;
  name: string;
  tickets: number;
  /** In the settings already */
  known: boolean;
}

/** How many records there are of each kind */
export type Counts = Partial<Record<RecordKind, number>>;

export interface ReadProgress {
  source: ReadSource;
  done: number;
  /** Null when the source doesn't say how many there are */
  total: number | null;
  counts: Counts;
  /** `done` and `total` are channels, when nobody knows how much comes */
  inChannels?: boolean;
  /** Repositories, projects or channels, most first */
  places: [name: string, count: number][];
}

export interface ReadResult {
  source: ReadSource;
  personId: string;
  counts: Counts;
  missed: number;
  problems: string[];
  /** The command line's saved filter leaves out what it hasn't seen */
  filtered: boolean;
}

/** A public channel the person wrote in */
export interface FoundChannel {
  id: string;
  name: string;
  /** How many messages of theirs, in the quarter */
  messages: number;
  /** In the settings already */
  known: boolean;
}

/** Whose Slack messages a log may take in, and from which channels */
export interface Slack {
  name: string;
  report: boolean;
  /** Its ID, or the first part of its address */
  workspace: string | null;
  user: string | null;
  channels: { id: string; name: string; reason: string; private: boolean }[];
}

export interface NewChannel {
  link: string;
  name: string;
  reason: string;
  private: boolean;
  /** The person's Slack member ID, asked for once */
  user: string;
  /** For a report: both are members */
  shared: boolean;
}

export interface Bridge {
  /** Leave out the person for the one the command line works on */
  start(personId?: string): Promise<Reply<Start>>;
  /** Check a token with GitHub and keep it. It is never given back. */
  connectGitHub(token: string, personId?: string): Promise<Reply<Start>>;
  /** Where the person worked in a quarter */
  look(
    quarter: string,
    personId?: string,
  ): Promise<Reply<{ places: Place[]; problems: string[] }>>;
  /** Read a quarter into the log, from the places in the settings and `add` */
  read(
    source: ReadSource,
    quarter: string,
    add: string[],
    personId?: string,
  ): Promise<Reply<ReadResult>>;
  stopReading(): Promise<Reply<null>>;
  onProgress(listen: (now: ReadProgress) => void): () => void;
  /** Open the page for making a token, for GitHub or for Jira */
  tokenPage(kind: 'one' | 'all' | 'jira'): Promise<Reply<null>>;
  showLogs(): Promise<Reply<null>>;
  /** Check a token with Jira and keep it. It is never given back. */
  connectJira(login: JiraLogin, personId?: string): Promise<Reply<Start>>;
  /** The projects the person has tickets of a quarter in */
  lookInJira(
    quarter: string,
    personId?: string,
  ): Promise<Reply<{ projects: JiraProject[]; problems: string[] }>>;
  driveAccounts(personId?: string): Promise<Reply<string[]>>;
  slack(personId: string): Promise<Reply<Slack>>;
  addChannel(personId: string, channel: NewChannel): Promise<Reply<Slack>>;
  removeChannel(personId: string, id: string): Promise<Reply<Slack>>;
  /** Where the person wrote in a quarter, from their own public messages */
  findChannels(
    quarter: string,
    personId?: string,
  ): Promise<Reply<{ channels: FoundChannel[]; unreadable: number }>>;
  addFoundChannels(
    channels: { id: string; reason: string }[],
    personId?: string,
  ): Promise<Reply<Start>>;
  open(personId?: string, periodId?: string): Promise<Reply<Snapshot>>;
  edit(edit: Edit): Promise<Reply<Snapshot>>;
  undo(): Promise<Reply<Snapshot>>;
  /** Let the person pick files. Null when they changed their mind. */
  addFiles(): Promise<Reply<FilesAdded | null>>;
  preview(mode: SortMode): Promise<Reply<Preview>>;
  sort(previewId: string, agent: AgentName): Promise<Reply<SortResult>>;
  cancel(): Promise<Reply<null>>;
  settle(use: boolean): Promise<Reply<Snapshot>>;
  agents(choose?: AgentName): Promise<Reply<Agents>>;
  /** The folder as it would be handed over, file by file */
  folder(): Promise<Reply<FolderFile[]>>;
  find(words: string): Promise<Reply<Found[]>>;
  /** Where it was saved, or null when the person changed their mind */
  saveFolder(revision: number): Promise<Reply<string | null>>;
  copyFolder(revision: number): Promise<Reply<null>>;
  write(revision: number, agent: AgentName): Promise<Reply<Snapshot>>;
  draft(id: string): Promise<Reply<Draft>>;
  /** Copy a draft without its references */
  copyDraft(id: string): Promise<Reply<null>>;
  showDraft(id: string): Promise<Reply<null>>;
  openLink(key: string): Promise<Reply<null>>;
}

export const AGENT_LABEL: Record<AgentName, { name: string; to: string }> = {
  codex: { name: 'Codex', to: 'OpenAI' },
  claude: { name: 'Claude Code', to: 'Anthropic' },
};
