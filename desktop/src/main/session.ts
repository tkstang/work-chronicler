import { createHash } from 'node:crypto';

import {
  AGENT_LABEL,
  type AgentName,
  type Draft,
  type Edit,
  type FolderFile,
  type Found,
  NONE,
  type Preview,
  ROUTINE,
  type Snapshot,
  type SortMode,
  type SortResult,
} from '../shared/types';
import { type Choices, loadChoices, saveChoices } from './choices';
import {
  clearUnfinished,
  draftPath,
  draftRequest,
  listDrafts,
  readDraft,
  saveDraft,
  withoutReferences,
} from './drafts';
import type { ReadFile } from './files';
import {
  asOneText,
  buildFolder,
  countWords,
  creditOf,
  findGaps,
  findMentions,
  findUnnamed,
  findWords,
  isTooLong,
} from './folder';
import {
  filterOf,
  listPeople,
  type LogRecord,
  type Person,
  readLog,
} from './log';
import { describeQuarter, quarterOf } from './period';
import { ProblemError } from './problem';
import { readGaps, readHere } from './reads';
import {
  applyAnswer,
  buildRequest,
  dropEmpty,
  isOff,
  mayGo,
  nextProjectId,
  rowOf,
  type SortRequest,
} from './sort';

/** Sends one request to an agent and returns its answer */
export type Ask = (
  agent: AgentName,
  text: string,
  signal: AbortSignal,
) => Promise<string>;

/** Changes whenever what a record says does */
const fingerprint = (record: LogRecord): string => {
  const { kind, title, text, state, where, date } = record;
  return createHash('sha256')
    .update(JSON.stringify([kind, title, text, state, where, date]))
    .digest('base64url')
    .slice(0, 12);
};

const looksOf = (records: LogRecord[]) =>
  Object.fromEntries(records.map((r) => [r.key, fingerprint(r)]));

/**
 * What the person has looked at. The first choice or request in a quarter is
 * made with everything on show that may go by then. Whatever comes later, or
 * is put back later, is new until they say they've looked.
 */
const looksBefore = ({ choices, records }: Opened): Choices['seen'] =>
  choices.seen ?? looksOf(records.filter(mayGo(choices)));

interface Opened {
  person: Person;
  period: string;
  periods: Snapshot['periods'];
  /** The whole log, as it was last read */
  log: LogRecord[];
  /** This period's records only */
  records: LogRecord[];
  unreadable: number;
  /** The saved filter the log was read with */
  filter: string;
  choices: Choices;
}

/**
 * What the window shows: one person's quarter. One at a time, so there is
 * never a question whose log an answer or a change belongs to.
 */
export class Session {
  private opened: Opened | null = null;
  private people: Person[] = [];
  private broken: string[] = [];
  private before: Choices | null = null;
  private proposal: Choices | null = null;
  private prepared: (SortRequest & { id: string; revision: number }) | null =
    null;
  private revision = 0;
  /** The log was written to, so what is kept of it is out of date */
  private stale = false;
  /** Counts the reads, to tell the latest from one that ends late */
  private reads = 0;
  private running: AbortController | null = null;

  constructor(private readonly ask: Ask) {}

  /**
   * Read a log. Without a person, the one the command line works on. Going to
   * another quarter of the same log doesn't read it again: a full one takes
   * seconds.
   */
  async open(personId?: string, periodId?: string): Promise<Snapshot> {
    this.cancel();
    const read = ++this.reads;
    const { people, currentId, broken } = listPeople();
    let person = people.find((p) => p.id === (personId ?? currentId));
    if (!person) {
      throw broken.length > 0
        ? new ProblemError(
            'Your profiles couldn’t be opened',
            `Their settings can’t be read: ${broken.join(', ')}. Run “work-chronicler status” in Terminal to see why.`,
          )
        : new ProblemError(
            'There’s no work log on this Mac yet',
            'Connect GitHub to start one.',
            'no-log',
          );
    }
    const { opened } = this;
    let log =
      opened?.person.id === person.id &&
      periodId &&
      periodId !== opened.period &&
      !this.stale &&
      filterOf(person) === opened.filter
        ? { ...opened, records: opened.log }
        : await readLog(person);
    if (!personId && log.records.length === 0) {
      // Nobody was asked for: start with somebody who has something to show
      for (const other of people) {
        const theirs = other === person ? log : await readLog(other);
        if (theirs.records.length === 0) continue;
        person = other;
        log = theirs;
        break;
      }
    }
    // A window closed during a read leaves it running, and a new one starts
    // its own
    if (read !== this.reads) {
      throw new ProblemError(
        'Another log was opened',
        'This one was still being read.',
        'cancelled',
      );
    }
    const { records, unreadable, filter } = log;
    const counts = new Map<string, number>();
    for (const { date } of records) {
      const quarter = quarterOf(date);
      counts.set(quarter, (counts.get(quarter) ?? 0) + 1);
    }
    const periods = [...counts]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([id, count]) => ({ id, label: describeQuarter(id).label, count }));
    const period = periods.find((p) => p.id === periodId) ?? periods[0];
    if (!period) {
      throw new ProblemError(
        `${person.name}’s log is empty`,
        'Get some work first.',
        'no-log',
      );
    }
    const choices = loadChoices(person, period.id);
    clearUnfinished(person);
    // Only now that everything could be read does it replace what is shown
    this.stale = false;
    this.cancel();
    this.people = people;
    this.broken = broken;
    this.before = null;
    this.proposal = null;
    this.opened = {
      person,
      period: period.id,
      periods,
      log: records,
      records: records.filter((r) => quarterOf(r.date) === period.id),
      unreadable,
      filter,
      choices,
    };
    this.revision += 1;
    return this.snapshot();
  }

  /** Something new was read into a log: open it from the disk next time */
  forget(): void {
    this.stale = true;
  }

  edit(edit: Edit): Snapshot {
    this.checkSettled();
    const { choices, records } = this.current();
    const project = (id: string) => {
      const found = choices.projects.find((p) => p.id === id);
      if (!found) throw new ProblemError('That project isn’t there any more');
      return found;
    };
    const known = new Set(records.map((r) => r.key));
    /** Records that go somewhere else stay out if their project was */
    const stayOut = (keys: string[]) => {
      const out = keys.filter((key) => {
        const row = rowOf(key, choices);
        return row !== ROUTINE && choices.rowsOut.includes(row);
      });
      return [...new Set([...choices.out, ...out])];
    };
    const move = (
      key: string,
      to: string | null,
      projects = choices.projects,
    ) => {
      if (!records.some((r) => r.key === key))
        throw new ProblemError('That record isn’t in this quarter');
      const placed = { ...choices.placed, [key]: to };
      return dropEmpty({
        ...choices,
        projects,
        placed,
        moved: [...new Set([...choices.moved, key])],
        out: stayOut([key]),
      });
    };
    const change = (): Choices => {
      switch (edit.type) {
        case 'move':
          if (edit.to !== null && edit.to !== ROUTINE) project(edit.to);
          return move(edit.key, edit.to);
        case 'move-to-new': {
          const id = nextProjectId(choices);
          return move(edit.key, id, [
            ...choices.projects,
            { id, name: 'New project', about: '', kept: true, named: true },
          ]);
        }
        case 'rename': {
          project(edit.id);
          const name = edit.name.replace(/\s+/g, ' ').trim().slice(0, 80);
          if (!name) throw new ProblemError('A project needs a name');
          return {
            ...choices,
            projects: choices.projects.map((p) =>
              p.id === edit.id ? { ...p, name, kept: true, named: true } : p,
            ),
          };
        }
        case 'merge': {
          project(edit.from);
          project(edit.into);
          if (edit.from === edit.into) return choices;
          const { [edit.from]: also, ...said } = choices.said;
          if (
            also &&
            choices.rowsOut.includes(edit.from) &&
            !choices.rowsOut.includes(edit.into)
          )
            throw new ProblemError(
              'What you wrote about it would come back in',
              'You left this project out, and there’s a sentence of yours about it. Clear the sentence or put the project back, then merge.',
            );
          if (also)
            said[edit.into] = [said[edit.into], also].filter(Boolean).join(' ');
          return {
            ...choices,
            said,
            out: stayOut(
              Object.keys(choices.placed).filter(
                (key) => choices.placed[key] === edit.from,
              ),
            ),
            placed: Object.fromEntries(
              Object.entries(choices.placed).map(([key, id]) => [
                key,
                id === edit.from ? edit.into : id,
              ]),
            ),
            projects: choices.projects
              .filter((p) => p.id !== edit.from)
              .map((p) => (p.id === edit.into ? { ...p, kept: true } : p)),
          };
        }
        case 'tick':
          return {
            ...choices,
            off: edit.on
              ? choices.off.filter((place) => place !== edit.place)
              : [...new Set([...choices.off, edit.place])],
          };
        case 'leave-out': {
          const named = new Set(edit.keys);
          const keys = new Set(edit.keys.filter((key) => known.has(key)));
          return {
            ...choices,
            files: choices.files.map((file) =>
              named.has(file.id) ? { ...file, inFolder: !edit.out } : file,
            ),
            out: edit.out
              ? [...new Set([...choices.out, ...keys])]
              : choices.out.filter((key) => !keys.has(key)),
          };
        }
        case 'row':
          if (edit.id !== NONE && edit.id !== ROUTINE) project(edit.id);
          return {
            ...choices,
            rowsOut: edit.on
              ? choices.rowsOut.filter((id) => id !== edit.id)
              : [...new Set([...choices.rowsOut, edit.id])],
          };
        case 'credit':
          if (!known.has(edit.key))
            throw new ProblemError('That record isn’t in this quarter');
          return {
            ...choices,
            credit: { ...choices.credit, [edit.key]: edit.credit },
          };
        case 'say': {
          project(edit.id);
          const said = { ...choices.said };
          const text = edit.text.replace(/\s+/g, ' ').trim().slice(0, 1000);
          if (text) said[edit.id] = text;
          else delete said[edit.id];
          return {
            ...choices,
            said,
          };
        }
        case 'ask':
          return {
            ...choices,
            questions: edit.text
              .replace(/\r\n?/g, '\n')
              .trim()
              .slice(0, 10_000),
          };
        case 'mark':
          return {
            ...choices,
            files: choices.files.map((file) =>
              file.id === edit.id ? { ...file, mark: edit.mark } : file,
            ),
          };
        case 'remove-file':
          return {
            ...choices,
            files: choices.files.filter((file) => file.id !== edit.id),
          };
        case 'seen':
          // Only what is on show: something that is out now and comes back
          // later still needs a look
          return {
            ...choices,
            seen: {
              ...choices.seen,
              ...looksOf(records.filter(mayGo(choices))),
            },
          };
      }
    };
    const changed = change();
    if (changed !== choices) this.replace(changed);
    return this.snapshot();
  }

  /** Whose log is open, and which quarter of it */
  where(): string {
    const { person, period } = this.current();
    return `${person.id} ${period}`;
  }

  /**
   * Keep files that were read for a quarter, apart from its folder.
   *
   * @throws {ProblemError} When another quarter was opened since
   */
  addFiles(where: string, read: ReadFile[]): Snapshot {
    if (where !== this.where())
      throw new ProblemError(
        'The files weren’t added',
        'You went to another person or quarter in the meantime. Add them again where they belong.',
      );
    this.checkSettled();
    if (read.length === 0) return this.snapshot();
    const { choices } = this.current();
    const last = Math.max(
      0,
      ...choices.files.map(({ id }) => Number(id.replace('file:', ''))),
    );
    this.replace({
      ...choices,
      files: [
        ...choices.files,
        ...read.map((file, i) => ({
          ...file,
          id: `file:${last + 1 + i}`,
          mark: 'background' as const,
          inFolder: false,
        })),
      ],
    });
    return this.snapshot();
  }

  /** Take back the last change, once */
  undo(): Snapshot {
    if (this.before && !this.proposal) {
      this.replace(this.before);
      this.before = null;
    }
    return this.snapshot();
  }

  /** What a sort would send. {@link sort} sends exactly this. */
  preview(mode: SortMode): Preview {
    const { choices, records, period } = this.current();
    const { months, label } = describeQuarter(period);
    const request = buildRequest(
      records,
      choices,
      mode,
      `${months} ${label.slice(-4)}`,
    );
    const id = `${this.revision}-${mode}`;
    this.prepared = { ...request, id, revision: this.revision };
    return { id, intro: request.intro, lines: request.lines };
  }

  async sort(previewId: string, agent: AgentName): Promise<SortResult> {
    const { prepared } = this;
    if (
      !prepared ||
      prepared.id !== previewId ||
      prepared.revision !== this.revision ||
      this.proposal
    ) {
      throw new ProblemError(
        'The list has changed',
        'Have another look at what would be sent, then sort again.',
      );
    }
    this.checkFilter();
    if (this.running) throw new ProblemError('It’s already sorting');
    if (prepared.lines.length === 0)
      throw new ProblemError('There’s nothing to sort');
    const reply = await this.run(
      agent,
      `${prepared.intro}\n${prepared.lines.join('\n')}`,
    );
    if (prepared.revision !== this.revision) {
      throw new ProblemError(
        'Your changes were kept instead',
        `You changed something while ${AGENT_LABEL[agent].name} was sorting, so its answer wasn’t used. Sort again when you’re ready.`,
      );
    }
    const { choices } = this.current();
    const result = applyAnswer(choices, prepared, reply);
    if (prepared.mode === 'all' && this.isSorted(choices)) {
      this.proposal = result.choices;
    } else {
      this.replace(result.choices);
    }
    return { snapshot: this.snapshot(), unclear: result.unclear };
  }

  /** One request at a time. An answer that comes after Stop is dropped. */
  private async run(agent: AgentName, text: string): Promise<string> {
    const opened = this.current();
    if (!opened.choices.seen) {
      // Whatever becomes of the request, this is what the person had seen
      const choices = { ...opened.choices, seen: looksBefore(opened) };
      saveChoices(opened.person, opened.period, choices);
      opened.choices = choices;
    }
    const running = new AbortController();
    this.running = running;
    let reply: string;
    try {
      reply = await this.ask(agent, text, running.signal);
    } finally {
      if (this.running === running) this.running = null;
    }
    if (running.signal.aborted)
      throw new ProblemError('Stopped', 'Nothing has changed.', 'cancelled');
    return reply;
  }

  cancel(): void {
    this.running?.abort();
    this.running = null;
  }

  /** Use the new suggestion, or keep what was there */
  settle(use: boolean): Snapshot {
    if (this.proposal && use) this.replace(this.proposal);
    this.proposal = null;
    return this.snapshot();
  }

  /** The folder as it is now, file by file */
  folder(): FolderFile[] {
    const { person, period, records } = this.current();
    const choices = this.shown();
    return buildFolder({
      name: person.name,
      report: person.report,
      period: describeQuarter(period),
      records,
      choices,
      gaps: this.gaps(choices),
    });
  }

  /**
   * The folder to hand over: the one the window showed.
   *
   * @throws {ProblemError} When something has changed since
   */
  handOver(revision: number): {
    name: string;
    files: FolderFile[];
    text: string;
  } {
    if (revision !== this.revision || this.proposal)
      throw new ProblemError(
        'The folder has changed',
        'Have another look at it, then try again.',
      );
    this.checkFilter();
    const { person, period } = this.current();
    const files = this.folder();
    return {
      name: `${person.name.replace(/[^\p{L}\p{N} -]+/gu, ' ').trim()} ${describeQuarter(period).label}`,
      files,
      text: asOneText(files),
    };
  }

  /**
   * Have an agent write a draft from a copy of the folder as it is now, and
   * save both. Changes made while it writes don't touch that copy.
   */
  async write(revision: number, agent: AgentName): Promise<Snapshot> {
    const { files } = this.handOver(revision);
    const { person, period, records, choices } = this.current();
    if (this.running) throw new ProblemError('It’s already busy');
    if (
      !records.some(mayGo(choices)) &&
      !choices.files.some((file) => file.inFolder)
    )
      throw new ProblemError('The folder is empty');
    if (this.fresh(choices).length > 0)
      throw new ProblemError(
        'There are records you haven’t looked at',
        'Nothing was sent. Go through what’s new first.',
      );
    if (isTooLong(files))
      throw new ProblemError(
        'That’s too much for one draft',
        'Leave out some projects, or save the folder and give it to an agent that can open files.',
      );
    const reply = await this.run(agent, draftRequest(files));
    saveDraft(person, period, agent, files, reply);
    return this.snapshot();
  }

  draft(id: string): Draft {
    const { person, period } = this.current();
    return readDraft(person, period, id, this.folder());
  }

  draftPath(id: string): string {
    const { person, period } = this.current();
    return draftPath(person, period, id);
  }

  draftToCopy(id: string): string {
    return withoutReferences(this.draft(id).text);
  }

  find(words: string): Found[] {
    return findWords(this.current().records, this.shown().files, words);
  }

  /** The address of a record in this quarter */
  link(key: string): string | null {
    return this.current().records.find((r) => r.key === key)?.url ?? null;
  }

  private current(): Opened {
    if (!this.opened) throw new ProblemError('No log is open');
    return this.opened;
  }

  /** The choices the window shows: a suggestion, while there is one */
  private shown(): Choices {
    return this.proposal ?? this.current().choices;
  }

  private checkSettled(): void {
    if (this.proposal)
      throw new ProblemError(
        'Pick one first',
        'Use the new suggestion or keep what you had, then make changes.',
      );
  }

  private checkFilter(): void {
    const { person, filter } = this.current();
    if (filterOf(person) !== filter) {
      throw new ProblemError(
        'Your saved filter has changed',
        'Nothing was handed over. Read the log again to see what would go now.',
      );
    }
  }

  /** Records that would go and that the person hasn't seen as they are now */
  private fresh(choices: Choices): string[] {
    const { seen } = choices;
    if (!seen) return [];
    return this.current()
      .records.filter(mayGo(choices))
      .filter((r) => seen[r.key] !== fingerprint(r))
      .map((r) => r.key);
  }

  private gaps(choices: Choices): string[] {
    const { person, log, records, period, unreadable } = this.current();
    const quarter = describeQuarter(period);
    return [
      ...findGaps(
        log,
        records,
        choices,
        quarter,
        unreadable,
        person.report,
        readHere(person, quarter),
      ),
      ...readGaps(person, quarter, choices.off),
    ];
  }

  private replace(choices: Choices): void {
    const opened = this.current();
    const kept = { ...choices, seen: choices.seen ?? looksBefore(opened) };
    saveChoices(opened.person, opened.period, kept);
    this.before = opened.choices;
    opened.choices = kept;
    this.revision += 1;
  }

  private isSorted(choices: Choices): boolean {
    return Object.keys(choices.placed).length > 0;
  }

  private snapshot(): Snapshot {
    const { person, period, periods, records, unreadable } = this.current();
    const shown = this.shown();
    const goes = mayGo(shown);
    const folder = this.folder();
    const out = new Set(shown.out);
    return {
      people: this.people.map(({ id, name, note }) => ({ id, name, note })),
      personId: person.id,
      periods,
      period: describeQuarter(period),
      records: records.map((record) => ({
        key: record.key,
        kind: record.kind,
        source: record.source,
        place: record.place,
        where: record.where,
        date: record.date,
        title: record.title,
        done: record.done,
        hasLink: record.url !== null,
        status: record.hidden
          ? 'hidden'
          : isOff(record, shown.off)
            ? 'off'
            : 'in',
        project: shown.placed[record.key],
        credit: creditOf(record, shown),
        out: out.has(record.key),
        inFolder: goes(record),
      })),
      projects: shown.projects.map(({ id, name, about }) => ({
        id,
        name,
        about,
      })),
      off: shown.off,
      rowsOut: shown.rowsOut,
      said: shown.said,
      questions: shown.questions,
      files: shown.files.map(({ text, ...file }) => ({
        ...file,
        words: countWords([{ path: '', text }]),
      })),
      fresh: this.fresh(shown),
      drafts: listDrafts(person, period),
      gaps: this.gaps(shown),
      mentions: findMentions(records, shown),
      unnamed: findUnnamed(records, shown),
      words: countWords(folder),
      tooLong: isTooLong(folder),
      sorted: this.isSorted(shown),
      proposal: this.proposal !== null,
      canUndo: this.before !== null && this.proposal === null,
      unreadable,
      brokenProfiles: this.broken,
      revision: this.revision,
    };
  }
}
