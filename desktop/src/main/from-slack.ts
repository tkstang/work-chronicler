import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runImport } from '@core/import/index';
import { serializeImportedRecord } from '@core/import/record-file';
import { checkSourceRules } from '@core/import/sources';
import { scanImportedRecords } from '@storage/reader';
import { ensureDirectory } from '@storage/writer';
import type { ImportedRecord, ImportSubject } from '@wc-types/imported-record';
import type { SlackSettings } from '@wc-types/slack';

import type { FoundChannel, Start } from '../shared/types';
import { findProgram } from './agent';
import type { OpenSlack, SlackLink } from './codex-slack';
import { describeQuarter } from './period';
import { ProblemError } from './problem';
import { saveRead } from './reads';
import type { Job, Outcome, SourceReader } from './setup';
import { addFoundChannels } from './slack';
import { type FoundMessage, parsePage, toRecord } from './slack-messages';
import type { Target } from './target';

/** Slack gives no more than this for one search */
const MAX_PAGES = 20;
const PAGE_SIZE = 20;
/**
 * Messages that go into the log at once. Storing them safely takes about
 * 20 ms each, and the window waits for that.
 */
const BATCH = 40;
const DAY = 86_400;

/** Times in seconds. The second one is the first that is out. */
interface Range {
  from: number;
  to: number;
}

interface Found {
  user: string;
  /** The first part of the workspace's address */
  workspace: string;
  channels: Map<string, FoundChannel>;
}

/** A quarter up to now, in seconds: from its first to after its last */
export function secondsOf(period: string, now: Date): Range {
  const { start, end } = describeQuarter(period);
  const at = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
  return {
    from: at(start),
    to: Math.min(at(end) + DAY, Math.floor(now.getTime() / 1000)),
  };
}

/**
 * Everything somebody wrote in one public channel, or in all of them, between
 * two times. When a search has no more pages to give, the next one goes on
 * from the last message.
 */
export async function* readMessages(
  link: SlackLink,
  user: string,
  channel: string | null,
  { from, to }: Range,
): AsyncGenerator<{
  messages: FoundMessage[];
  unreadable: number;
  at: number;
}> {
  const seen = new Set<string>();
  let after = from;
  for (;;) {
    let cursor: string | null = null;
    let last = after;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { messages, unreadable, next } = parsePage(
        await link.search({ user, channel, from: after, to, cursor }),
      );
      const fresh = messages.filter(({ author, channel: { id }, ts }) => {
        const name = `${id}/${ts}`;
        const known = seen.has(name) || Number(ts) < from || Number(ts) >= to;
        seen.add(name);
        // The search also gives what Slack's own bots say about somebody
        return !known && author === user;
      });
      last = Math.max(
        last,
        ...messages.map(({ ts }) => Math.floor(Number(ts))),
      );
      cursor = next;
      // The last page there can be is full: whatever it says, there may be more
      const cut =
        page === MAX_PAGES - 1 && messages.length + unreadable === PAGE_SIZE;
      yield { messages: fresh, unreadable, at: cursor || cut ? last : to };
      if (!cursor && !cut) return;
    }
    // Hundreds of messages in one second would be somebody's program
    after = Math.max(last, after + 1);
  }
}

/** The person's own messages from Slack, read through their Codex */
export class SlackReader implements SourceReader {
  /** What the window may add: channels that were found, by whose log */
  private readonly found = new Map<string, Found>();

  constructor(private readonly open: OpenSlack) {}

  start(target: Target | null): Start['slack'] {
    return {
      codex: findProgram('codex') !== null,
      channels: (target?.config.slack?.channels ?? []).map(
        ({ id, name, private: hidden }) => ({ id, name, private: hidden }),
      ),
    };
  }

  /**
   * The public channels the person wrote in during a quarter. Their messages
   * are looked at for the channel's name and thrown away.
   */
  async look(
    target: Target | null,
    period: string,
    signal: AbortSignal,
    progress: Job['progress'],
  ): Promise<{ channels: FoundChannel[]; unreadable: number }> {
    const { person, config } = this.own(target);
    const range = secondsOf(period, new Date());
    const link = await this.open(signal);
    try {
      const user = await this.whose(link, config.slack?.user);
      let unreadable = 0;
      const channels = new Map<string, FoundChannel>();
      const workspaces = new Map<string, string>();
      for await (const page of readMessages(link, user, null, range)) {
        const { messages, at } = page;
        unreadable += page.unreadable;
        for (const { channel, link: address } of messages) {
          const known = channels.get(channel.id);
          channels.set(channel.id, {
            ...channel,
            messages: (known?.messages ?? 0) + 1,
            known:
              config.slack?.channels.some((c) => c.id === channel.id) ?? false,
          });
          workspaces.set(
            channel.id,
            new URL(address).hostname.split('.')[0] ?? '',
          );
        }
        progress({
          done: Math.floor((at - range.from) / DAY),
          total: Math.ceil((range.to - range.from) / DAY),
          counts: {},
          places: [],
        });
      }
      // A log takes messages from one workspace. Its messages may be on the
      // address of another one in the same company, and an import refuses
      // those.
      const counts = new Map<string, number>();
      for (const name of workspaces.values())
        counts.set(name, (counts.get(name) ?? 0) + 1);
      const configured = config.slack?.workspace;
      const workspace =
        configured ?? [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? '';
      const fits = (id: string) =>
        /^[TE][A-Z0-9]+$/.test(workspace) || workspaces.get(id) === workspace;
      for (const id of channels.keys()) if (!fits(id)) channels.delete(id);
      this.found.set(person.id, { user, workspace, channels });
      return {
        channels: [...channels.values()].sort(
          (a, b) => b.messages - a.messages,
        ),
        unreadable,
      };
    } finally {
      link.close();
    }
  }

  /** Save channels that {@link look} found, each with the person's reason */
  add(target: Target | null, chosen: { id: string; reason: string }[]): void {
    const { person } = this.own(target);
    const found = this.found.get(person.id);
    const channels = chosen.map(({ id, reason }) => {
      const channel = found?.channels.get(id);
      if (!channel) throw new ProblemError('Look for your channels again');
      return { id, name: channel.name, reason };
    });
    if (found) addFoundChannels(person.id, found, channels);
  }

  async read({ target, period, signal, progress }: Job): Promise<Outcome> {
    return this.readBetween(
      this.own(target),
      period,
      secondsOf(period, new Date()),
      signal,
      progress,
    );
  }

  /** {@link read}, for part of a quarter */
  async readBetween(
    { person, config }: Target,
    period: string,
    range: Range,
    signal: AbortSignal,
    progress: Job['progress'],
  ): Promise<Outcome> {
    const settings = config.slack;
    const open = settings?.channels.filter((channel) => !channel.private) ?? [];
    if (!settings || open.length === 0)
      throw new ProblemError(
        'No Slack channels are chosen',
        'Pick the channels that belong in your log first.',
      );
    const subject: ImportSubject = { kind: 'ic' };
    const places = new Map<string, number>();
    let kept = 0;
    let held = 0;
    let missed = 0;
    /** Not in the log yet, so not counted either */
    let batch: { record: Buffer; place: string }[] = [];
    const stored = storedMessages(person.workLog);
    const count = (place: string) => {
      kept += 1;
      places.set(place, (places.get(place) ?? 0) + 1);
    };
    const store = () => {
      const now = batch;
      batch = [];
      if (now.length === 0) return;
      importBatch(
        now.map(({ record }) => record),
        person.workLog,
        settings,
        subject,
      );
      for (const { place } of now) count(place);
    };
    const tell = (done: number) =>
      progress({
        done,
        total: open.length,
        inChannels: true,
        counts: kept > 0 ? { message: kept } : {},
        places: [...places].sort(([, a], [, b]) => b - a),
      });
    const save = (finished: boolean) =>
      saveRead(person, 'slack', period, { finished, missed, problems: [] });

    let at = 0;
    const link = await this.open(signal);
    try {
      const user = await this.whose(link, settings.user);
      save(false);
      // One channel at a time, so that nothing from any other one is asked for
      for (const [i, channel] of open.entries()) {
        for await (const page of readMessages(link, user, channel.id, range)) {
          signal.throwIfAborted();
          missed += page.unreadable;
          for (const message of page.messages) {
            const made = toRecord(message, settings, subject, new Date());
            if (made === 'secret') held += 1;
            if (typeof made === 'string') continue;
            const { record, body } = made;
            const place = `#${channel.name}`;
            const have = stored.get(record.sourceId);
            if (have?.content === contentOf(record, body)) {
              count(place);
              continue;
            }
            // A new reply doesn't make it another message
            if (have?.body === body) record.updatedAt = have.updatedAt;
            // One that an import would refuse must not stop the others
            const refused = checkSourceRules(
              record,
              { target: subject, settings: { slack: settings } },
              body,
            );
            if (refused.length > 0) missed += 1;
            else
              batch.push({
                record: serializeImportedRecord(record, body),
                place,
              });
          }
          if (batch.length >= BATCH) store();
          at = i + (page.at - range.from) / (range.to - range.from);
          tell(at);
        }
        store();
        tell(i + 1);
      }
      save(true);
    } catch (error) {
      // What was read so far is kept, whatever stopped it
      store();
      tell(at);
      throw error;
    } finally {
      link.close();
    }
    return {
      person,
      counts: kept > 0 ? { message: kept } : {},
      missed,
      problems:
        held > 0
          ? [
              `${held} ${held === 1 ? 'message looks' : 'messages look'} like ${held === 1 ? 'it has' : 'they have'} a password or key in ${held === 1 ? 'it' : 'them'}, so ${held === 1 ? 'it was' : 'they were'} left in Slack.`,
            ]
          : [],
    };
  }

  explain(error: unknown, signal: AbortSignal): ProblemError {
    if (signal.aborted)
      return new ProblemError(
        'Stopped',
        'What was read so far is kept.',
        'cancelled',
      );
    if (error instanceof ProblemError) return error;
    return new ProblemError(
      'Slack couldn’t be read',
      `${error instanceof Error ? error.message : String(error)}. What was read so far is kept.`,
      'failed',
      { cause: error },
    );
  }

  /**
   * The member ID to look for. Slack answers for whoever is signed in there,
   * and only their own messages may pass for theirs.
   */
  private async whose(link: SlackLink, configured?: string): Promise<string> {
    const user = await link.whoAmI();
    if (configured && configured !== user)
      throw new ProblemError(
        'Slack is linked for somebody else',
        `This log takes messages by ${configured}, and your Codex is linked to Slack as ${user}. Nothing was read.`,
      );
    return user;
  }

  private own(target: Target | null): Target {
    if (!target)
      throw new ProblemError('Connect GitHub first', 'That starts your log.');
    if (target.report)
      throw new ProblemError(
        'Slack isn’t read for somebody else yet',
        'The import skill can, for channels you’re both in.',
      );
    return target;
  }
}

/**
 * What a message says and where it stands, without when it was read or
 * edited: the search doesn't tell the second, and an import skill may have
 */
const contentOf = (
  { capturedAt: _read, updatedAt: _edited, ...record }: ImportedRecord,
  body: string,
): string => serializeImportedRecord(record as ImportedRecord, body).toString();

/** What the log has already, so that reading again only stores what is new */
const storedMessages = (
  workLog: string,
): Map<string, { content: string; body: string; updatedAt: string | null }> =>
  new Map(
    scanImportedRecords(workLog).records.map(({ frontmatter, body }) => [
      frontmatter.sourceId,
      {
        content: contentOf(frontmatter, body),
        body,
        updatedAt: frontmatter.updatedAt,
      },
    ]),
  );

/** Store a batch the way the import skill does, through the same checks */
function importBatch(
  batch: Buffer[],
  workLog: string,
  settings: SlackSettings,
  target: ImportSubject,
): void {
  const stagingDir = mkdtempSync(join(tmpdir(), 'wc-slack-'));
  try {
    for (const [i, record] of batch.entries())
      writeFileSync(join(stagingDir, `${i + 1}.md`), record, { mode: 0o600 });
    ensureDirectory(workLog);
    const result = runImport({
      mode: 'import',
      stagingDir,
      workLogRoot: workLog,
      target,
      sources: { slack: settings },
    });
    for (const warning of result.warnings) console.error(warning);
    if (result.ok) return;
    const [issue] = result.issues;
    throw issue?.code === 'IMPORT_IN_PROGRESS'
      ? new ProblemError(
          'The log is being changed',
          'A work-chronicler import or filter run is under way. Try again when it’s done.',
        )
      : new ProblemError(
          'Slack messages couldn’t be stored',
          issue ? `${issue.message} (${issue.code})` : '',
        );
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
