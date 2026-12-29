import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeJira, JIRA_EMAIL, JIRA_TOKEN } from '../../test-support/jira';
import {
  addChange,
  addTicket,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import type { ReadProgress } from '../shared/types';
import { Session } from './session';
import { Setup } from './setup';

const Q3 = '2026-Q3';
const JOSS = 'report:team/joss-pell';
let ws: Workspace;
/** Which sites there are, by address */
let sites: Record<string, FakeJira>;
let jira: FakeJira;
let setup: Setup;
/** Runs before each answer */
let meanwhile: (path: string, sent: string) => void;

const env = (profile = 'mine') => join(ws.root, 'profiles', profile, '.env');
const config = (profile = 'mine') =>
  join(ws.root, 'profiles', profile, 'config.yaml');
const configure = (yaml: string) =>
  writeFileSync(
    config(),
    `# Mine\ngithub:\n  username: mara\nfetch:\n  since: "2026-01-01"\n${yaml}`,
  );
const ACORN = `jira:
  instances:
    # The shop's
    - name: acorn
      url: https://acorn.atlassian.net
      email: ${JIRA_EMAIL}
      board: 7 # not ours
      projects: [SHOP]
`;
const LOGIN = {
  site: 'acorn.atlassian.net',
  email: JIRA_EMAIL,
  token: JIRA_TOKEN,
};

beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  // The app never uses the ones it was started with
  vi.stubEnv('JIRA_TOKEN', 'somebody-elses');
  vi.stubEnv('JIRA_EMAIL', 'somebody@example.com');
  jira = new FakeJira();
  sites = { 'https://acorn.atlassian.net': jira };
  meanwhile = () => {};
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const site = sites[url.origin];
    if (!site) throw new TypeError('fetch failed', { cause: 'ENOTFOUND' });
    // A redirect would take the question, and maybe the token, elsewhere
    expect(init.redirect).toBe('manual');
    const sent = String(init.body ?? '');
    meanwhile(url.pathname, sent);
    init.signal?.throwIfAborted();
    const { status, body, headers } = site.answer(
      url,
      new Headers(init.headers).get('authorization'),
      sent,
    );
    return typeof body === 'string'
      ? new Response(body, { status, headers })
      : Response.json(body, { status, headers });
  });
  setup = new Setup(() => Promise.reject(new Error('no Slack')));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  ws.remove();
});

const session = () => new Session(() => Promise.reject(new Error('no agent')));
const open = (person?: string, period = Q3) => session().open(person, period);
const titles = async (period = Q3) =>
  (await open(undefined, period)).records.map((r) => r.title);
const read = (add: string[] = [], person?: string, period = Q3) =>
  setup.read('jira', period, add, () => {}, person);
/** Connected, with the shop's project in the settings */
const ready = () => {
  configure(ACORN);
  writeFileSync(env(), `JIRA_TOKEN=${JIRA_TOKEN}\n`);
};
const files = () =>
  existsSync(join(ws.mine, 'jira'))
    ? readdirSync(join(ws.mine, 'jira'), { recursive: true })
        .map(String)
        .filter((name) => name.endsWith('.md'))
        .sort()
    : [];

describe('connecting', () => {
  it('goes from a token to tickets in the log', async () => {
    writeFileSync(env(), 'GITHUB_TOKEN=ghp_kept\n');
    jira.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Split payments', text: 'In two' },
      { id: 2, key: 'SHOP-2', summary: 'Tips' },
      { id: 3, key: 'HOME-1', summary: 'Plant beans' },
      { id: 4, key: 'SHOP-3', summary: 'By Joss', assignee: 'joss@x.example' },
    ];
    expect(setup.start().jira).toEqual({
      sites: [],
      shares: [],
      login: { site: '', email: '' },
      projects: [],
    });
    const start = await setup.connectJira({
      site: ' https://acorn.atlassian.net/jira/software/projects/SHOP/boards/1?a=b ',
      email: ` ${JIRA_EMAIL}`,
      token: `${JIRA_TOKEN}\n`,
    });
    expect(start.jira).toEqual({
      sites: ['acorn.atlassian.net'],
      shares: ['acorn.atlassian.net'],
      login: { site: 'acorn.atlassian.net', email: JIRA_EMAIL },
      projects: [],
    });
    expect(JSON.stringify(start)).not.toContain(JIRA_TOKEN);
    expect(readFileSync(env(), 'utf-8')).toBe(
      `GITHUB_TOKEN=ghp_kept\nJIRA_TOKEN="${JIRA_TOKEN}"\n`,
    );
    expect(statSync(env()).mode & 0o777).toBe(0o600);
    expect(readFileSync(config(), 'utf-8')).not.toContain(JIRA_TOKEN);

    const { projects } = await setup.lookInJira(Q3);
    expect(projects).toEqual([
      {
        id: 'acorn/SHOP',
        label: 'SHOP',
        name: 'The shop',
        tickets: 2,
        known: false,
      },
      {
        id: 'acorn/HOME',
        label: 'HOME',
        name: 'The home',
        tickets: 1,
        known: false,
      },
    ]);
    const seen: ReadProgress[] = [];
    const result = await setup.read('jira', Q3, ['acorn/SHOP'], (now) =>
      seen.push(now),
    );
    expect(result).toMatchObject({
      personId: 'own:mine',
      counts: { ticket: 2 },
      missed: 0,
      problems: [],
    });
    expect(seen.at(-1)).toEqual({
      source: 'jira',
      done: 2,
      total: null,
      counts: { ticket: 2 },
      places: [['SHOP', 2]],
    });
    expect(files()).toEqual(['acorn/SHOP/SHOP-1.md', 'acorn/SHOP/SHOP-2.md']);
    const text = readFileSync(
      join(ws.mine, 'jira/acorn/SHOP/SHOP-1.md'),
      'utf-8',
    );
    expect(text).toContain('url: "https://acorn.atlassian.net/browse/SHOP-1"');
    expect(text).toContain('\nIn two\n');
    const { gaps } = await open();
    expect(gaps.filter((gap) => gap.startsWith('Jira'))).toEqual([]);
    expect(setup.start().jira.projects).toEqual(['SHOP']);
  });

  it.each([
    ['a refused token', { token: 'wrong' }, 'didn’t accept the token'],
    ['another address', { site: 'birch.atlassian.net' }, 'couldn’t be reached'],
    ['half an address', { site: 'acorn' }, 'isn’t a Jira address'],
    ['no https', { site: 'http://acorn.atlassian.net' }, 'isn’t a Jira'],
    ['a disguise', { site: 'https://acorn.atlassian.net@x.y' }, 'isn’t a Jira'],
    ['no email address', { email: 'mara' }, 'isn’t an email address'],
    ['a sentence', { token: 'my token' }, 'isn’t a token'],
  ])('saves nothing with %s', async (_what, change, title) => {
    const before = readFileSync(config(), 'utf-8');
    await expect(
      setup.connectJira({ ...LOGIN, ...change }),
    ).rejects.toMatchObject({
      problem: { title: expect.stringContaining(title) },
    });
    expect(readFileSync(config(), 'utf-8')).toBe(before);
    expect(existsSync(env())).toBe(false);
  });

  it('doesn’t take any page for Jira, or follow it elsewhere', async () => {
    for (const answer of [
      { status: 200, body: '<!doctype html><title>Acorn</title>' },
      { status: 200, body: { hello: 'there' } },
      { status: 302, body: '', headers: { location: 'https://x.example' } },
      { status: 404, body: 'Not found' },
    ]) {
      jira.instead = () => answer;
      await expect(setup.connectJira(LOGIN)).rejects.toMatchObject({
        problem: {
          title: 'acorn.atlassian.net didn’t answer the way Jira does',
        },
      });
    }
    expect(existsSync(env())).toBe(false);
  });

  it('keeps the token out of errors and the console, whatever a site answers', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    ready();
    addChange(ws.mine, 1, 'Something to open');
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Tips' }];
    for (const status of [400, 401, 403, 500]) {
      jira.instead = (path) =>
        path.endsWith('/myself') ? { status, body: JIRA_TOKEN } : undefined;
      const problem = await setup.connectJira(LOGIN).catch((e) => e.problem);
      expect(problem.title).toContain('acorn.atlassian.net');
      expect(JSON.stringify(problem)).not.toContain(JIRA_TOKEN);
      jira.instead = (_path, sent) =>
        sent.includes('jql') ? { status, body: JIRA_TOKEN } : undefined;
      const reply = await read().catch((e) => e.problem);
      expect(JSON.stringify(reply)).not.toContain(JIRA_TOKEN);
    }
    expect(JSON.stringify(said.mock.calls)).not.toContain(JIRA_TOKEN);
    expect((await open()).gaps.join()).not.toContain(JIRA_TOKEN);
  });

  it('needs a log to add to', async () => {
    rmSync(join(ws.root, 'profiles'), { recursive: true });
    await expect(setup.connectJira(LOGIN)).rejects.toMatchObject({
      problem: { title: 'Start with GitHub' },
    });
    expect(jira.asked).toEqual([]);
  });
});

describe('settings that are there', () => {
  it('only adds to them', async () => {
    configure(ACORN);
    await setup.connectJira(LOGIN);
    jira.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Tips' },
      { id: 2, key: 'HOME-1', summary: 'Plant beans' },
    ];
    expect(
      (await setup.lookInJira(Q3)).projects.map((p) => [p.label, p.known]),
    ).toEqual([
      ['SHOP', true],
      ['HOME', false],
    ]);
    expect(await read()).toMatchObject({ counts: { ticket: 1 } });
    expect(await read(['acorn/HOME'])).toMatchObject({ counts: { ticket: 2 } });
    const text = readFileSync(config(), 'utf-8');
    for (const kept of ['# Mine', '# The shop', 'board: 7 # not ours'])
      expect(text).toContain(kept);
    expect(text).toMatch(/projects: \[ ?SHOP, HOME ?\]/);
  });

  it('adds what a site from the command line doesn’t say', async () => {
    configure(
      'jira:\n  instances:\n    - {name: a, url: https://acorn.atlassian.net}\n',
    );
    await setup.connectJira(LOGIN);
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Tips' }];
    expect(await read(['a/SHOP'])).toMatchObject({ counts: { ticket: 1 } });
    expect(setup.start().jira).toMatchObject({
      login: { email: JIRA_EMAIL },
      projects: ['SHOP'],
    });
    expect(files()).toEqual(['a/SHOP/SHOP-1.md']);
  });

  it('reads several sites, each with its own account', async () => {
    const birch = new FakeJira();
    birch.email = 'm@birch.example';
    birch.token = 'its-own';
    sites['https://birch.atlassian.net'] = birch;
    configure(
      `${ACORN}    - name: Birch Ltd
      url: https://birch.atlassian.net/
      email: m@birch.example
      token: its-own
      assignee: joss@birch.example
      projects: [SHOP]
`,
    );
    writeFileSync(env(), `JIRA_TOKEN=${JIRA_TOKEN}\n`);
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'In acorn' }];
    birch.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Mine in birch' },
      {
        id: 2,
        key: 'SHOP-2',
        summary: 'In birch',
        assignee: 'joss@birch.example',
      },
      { id: 3, key: 'NEW-1', summary: 'New', assignee: 'joss@birch.example' },
    ];
    expect(setup.start().jira).toMatchObject({
      sites: ['acorn.atlassian.net', 'birch.atlassian.net'],
      projects: ['acorn/SHOP', 'Birch Ltd/SHOP'],
    });
    expect((await setup.lookInJira(Q3)).projects.map((p) => p.label)).toEqual([
      'acorn/SHOP',
      'Birch Ltd/SHOP',
      'Birch Ltd/NEW',
    ]);
    expect(await read(['Birch Ltd/NEW'])).toMatchObject({
      counts: { ticket: 3 },
    });
    expect(files()).toEqual([
      'Birch Ltd/NEW/NEW-1.md',
      'Birch Ltd/SHOP/SHOP-2.md',
      'acorn/SHOP/SHOP-1.md',
    ]);
    // The one in the settings file is the person's to change
    await expect(
      setup.connectJira({
        ...LOGIN,
        site: 'birch.atlassian.net',
        email: 'm@birch.example',
      }),
    ).rejects.toMatchObject({
      problem: { title: expect.stringContaining('in the settings file') },
    });

    // One that doesn't answer costs only its own tickets, and that is said
    birch.email = 'changed@birch.example';
    const { counts, problems } = await read();
    expect(counts).toEqual({ ticket: 1 });
    expect(problems.join()).toContain(
      'birch.atlassian.net didn’t accept the token',
    );
    expect((await open()).gaps.join()).toContain('may have missed something');
  });

  it('connects one account at a time', async () => {
    const first = setup.connectJira(LOGIN);
    await expect(
      setup.connectJira({ ...LOGIN, email: 'other@example.com' }),
    ).rejects.toMatchObject({
      problem: { title: 'Something else is under way' },
    });
    await first;
    expect(setup.start().jira.login.email).toBe(JIRA_EMAIL);
  });

  it('says which sites share the saved token', () => {
    configure(`${ACORN}    - name: birch
      url: https://birch.atlassian.net
      email: ${JIRA_EMAIL}
      token: its-own
      projects: [PAY]
`);
    expect(setup.start().jira.shares).toEqual(['acorn.atlassian.net']);
  });

  it('refuses a token of another account', async () => {
    configure(ACORN);
    const before = readFileSync(config(), 'utf-8');
    sites['https://birch.atlassian.net'] = jira;
    jira.email = 'joss@example.com';
    for (const site of ['acorn.atlassian.net', 'birch.atlassian.net'])
      await expect(
        setup.connectJira({ ...LOGIN, site, email: 'joss@example.com' }),
      ).rejects.toMatchObject({
        problem: { title: expect.stringContaining(JIRA_EMAIL) },
      });
    // Nor was it sent anywhere to find out
    expect(jira.asked).toEqual([]);
    expect(readFileSync(config(), 'utf-8')).toBe(before);
  });
});

describe('which quarter a ticket is in', () => {
  beforeEach(ready);

  it('goes by the day it was resolved, or else created', async () => {
    jira.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Still open' },
      {
        id: 2,
        key: 'SHOP-2',
        summary: 'Long work',
        created: '2026-02-01T12:00:00Z',
        resolved: '2026-08-01T12:00:00Z',
      },
      {
        id: 3,
        key: 'SHOP-3',
        summary: 'Done later',
        resolved: '2026-10-05T12:00:00Z',
      },
      { id: 4, key: 'SHOP-4', summary: 'Old', created: '2026-02-01T12:00:00Z' },
    ];
    expect((await setup.lookInJira(Q3)).projects).toMatchObject([
      { tickets: 2 },
    ]);
    expect(await read()).toMatchObject({ counts: { ticket: 2 } });
    expect(await titles()).toEqual(['SHOP-1 Still open', 'SHOP-2 Long work']);
    expect(files()).toHaveLength(2);
  });

  it.each([-11, 0, 14])(
    'goes by UTC when the person’s Jira is %i hours from it',
    async (zone) => {
      jira.zone = zone;
      jira.tickets = [
        '2026-06-30T23:59:59Z',
        '2026-07-01T00:00:00Z',
        '2026-09-30T23:59:59Z',
        '2026-10-01T00:00:00Z',
      ].flatMap((day, i) => [
        { id: i, key: `SHOP-1${i}`, summary: 'Created', created: day },
        {
          id: 10 + i,
          key: `SHOP-2${i}`,
          summary: 'Resolved',
          created: '2026-01-01T00:00:00Z',
          resolved: day,
        },
      ]);
      expect(await read()).toMatchObject({ counts: { ticket: 4 } });
      expect((await titles()).sort()).toEqual([
        'SHOP-11 Created',
        'SHOP-12 Created',
        'SHOP-21 Resolved',
        'SHOP-22 Resolved',
      ]);
    },
  );

  it('lets a ticket in the log move on to a later quarter', async () => {
    const early = '2026-02-01T12:00:00Z';
    jira.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Open' },
      {
        id: 2,
        key: 'SHOP-2',
        summary: 'Reopened',
        created: early,
        resolved: '2026-08-01T12:00:00Z',
      },
      { id: 3, key: 'SHOP-3', summary: 'Given away' },
    ];
    expect(await read()).toMatchObject({ counts: { ticket: 3 } });

    const later = '2026-10-05T12:00:00Z';
    for (const ticket of jira.tickets) ticket.resolved = later;
    jira.tickets[2]!.assignee = 'joss@example.com';
    expect((await read()).counts).toEqual({});
    // What somebody else did with it since isn't the person's
    expect(await titles()).toEqual(['SHOP-3 Given away']);
    expect((await open(undefined, '2026-Q4')).records).toMatchObject([
      { title: 'SHOP-1 Open', done: true },
      { title: 'SHOP-2 Reopened', done: true },
    ]);
  });
});

describe('a ticket that is in the log', () => {
  beforeEach(ready);

  it('stays left out when it’s moved to another project', async () => {
    jira.tickets = [
      { id: 1, key: 'SHOP-1', summary: 'Project Redwood' },
      { id: 2, key: 'SHOP-2', summary: 'Tips' },
    ];
    await read();
    const first = session();
    const { records } = await first.open(undefined, Q3);
    first.edit({
      type: 'leave-out',
      keys: records.filter((r) => /Redwood/.test(r.title)).map((r) => r.key),
      out: true,
    });

    jira.tickets = [
      {
        id: 1,
        key: 'PAY-7',
        before: ['SHOP-1'],
        summary: 'Project Redwood, again',
      },
      { id: 2, key: 'SHOP-2', summary: 'Tips' },
      // Alike in everything but that it's another one
      { id: 3, key: 'PAY-8', summary: 'Project Redwood' },
    ];
    addChange(ws.mine, 1, 'PAY-7: pay in two');
    for (let i = 0; i < 2; i++)
      expect(await read(['acorn/PAY'])).toMatchObject({
        counts: { ticket: 3 },
      });
    const again = await open();
    expect(again.records.map((r) => [r.title, r.where, r.out])).toEqual(
      expect.arrayContaining([
        ['SHOP-1 Project Redwood, again', 'SHOP', true],
        ['SHOP-2 Tips', 'SHOP', false],
        ['PAY-8 Project Redwood', 'PAY', false],
      ]),
    );
    expect(files()).toEqual([
      'acorn/PAY/PAY-8.md',
      'acorn/SHOP/SHOP-1.md',
      'acorn/SHOP/SHOP-2.md',
    ]);
    // Something in the folder still gives it away, under its new key
    expect(again.mentions).toMatchObject([
      { of: expect.stringContaining('SHOP-1') },
    ]);
  });

  it('stays left out when `fetch` stored it again under its new key', async () => {
    ready();
    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-1',
        summary: 'Redwood',
        created: '2026-02-01T12:00:00Z',
        resolved: '2026-07-20T12:00:00Z',
      },
    ];
    await read();
    const one = session();
    const { records } = await one.open(undefined, Q3);
    one.edit({ type: 'leave-out', keys: records.map((r) => r.key), out: true });

    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-9',
        before: ['SHOP-1'],
        summary: 'Redwood',
        created: '2026-02-01T12:00:00Z',
        resolved: '2026-08-20T12:00:00Z',
      },
    ];
    // What `fetch` left while it was open again: a second one, in Q1
    const [first] = files();
    const old = readFileSync(join(ws.mine, 'jira', first!), 'utf-8');
    writeFileSync(
      join(ws.mine, 'jira', first!.replace('SHOP-1', 'SHOP-9')),
      old
        .replaceAll('SHOP-1', 'SHOP-9')
        .replace(/createdAt: .*/, 'createdAt: "2026-02-01T12:00:00Z"')
        .replace(/resolvedAt: .*/, 'resolvedAt: null'),
    );
    await read();
    const again = await open();
    expect(again.records.map((r) => [r.title, r.out])).toEqual([
      ['SHOP-1 Redwood', true],
    ]);
  });

  it('stays left out under its new key too, however many there are', async () => {
    ready();
    // As `fetch` leaves them: the old key in Q1, the new one in Q3
    const at = (key: string, day: string) => {
      addTicket(ws.mine, key, 'Redwood');
      const file = join(ws.mine, 'jira/acorn/SHOP', `${key}.md`);
      writeFileSync(
        file,
        readFileSync(file, 'utf-8')
          .replace(
            /"createdAt": "[^"]*"/,
            '"createdAt": "2026-02-01T12:00:00Z"',
          )
          .replace(/"resolvedAt": [^,\n]*/, `"resolvedAt": ${day}`),
      );
    };
    at('SHOP-1', 'null');
    at('SHOP-999', '"2026-07-20T12:00:00Z"');
    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-999',
        before: ['SHOP-1'],
        summary: 'Redwood',
        created: '2026-02-01T12:00:00Z',
        resolved: '2026-07-20T12:00:00Z',
      },
    ];
    for (let n = 0; n < 120; n++) {
      const key = `SHOP-${n + 100}`;
      addTicket(ws.mine, key, 'Step');
      jira.tickets.push({
        id: n + 100,
        key,
        summary: 'Step',
        created: '2026-07-01T09:00:00Z',
        resolved: '2026-07-25T09:00:00Z',
      });
    }
    const one = session();
    const { records } = await one.open(undefined, Q3);
    const redwood = records.filter((r) => r.title.includes('Redwood'));
    one.edit({ type: 'leave-out', keys: redwood.map((r) => r.key), out: true });
    await read();
    const again = (await open()).records.filter((r) =>
      r.title.includes('Redwood'),
    );
    expect(again.map((r) => [r.title, r.out])).toEqual([
      ['SHOP-999 Redwood', true],
    ]);
  });

  it('stays left out when the quarter it was created in is read again', async () => {
    ready();
    // As `fetch` leaves them: still open in Q1, and resolved under a new key
    const made = '2026-02-01T12:00:00Z';
    const at = (key: string, resolved: string | null) => {
      addTicket(ws.mine, key, 'Redwood');
      const file = join(ws.mine, 'jira/acorn/SHOP', `${key}.md`);
      writeFileSync(
        file,
        readFileSync(file, 'utf-8')
          .replace(/"createdAt": "[^"]*"/, `"createdAt": "${made}"`)
          .replace(
            /"resolvedAt": [^,\n]*/,
            `"resolvedAt": ${JSON.stringify(resolved)}`,
          ),
      );
    };
    at('SHOP-1', null);
    at('SHOP-999', '2026-07-20T12:00:00Z');
    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-999',
        before: ['SHOP-1'],
        summary: 'Redwood',
        created: made,
        resolved: '2026-07-20T12:00:00Z',
      },
    ];
    const one = session();
    const { records } = await one.open(undefined, Q3);
    one.edit({ type: 'leave-out', keys: records.map((r) => r.key), out: true });
    await read([], undefined, '2026-Q1');
    expect((await open()).records.map((r) => [r.title, r.out])).toEqual([
      ['SHOP-999 Redwood', true],
    ]);
  });

  it('is only asked about at its own site, whatever the others are called', async () => {
    ready();
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Acorn’s' }];
    await read();
    const birch = new FakeJira();
    birch.tickets = [{ id: 1, key: 'NEST-1', summary: 'Birch’s' }];
    sites['https://birch.atlassian.net'] = birch;
    configure(`jira:
  instances:
    - { name: original, url: https://acorn.atlassian.net, email: ${JIRA_EMAIL}, projects: [SHOP] }
    - { name: acorn, url: https://birch.atlassian.net, email: ${JIRA_EMAIL}, projects: [NEST] }
`);
    expect(await read()).toMatchObject({ missed: 0, problems: [] });
    expect(birch.asked.join()).not.toContain('SHOP-1');
    expect(await titles()).toEqual(['NEST-1 Birch’s', 'SHOP-1 Acorn’s']);
  });

  it.each([
    ['another site of the same name', 'acorn', 'https://birch.atlassian.net'],
    [
      'a name that a Mac takes for the same',
      'Acorn',
      'https://birch.atlassian.net',
    ],
  ])('is never replaced by one from %s', async (_what, name, url) => {
    ready();
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Acorn’s' }];
    await read();
    const birch = new FakeJira();
    birch.tickets = [
      {
        id: 1,
        key: 'SHOP-1',
        summary: 'Birch’s',
        created: '2026-07-16T12:00:00Z',
      },
      { id: 2, key: 'SHOP-2', summary: 'Birch’s too' },
    ];
    sites['https://birch.atlassian.net'] = birch;
    configure(`jira:
  instances:
    - { name: ${name}, url: ${url}, email: ${JIRA_EMAIL}, projects: [SHOP] }
`);
    const { missed, problems } = await read();
    expect(missed).toBe(1);
    expect(problems.join()).toContain('the log has another one in that place');
    expect(await titles()).toEqual(['SHOP-1 Acorn’s', 'SHOP-2 Birch’s too']);
  });

  it('is the same one when its site has another address', async () => {
    ready();
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Tips' }];
    await read();
    sites = { 'https://oak.atlassian.net': jira };
    configure(ACORN.replace('acorn.atlassian', 'oak.atlassian'));
    jira.tickets[0]!.summary = 'Better tips';
    expect(await read()).toMatchObject({ missed: 0 });
    expect(await titles()).toEqual(['SHOP-1 Better tips']);
  });

  it('is updated when it moved out of the projects that are read', async () => {
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Tips' }];
    await read();
    jira.tickets = [
      { id: 1, key: 'PAY-7', before: ['SHOP-1'], summary: 'Better tips' },
      { id: 2, key: 'SHOP-2', summary: 'Refunds' },
    ];
    expect(await read()).toMatchObject({ counts: { ticket: 2 } });
    expect(await titles()).toEqual(['SHOP-1 Better tips', 'SHOP-2 Refunds']);
  });

  it('is known by its site, whatever the settings call that', async () => {
    addTicket(ws.mine, 'SHOP-1', 'Tips');
    const file = join(ws.mine, 'jira/acorn/SHOP/SHOP-1.md');
    writeFileSync(
      file,
      readFileSync(file, 'utf-8')
        .replace('acorn.example.com', 'acorn.atlassian.net')
        .replace(
          '"resolvedAt"',
          '"linkedPRs": ["https://github.com/acorn/shop/pull/1"], "resolvedAt"',
        ),
    );
    configure(ACORN.replace('name: acorn', 'name: The shop'));
    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-1',
        summary: 'Better tips',
        created: '2026-07-01T09:00:00Z',
      },
    ];
    await read();
    expect(files()).toEqual(['acorn/SHOP/SHOP-1.md']);
    const text = readFileSync(file, 'utf-8');
    expect(text).toContain('Better tips');
    // `link` found that out, and nothing here can again
    expect(text).toContain('https://github.com/acorn/shop/pull/1');
  });

  it('adds nothing while Jira can’t say what is there already', async () => {
    jira.tickets = [{ id: 1, key: 'SHOP-1', summary: 'Project Redwood' }];
    await read();
    jira.tickets = [
      { id: 1, key: 'SHOP-9', before: ['SHOP-1'], summary: 'Project Redwood' },
    ];
    for (const answer of [
      { status: 200, body: { issues: [], issueErrors: [{ id: '1' }] } },
      { status: 500, body: '' },
    ]) {
      jira.instead = (path) =>
        path.endsWith('/bulkfetch') ? answer : undefined;
      await expect(read()).rejects.toMatchObject({
        problem: { kind: 'failed' },
      });
    }
    expect(files()).toEqual(['acorn/SHOP/SHOP-1.md']);
  });
});

describe('when something goes wrong', () => {
  beforeEach(ready);
  const many = (project: string, from: number) =>
    [0, 1, 2].map((i) => ({
      id: from + i,
      key: `${project}-${i + 1}`,
      summary: 'Step',
    }));
  const pages = () => {
    jira.pageSize = 2;
    jira.tickets = many('SHOP', 1);
  };
  const secondPage = (sent: string) => sent.includes('"nextPageToken"');

  it('says when Jira cuts a search short', async () => {
    addChange(ws.mine, 1, 'Tips');
    jira.instead = (path) =>
      path.endsWith('/search/jql')
        ? { status: 200, body: { issues: [], isLast: true, warnings: ['x'] } }
        : undefined;
    const { problems } = await read();
    expect(problems).toEqual([
      'Jira cut a search short, so tickets may be missing.',
    ]);
    expect((await open()).gaps.join()).toContain('may have missed something');
  });

  it('shows nothing of what a site answers when its pages go in circles', async () => {
    jira.instead = (path) =>
      path.endsWith('/search/jql')
        ? { status: 200, body: { issues: [], nextPageToken: JIRA_TOKEN } }
        : undefined;
    const problem = await read().catch((error) => JSON.stringify(error));
    expect(problem).toContain('didn’t give the rest of the tickets');
    expect(problem).not.toContain(JIRA_TOKEN);
  });

  it('waits as long as Jira says when that is short', async () => {
    pages();
    let busy = 2;
    jira.instead = (_path, sent) =>
      secondPage(sent) && busy-- > 0
        ? { status: 429, body: '', headers: { 'retry-after': '1' } }
        : undefined;
    const began = Date.now();
    expect(await read()).toMatchObject({ counts: { ticket: 3 } });
    expect(Date.now() - began).toBeGreaterThan(1900);
  });

  it('says when to go on after a longer limit, and keeps what it has', async () => {
    pages();
    jira.instead = (_path, sent) =>
      secondPage(sent)
        ? { status: 429, body: '', headers: { 'retry-after': '3600' } }
        : undefined;
    await expect(read()).rejects.toMatchObject({
      problem: {
        title: 'Jira won’t answer more questions for now',
        detail: expect.stringMatching(/kept\. Try again after \d+:\d\d/),
      },
    });
    const { records, gaps } = await open();
    expect(records).toHaveLength(2);
    expect(gaps.join()).toContain('Jira: reading stopped before the end');
  });

  it('stops when told to, also while it waits, and goes on from there', async () => {
    pages();
    jira.instead = (_path, sent) => {
      if (!secondPage(sent)) return undefined;
      setTimeout(() => setup.stop(), 10);
      return { status: 429, body: '', headers: { 'retry-after': '30' } };
    };
    await expect(read()).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    expect((await open()).gaps.join()).toContain('Jira: reading stopped');
    jira.instead = () => undefined;
    expect(await read()).toMatchObject({ counts: { ticket: 3 } });
    expect((await open()).records).toHaveLength(3);
    expect((await open()).gaps.join()).not.toContain('Jira: reading stopped');
  });

  it('drops the question it is asking when it’s stopped', async () => {
    pages();
    meanwhile = (_path, sent) => {
      if (secondPage(sent)) setup.stop();
    };
    await expect(read()).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    expect(files()).toHaveLength(2);
  });

  it('adds nothing to a log with a ticket that can’t be opened', async () => {
    addTicket(ws.mine, 'SHOP-9', 'Maybe left out');
    chmodSync(join(ws.mine, 'jira/acorn/SHOP/SHOP-9.md'), 0o000);
    jira.tickets = many('SHOP', 1);
    await expect(read()).rejects.toThrow();
    expect(files()).toEqual(['acorn/SHOP/SHOP-9.md']);
  });

  it('reads the other projects when one can’t be', async () => {
    configure(ACORN.replace('[SHOP]', '[GONE, SHOP, PAY]'));
    pages();
    jira.tickets.push(...many('PAY', 10));
    jira.hidden = ['GONE'];
    jira.instead = (_path, sent) =>
      secondPage(sent) && sent.includes('SHOP')
        ? { status: 500, body: '' }
        : undefined;
    const { counts, problems } = await read();
    expect(counts).toEqual({ ticket: 5 });
    expect(problems).toEqual([
      `Jira didn’t show the project GONE. It may be gone or have another key, or ${JIRA_EMAIL} can’t open it.`,
      'The project SHOP couldn’t be read to its end: Jira had a problem. Reading again may help.',
    ]);
    expect((await open()).gaps.join()).toContain('Jira: the search on');
  });

  it('doesn’t take an expired token for an empty quarter', async () => {
    jira.tickets = many('SHOP', 1);
    writeFileSync(env(), 'JIRA_TOKEN=expired\n');
    const expired = {
      problem: { kind: 'token', detail: expect.stringContaining('expired') },
    };
    await expect(setup.lookInJira(Q3)).rejects.toMatchObject(expired);
    await expect(read(['acorn/PAY'])).rejects.toMatchObject(expired);
    expect(setup.start().jira.projects).toEqual(['SHOP']);
  });

  it('says when the log itself can’t be changed', async () => {
    addTicket(ws.mine, 'SHOP-9', 'Earlier');
    jira.tickets = many('SHOP', 1);
    const dir = join(ws.mine, 'jira/acorn/SHOP');
    chmodSync(dir, 0o500);
    await expect(read()).rejects.toMatchObject({
      problem: { title: 'Your log couldn’t be written to' },
    });
    chmodSync(dir, 0o700);
    chmodSync(ws.mine, 0o500);
    await expect(read()).rejects.toMatchObject({
      problem: { title: 'Your log couldn’t be written to' },
    });
    chmodSync(ws.mine, 0o700);
    const lock = join(ws.mine, '.import-lock');
    mkdirSync(lock);
    writeFileSync(
      join(lock, 'owner.json'),
      JSON.stringify({
        version: 1,
        pid: process.pid,
        hostname: 'elsewhere',
        startedAt: Date.now(),
        runId: 'other',
        command: 'import',
      }),
    );
    await expect(read(['acorn/PAY'])).rejects.toMatchObject({
      problem: { title: 'The log is being changed' },
    });
    expect(setup.start().jira.projects).toEqual(['SHOP']);
  });
});

describe('for a report', () => {
  it('reads what the manager’s settings say, with the manager’s token', async () => {
    const team = JSON.parse(readFileSync(config('team'), 'utf-8'));
    expect(setup.start(JOSS).jira.projects).toEqual([]);
    team.jira = { host: 'acorn.atlassian.net', email: 'boss@example.com' };
    team.reports[0].jiraProjects = ['SHOP'];
    writeFileSync(config('team'), JSON.stringify(team));
    const before = readFileSync(config('team'), 'utf-8');
    jira.email = 'boss@example.com';
    jira.tickets = [
      {
        id: 1,
        key: 'SHOP-1',
        summary: 'By Joss',
        assignee: 'joss@example.com',
      },
      { id: 2, key: 'SHOP-2', summary: 'By the manager' },
      { id: 3, key: 'PAY-1', summary: 'Pay', assignee: 'joss@example.com' },
    ];
    const { login } = setup.start(JOSS).jira;
    expect(login).toEqual({
      site: 'acorn.atlassian.net',
      email: 'boss@example.com',
    });
    await setup.connectJira({ ...login, token: JIRA_TOKEN }, JOSS);
    expect(readFileSync(env('team'), 'utf-8')).toContain(JIRA_TOKEN);
    expect(await read(['acorn.atlassian.net/PAY'], JOSS)).toMatchObject({
      counts: { ticket: 1 },
    });
    expect((await open(JOSS)).records.map((r) => r.title)).toEqual([
      'SHOP-1 By Joss',
    ]);
    expect(readFileSync(config('team'), 'utf-8')).toBe(before);
    expect(existsSync(join(ws.mine, 'jira'))).toBe(false);
  });
});
