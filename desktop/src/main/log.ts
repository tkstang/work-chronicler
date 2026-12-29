import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { getOutputDirectory } from '@config/loader';
import { getFilteredSubsetState } from '@storage/filtered-subset';
import { DIRECTORIES } from '@storage/paths';
import {
  ImportInProgressError,
  readAllPRReviews,
  readAllPRs,
  readAllTickets,
  scanImportedRecords,
} from '@storage/reader';
import {
  getImportedRecordIdentity,
  importedRecordIdentityKey,
} from '@wc-types/imported-record';
import {
  getReviewActivityDates,
  splitReviewRecordsByReviewer,
} from '@wc-types/pr-review';
import { getActiveProfile } from '@workspace/global-config';
import { listProfiles, loadProfileConfig } from '@workspace/profile-manager';
import { listReports } from '@workspace/report-manager';
import {
  getProfileConfigPath,
  getProfileDir,
  getReportWorkLogDir,
  isManagerMode,
} from '@workspace/resolver';

import type { RecordKind, Source } from '../shared/types';
import { quarterOf } from './period';
import { ProblemError } from './problem';

/** One person whose log can be opened: the owner of a profile, or a report */
export interface Person {
  id: string;
  name: string;
  note: string;
  workLog: string;
  /** Where this app keeps the person's choices, beside the log */
  choicesDir: string;
  /** Where drafts go, beside the ones the skills write */
  outputsDir: string;
  /** Somebody who reports to the person using the app */
  report: boolean;
  /** Reviews by anyone else are not this person's */
  github: string | undefined;
}

export interface LogRecord {
  key: string;
  kind: RecordKind;
  source: Source;
  /** The place's lasting identity: a Slack channel keeps its ID when renamed */
  place: string;
  /** What the place is called */
  where: string;
  date: string;
  title: string;
  url: string | null;
  /** Merged or resolved */
  done: boolean;
  /** How it ended, in words: "merged", "approved" */
  state: string;
  /** What it says, on one line and cut short */
  text: string;
  /** When an import skill read it at its source */
  capturedAt: string | null;
  hidden: boolean;
}

/** A title can hold line breaks; a request has one line per record */
export const oneLine = (text: string, max: number) => {
  const line = text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const chars = [...line];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : line;
};
const MAX_TITLE = 200;
/** How much of a message is its "start" */
const MAX_MESSAGE = 120;
/** How much of each kind goes into the folder, in characters */
export const MAX_TEXT = {
  change: 600,
  review: 600,
  message: 1000,
  document: 1500,
};
/** Pull request templates explain themselves in comments nobody sees */
const withoutComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, ' ');
const REVIEW_STATES = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'asked for changes',
  COMMENTED: 'commented',
  DISMISSED: 'reviewed',
};

export function listPeople(): {
  people: Person[];
  currentId: string | null;
  broken: string[];
} {
  const people: Person[] = [];
  const broken: string[] = [];
  let active: string | null = null;
  try {
    active = getActiveProfile();
  } catch {
    // A broken global config only costs the choice of who is shown first
  }
  let currentId: string | null = null;
  for (const profile of listProfiles()) {
    const before = people.length;
    try {
      if (isManagerMode(profile)) {
        for (const report of listReports(profile)) {
          people.push({
            id: `report:${profile}/${report.id}`,
            name: report.name,
            note: `Reports to you, in ${profile}`,
            workLog: getReportWorkLogDir(profile, report.id),
            choicesDir: join(
              getProfileDir(profile),
              'reports',
              report.id,
              'desktop',
            ),
            outputsDir: join(
              getProfileDir(profile),
              'reports',
              report.id,
              'outputs',
            ),
            report: true,
            github: report.github,
          });
        }
      } else {
        const config = loadProfileConfig(profile);
        people.push({
          id: `own:${profile}`,
          name: config.github.username || profile,
          note: `Your own work, in ${profile}`,
          workLog: getOutputDirectory(config, getProfileConfigPath(profile)),
          choicesDir: join(getProfileDir(profile), 'desktop'),
          outputsDir: join(getProfileDir(profile), 'outputs'),
          report: false,
          github: config.github.username || undefined,
        });
      }
    } catch {
      broken.push(profile);
    }
    if (profile === active) currentId = people[before]?.id ?? null;
  }
  return { people, currentId: currentId ?? people[0]?.id ?? null, broken };
}

/** How many record files a directory holds, whatever is in them */
function countFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { recursive: true }).filter((name) =>
    String(name).endsWith('.md'),
  ).length;
}

async function readDirectory(
  dir: string,
  github: string | undefined,
): Promise<{ records: Omit<LogRecord, 'hidden'>[]; unreadable: number }> {
  const records: Omit<LogRecord, 'hidden'>[] = [];
  let unreadable = 0;
  const add = (record: Omit<LogRecord, 'hidden'>) => {
    const time = new Date(record.date);
    if (Number.isNaN(time.getTime())) unreadable += 1;
    else records.push({ ...record, date: time.toISOString().slice(0, 10) });
  };

  const strict = { strict: true };
  const prs = await readAllPRs(dir, strict);
  const reviews = await readAllPRReviews(dir, strict);
  const tickets = await readAllTickets(dir, strict);
  const imported = scanImportedRecords(dir);
  unreadable +=
    countFiles(join(dir, DIRECTORIES.PULL_REQUESTS)) -
    prs.length +
    (countFiles(join(dir, DIRECTORIES.PR_REVIEWS)) - reviews.length) +
    (countFiles(join(dir, DIRECTORIES.JIRA)) - tickets.length) +
    imported.skipped.length;

  for (const { frontmatter: pr, body } of prs) {
    add({
      key: `change:${pr.org}/${pr.repository}#${pr.prNumber}`.toLowerCase(),
      kind: 'change',
      source: 'github',
      place: `github|${pr.org}/${pr.repository}`.toLowerCase(),
      where: `${pr.org}/${pr.repository}`,
      date: pr.mergedAt ?? pr.createdAt,
      title: oneLine(pr.title, MAX_TITLE),
      url: pr.url,
      done: pr.mergedAt !== null,
      state: pr.state === 'closed' ? 'closed without merging' : pr.state,
      text: oneLine(withoutComments(body), MAX_TEXT.change),
      capturedAt: null,
    });
  }
  for (const { frontmatter } of splitReviewRecordsByReviewer(reviews, github)
    .own) {
    const { pr } = frontmatter;
    // One file can hold reviews from several quarters: the entries have the
    // dates, not the file
    const first = new Map<string, string>();
    for (const date of getReviewActivityDates(frontmatter)) {
      const quarter = quarterOf(new Date(date).toISOString());
      if (!first.has(quarter)) first.set(quarter, date);
    }
    for (const [quarter, date] of first) {
      const inQuarter = (day: string) =>
        quarterOf(new Date(day).toISOString()) === quarter;
      const reviews = frontmatter.reviews.filter((r) =>
        inQuarter(r.submittedAt),
      );
      const comments = frontmatter.comments.filter((c) =>
        inQuarter(c.createdAt),
      );
      add({
        key: `review:${pr.org}/${pr.repository}#${pr.prNumber}`.toLowerCase(),
        kind: 'review',
        source: 'github',
        place: `github|${pr.org}/${pr.repository}`.toLowerCase(),
        where: `${pr.org}/${pr.repository}`,
        date,
        title: oneLine(pr.title, MAX_TITLE),
        url: pr.url,
        done: false,
        state:
          [...new Set(reviews.map((r) => REVIEW_STATES[r.state]))].join(', ') ||
          'commented',
        text: oneLine(
          [...reviews, ...comments].map((entry) => entry.body).join(' '),
          MAX_TEXT.review,
        ),
        capturedAt: null,
      });
    }
  }
  for (const { frontmatter: ticket } of tickets) {
    add({
      key: `ticket:${ticket.org}/${ticket.key}`,
      kind: 'ticket',
      source: 'jira',
      place: `jira|${ticket.org}/${ticket.project}`,
      where: ticket.project,
      date: ticket.resolvedAt ?? ticket.createdAt,
      title: oneLine(`${ticket.key} ${ticket.summary}`, MAX_TITLE),
      url: ticket.url,
      done: ticket.resolvedAt !== null,
      state: oneLine(ticket.status, 40),
      text: '',
      capturedAt: null,
    });
  }
  for (const { frontmatter: record, body } of imported.records) {
    const message = record.type === 'message' ? record.message : null;
    add({
      key: `${record.type}:${importedRecordIdentityKey(getImportedRecordIdentity(record))}`,
      kind: record.type,
      source: record.source,
      place: `${record.source}|${record.sourceAccount}${message ? `/${message.container.id}` : ''}`,
      where: message
        ? message.container.name
          ? `#${message.container.name}`
          : message.container.id
        : 'Google Docs',
      date: record.occurredAt,
      title:
        record.type === 'document'
          ? oneLine(record.document.title, MAX_TITLE)
          : oneLine(body, MAX_MESSAGE),
      // An import skill may leave out the address, but the ID gives it
      url:
        record.url ??
        (record.source === 'google-docs'
          ? `https://docs.google.com/document/d/${record.sourceId}`
          : null),
      done: false,
      state: record.type === 'document' ? 'owned' : 'written',
      text: oneLine(body, MAX_TEXT[record.type]),
      capturedAt: record.capturedAt,
    });
  }
  return { records, unreadable };
}

/** Which saved filter a log has: it changes with every filter run */
export function filterOf(person: Pick<Person, 'workLog'>): string {
  const subset = getFilteredSubsetState(person.workLog);
  return subset.status === 'selected' ? subset.generation : subset.status;
}

/**
 * Every record in a person's log. Nothing is written. With a saved filter,
 * the records are the filter's own copies, as for every other command, and
 * what it leaves out is there too, marked as hidden.
 *
 * @throws {ProblemError} While another run is changing the log
 */
export async function readLog(
  person: Pick<Person, 'workLog' | 'github'>,
): Promise<{ records: LogRecord[]; unreadable: number; filter: string }> {
  try {
    const filter = filterOf(person);
    const subset = getFilteredSubsetState(person.workLog);
    if (subset.status === 'interrupted') {
      throw new ProblemError(
        'The log is being changed',
        'A work-chronicler filter run is under way, or was stopped halfway. Try again when it’s done. If none is running, run it again in Terminal.',
      );
    }
    const { records, unreadable } = await readDirectory(
      person.workLog,
      person.github,
    );
    const filtered =
      subset.status === 'selected'
        ? await readDirectory(subset.dir, person.github)
        : null;
    const visible = filtered?.records ?? records;
    // A review counts once in each quarter, and a filter can hold only one
    const inQuarter = (record: Omit<LogRecord, 'hidden'>) =>
      `${quarterOf(record.date)} ${record.key}`;
    const shown = new Set(visible.map(inQuarter));
    return {
      records: [
        ...visible.map((record) => ({ ...record, hidden: false })),
        ...records
          .filter((record) => !shown.has(inQuarter(record)))
          .map((record) => ({ ...record, hidden: true })),
      ].sort(
        (a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key),
      ),
      unreadable: unreadable + (filtered?.unreadable ?? 0),
      filter,
    };
  } catch (error) {
    if (error instanceof ProblemError) throw error;
    if (error instanceof ImportInProgressError) {
      throw new ProblemError(
        'The log is being changed',
        'A work-chronicler import is under way, or was stopped halfway. Try again when it’s done. If none is running, run it again in Terminal.',
        'failed',
        { cause: error },
      );
    }
    throw new ProblemError(
      'This log couldn’t be read',
      error instanceof Error ? error.message : String(error),
      'failed',
      { cause: error },
    );
  }
}
