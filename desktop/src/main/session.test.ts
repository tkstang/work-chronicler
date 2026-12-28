import {
  mkdirSync,
  readdirSync,
  chmodSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addChange,
  addMessage,
  addReview,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import type { Snapshot } from '../shared/types';
import { type Ask, Session } from './session';

const JOSS = 'report:team/joss-pell';
const MARA = 'own:mine';
const CHECKOUT = 'slack|T0ACORN/C0CHECKOUT';

let ws: Workspace;
beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  addChange(ws.mine, 1, 'Add split payments');
  addChange(ws.mine, 2, 'Retry a late receipt');
  addChange(ws.mine, 3, 'Bump lint rules', { repo: 'tools' });
  addMessage(ws.mine, 1, 'The receipt queue\nis empty again');
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});

const answer =
  (value: object): Ask =>
  () =>
    Promise.resolve(JSON.stringify(value));

/** Every file below a directory, with its text */
const contents = (dir: string) =>
  readdirSync(dir, { recursive: true })
    .map((name) => join(dir, String(name)))
    .filter((path) => statSync(path).isFile())
    .map((path) => [path, readFileSync(path, 'utf-8')]);

const placeOf = (snapshot: Snapshot, title: string) => {
  const id = snapshot.records.find((r) => r.title.startsWith(title))?.project;
  return snapshot.projects.find((p) => p.id === id)?.name ?? id;
};
const keyOf = (snapshot: Snapshot, title: string) =>
  snapshot.records.find((r) => r.title.startsWith(title))!.key;

/** The numbers of the lines sent, by a word in them */
const numbers = (text: string, word: string) =>
  text
    .split('\n')
    .filter((line) => /^\d+ \|/.test(line) && line.includes(word))
    .map((line) => Number.parseInt(line, 10));

const sortWith = async (session: Session, mode: 'new' | 'all' = 'new') =>
  session.sort(session.preview(mode).id, 'codex');

/** Payments, receipts, and tools as routine, whatever the order of the lines */
const byTopic: Ask = (_agent, text) =>
  Promise.resolve(
    JSON.stringify({
      projects: [
        {
          name: 'Payments',
          about: 'Paying',
          records: numbers(text, 'payments'),
        },
        {
          name: 'Receipts',
          about: 'Printing',
          records: numbers(text, 'receipt'),
        },
      ],
      routine: numbers(text, 'lint'),
      unsure: [],
    }),
  );

describe('reading a log', () => {
  it('dates a review by its entries, so one file can count in two quarters', async () => {
    addReview(ws.mine, 9, 'Printer driver', [
      '2026-06-30T23:30:00Z',
      '2026-07-01T00:30:00Z',
    ]);
    const session = new Session(byTopic);

    const dates = async (period: string) =>
      (await session.open(MARA, period)).records
        .filter((r) => r.kind === 'review')
        .map((r) => r.date);

    expect(await dates('2026-Q2')).toEqual(['2026-06-30']);
    expect(await dates('2026-Q3')).toEqual(['2026-07-01']);
  });

  it('leaves out reviews somebody else gave', async () => {
    addReview(ws.mine, 9, 'Theirs', ['2026-07-02T10:00:00Z'], {
      reviewer: 'teo',
    });
    const { records } = await new Session(byTopic).open();
    expect(records.map((r) => r.kind)).not.toContain('review');
  });

  it('shows everything as hidden when the saved filter leaves nothing', async () => {
    mkdirSync(join(ws.mine, 'filtered'));
    const session = new Session(byTopic);
    const { records } = await session.open();
    expect(records.map((r) => r.status)).toEqual(Array(4).fill('hidden'));
    expect(session.preview('new').lines).toEqual([]);
  });

  it('takes the saved filter as the snapshot it is', async () => {
    addReview(join(ws.mine, 'filtered'), 9, 'Old title', [
      '2026-06-01T10:00:00Z',
    ]);
    addReview(ws.mine, 9, 'New title', [
      '2026-06-01T10:00:00Z',
      '2026-07-02T10:00:00Z',
    ]);
    const session = new Session(byTopic);
    await session.open(MARA, '2026-Q3');
    expect(session.preview('new').lines).toEqual([]);
    await session.open(MARA, '2026-Q2');
    expect(session.preview('new').lines).toEqual([
      '1 | review | shop | 2026-06-01 | Old title',
    ]);
  });

  it('starts with somebody who has work when the first log is empty', async () => {
    rmSync(ws.mine, { recursive: true });
    addChange(ws.joss, 1, 'Joss adds payments');
    const session = new Session(byTopic);
    expect((await session.open()).personId).toBe(JOSS);
    await expect(session.open(MARA)).rejects.toMatchObject({
      problem: { title: 'mara’s log is empty' },
    });
  });

  it('stays with the last one asked for when an earlier read ends later', async () => {
    addChange(ws.joss, 1, 'Joss adds payments');
    // Read twice, so it takes longer
    mkdirSync(join(ws.mine, 'filtered'));
    const session = new Session(byTopic);
    const late = session.open(MARA);
    await session.open(JOSS);
    await expect(late).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    expect(session.preview('new').lines).toEqual([
      '1 | change | shop | 2026-07-15 | Joss adds payments',
    ]);
  });

  it('counts the files it could not read', async () => {
    writeFileSync(
      join(ws.mine, 'pull-requests/acorn/shop/2026-07-01_8.md'),
      '---\ntitle: half a record\n---\n',
    );
    expect((await new Session(byTopic).open()).unreadable).toBe(1);
  });

  it('counts the files it could not read in the filtered copy', async () => {
    const copy = join(ws.mine, 'filtered/pull-requests/acorn/shop');
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(copy, '2026-07-15_1.md'), 'not a record');
    expect((await new Session(byTopic).open()).unreadable).toBe(1);
  });

  it('refuses a log that an import is changing', async () => {
    mkdirSync(join(ws.mine, '.import-transaction'));
    await expect(new Session(byTopic).open()).rejects.toMatchObject({
      problem: { title: 'The log is being changed' },
    });
  });

  it('never changes the log', async () => {
    const before = contents(ws.mine);
    const session = new Session(byTopic);
    const opened = await session.open();
    await sortWith(session);
    session.edit({ type: 'move-to-new', key: keyOf(opened, 'Retry') });
    session.edit({ type: 'tick', place: 'slack', on: false });
    expect(contents(ws.mine)).toEqual(before);
  });
});

describe('what goes to the agent', () => {
  it('is what the preview showed, one line per record', async () => {
    let sent = '';
    const session = new Session((agent, text, signal) => {
      sent = text;
      return byTopic(agent, text, signal);
    });
    await session.open();
    const preview = session.preview('new');
    await session.sort(preview.id, 'codex');
    expect(sent).toBe([preview.intro, ...preview.lines].join('\n'));
    expect(preview.lines).toContain(
      '4 | message | #checkout | 2026-08-03 | The receipt queue is empty again',
    );
  });

  it('holds nothing that is unticked, not even as an example', async () => {
    const session = new Session(byTopic);
    await session.open();
    await sortWith(session);
    addChange(ws.mine, 4, 'Print receipts twice');
    await session.open();
    expect(JSON.stringify(session.preview('new'))).toContain('queue is empty');

    session.edit({ type: 'tick', place: CHECKOUT, on: false });

    for (const mode of ['new', 'all'] as const) {
      const text = JSON.stringify(session.preview(mode));
      expect(text).toContain('Print receipts twice');
      expect(text).not.toContain('queue is empty');
    }
  });
});

describe('nothing goes out', () => {
  const never: Ask = () => Promise.reject(new Error('It was sent'));

  it('that was unticked after the preview', async () => {
    const session = new Session(never);
    await session.open();
    const { id } = session.preview('new');
    session.edit({ type: 'tick', place: CHECKOUT, on: false });
    await expect(session.sort(id, 'codex')).rejects.toMatchObject({
      problem: { title: 'The list has changed' },
    });
  });

  it('that a filter saved in the meantime leaves out', async () => {
    addChange(ws.mine, 5, 'From spring', { date: '2026-05-01T10:00:00Z' });
    const session = new Session(never);
    await session.open(MARA, '2026-Q3');
    const { id } = session.preview('new');
    mkdirSync(join(ws.mine, 'filtered'));
    await expect(session.sort(id, 'codex')).rejects.toMatchObject({
      problem: { title: 'Your saved filter has changed' },
    });
    await session.open(MARA, '2026-Q2');
    expect(session.preview('new').lines).toEqual([]);
  });

  it('of an unticked title that a project was named after', async () => {
    addMessage(ws.mine, 2, 'Redwood acquisition');
    const session = new Session((_agent, text) =>
      Promise.resolve(
        JSON.stringify({
          projects: [
            { name: 'Redwood acquisition', records: numbers(text, '|') },
          ],
        }),
      ),
    );
    await session.open();
    await sortWith(session);
    session.edit({ type: 'tick', place: 'slack', on: false });
    addChange(ws.mine, 4, 'Refund a card');
    await session.open();
    const request = JSON.stringify(session.preview('new'));
    expect(request).toContain('Add split payments');
    expect(request).not.toContain('Redwood');
  });

  it('from an unticked channel that has a new name', async () => {
    const session = new Session(never);
    await session.open();
    session.edit({ type: 'tick', place: CHECKOUT, on: false });
    addMessage(ws.mine, 1, 'The receipt queue is empty', {
      channel: 'payments',
      channelId: 'C0CHECKOUT',
    });
    await session.open();
    expect(JSON.stringify(session.preview('new'))).not.toContain('queue');
  });
});

describe('an answer', () => {
  it('puts every record in exactly one place', async () => {
    const session = new Session(
      answer({
        projects: [
          { name: 'Payments', records: [1, 2, 99] },
          { name: 'Receipts', records: [2] },
          { name: 'Made up', records: [50] },
        ],
        existing: [{ id: 'P7', records: [4] }],
        routine: [3],
      }),
    );
    await session.open();
    const { snapshot, unclear } = await sortWith(session);
    // The second is named twice and the fourth is in a project that isn't there
    expect(snapshot.records.map((r) => r.project)).toEqual([
      'p1',
      null,
      'routine',
      null,
    ]);
    expect(snapshot.projects.map((p) => p.name)).toEqual(['Payments']);
    expect(unclear).toBe(2);
  });

  it.each(['I would rather not.', '{"projects": [{"records": 1}]}', '{}'])(
    'changes nothing when it is %s',
    async (reply) => {
      const session = new Session(() => Promise.resolve(reply));
      await session.open();
      await expect(sortWith(session)).rejects.toMatchObject({
        problem: { title: 'The answer couldn’t be used' },
      });
      expect((await session.open()).sorted).toBe(false);
    },
  );

  it('is not used when something changed in the meantime', async () => {
    const session = new Session(byTopic);
    const opened = await session.open();
    await sortWith(session);
    addChange(ws.mine, 4, 'Refund payments');
    await session.open();

    const sorting = sortWith(session);
    session.edit({ type: 'move', key: keyOf(opened, 'Retry'), to: 'p1' });

    await expect(sorting).rejects.toMatchObject({
      problem: { title: 'Your changes were kept instead' },
    });
    const after = await new Session(byTopic).open();
    expect(placeOf(after, 'Retry')).toBe('Payments');
    expect(placeOf(after, 'Refund')).toBeUndefined();
  });

  it('is thrown away when it comes after a switch to somebody else', async () => {
    addChange(ws.joss, 1, 'Joss adds payments');
    let reply!: (text: string) => void;
    const session = new Session(
      () => new Promise((resolve) => (reply = resolve)),
    );
    await session.open();
    const sorting = sortWith(session);
    await session.open(JOSS);
    reply('{"projects":[{"name":"Late","records":[1]}]}');

    await expect(sorting).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    expect((await session.open(JOSS)).sorted).toBe(false);
    expect((await session.open(MARA)).sorted).toBe(false);
  });
});

describe('what the person decided', () => {
  it('survives closing the app and sorting everything again', async () => {
    const first = new Session(byTopic);
    const opened = await first.open();
    await sortWith(first);
    first.edit({ type: 'rename', id: 'p2', name: 'Paper trail' });
    first.edit({ type: 'move', key: keyOf(opened, 'Bump'), to: 'p1' });

    const second = new Session((_agent, text) =>
      Promise.resolve(
        JSON.stringify({
          projects: [{ name: 'Other', records: numbers(text, '|') }],
        }),
      ),
    );
    await second.open();
    const { snapshot } = await sortWith(second, 'all');
    expect(placeOf(snapshot, 'Retry')).toBe('Paper trail');
    expect(placeOf(snapshot, 'Bump')).toBe('Payments');
    expect(placeOf(snapshot, 'Add split')).toBe('Other');
  });

  it('is replaced by a full sort only after a yes', async () => {
    const session = new Session(byTopic);
    await session.open();
    await sortWith(session);
    const resort = new Session(
      answer({ projects: [{ name: 'All', records: [1, 2, 3, 4] }] }),
    );
    await resort.open();

    expect((await sortWith(resort, 'all')).snapshot.proposal).toBe(true);
    expect(placeOf(resort.settle(false), 'Retry')).toBe('Receipts');
    await sortWith(resort, 'all');
    expect(placeOf(resort.settle(true), 'Retry')).toBe('All');
    expect(placeOf(await new Session(byTopic).open(), 'Retry')).toBe('All');
  });

  it('keeps later records in the projects that are there', async () => {
    const session = new Session(byTopic);
    await session.open();
    await sortWith(session);
    addChange(ws.mine, 4, 'Refund a card');
    const later = new Session(
      answer({ existing: [{ id: 'P1', records: [1] }] }),
    );
    await later.open();
    expect(later.preview('new').lines).toHaveLength(1);
    const { snapshot } = await sortWith(later);
    expect(placeOf(snapshot, 'Refund')).toBe('Payments');
    expect(placeOf(snapshot, 'Retry')).toBe('Receipts');
  });

  it('does not bring back a profile that was deleted', async () => {
    const session = new Session(byTopic);
    await session.open();
    rmSync(join(ws.root, 'profiles/mine'), { recursive: true });
    expect(() =>
      session.edit({ type: 'tick', place: 'github', on: false }),
    ).toThrow('couldn’t be saved');
    expect(readdirSync(join(ws.root, 'profiles'))).toEqual(['team']);
  });

  it('merges two projects, and takes it back', async () => {
    const session = new Session(byTopic);
    await session.open();
    await sortWith(session);
    const merged = session.edit({ type: 'merge', from: 'p2', into: 'p1' });
    expect(merged.projects.map((p) => p.name)).toEqual(['Payments']);
    expect(placeOf(merged, 'Retry')).toBe('Payments');
    expect(placeOf(session.undo(), 'Retry')).toBe('Receipts');
  });

  it('is kept apart for two people with the same record', async () => {
    addChange(ws.joss, 1, 'Add split payments');
    const session = new Session(byTopic);
    const own = await session.open(MARA);
    await sortWith(session);
    session.edit({ type: 'rename', id: 'p1', name: 'Mine' });

    const theirs = await session.open(JOSS);
    expect(keyOf(theirs, 'Add split')).toBe(keyOf(own, 'Add split'));
    expect(theirs.sorted).toBe(false);
    await sortWith(session);
    expect(placeOf(await session.open(MARA), 'Add split')).toBe('Mine');
  });

  it('is not lost when a suggestion cannot be saved', async () => {
    const session = new Session(byTopic);
    await session.open();
    await sortWith(session);
    const resort = new Session(
      answer({ projects: [{ name: 'All', records: [1, 2, 3, 4] }] }),
    );
    await resort.open();
    await sortWith(resort, 'all');
    const dir = join(ws.root, 'profiles/mine/desktop');
    chmodSync(dir, 0o500);
    expect(() => resort.settle(true)).toThrow('couldn’t be saved');
    chmodSync(dir, 0o700);
    expect(placeOf(resort.settle(true), 'Retry')).toBe('All');
  });

  it('is never replaced by an empty start when it cannot be read', async () => {
    const session = new Session(byTopic);
    await session.open();
    const file = join(ws.root, 'profiles/mine/desktop/2026-Q3.json');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{"version":2}');
    await expect(session.open()).rejects.toMatchObject({
      problem: { title: 'Your projects couldn’t be read' },
    });
    // The window still shows what it had, and lets go of nothing
    expect(() =>
      session.edit({ type: 'tick', place: 'github', on: false }),
    ).toThrow('couldn’t be read');
    expect(readFileSync(file, 'utf-8')).toBe('{"version":2}');
  });
});

describe('files the person added', () => {
  const GOALS = { name: 'Goals.md', text: 'My goals', cut: false };
  const names = ({ files }: Snapshot) => files.map((f) => f.name);

  it('belong to one quarter, are kept, and can be taken back', async () => {
    addChange(ws.mine, 9, 'Earlier work', { date: '2026-05-01T12:00:00Z' });
    const session = new Session(byTopic);
    await session.open(MARA, '2026-Q3');
    session.addFiles(session.where(), [GOALS, { ...GOALS, name: 'Two.md' }]);
    expect(names(session.edit({ type: 'remove-file', id: 'file:1' }))).toEqual([
      'Two.md',
    ]);
    expect(names(session.undo())).toEqual(['Goals.md', 'Two.md']);
    expect(names(await session.open(MARA, '2026-Q2'))).toEqual([]);
    expect(names(await new Session(byTopic).open(MARA, '2026-Q3'))).toEqual([
      'Goals.md',
      'Two.md',
    ]);
  });

  it('go nowhere when another quarter was opened meanwhile', async () => {
    addChange(ws.joss, 1, 'Joss adds payments');
    const session = new Session(byTopic);
    await session.open(MARA);
    const where = session.where();
    await session.open(JOSS);
    expect(() => session.addFiles(where, [GOALS])).toThrow('weren’t added');
    expect(names(await session.open(JOSS))).toEqual([]);
  });
});
