import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addChange,
  addDocument,
  addMessage,
  addReview,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import type { Snapshot } from '../shared/types';
import { Session } from './session';

let ws: Workspace;
beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});

/** Sorts by a word each project is given; "Bump" is routine */
async function sorted(projects: Record<string, string>): Promise<Session> {
  const session = new Session((_agent, text) => {
    const numbers = (word: string) =>
      text
        .split('\n')
        .filter((line) => /^\d+ \|/.test(line) && line.includes(word))
        .map((line) => Number.parseInt(line, 10));
    return Promise.resolve(
      JSON.stringify({
        projects: Object.entries(projects).map(([name, word]) => ({
          name,
          records: numbers(word),
        })),
        routine: numbers('Bump'),
      }),
    );
  });
  await session.open();
  await session.sort(session.preview('new').id, 'codex');
  return session;
}

const keyOf = (snapshot: Snapshot, title: string) =>
  snapshot.records.find((r) => r.title.includes(title))!.key;
const leaveOut = (session: Session, snapshot: Snapshot, title: string) =>
  session.edit({
    type: 'leave-out',
    keys: [keyOf(snapshot, title)],
    out: true,
  });
/** Everything that could still leave this Mac */
const everything = (session: Session) =>
  JSON.stringify([
    session.folder(),
    session.preview('new'),
    session.preview('all'),
  ]);
const file = (session: Session, path: string) =>
  session.folder().find((f) => f.path === path)?.text;

describe('what was left out', () => {
  it('is nowhere, however it was left out', async () => {
    addChange(ws.mine, 1, 'Split payments', { body: 'Stays in' });
    addChange(ws.mine, 2, 'Split a bill', { body: 'zebra by itself' });
    addChange(ws.mine, 3, 'Retry receipts', { body: 'zebra project' });
    addChange(ws.mine, 4, 'Bump lint', { body: 'zebra routine' });
    addChange(ws.mine, 5, 'Split tips', { repo: 'tips', body: 'zebra repo' });
    addMessage(ws.mine, 1, 'Split zebra message');
    addChange(ws.mine, 6, 'Zebra fee', { body: 'zebra, not sorted yet' });
    const session = await sorted({ Payments: 'Split', Receipts: 'Retry' });
    const snapshot = await session.open();
    expect(everything(session)).toContain('zebra');

    leaveOut(session, snapshot, 'Split a bill');
    leaveOut(session, snapshot, 'Zebra fee');
    session.edit({ type: 'row', id: 'p2', on: false });
    session.edit({ type: 'tick', place: 'github|acorn/tips', on: false });
    session.edit({ type: 'tick', place: 'slack', on: false });

    expect(everything(session)).toContain('Stays in');
    expect(everything(session).toLowerCase()).not.toContain('zebra');
    expect(session.find('zebra')).toHaveLength(6);
  });

  it('stays out when it goes to another project', async () => {
    addChange(ws.mine, 1, 'Split payments');
    addChange(ws.mine, 2, 'Retry receipts');
    addChange(ws.mine, 3, 'Retry the printer');
    addChange(ws.mine, 4, 'Bump lint');
    const session = await sorted({ Payments: 'Split', Receipts: 'Retry' });
    const snapshot = session.edit({ type: 'row', id: 'p2', on: false });

    session.edit({ type: 'move', key: keyOf(snapshot, 'printer'), to: 'p1' });
    session.edit({ type: 'merge', from: 'p2', into: 'p1' });
    expect(everything(session)).not.toMatch(/receipts|printer/i);

    // Routine work is only set aside: moving it says that it matters
    session.edit({ type: 'move', key: keyOf(snapshot, 'Bump'), to: 'p1' });
    expect(file(session, 'evidence/payments.md')).toContain('Bump lint');
  });

  it('is listed where another record names it', async () => {
    addChange(ws.mine, 1, 'Redwood pricing table');
    addDocument(ws.mine, 'Plan for the redwood launch', 'Private');
    addReview(ws.mine, 7, 'Add a rounding helper', ['2026-07-20T10:00:00Z']);
    addChange(ws.mine, 2, 'Undo a change', { body: 'Reverts #1.' });
    addChange(ws.mine, 3, 'Same number elsewhere', {
      repo: 'other',
      body: 'Fixes #1',
    });
    addMessage(ws.mine, 1, 'See https://github.com/Acorn/shop/pull/1/files.');
    addMessage(ws.mine, 2, 'I shared the plan for the Redwood launch today');
    addMessage(ws.mine, 3, 'acorn/shop#7 is ready');
    const session = await sorted({ All: '|' });
    const snapshot = await session.open();
    expect(snapshot.mentions).toEqual([]);

    leaveOut(session, snapshot, 'Redwood pricing');
    leaveOut(session, snapshot, 'Plan for');
    const { records, mentions } = leaveOut(session, snapshot, 'rounding');
    const title = (key: string) => records.find((r) => r.key === key)?.title;
    expect(mentions.map((m) => [title(m.key), m.of]).sort()).toEqual([
      [
        'I shared the plan for the Redwood launch today',
        'Plan for the redwood launch',
      ],
      [
        'See https://github.com/Acorn/shop/pull/1/files.',
        'Redwood pricing table',
      ],
      ['Undo a change', 'Redwood pricing table'],
      ['acorn/shop#7 is ready', 'Add a rounding helper'],
    ]);
  });

  it('is not in the folder as a project name, until the person types one', async () => {
    addChange(ws.mine, 1, 'Split payments');
    addChange(ws.mine, 2, 'Talks with Redwood about payments');
    const session = await sorted({ 'Redwood payments': 'payments' });
    const snapshot = await session.open();
    expect(everything(session)).toContain('Redwood');

    expect(leaveOut(session, snapshot, 'Redwood').unnamed).toEqual(['p1']);
    expect(everything(session)).not.toMatch(/redwood/i);
    expect(file(session, 'evidence/project-1.md')).toContain('Split payments');

    session.edit({ type: 'rename', id: 'p1', name: 'Payments for Redwood' });
    expect(session.folder().at(-1)?.path).toBe(
      'evidence/payments-for-redwood.md',
    );
  });

  it('does not pass to a new project that takes its place', async () => {
    addChange(ws.mine, 1, 'Split payments');
    const session = await sorted({ Payments: 'Split' });
    const snapshot = await session.open();
    session.edit({ type: 'say', id: 'p1', text: 'I led this' });
    session.edit({ type: 'row', id: 'p1', on: false });
    const key = keyOf(snapshot, 'Split');
    session.edit({ type: 'move', key, to: null });
    const { projects } = session.edit({ type: 'move-to-new', key });
    session.edit({ type: 'leave-out', keys: [key], out: false });
    expect(projects.map((p) => p.id)).not.toContain('p1');
    expect(file(session, 'evidence/new-project.md')).toContain(
      'Split payments',
    );
    expect(JSON.stringify(session.folder())).not.toContain('I led this');
  });
});

describe('the folder', () => {
  it('keeps credit apart, and says what isn’t confirmed', async () => {
    addChange(ws.mine, 1, 'Split payments', {
      body: '<!-- Say what changed -->\nCards\ncan be split.',
    });
    addChange(ws.mine, 2, 'Split tips', { merged: false });
    addReview(ws.mine, 7, 'Split refunds', ['2026-07-20T10:00:00Z']);
    addDocument(ws.mine, 'Split plan', 'How it works');
    addMessage(ws.mine, 1, 'Split with Joss today');
    const session = await sorted({ Payments: 'Split' });
    const snapshot = await session.open();
    session.edit({
      type: 'credit',
      key: keyOf(snapshot, 'with Joss'),
      credit: 'helped',
    });
    session.edit({ type: 'say', id: 'p1', text: 'I led it.\nJoss did tips.' });

    expect(file(session, 'evidence/payments.md')).toBe(
      `# Payments

In mara’s own words: I led it. Joss did tips.

## Delivered

- [1] 2026-07-15, change, acorn/shop, merged: Split payments
  Cards can be split.

## Reviewed

- [2] 2026-07-20, review, acorn/shop, approved: Split refunds

## Helped

- [3] 2026-08-03, message, #checkout, written: Split with Joss today

## Not confirmed

- [4] 2026-07-15, change, acorn/shop, open: Split tips
- [5] 2026-08-20, document, Google Docs, owned: Split plan
  How it works
`,
    );
    expect(file(session, 'index.md')).toContain(
      '- evidence/payments.md: Payments. 1 delivered, 1 reviewed, 1 helped, 2 not confirmed',
    );
  });

  it('tells the agent what is missing, without naming what was left out', async () => {
    addChange(ws.mine, 1, 'Split payments');
    addMessage(ws.mine, 1, 'Hello', { channel: 'secret-plans' });
    addDocument(ws.mine, 'Split plan', '', { read: '2026-08-31T08:00:00Z' });
    writeFileSync(join(ws.mine, 'pull-requests/acorn/shop/x.md'), 'broken');
    const session = await sorted({ Payments: 'Split' });
    const { gaps } = session.edit({ type: 'tick', place: 'slack', on: false });
    expect(gaps).toEqual([
      'Jira: nothing in the log for Q3 2026',
      'Slack: left out on purpose',
      'Google Docs: last read on August 31',
      'Reviews given: none in the log for Q3 2026',
      '1 file in the log couldn’t be read',
    ]);
    const request = file(session, 'START-HERE.md');
    for (const gap of gaps) expect(request).toContain(`- ${gap}`);
    expect(request).toContain('Period: July 1 to September 30, 2026');
    expect(request).not.toContain('secret-plans');
  });

  it('cuts texts shorter when there are too many for one request', async () => {
    const body = 'word '.repeat(200);
    addChange(ws.mine, 1, 'Split payments', { body });
    const few = await sorted({ Payments: 'Split' });
    expect(JSON.stringify(few.folder()).length).toBeGreaterThan(900);

    for (let n = 2; n <= 900; n++)
      addChange(ws.mine, n, `Split payments ${n}`, { body });
    const many = await sorted({ Payments: 'Split' });
    const text = file(many, 'evidence/payments.md')!;
    expect(text.length).toBeLessThan(400_000);
    expect(text).toContain('[900]');
  });

  it('is only handed over as it was shown', async () => {
    addChange(ws.mine, 1, 'Split payments');
    const session = await sorted({ Payments: 'Split' });
    const { revision } = await session.open();
    const { name, text } = session.handOver(revision);
    expect(name).toBe('mara Q3 2026');
    for (const { path, text: part } of session.folder()) {
      expect(text).toContain(path);
      expect(text).toContain(part);
    }

    const now = session.edit({ type: 'row', id: 'p1', on: false });
    expect(() => session.handOver(revision)).toThrow('has changed');
    mkdirSync(join(ws.mine, 'filtered'));
    expect(() => session.handOver(now.revision)).toThrow('saved filter');
  });

  it('opens choices from before there was a folder', async () => {
    addChange(ws.mine, 1, 'Split payments');
    addChange(ws.mine, 2, 'Bump lint');
    mkdirSync(join(ws.root, 'profiles/mine/desktop'));
    writeFileSync(
      join(ws.root, 'profiles/mine/desktop/2026-Q3.json'),
      JSON.stringify({
        version: 1,
        projects: [{ id: 'p1', name: 'Payments', about: '', kept: true }],
        placed: {
          'change:acorn/shop#1': 'p1',
          'change:acorn/shop#2': 'routine',
        },
        moved: [],
        off: [],
      }),
    );
    const session = new Session(() => Promise.reject(new Error('never')));
    await session.open();
    expect(session.folder().map((f) => f.path)).toEqual([
      'START-HERE.md',
      'index.md',
      'evidence/payments.md',
    ]);
  });
});
