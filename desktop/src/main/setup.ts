import { homedir } from 'node:os';

import { getFilteredSubsetState } from '@storage/filtered-subset';
import { getWorkspaceRoot } from '@workspace/resolver';

import type {
  Counts,
  JiraLogin,
  JiraProject,
  FoundChannel,
  Place,
  ReadProgress,
  ReadResult,
  ReadSource,
  Start,
} from '../shared/types';
import { findProgram } from './agent';
import { openDrive, type OpenDrive, type OpenSlack } from './codex-apps';
import { GitHubReader } from './from-github';
import { GoogleDocsReader } from './from-google-docs';
import { JiraReader } from './from-jira';
import { SlackReader } from './from-slack';
import type { Person } from './log';
import { recentQuarters } from './period';
import { ProblemError } from './problem';
import { findTarget, type Target } from './target';

/** One read of one source, for one person's quarter */
export interface Job {
  /** Null when there is no profile yet */
  target: Target | null;
  period: string;
  /** Places to add to the settings, when the source has any */
  add: string[];
  signal: AbortSignal;
  progress: (now: Omit<ReadProgress, 'source'>) => void;
}

export interface Outcome {
  person: Person;
  counts: Counts;
  /** What was found and couldn't be read */
  missed: number;
  /** Why something may not have been found */
  problems: string[];
}

/**
 * Reads one source into a log. It writes only what the source says, the way
 * the command line stores it, under the log's lock, and records how the read
 * ended with `saveRead`.
 */
export interface SourceReader {
  read(job: Job): Promise<Outcome>;
  /** What went wrong, in words the person can act on */
  explain(error: unknown, signal: AbortSignal): ProblemError;
}

/**
 * Starting a log and adding to it, one source at a time. The one part of the
 * app that writes to a log.
 */
export class Setup {
  private readonly github = new GitHubReader();
  private readonly jira = new JiraReader();
  private readonly docs: GoogleDocsReader;
  private readonly slack: SlackReader;
  private readonly readers: Record<ReadSource, SourceReader>;
  private running: AbortController | null = null;

  constructor(openSlack: OpenSlack, drive: OpenDrive = openDrive) {
    this.docs = new GoogleDocsReader(drive);
    this.slack = new SlackReader(openSlack);
    this.readers = {
      github: this.github,
      jira: this.jira,
      'google-docs': this.docs,
      slack: this.slack,
    };
  }

  start(personId?: string): Start {
    const target = findTarget(personId);
    return {
      name: target?.person.name ?? null,
      report: target?.person.report ?? false,
      github: this.github.start(target),
      jira: this.jira.start(target),
      googleDocs: {
        account: target?.config.googleDocs?.account ?? null,
        codex: findProgram('codex') !== null,
      },
      slack: this.slack.start(target),
      ...recentQuarters(new Date()),
      folder: getWorkspaceRoot().replace(homedir(), '~'),
    };
  }

  async connectGitHub(token: string, personId?: string): Promise<Start> {
    return this.run(this.github, async () => {
      await this.github.connect(token, findTarget(personId));
      return this.start(personId);
    });
  }

  look(
    period: string,
    personId?: string,
  ): Promise<{ places: Place[]; problems: string[] }> {
    return this.run(this.github, (signal) =>
      this.github.look(findTarget(personId), period, signal),
    );
  }

  async connectJira(login: JiraLogin, personId?: string): Promise<Start> {
    return this.run(this.jira, async () => {
      await this.jira.connect(login, findTarget(personId));
      return this.start(personId);
    });
  }

  lookInJira(
    period: string,
    personId?: string,
  ): Promise<{ projects: JiraProject[]; problems: string[] }> {
    return this.run(this.jira, (signal) =>
      this.jira.look(findTarget(personId), period, signal),
    );
  }

  driveAccounts(personId?: string): Promise<string[]> {
    return this.run(this.docs, (signal) =>
      this.docs.accounts(findTarget(personId), signal),
    );
  }

  findChannels(
    period: string,
    progress: (now: ReadProgress) => void,
    personId?: string,
  ): Promise<{ channels: FoundChannel[]; unreadable: number }> {
    return this.run(this.slack, (signal) =>
      this.slack.look(findTarget(personId), period, signal, (now) =>
        progress({ ...now, source: 'slack' }),
      ),
    );
  }

  addFoundChannels(
    channels: { id: string; reason: string }[],
    personId?: string,
  ): Start {
    this.slack.add(findTarget(personId), channels);
    return this.start(personId);
  }

  /** Read a quarter into the person's log */
  read(
    source: ReadSource,
    period: string,
    add: string[],
    progress: (now: ReadProgress) => void,
    personId?: string,
  ): Promise<ReadResult> {
    const reader = this.readers[source];
    return this.run(reader, async (signal) => {
      const { person, ...result } = await reader.read({
        target: findTarget(personId),
        period,
        add,
        signal,
        progress: (now) => progress({ ...now, source }),
      });
      return {
        ...result,
        source,
        personId: person.id,
        filtered: getFilteredSubsetState(person.workLog).status !== 'none',
      };
    });
  }

  stop(): void {
    this.running?.abort();
  }

  /** One at a time, so there is never a question which one Stop stops */
  private async run<T>(
    reader: SourceReader,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (this.running)
      throw new ProblemError(
        'Something else is under way',
        'Try again when it’s done.',
      );
    const running = new AbortController();
    this.running = running;
    try {
      return await work(running.signal);
    } catch (error) {
      throw reader.explain(error, running.signal);
    } finally {
      this.running = null;
    }
  }
}
