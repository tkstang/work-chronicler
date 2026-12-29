import { StringDecoder } from 'node:string_decoder';

import { updateGoogleDocsSettings } from '@config/google-docs-config';
import { serializeImportedRecord } from '@core/import/record-file';
import { scanImportedRecords } from '@storage/reader';
import {
  GOOGLE_DOC_MIME_TYPE,
  MAX_DOCUMENT_EXCERPT_BYTES,
} from '@wc-types/google-docs';
import { ImportedRecordSchema } from '@wc-types/imported-record';
import { z } from 'zod';

import type { DriveLink, OpenDrive } from './codex-apps';
import { importBatch } from './import-batch';
import { describeQuarter } from './period';
import { ProblemError } from './problem';
import { saveRead } from './reads';
import type { Job, Outcome, SourceReader } from './setup';
import { hasSecret } from './slack-messages';
import type { Target } from './target';

const Page = z.object({
  results: z.array(z.object({ id: z.string() })),
  next_page_token: z.string().nullish(),
});
const Timestamp = z.iso.datetime({ offset: true });
const Metadata = z.object({
  id: z.string(),
  title: z
    .string()
    .max(1000)
    .regex(/^[^\p{Cc}]*$/u),
  mime_type: z.literal(GOOGLE_DOC_MIME_TYPE),
  drive_id: z.null().optional(),
  created_time: Timestamp,
  modified_time: Timestamp,
  permissions: z.array(
    z.object({
      role: z.string().nullish(),
      emailAddress: z.string().nullish(),
    }),
  ),
});
const Doc = z.object({
  documentId: z.string(),
  modified_time: Timestamp.nullish(),
  paragraphs: z.array(z.object({ text: z.string() })),
});

/** Prefer whole lines, then words, then complete UTF-8 characters. */
function excerpt(text: string) {
  const bytes = Buffer.from(text);
  if (bytes.length <= MAX_DOCUMENT_EXCERPT_BYTES)
    return { body: text, truncated: false };
  // write() holds back any partial character at the byte limit.
  const prefix = new StringDecoder('utf8').write(
    bytes.subarray(0, MAX_DOCUMENT_EXCERPT_BYTES),
  );
  const lines = prefix.slice(0, prefix.lastIndexOf('\n') + 1);
  if (lines.trim()) return { body: lines, truncated: true };
  const words = prefix.slice(0, prefix.lastIndexOf(' ') + 1);
  return { body: words.trim() ? words : prefix, truncated: true };
}

function own(target: Target | null) {
  if (!target)
    throw new ProblemError('Connect GitHub first', 'That starts your log.');
  if (target.report)
    throw new ProblemError(
      'Google Docs can only be read for your own log',
      'For a report, use the import skill.',
    );
  return target;
}

/** Search results alone don't show the owner. Check Drive before asking Docs for any text. */
async function readOne(
  link: DriveLink,
  account: string,
  id: string,
  since: string,
  until: string,
  stored?: string | null,
) {
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return null;
  const metadata = Metadata.safeParse(await link.metadata(account, id));
  if (!metadata.success) return null;
  const m = metadata.data;
  const owners = m.permissions
    .filter((p) => p.role === 'owner')
    .map((p) => p.emailAddress?.toLowerCase());
  const modified = new Date(m.modified_time).toISOString();
  if (
    m.id !== id ||
    !owners.length ||
    owners.some((owner) => owner !== account) ||
    modified < since ||
    modified > until ||
    Date.parse(m.created_time) > Date.parse(modified)
  )
    return null;
  if (stored && Date.parse(stored) === Date.parse(modified)) return 'unchanged';
  if (hasSecret(m.title)) return null;
  const doc = Doc.safeParse(await link.text(account, id));
  if (
    !doc.success ||
    doc.data.documentId !== id ||
    (doc.data.modified_time &&
      Date.parse(doc.data.modified_time) !== Date.parse(modified))
  )
    return null;
  const { body, truncated } = excerpt(
    doc.data.paragraphs.map((p) => p.text.replace(/\n$/, '')).join('\n'),
  );
  if (!body.trim() || hasSecret(body)) return null;
  const words = `${m.title}\n${body}`;
  const record = ImportedRecordSchema.safeParse({
    schemaVersion: 1,
    type: 'document',
    source: 'google-docs',
    sourceAccount: account,
    sourceId: id,
    url: `https://docs.google.com/document/d/${id}/edit`,
    occurredAt: modified,
    updatedAt: modified,
    capturedAt: new Date().toISOString(),
    subject: { kind: 'ic' },
    attribution: { status: 'unverified', authorId: null },
    mentions: {
      tickets: [...new Set(words.match(/\b[A-Z][A-Z0-9_]*-[1-9]\d*\b/g) ?? [])]
        .filter((key) => key !== 'UTF-8')
        .slice(0, 500),
      pullRequests: [
        ...new Set(
          words.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g) ??
            [],
        ),
      ].slice(0, 500),
    },
    document: {
      title: m.title,
      mimeType: m.mime_type,
      createdAt: new Date(m.created_time).toISOString(),
      owners,
      driveId: null,
      truncated,
    },
  });
  return record.success ? serializeImportedRecord(record.data, body) : null;
}

export class GoogleDocsReader implements SourceReader {
  constructor(private readonly open: OpenDrive) {}
  async accounts(target: Target | null, signal: AbortSignal) {
    own(target);
    const link = await this.open(signal);
    try {
      return link.accounts;
    } finally {
      link.close();
    }
  }

  async read({ target, add, period, signal, progress }: Job): Promise<Outcome> {
    const { person, config, configPath } = own(target);
    const [account] = add;
    if (
      add.length !== 1 ||
      !account ||
      (config.googleDocs && config.googleDocs.account !== account)
    )
      throw new ProblemError(
        'Check the Google account for this log',
        'Choose the account shown under Google Docs.',
      );
    const { start, end } = describeQuarter(period);
    const since = `${start}T00:00:00.000Z`;
    const until = `${end}T23:59:59.999Z`;
    const link = await this.open(signal);
    try {
      if (!link.accounts.includes(account))
        throw new ProblemError(
          'Google Drive isn’t linked for this account',
          `Link ${account} in ChatGPT under Settings, then Apps.`,
        );
      signal.throwIfAborted();
      if (!config.googleDocs) {
        try {
          updateGoogleDocsSettings({
            configPath,
            owner: { kind: 'ic' },
            account,
            workLog: person.workLog,
          });
        } catch {
          throw new ProblemError(
            'The Google account couldn’t be saved',
            'Check that the log is writable and any Docs already there belong to this account.',
          );
        }
      }
      const stored = new Map(
        scanImportedRecords(person.workLog).records.flatMap(
          ({ frontmatter: r }) =>
            r.source === 'google-docs' && r.sourceAccount === account
              ? [[r.sourceId, r.updatedAt] as const]
              : [],
        ),
      );
      const seen = new Set<string>();
      const pages = new Set<string>();
      let cursor: string | null = null;
      let kept = 0,
        missed = 0;
      const counts = () => (kept ? { document: kept } : {});
      const tell = () =>
        progress({
          done: seen.size,
          total: null,
          counts: counts(),
          places: [],
        });
      saveRead(person, 'google-docs', period, {
        finished: false,
        missed,
        problems: [],
      });
      do {
        signal.throwIfAborted();
        const page = Page.parse(
          await link.search(account, since, until, cursor),
        );
        const batch: Buffer[] = [];
        for (const { id } of page.results) {
          if (seen.has(id)) continue;
          seen.add(id);
          signal.throwIfAborted();
          const result = await readOne(
            link,
            account,
            id,
            since,
            until,
            stored.get(id),
          ).catch((error: unknown) => {
            // A lost connection ends the read. An inaccessible Doc doesn't.
            if (error instanceof ProblemError) throw error;
            return null;
          });
          signal.throwIfAborted();
          if (!result) missed++;
          else if (result === 'unchanged') kept++;
          else batch.push(result);
          tell();
        }
        signal.throwIfAborted();
        if (batch.length) {
          importBatch(batch, person.workLog, {
            target: { kind: 'ic' },
            sources: { slack: null, googleDocs: { account } },
            range: { since, until },
          });
          kept += batch.length;
          tell();
        }
        cursor = page.next_page_token ?? null;
        if (cursor && pages.has(cursor)) throw new Error('Repeated Drive page');
        if (cursor) pages.add(cursor);
      } while (cursor);
      saveRead(person, 'google-docs', period, {
        finished: true,
        missed,
        problems: [],
      });
      return { person, counts: counts(), missed, problems: [] };
    } finally {
      link.close();
    }
  }

  explain(error: unknown, signal: AbortSignal): ProblemError {
    if (signal.aborted)
      return new ProblemError(
        'Stopped',
        'Completed batches are in your log.',
        'cancelled',
      );
    if (error instanceof ProblemError) return error;
    // Connector errors may include text from a Doc.
    return new ProblemError(
      'Google Docs couldn’t be read',
      'Check the Drive connection in ChatGPT and that the log is writable. Completed batches are kept.',
    );
  }
}
