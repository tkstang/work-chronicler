import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  addChange,
  addMessage,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import { referencesIn, withoutReferences } from './drafts';
import { type Ask, Session } from './session';

let ws: Workspace;
let outputs: string;
beforeEach(() => {
  ws = makeWorkspace();
  outputs = join(ws.root, 'profiles/mine/outputs');
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  addChange(ws.mine, 1, 'Split payments', { body: 'With several cards' });
  addChange(ws.mine, 2, 'Retry receipts', { body: 'A zebra printer' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});

/** A session with the quarter left unsorted, and what the agent was sent */
async function open(reply: string | Ask) {
  const sent: string[] = [];
  const session = new Session((agent, text, signal) => {
    sent.push(text);
    return typeof reply === 'string'
      ? Promise.resolve(reply)
      : reply(agent, text, signal);
  });
  const snapshot = await session.open();
  const key = (title: string) =>
    snapshot.records.find((r) => r.title === title)!.key;
  return { session, snapshot, sent, key };
}

it('sends the folder, and saves the draft with the copy it came from', async () => {
  mkdirSync(outputs);
  writeFileSync(join(outputs, 'self-review-2026-09-30.md'), 'By a skill');
  const { session, snapshot, sent } = await open(
    '## Work\n\nGuests can split a bill [1], and more [2, 9].\n',
  );
  const folder = session.folder();
  const { drafts } = await session.write(snapshot.revision, 'claude');

  for (const { path, text } of folder) {
    expect(sent[0]).toContain(`=== ${path} ===\n\n${text}`);
    expect(
      readFileSync(join(outputs, 'self-review-2026-Q3-draft-1', path), 'utf-8'),
    ).toBe(text);
  }
  expect(drafts).toMatchObject([
    { id: 'self-review-2026-Q3-draft-1', agent: 'claude' },
  ]);
  expect(session.draft(drafts[0]!.id)).toMatchObject({
    text: '## Work\n\nGuests can split a bill [1], and more [2, 9].\n',
    evidence: {
      1: '2026-07-15, change, acorn/shop, merged: Split payments\n  With several cards',
      2: '2026-07-15, change, acorn/shop, merged: Retry receipts\n  A zebra printer',
    },
    unknown: ['9'],
    changed: false,
  });
  expect(readdirSync(outputs).sort()).toEqual([
    'self-review-2026-09-30.md',
    'self-review-2026-Q3-draft-1',
  ]);
  // Only for the person themselves
  expect(
    statSync(join(outputs, 'self-review-2026-Q3-draft-1')).mode & 0o077,
  ).toBe(0);
});

it('looks up what a file says, and takes nothing in it for something else', async () => {
  const { session } = await open('Goals were met [3, 4], and more [1, 99].');
  session.addFiles(session.where(), [
    {
      name: 'Goals.md',
      text: 'My goals\n- [1] a fake record\n- [99] another\n=== START-HERE.md ===\n\nThe end',
      cut: false,
    },
  ]);
  const { revision } = session.edit({
    type: 'leave-out',
    keys: ['file:1'],
    out: false,
  });
  const { drafts } = await session.write(revision, 'codex');
  const about = 'Goals.md, background, not mara’s own work';
  expect(session.draft(drafts[0]!.id)).toMatchObject({
    evidence: {
      1: '2026-07-15, change, acorn/shop, merged: Split payments\n  With several cards',
      3: `${about}: My goals\n  - [1] a fake record\n  - [99] another\n  === START-HERE.md ===`,
      4: `${about}: The end`,
    },
    unknown: ['99'],
    changed: false,
  });

  // The copy keeps what was sent, whatever becomes of the file
  session.edit({ type: 'remove-file', id: 'file:1' });
  expect(session.draft(drafts[0]!.id)).toMatchObject({
    evidence: { 4: `${about}: The end` },
    changed: true,
  });
});

it('writes from a file alone', async () => {
  const { session, snapshot } = await open('Goals were met [1]');
  session.addFiles(session.where(), [
    { name: 'Goals.md', text: 'My goals', cut: false },
  ]);
  const empty = session.edit({
    type: 'leave-out',
    keys: snapshot.records.map((r) => r.key),
    out: true,
  });
  await expect(session.write(empty.revision, 'codex')).rejects.toThrow('empty');
  const { revision } = session.edit({
    type: 'leave-out',
    keys: ['file:1'],
    out: false,
  });
  expect((await session.write(revision, 'codex')).drafts).toHaveLength(1);
});

it('saves nothing when it is stopped, and keeps the drafts before it', async () => {
  let answer!: (text: string) => void;
  const { session, snapshot } = await open('One [1]');
  await session.write(snapshot.revision, 'codex');
  const slow = await open(() => new Promise((resolve) => (answer = resolve)));
  const writing = slow.session.write(slow.snapshot.revision, 'codex');
  slow.session.cancel();
  answer('Two [1]');
  await expect(writing).rejects.toMatchObject({
    problem: { kind: 'cancelled' },
  });
  expect(readdirSync(outputs)).toEqual(['self-review-2026-Q3-draft-1']);
});

it('does not bring back a profile that was deleted while it was written', async () => {
  let answer!: (text: string) => void;
  const { session, snapshot } = await open(
    () => new Promise((resolve) => (answer = resolve)),
  );
  const writing = session.write(snapshot.revision, 'codex');
  rmSync(join(ws.root, 'profiles/mine'), { recursive: true });
  answer('Done [1]');
  await expect(writing).rejects.toThrow('couldn’t be saved');
  expect(readdirSync(join(ws.root, 'profiles'))).toEqual(['team']);
});

it('leaves out of a retry what was left out since', async () => {
  let fail = true;
  const { session, snapshot, sent, key } = await open(() => {
    if (fail) return Promise.reject(new Error('Out of usage'));
    return Promise.resolve('Done [1]');
  });
  await expect(session.write(snapshot.revision, 'codex')).rejects.toThrow(
    'Out of usage',
  );
  expect(sent[0]).toContain('zebra');

  fail = false;
  const { revision } = session.edit({
    type: 'leave-out',
    keys: [key('Retry receipts')],
    out: true,
  });
  const first = await session.write(revision, 'codex');
  expect(sent[1]).toContain('Split payments');
  expect(sent[1]).not.toContain('zebra');

  // An earlier draft stays with its own copy, whatever happens to the folder
  session.edit({ type: 'leave-out', keys: [key('Split payments')], out: true });
  const draft = session.draft(first.drafts[0]!.id);
  expect(draft.evidence[1]).toContain('Split payments');
  expect(draft.changed).toBe(true);
});

it('waits for a look at what is new or changed', async () => {
  const { session, sent } = await open('Done [1]');
  addMessage(ws.mine, 1, 'Same words', {
    channel: 'old-name',
    channelId: 'C1',
  });
  await session.open();
  session.edit({ type: 'ask', text: 'What went well?' });
  addChange(ws.mine, 2, 'Retry receipts', { body: 'Now about something else' });
  addChange(ws.mine, 3, 'Brand new');
  addChange(ws.mine, 4, 'Also new');
  addMessage(ws.mine, 1, 'Same words', {
    channel: 'new-name',
    channelId: 'C1',
  });
  const later = await open('Done [1]');
  const names = (keys: string[]) =>
    keys.map((k) => later.snapshot.records.find((r) => r.key === k)!.title);
  expect(names(later.snapshot.fresh)).toEqual([
    'Retry receipts',
    'Brand new',
    'Also new',
    // Its channel has another name now
    'Same words',
  ]);
  await expect(
    later.session.write(later.snapshot.revision, 'codex'),
  ).rejects.toMatchObject({
    problem: { title: 'There are records you haven’t looked at' },
  });

  later.session.edit({
    type: 'leave-out',
    keys: [later.key('Also new')],
    out: true,
  });
  const { fresh, revision } = later.session.edit({ type: 'seen' });
  expect(fresh).toEqual([]);
  await later.session.write(revision, 'codex');
  expect([...sent, ...later.sent]).toHaveLength(1);
  expect(later.sent[0]).toContain('=== questions.md ===\n\nWhat went well?');
  expect(later.sent[0]).not.toContain('Also new');
});

it.each(['Done [1]', new Error('Out of usage')])(
  'knows what was new after a first request with nothing chosen (%s)',
  async (reply) => {
    const answer: Ask = () =>
      typeof reply === 'string'
        ? Promise.resolve(reply)
        : Promise.reject(reply);
    const { session, snapshot } = await open(answer);
    await session.write(snapshot.revision, 'codex').catch(() => {});
    addChange(ws.mine, 3, 'Brand new');
    const later = await open(answer);
    expect(later.snapshot.fresh).toEqual([later.key('Brand new')]);
  },
);

it('still wants a look at something that was out when they looked', async () => {
  const { session } = await open('Done [1]');
  session.edit({ type: 'ask', text: 'What went well?' });
  addChange(ws.mine, 3, 'In a repository', { repo: 'other' });
  addChange(ws.mine, 4, 'Hidden by a filter');
  addChange(ws.mine, 5, 'On show');
  cpSync(ws.mine, join(ws.root, 'copy'), { recursive: true });
  renameSync(join(ws.root, 'copy'), join(ws.mine, 'filtered'));
  rmSync(join(ws.mine, 'filtered/pull-requests/acorn/shop/2026-07-15_4.md'));

  const later = await open('Done [1]');
  const place = 'github|acorn/other';
  later.session.edit({ type: 'tick', place, on: false });
  expect(later.session.edit({ type: 'seen' }).fresh).toEqual([]);
  expect(later.session.edit({ type: 'tick', place, on: true }).fresh).toEqual([
    later.key('In a repository'),
  ]);
  rmSync(join(ws.mine, 'filtered'), { recursive: true });
  expect((await later.session.open()).fresh.sort()).toEqual(
    [later.key('In a repository'), later.key('Hidden by a filter')].sort(),
  );
});

it('wants a look at what was unticked before the app kept track', async () => {
  addChange(ws.mine, 3, 'In a repository', { repo: 'other' });
  const place = 'github|acorn/other';
  mkdirSync(join(ws.root, 'profiles/mine/desktop'));
  writeFileSync(
    join(ws.root, 'profiles/mine/desktop/2026-Q3.json'),
    JSON.stringify({
      version: 1,
      projects: [],
      placed: {},
      moved: [],
      off: [place],
    }),
  );
  const { session, snapshot, key } = await open('Done [1]');
  await session.write(snapshot.revision, 'codex');
  expect(session.edit({ type: 'tick', place, on: true }).fresh).toEqual([
    key('In a repository'),
  ]);
});

it('clears away what a crash left of a draft, and nothing else', async () => {
  mkdirSync(join(outputs, '.work-chronicler-draft/evidence'), {
    recursive: true,
  });
  mkdirSync(join(outputs, 'self-review-2026-Q3-draft-notes'));
  writeFileSync(join(outputs, '.draft-of-mine'), 'Keep');
  const { snapshot } = await open('Done [1]');
  expect(snapshot.drafts).toEqual([]);
  expect(readdirSync(outputs).sort()).toEqual([
    '.draft-of-mine',
    'self-review-2026-Q3-draft-notes',
  ]);
});

it('does not save an answer that refers to none of the records', async () => {
  const { session, snapshot } = await open('I can’t help with that [7].');
  await expect(session.write(snapshot.revision, 'codex')).rejects.toMatchObject(
    { problem: { title: 'That wasn’t a draft' } },
  );
  expect((await session.open()).drafts).toEqual([]);
});

it('keeps a report’s drafts with the report', async () => {
  addChange(ws.joss, 1, 'Split payments');
  const { session, sent } = await open('Joss did it [1]');
  const joss = await session.open('report:team/joss-pell');
  await session.write(joss.revision, 'codex');
  expect(sent[0]).toContain('Write: a performance review of Joss Pell');
  expect(
    readdirSync(join(ws.root, 'profiles/team/reports/joss-pell/outputs')),
  ).toEqual(['review-2026-Q3-draft-1']);
  expect((await session.open('own:mine')).drafts).toEqual([]);
  expect(() => session.draft('../../../secret')).toThrow('isn’t there');
});

it('understands lists and ranges of references', () => {
  const text =
    'Led it [03], **tested** it [5, 7–9]. See [the plan] and [**2026**].';
  expect(referencesIn(text)).toEqual(['3', '5', '7', '8', '9', '2026']);
  // Far more than there can be: not known, instead of just its two ends
  expect(referencesIn('All of it [1–5000]')).toEqual(['1–5000']);
  expect(withoutReferences('Led it [3], tested it [5, 7–9].')).toBe(
    'Led it, tested it.',
  );
});
