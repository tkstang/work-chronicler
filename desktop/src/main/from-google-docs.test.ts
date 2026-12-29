import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { scanImportedRecords } from '@storage/reader';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { driveProgram } from '../../test-support/drive';
import { makeWorkspace, type Workspace } from '../../test-support/workspace';
import type { DriveLink } from './codex-apps';
import { readGaps } from './reads';
import { Setup } from './setup';
import { findTarget } from './target';

const account = 'mara@example.com';
const id = 'doc_checkout_1';
const modified = '2026-09-30T23:59:59.999Z';
const meta = (file: string) => ({
  id: file,
  title: 'Checkout BILL-13',
  mime_type: 'application/vnd.google-apps.document',
  created_time: '2026-06-12T00:00:00Z',
  modified_time: modified,
  drive_id: null,
  permissions: [
    { role: 'owner', emailAddress: 'Mara@example.com' },
    { role: 'writer', emailAddress: 'joss@example.com' },
  ],
});
let ws: Workspace;
let setup: Setup;
let link: DriveLink;
const read = (owner = account, person = 'own:mine') =>
  setup.read('google-docs', '2026-Q3', [owner], () => {}, person);
const records = () => scanImportedRecords(ws.mine).records;
beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  link = {
    accounts: [account, 'other@example.com'],
    search: async () => ({ results: [{ id }] }),
    metadata: async (_, file) => meta(file),
    text: async (_, file) => ({
      documentId: file,
      paragraphs: [{ text: 'Ship it' }],
    }),
    close: vi.fn(),
  };
  setup = new Setup(
    () => Promise.reject(new Error('Unexpected Slack call')),
    async () => link,
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});

it('checks the owner, file, type and UTC quarter before requesting text, even across empty pages', async () => {
  const bad = [
    { permissions: [] },
    { permissions: [{ role: 'owner' }] },
    {
      permissions: [
        ...meta(id).permissions,
        { role: 'owner', emailAddress: 'joss@example.com' },
      ],
    },
    { drive_id: 'shared' },
    { mime_type: 'text/plain' },
    { id: 'different_id' },
    { modified_time: '2026-10-01T00:00:00Z' },
    { modified_time: '2026-06-30T23:59:59Z' },
  ];
  link.search = async (_, since, until, page) => {
    expect([since, until]).toEqual(['2026-07-01T00:00:00.000Z', modified]);
    if (!page) return { results: [], next_page_token: 'two' };
    expect(page).toBe('two');
    return {
      results: [
        { id },
        ...bad.map((_, i) => ({ id: `doc_blocked_${i}` })),
        { id },
      ],
    };
  };
  link.metadata = async (_, file) => ({
    ...meta(file),
    ...(file === id ? {} : bad[Number(file.split('_').at(-1))]),
  });
  const text = vi.spyOn(link, 'text');
  expect(await read()).toMatchObject({ counts: { document: 1 }, missed: 8 });
  expect(text.mock.calls).toEqual([[account, id]]);
  expect(records()).toHaveLength(1);
  expect(setup.start('own:mine').googleDocs.account).toBe(account);
  expect(
    readGaps(
      findTarget('own:mine')!.person,
      { id: '2026-Q3', end: '2026-09-30' },
      [],
    ).join(' '),
  ).toContain('8 documents');
});

it('preserves the stored excerpt, marks ownership without authorship and updates the same Doc only when changed', async () => {
  link.metadata = async () => ({
    ...meta(id),
    created_time: '2026-06-12T02:00:00+02:00',
  });
  const first = 'See https://github.com/acorn/shop/pull/14';
  link.text = vi.fn(async () => ({
    documentId: id,
    paragraphs: [{ text: `${first}\n` }, { text: '👏'.repeat(5000) }],
  }));
  await read();
  expect(records()[0]).toMatchObject({
    body: `${first}\n`,
    frontmatter: {
      sourceAccount: account,
      sourceId: id,
      occurredAt: modified,
      updatedAt: modified,
      attribution: { status: 'unverified', authorId: null },
      mentions: {
        tickets: ['BILL-13'],
        pullRequests: ['https://github.com/acorn/shop/pull/14'],
      },
      document: {
        owners: [account],
        createdAt: '2026-06-12T00:00:00.000Z',
        truncated: true,
      },
    },
  });
  await read();
  expect(link.text).toHaveBeenCalledTimes(1);
  link.metadata = async () => ({
    ...meta(id),
    modified_time: '2026-10-01T00:00:00Z',
  });
  link.text = async () => ({
    documentId: id,
    paragraphs: [{ text: 'New plan' }],
  });
  await setup.read('google-docs', '2026-Q4', [account], () => {}, 'own:mine');
  expect(records().map((r) => r.body)).toEqual(['New plan']);
});

it('keeps complete UTF-8 characters when a long paragraph has no spaces or line breaks', async () => {
  link.text = async () => ({
    documentId: id,
    paragraphs: [{ text: '文'.repeat(6000) }],
  });
  expect(await read()).toMatchObject({ counts: { document: 1 }, missed: 0 });
  expect(records()[0]).toMatchObject({
    body: '文'.repeat(5461), // 16,383 bytes. The next character needs three.
    frontmatter: { document: { truncated: true } },
  });
});

it('never searches for a report, an unlinked owner or a different owner on a configured log', async () => {
  const search = vi.spyOn(link, 'search');
  await expect(read(account, 'report:team/joss-pell')).rejects.toThrow(
    /own log/,
  );
  await expect(read('unknown@example.com')).rejects.toThrow(/isn’t linked/);
  expect(search).not.toHaveBeenCalled();
  await read();
  await expect(read('other@example.com')).rejects.toThrow(
    /Check the Google account/,
  );
  expect(search).toHaveBeenCalledTimes(1);
});

it('skips mismatched or unreadable text and secrets while keeping other Docs', async () => {
  link.search = async () => ({
    results: [0, 1, 2, 3, 4].map((i) => ({ id: `doc_checkout_${i}` })),
  });
  link.text = async (_, file) => {
    if (file.endsWith('0')) throw new Error('private response');
    if (file.endsWith('2'))
      return { documentId: id, paragraphs: [{ text: 'wrong Doc' }] };
    if (file.endsWith('3'))
      return {
        documentId: file,
        modified_time: '2026-10-01T00:00:00Z',
        paragraphs: [{ text: 'changed' }],
      };
    return {
      documentId: file,
      paragraphs: [{ text: file === id ? 'Ship it' : 'passcode: 1234' }],
    };
  };
  expect(await read()).toMatchObject({ missed: 4, counts: { document: 1 } });
  expect(records().map((r) => r.body)).toEqual(['Ship it']);
});

it('keeps completed pages and reports the gap when stopped', async () => {
  link.search = async (_, before, after, page) => {
    if (page) setup.stop();
    return {
      results: [{ id: page ? 'doc_checkout_2' : id }],
      next_page_token: 'more',
    };
  };
  await expect(read()).rejects.toMatchObject({
    problem: { kind: 'cancelled' },
  });
  expect(records().map((r) => r.frontmatter.sourceId)).toEqual([id]);
  expect(link.close).toHaveBeenCalled();
  expect(
    readGaps(
      findTarget('own:mine')!.person,
      { id: '2026-Q3', end: '2026-09-30' },
      [],
    ).join(' '),
  ).toContain('reading stopped');
});

it('reports an interrupted read if Codex exits during a Doc instead of counting it as unreadable', async () => {
  vi.stubEnv('HOME', ws.root);
  const bin = join(ws.root, '.local/bin');
  mkdirSync(bin, { recursive: true });
  // The fake exits for any request it doesn't recognize.
  const program = driveProgram.replace(
    'google_drive.get_file_metadata',
    'disabled',
  );
  writeFileSync(join(bin, 'codex'), `#!/usr/bin/env node\n${program}`, {
    mode: 0o755,
  });
  setup = new Setup(() => Promise.reject(new Error('Unexpected Slack call')));
  await expect(read()).rejects.toThrow('Codex ended');
  expect(
    readGaps(
      findTarget('own:mine')!.person,
      { id: '2026-Q3', end: '2026-09-30' },
      [],
    ).join(' '),
  ).toContain('reading stopped');
});
