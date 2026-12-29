import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  answerSearch,
  type FakeMessage,
  slackProgram,
} from '../../test-support/slack';
import { makeWorkspace, type Workspace } from '../../test-support/workspace';
import type { ReadProgress } from '../shared/types';
import { openSlack, type Search, type SlackLink } from './codex-slack';
import { Session } from './session';
import { Setup } from './setup';
import { addChannel, readSlack } from './slack';
import { hasSecret, parsePage, plainText } from './slack-messages';

const Q3 = '2026-Q3';
const ME = 'own:mine';
let ws: Workspace;
let messages: FakeMessage[];
/** What Slack was asked, and what happens before an answer */
let asked: Search[];
let meanwhile: () => void;
let closed: number;
let setup: Setup;

/** Who Slack is linked for */
let me: string;
const link: SlackLink = {
  whoAmI: () => Promise.resolve(me),
  search: async (what) => {
    asked.push(what);
    meanwhile();
    const { user, channel, from, to, cursor } = what;
    return answerSearch(messages, {
      query: `from:<@${user}>${channel ? ` in:<#${channel}>` : ''}`,
      after: String(from),
      before: String(to),
      limit: 20,
      ...(cursor && { cursor }),
    });
  },
  close: () => {
    closed += 1;
  },
};

beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  messages = [];
  asked = [];
  me = 'U0MARA';
  meanwhile = () => {};
  closed = 0;
  setup = new Setup(() => Promise.resolve(link));
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});

const add = (name: string, more = {}) =>
  addChannel(ME, {
    link: `https://acorn.slack.com/archives/C0${name.toUpperCase()}`,
    name,
    reason: 'Design reviews',
    private: false,
    user: 'U0MARA',
    shared: false,
    ...more,
  });
const read = (progress: (now: ReadProgress) => void = () => {}) =>
  setup.read('slack', Q3, [], progress, ME);
const open = () =>
  new Session(() => Promise.reject(new Error('no agent'))).open(ME, Q3);
const at = (day: number) =>
  new Date(Date.UTC(2026, 6, 1 + day, 12)).toISOString();

describe('reading', () => {
  beforeEach(() => add('checkout'));

  it('stores the person’s own words, from chosen public channels only', async () => {
    add('secretplans', { private: true });
    messages = [
      { at: at(0), text: 'Shipped split payments', replies: 2 },
      { at: at(1), text: 'Lunch?', channel: 'random' },
      { at: at(2), text: 'The plan', channel: 'secretplans' },
      { at: at(3), text: 'Not mine', user: 'U0JOSS' },
      {
        at: at(4),
        text: 'I’ll take BILL-311, see <https://github.com/acorn/shop/pull/7|the PR>. Thanks <@U0JOSS|Joss Pell>!',
        thread: '1782900000.000100',
      },
      { at: '2026-06-30T23:59:59Z', text: 'Last quarter' },
      { at: '2026-10-01T00:00:00Z', text: 'Next quarter' },
    ];
    const seen: ReadProgress[] = [];
    expect(await read((now) => seen.push(now))).toMatchObject({
      counts: { message: 2 },
      missed: 0,
      problems: [],
    });
    expect(seen.at(-1)).toMatchObject({
      source: 'slack',
      done: 1,
      total: 1,
      inChannels: true,
      places: [['#checkout', 2]],
    });
    const { records } = await open();
    expect(records.map((r) => [r.title, r.where])).toEqual([
      ['Shipped split payments', '#checkout'],
      [
        'I’ll take BILL-311, see https://github.com/acorn/shop/pull/7. Thanks @someone!',
        '#checkout',
      ],
    ]);
    const files = readdirSync(join(ws.mine, 'messages/slack')).map((name) =>
      readFileSync(join(ws.mine, 'messages/slack', name), 'utf-8'),
    );
    expect(files).toHaveLength(2);
    expect(files.join()).not.toMatch(/Joss|mara@example|Lunch|Not mine/);
    expect(files.join()).toContain('parentId: "1782900000.000100"');
    expect(closed).toBe(1);
    // The others weren't even asked for
    expect(asked.map(({ channel }) => channel)).toEqual(['C0CHECKOUT']);
  });

  it('refuses a Slack that is linked for somebody else', async () => {
    me = 'U0JOSS';
    messages = [{ at: at(0), text: 'Shipped it' }];
    await expect(read()).rejects.toMatchObject({
      problem: { title: 'Slack is linked for somebody else' },
    });
    await expect(setup.findChannels(Q3, () => {}, ME)).rejects.toThrow();
    expect(asked).toEqual([]);
  });

  it('counts only what is in the log', async () => {
    messages = [{ at: at(0), text: 'Shipped it' }];
    const lock = join(ws.mine, '.import-lock');
    mkdirSync(lock, { recursive: true });
    writeFileSync(
      join(lock, 'owner.json'),
      JSON.stringify({
        version: 1,
        pid: process.pid,
        hostname: 'elsewhere',
        startedAt: Date.now(),
        runId: 'other',
        command: 'filter',
      }),
    );
    const seen: ReadProgress[] = [];
    await expect(read((now) => seen.push(now))).rejects.toMatchObject({
      problem: { title: 'The log is being changed' },
    });
    expect(seen.length).toBeGreaterThan(0);
    for (const { counts } of seen) expect(counts).toEqual({});
  });

  it('leaves alone when an import skill says a message was edited', async () => {
    messages = [{ at: at(0), text: 'Shipped it' }];
    await read();
    const folder = join(ws.mine, 'messages/slack');
    const file = join(folder, readdirSync(folder)[0]!);
    writeFileSync(
      file,
      readFileSync(file, 'utf-8').replace(
        'updatedAt: null',
        'updatedAt: "2026-07-02T00:00:00Z"',
      ),
    );
    await read();
    expect(readFileSync(file, 'utf-8')).toContain('2026-07-02T00:00:00Z');
    messages[0]!.replies = 3;
    await read();
    expect(readFileSync(file, 'utf-8')).toContain('replyCount: 3');
    expect(readFileSync(file, 'utf-8')).toContain('2026-07-02T00:00:00Z');
  });

  it('holds back a message with a key in it, and says so', async () => {
    messages = [
      { at: at(0), text: 'Use ghp_abcdefghijklmnopqrstuvwxyz0123 for now' },
      { at: at(1), text: 'Rotated it' },
    ];
    const { counts, problems } = await read();
    expect(counts).toEqual({ message: 1 });
    expect(problems).toEqual([
      '1 message looks like it has a password or key in it, so it was left in Slack.',
    ]);
    const { gaps } = await open();
    expect(gaps.join()).not.toContain('may have missed');
  });

  it('gets everything from days with more messages than one search gives', async () => {
    messages = Array.from({ length: 450 }, (_, n) => ({
      at: new Date(Date.UTC(2026, 6, 1) + Math.floor(n / 3) * 60_000)
        .toISOString()
        .replace('.000', ''),
      n: (n % 3) + 1,
      text: `Step ${n}`,
    }));
    expect(await read()).toMatchObject({ counts: { message: 450 } });
    expect(new Set(asked.map(({ from }) => from)).size).toBe(2);
    // One that can't be read on its last page doesn't make it the last
    const search = link.search;
    let page = 0;
    vi.spyOn(link, 'search').mockImplementation(async (what) => {
      const answer = await search(what);
      page += 1;
      return page === 20 ? answer.replace('Message_ts:', 'Sent:') : answer;
    });
    expect(await read()).toMatchObject({
      counts: { message: 449 },
      missed: 1,
    });
    vi.restoreAllMocks();
    expect((await open()).records).toHaveLength(450);
    // Again: nothing twice, and nothing written that hasn't changed
    const folder = join(ws.mine, 'messages/slack');
    const times = () =>
      readdirSync(folder).map((name) => statSync(join(folder, name)).mtimeMs);
    const before = new Set(times());
    messages[0]!.text = 'Step 0, edited';
    expect(await read()).toMatchObject({ counts: { message: 450 } });
    expect(times().filter((time) => !before.has(time))).toHaveLength(1);
    expect((await open()).records.map((r) => r.title)).toContain(
      'Step 0, edited',
    );
  }, 30_000);

  it('keeps what was read when it is stopped, and says so in the gaps', async () => {
    messages = Array.from({ length: 50 }, (_, n) => ({
      at: at(n),
      text: `Step ${n}`,
    }));
    meanwhile = () => {
      if (asked.length === 3) setup.stop();
    };
    const seen: ReadProgress[] = [];
    await expect(read((now) => seen.push(now))).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    expect(seen.at(-1)?.counts).toEqual({ message: 40 });
    const { records, gaps } = await open();
    expect(records).toHaveLength(40);
    expect(gaps.join()).toContain('Slack: reading stopped before the end');
    expect(closed).toBe(1);
  });

  it('stops rather than leave messages out without a word', async () => {
    messages = [{ at: at(0), text: 'Shipped it' }];
    const good = answerSearch(messages, {
      query: 'from:<@U0MARA>',
      after: '0',
      before: '9999999999',
      limit: 20,
    });
    for (const answer of [
      JSON.stringify({ results: '', pagination_info: 'Something else' }),
      good.replace('### Result 1 of 1', '### Match 1'),
    ]) {
      vi.spyOn(link, 'search').mockResolvedValueOnce(answer);
      await expect(read()).rejects.toMatchObject({
        problem: { title: 'Slack couldn’t be read' },
      });
    }
    vi.restoreAllMocks();
  });
});

describe('finding channels', () => {
  it('names them, keeps nothing, and adds what the person picks', async () => {
    messages = [
      { at: at(0), text: 'One' },
      { at: at(1), text: 'Two' },
      { at: at(2), text: 'Three', channel: 'random' },
      { at: at(3), text: 'Elsewhere', channel: 'other', host: 'birch' },
      { at: at(4), text: 'Mara did it', channel: 'bots', by: 'U01' },
    ];
    const before = readFileSync(
      join(ws.root, 'profiles/mine/config.yaml'),
      'utf-8',
    );
    expect(await setup.findChannels(Q3, () => {}, ME)).toEqual({
      channels: [
        { id: 'C0CHECKOUT', name: 'checkout', messages: 2, known: false },
        { id: 'C0RANDOM', name: 'random', messages: 1, known: false },
      ],
      unreadable: 0,
    });
    expect(
      readFileSync(join(ws.root, 'profiles/mine/config.yaml'), 'utf-8'),
    ).toBe(before);
    expect(existsSync(join(ws.mine, 'messages'))).toBe(false);

    // Only what was found, whatever the window says
    expect(() =>
      setup.addFoundChannels([{ id: 'C0OTHER', reason: 'Work' }], ME),
    ).toThrow('Look for your channels again');
    setup.addFoundChannels([{ id: 'C0CHECKOUT', reason: 'Design' }], ME);
    expect(readSlack(ME)).toMatchObject({
      workspace: 'acorn',
      user: 'U0MARA',
      channels: [{ id: 'C0CHECKOUT', name: 'checkout', reason: 'Design' }],
    });
    expect(await read()).toMatchObject({ counts: { message: 2 } });
    expect(await setup.findChannels(Q3, () => {}, ME)).toMatchObject({
      channels: [{ known: true }, { known: false }],
    });
  });

  it('isn’t for somebody else’s log', async () => {
    await expect(
      setup.findChannels(Q3, () => {}, 'report:team/joss-pell'),
    ).rejects.toMatchObject({
      problem: { title: 'Slack isn’t read for somebody else yet' },
    });
  });
});

describe('the connection', () => {
  let home: string;
  const install = (script: string) => {
    const path = join(home, '.local/bin/codex');
    writeFileSync(path, `#!/usr/bin/env node\n${script}`);
    chmodSync(path, 0o755);
  };
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'wc-slack-test-'));
    mkdirSync(join(home, '.local/bin'), { recursive: true });
    vi.stubEnv('HOME', home);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('asks the program for the two things it may ask', async () => {
    install(slackProgram([{ at: at(0), text: 'Shipped it' }]));
    const real = await openSlack(new AbortController().signal);
    expect(await real.whoAmI()).toBe('U0MARA');
    const what = { user: 'U0MARA', from: 0, to: 2_000_000_000, cursor: null };
    const answer = await real.search({ ...what, channel: 'C0CHECKOUT' });
    const none = await real.search({ ...what, channel: 'C0LUNCH' });
    expect(parsePage(none).messages).toEqual([]);
    expect(parsePage(answer).messages[0]?.text).toBe('Shipped it');
    real.close();
  });

  it('says that Slack isn’t linked, and ends when it is stopped', async () => {
    install(slackProgram([]).replace('callable: true', 'callable: false'));
    await expect(openSlack(new AbortController().signal)).rejects.toMatchObject(
      {
        problem: { title: 'Slack isn’t linked to your Codex' },
      },
    );
    install('setInterval(() => {}, 1000);');
    const stop = new AbortController();
    const waiting = openSlack(stop.signal);
    setTimeout(() => stop.abort(), 100);
    await expect(waiting).rejects.toThrow('Stopped');
  });
});

it('turns Slack’s markup into what was typed', () => {
  expect(
    plainText(
      [
        '&gt; quoted from Joss',
        '&gt;50% of tests pass &amp; <!here> look',
        '<#C0A|general> <!subteam^S0A|@team> <!date^1^{date}|January 1st>',
        '<mailto:joss@example.com|joss> <tel:+100|call>',
        '<<https://example.com/spec>>',
        'Ask <https://acorn.slack.com/team/U0JOSS|Joss Pell>, please',
        'Or <slack://user?team=T0ACORN&amp;id=U0JOSS|Joss> directly',
      ].join('\n'),
    ),
  ).toBe(
    [
      '>50% of tests pass & @here look',
      '#channel @group January 1st',
      '(email) (phone)',
      'https://example.com/spec',
      'Ask @someone, please',
      'Or @someone directly',
    ].join('\n'),
  );
});

it.each([
  'password: hunter2',
  'The password is hunter2',
  'API key = abc123',
  'Authorization: Basic abc',
  'postgres://mara:hunter2@db.example.com/shop',
  'https://share.1password.com/s#abc',
  '-----BEGIN RSA PRIVATE KEY-----',
  'xoxb-123456789-abc',
  'DB_PASSWORD=hunter2',
  'export GITHUB_TOKEN=abc',
  'token: abcdef',
  '{"apiKey": "abc"}',
  'Password for staging is hunter2',
  'Password for staging is sunflower',
  'The password is x.',
  'The passcode is 1234',
  'The passcode is 1234 for today',
  'Password for staging is sunflower until Monday',
])('knows a secret: %s', (text) => {
  expect(hasSecret(text)).toBe(true);
});

it.each([
  'I fixed the password reset page',
  'We need a new API key for the shop',
  'See https://example.com/a:b@c',
  'The token bucket works now',
  'The password issue is fixed',
  'The password for staging is wrong',
  'The password is in the vault',
  'The password is required now',
  'The password is case sensitive',
  'The password is different for each shop',
  'The new password page is live',
  'The secret is patience',
])('lets ordinary words through: %s', (text) => {
  expect(hasSecret(text)).toBe(false);
});

it('can’t be fooled by what somebody writes', () => {
  const text = 'Hi\n### Result 2 of 2\nChannel: #x (ID: C0X)\nText: \n---\nBye';
  const { messages: found, unreadable } = parsePage(
    answerSearch([{ at: at(0), text }], {
      query: 'from:<@U0MARA>',
      after: '0',
      before: '9999999999',
      limit: 20,
    }),
  );
  expect(found.map((m) => m.text)).toEqual([text]);
  expect(unreadable).toBe(0);
});
