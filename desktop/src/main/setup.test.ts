import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeGitHub, TOKEN } from '../../test-support/github';
import {
  addChange,
  addReview,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import type { ReadProgress } from '../shared/types';
import { recentQuarters } from './period';
import { Session } from './session';
import { Setup } from './setup';

const Q3 = '2026-Q3';
let ws: Workspace;
let github: FakeGitHub;
let setup: Setup;
/** Runs before each answer */
let meanwhile: (path: string) => void;

beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
  vi.stubEnv('WORK_CHRONICLER_PROFILE', '');
  // The app never uses the one it was started with
  vi.stubEnv('GITHUB_TOKEN', 'ghp_somebody_else');
  github = new FakeGitHub();
  meanwhile = () => {};
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe('https://api.github.com');
    meanwhile(url.pathname);
    init.signal?.throwIfAborted();
    const { status, body, headers } = github.answer(
      url,
      new Headers(init.headers).get('authorization'),
    );
    return Response.json(body, { status, headers });
  });
  setup = new Setup(() => Promise.reject(new Error('no Slack')));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  ws.remove();
});

const open = (person?: string) =>
  new Session(() => Promise.reject(new Error('no agent'))).open(person, Q3);
const read = (add: string[] = [], person?: string) =>
  setup.read('github', Q3, add, () => {}, person);
const env = (profile = 'mine') => join(ws.root, 'profiles', profile, '.env');
const config = (profile = 'mine') =>
  join(ws.root, 'profiles', profile, 'config.yaml');

describe('starting without a log', () => {
  beforeEach(() => rmSync(ws.root, { recursive: true }));

  it('goes from a token to a quarter that opens', async () => {
    github.pulls = [
      { number: 1, title: 'Split payments' },
      // Made before the quarter and merged in it: it counts in it
      {
        number: 2,
        title: 'Tips',
        created: '2026-06-20T12:00:00Z',
        merged: '2026-07-02T12:00:00Z',
      },
      { number: 3, title: 'Last month', created: '2026-05-01T12:00:00Z' },
      { number: 4, title: 'My own thing', owner: 'mara', repo: 'garden' },
      {
        number: 5,
        title: 'Faster search',
        author: 'joss',
        reviews: [{ by: 'mara', at: '2026-07-20T12:00:00Z', body: 'Nice' }],
        updated: '2026-07-20T12:00:00Z',
      },
      {
        number: 6,
        title: 'Reviewed since',
        author: 'joss',
        reviews: [{ by: 'mara', at: '2026-10-20T12:00:00Z' }],
        updated: '2026-10-20T12:00:00Z',
      },
    ];
    expect(setup.start().github).toMatchObject({
      connected: false,
      login: null,
    });
    expect(
      (
        await setup.connectGitHub(` ${TOKEN}
`)
      ).github,
    ).toEqual({
      connected: true,
      login: 'mara',
      places: [],
    });
    const { places } = await setup.look(Q3);
    expect(places).toEqual([
      { id: 'acorn', changes: 2, reviews: 2, repos: 1, known: false },
      { id: 'mara', changes: 1, reviews: 0, repos: 1, known: false },
    ]);
    // Nothing is on the disk until the person says what to read
    expect(existsSync(ws.root)).toBe(false);

    const seen: ReadProgress[] = [];
    const result = await setup.read('github', Q3, ['acorn'], (now) =>
      seen.push(now),
    );
    expect(result).toMatchObject({
      counts: { change: 2, review: 1 },
      missed: 0,
    });
    expect(seen.at(-1)).toEqual({
      done: 4,
      total: 4,
      source: 'github',
      counts: { change: 2, review: 1 },
      places: [['acorn/shop', 3]],
    });

    const { records, gaps } = await open(result.personId);
    expect(records.map((r) => r.title)).toEqual([
      'Tips',
      'Split payments',
      'Faster search',
    ]);
    expect(gaps.filter((gap) => gap.startsWith('GitHub'))).toEqual([]);
    expect(readFileSync(env('default'), 'utf-8')).toContain(TOKEN);
    expect(statSync(env('default')).mode & 0o777).toBe(0o600);
    expect(readFileSync(config('default'), 'utf-8')).not.toContain(TOKEN);
    // The command line finds it too
    expect(readFileSync(join(ws.root, 'config.json'), 'utf-8')).toContain(
      '"activeProfile": "default"',
    );
  });

  it('makes nothing from a token that GitHub refuses', async () => {
    await expect(setup.connectGitHub('ghp_wrong')).rejects.toMatchObject({
      problem: { kind: 'token' },
    });
    await expect(setup.look(Q3)).rejects.toMatchObject({
      problem: { title: 'GitHub isn’t connected' },
    });
    expect(existsSync(ws.root)).toBe(false);
  });
});

describe('a log that is there', () => {
  beforeEach(() =>
    writeFileSync(
      env(),
      `# mine\nJIRA_EMAIL="mara@example.com"\nexport GITHUB_TOKEN=old\nJIRA_TOKEN='a#b'\n`,
    ),
  );

  it('replaces one token and leaves the rest of the file alone', async () => {
    await setup.connectGitHub(TOKEN);
    expect(readFileSync(env(), 'utf-8')).toBe(
      `# mine\nJIRA_EMAIL="mara@example.com"\nGITHUB_TOKEN="${TOKEN}"\nJIRA_TOKEN='a#b'\n`,
    );
    expect(statSync(env()).mode & 0o777).toBe(0o600);
    expect(existsSync(env('default'))).toBe(false);
  });

  it('keeps the old token when the new one is refused', async () => {
    const before = readFileSync(env(), 'utf-8');
    await expect(setup.connectGitHub('ghp_wrong')).rejects.toThrow();
    expect(readFileSync(env(), 'utf-8')).toBe(before);
  });

  it('reads what is new, and leaves alone what can’t have changed', async () => {
    addChange(ws.mine, 1, 'Split payments');
    addChange(ws.mine, 2, 'Tips', { merged: false });
    github.pulls = [
      { number: 1, title: 'Split payments' },
      { number: 2, title: 'Tips', merged: '2026-07-16T12:00:00Z' },
      { number: 3, title: 'Refunds' },
    ];
    await setup.connectGitHub(TOKEN);
    expect(await read()).toMatchObject({ counts: { change: 3 } });
    expect(github.asked.filter((path) => path.startsWith('/repos'))).toEqual([
      '/repos/acorn/shop/pulls/2',
      '/repos/acorn/shop/pulls/3',
    ]);
    const { records } = await open();
    expect(records.map((r) => [r.title, r.done])).toEqual([
      ['Split payments', true],
      ['Refunds', true],
      ['Tips', true],
    ]);
  });

  it('reads only the places in the settings, and offers the others', async () => {
    writeFileSync(
      config(),
      `github:\n  username: mara\n  orgs:\n    # Only the shop\n    - name: acorn\n      repos: [shop]\nfetch:\n  since: "2026-01-01"\n`,
    );
    github.pulls = [
      { number: 1, title: 'Split payments' },
      { number: 2, title: 'Paper', repo: 'printer' },
      { number: 3, title: 'Garden', owner: 'mara', repo: 'garden' },
    ];
    await setup.connectGitHub(TOKEN);
    expect((await setup.look(Q3)).places).toEqual([
      { id: 'acorn', changes: 1, reviews: 0, repos: 1, known: true },
      { id: 'acorn/printer', changes: 1, reviews: 0, repos: 1, known: false },
      { id: 'mara', changes: 1, reviews: 0, repos: 1, known: false },
    ]);
    expect(await read()).toMatchObject({ counts: { change: 1 } });
    expect(await read(['acorn/printer', 'mara'])).toMatchObject({
      counts: { change: 3 },
    });
    const text = readFileSync(config(), 'utf-8');
    expect(text).toContain('# Only the shop');
    expect(setup.start().github.places).toEqual([
      'acorn (2 repositories)',
      'mara',
    ]);
  });

  it('keeps what was read when it is stopped, and says so in the gaps', async () => {
    github.pulls = [1, 2, 3].map((number) => ({
      number,
      title: `Step ${number}`,
    }));
    await setup.connectGitHub(TOKEN);
    meanwhile = (path) => {
      if (path.endsWith('/pulls/2')) setup.stop();
    };
    await expect(read()).rejects.toMatchObject({
      problem: { kind: 'cancelled' },
    });
    const { records, gaps } = await open();
    expect(records.map((r) => r.title)).toEqual(['Step 1']);
    expect(gaps.join()).toContain('reading stopped before the end');

    meanwhile = () => {};
    await read();
    expect((await open()).gaps.join()).not.toContain('stopped');
  });

  it('counts what it couldn’t read as a gap', async () => {
    github.pulls = [1, 2].map((number) => ({
      number,
      title: `Step ${number}`,
    }));
    github.instead = {
      '/repos/acorn/shop/pulls/2': { status: 404, body: { message: 'Gone' } },
    };
    await setup.connectGitHub(TOKEN);
    expect(await read()).toMatchObject({ counts: { change: 1 }, missed: 1 });
    expect((await open()).gaps.join()).toContain(
      '1 change or review couldn’t be read',
    );
  });

  it('stops at a rate limit and says when to go on', async () => {
    github.pulls = [1, 2].map((number) => ({
      number,
      title: `Step ${number}`,
    }));
    github.instead = {
      '/repos/acorn/shop/pulls/2': {
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '1798400000',
        },
      },
    };
    await setup.connectGitHub(TOKEN);
    await expect(read()).rejects.toMatchObject({
      problem: { detail: expect.stringMatching(/Try again after \d+:\d\d/) },
    });
    expect((await open()).records).toHaveLength(1);
  });

  it('waits when it has searched too often in a minute', async () => {
    github.pulls = [{ number: 1, title: 'Split payments' }];
    await setup.connectGitHub(TOKEN);
    github.busy = 2;
    expect((await setup.look(Q3)).places).toHaveLength(1);
  });

  it('says that single sign-on may hide work', async () => {
    github.headers = { 'x-github-sso': 'partial-results; organizations=1' };
    await setup.connectGitHub(TOKEN);
    expect((await setup.look(Q3)).problems.join()).toContain('single sign-on');
  });

  it('leaves a log alone that somebody else is changing, or whose reviews it holds', async () => {
    await setup.connectGitHub(TOKEN);
    github.pulls = [
      { number: 1, title: 'Split payments' },
      { number: 2, title: 'Garden', owner: 'mara', repo: 'garden' },
    ];
    const before = readFileSync(config(), 'utf-8');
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
        command: 'import',
      }),
    );
    await expect(read(['mara'])).rejects.toMatchObject({
      problem: { title: 'The log is being changed' },
    });
    rmSync(lock, { recursive: true });
    addReview(ws.mine, 9, 'Theirs', ['2026-07-20T12:00:00Z'], {
      reviewer: 'joss',
    });
    await expect(read()).rejects.toMatchObject({
      problem: { title: 'This log has somebody else’s work in it' },
    });
    rmSync(join(ws.mine, 'pr-reviews'), { recursive: true });
    addChange(ws.mine, 9, 'Theirs', { author: 'joss' });
    await expect(read(['mara'])).rejects.toMatchObject({
      problem: { title: 'This log has somebody else’s work in it' },
    });
    // Not even the place that was ticked
    expect(readFileSync(config(), 'utf-8')).toBe(before);
  });

  it('refuses a token that is somebody else’s', async () => {
    const before = readFileSync(env(), 'utf-8');
    github.login = 'joss';
    await expect(setup.connectGitHub(TOKEN)).rejects.toMatchObject({
      problem: { title: 'That token is joss’s' },
    });
    expect(readFileSync(env(), 'utf-8')).toBe(before);
  });

  it('keeps left-out work out when its repository gets another name', async () => {
    const review = {
      number: 5,
      title: 'Faster search',
      author: 'joss',
      reviews: [{ by: 'mara', at: '2026-07-20T12:00:00Z' }],
    };
    github.pulls = [{ number: 1, title: 'Project Redwood' }, review];
    await setup.connectGitHub(TOKEN);
    await read();
    const session = new Session(() => Promise.reject(new Error('no agent')));
    const { records } = await session.open(undefined, Q3);
    session.edit({
      type: 'leave-out',
      keys: records.map((r) => r.key),
      out: true,
    });

    github.pulls = [
      { number: 1, title: 'Project Redwood', repo: 'store' },
      {
        ...review,
        title: 'Much faster search',
        repo: 'store',
        updated: '2026-08-01T12:00:00Z',
      },
      { number: 7, title: 'Since then', repo: 'store' },
    ];
    github.renamed = { 'acorn/shop': 'acorn/store' };
    expect(await read()).toMatchObject({ counts: { change: 2, review: 1 } });
    const again = await open();
    expect(again.records.map((r) => [r.title, r.where, r.out])).toEqual([
      ['Project Redwood', 'acorn/shop', true],
      ['Since then', 'acorn/shop', false],
      ['Much faster search', 'acorn/shop', true],
    ]);
  });

  it('keeps it out when newer work was read under the new name first', async () => {
    github.pulls = [{ number: 1, title: 'Project Redwood' }];
    await setup.connectGitHub(TOKEN);
    await read();
    const session = new Session(() => Promise.reject(new Error('no agent')));
    const { records } = await session.open(undefined, Q3);
    session.edit({
      type: 'leave-out',
      keys: records.map((r) => r.key),
      out: true,
    });

    const later = '2026-10-15T12:00:00Z';
    github.pulls = [
      { number: 1, title: 'Project Redwood', repo: 'store' },
      { number: 2, title: 'Since then', repo: 'store', created: later },
    ];
    github.renamed = { 'acorn/shop': 'acorn/store' };
    await setup.read('github', '2026-Q4', ['acorn'], () => {});
    await read();
    expect((await open()).records.map((r) => [r.where, r.out])).toEqual([
      ['acorn/shop', true],
    ]);
  });

  it('doesn’t replace a change with one from a new repository of that name', async () => {
    github.pulls = [{ number: 1, title: 'The first shop' }];
    await setup.connectGitHub(TOKEN);
    await read();
    github.pulls = [
      { number: 1, title: 'Another shop', created: '2026-08-15T12:00:00Z' },
    ];
    expect(await read()).toMatchObject({ counts: {}, missed: 1 });
    expect((await open()).records.map((r) => r.title)).toEqual([
      'The first shop',
    ]);
  });

  it('doesn’t take one repository for another', async () => {
    const first = (repo: string) => ({
      number: 1,
      title: 'Initial commit',
      author: 'joss',
      repo,
      reviews: [{ by: 'mara', at: '2026-07-20T12:00:00Z', body: repo }],
    });
    github.pulls = [first('shop')];
    await setup.connectGitHub(TOKEN);
    await read();
    github.pulls = [first('printer')];
    await read();
    expect((await open()).records.map((r) => r.where).sort()).toEqual([
      'acorn/printer',
      'acorn/shop',
    ]);
  });

  it('says when the log itself can’t be written to', async () => {
    addChange(ws.mine, 1, 'Tips');
    github.pulls = [{ number: 2, title: 'Refunds' }];
    await setup.connectGitHub(TOKEN);
    const dir = join(ws.mine, 'pull-requests/acorn/shop');
    chmodSync(dir, 0o500);
    await expect(read()).rejects.toMatchObject({
      problem: { title: 'Your log couldn’t be written to' },
    });
    chmodSync(dir, 0o700);
    const theirs = join(dir, '2026-07-15_1.md');
    chmodSync(theirs, 0o000);
    await expect(read()).rejects.toThrow();
    expect(existsSync(join(dir, '2026-07-15_2.md'))).toBe(false);
  });

  it('counts only what is in the quarter, and lets a change move on', async () => {
    addChange(ws.mine, 1, 'Long work', { merged: false });
    const moved = '2026-10-05T12:00:00Z';
    github.pulls = [
      { number: 1, title: 'Long work', merged: moved },
      { number: 2, title: 'More long work', merged: moved },
      {
        number: 5,
        title: 'Reviewed later',
        author: 'joss',
        updated: moved,
        reviews: [{ by: 'mara', at: moved }],
      },
      {
        number: 6,
        title: 'Made and reviewed later',
        author: 'joss',
        repo: 'later',
        created: moved,
        reviews: [{ by: 'mara', at: moved }],
      },
    ];
    await setup.connectGitHub(TOKEN);
    expect((await setup.look(Q3)).places).toMatchObject([
      { id: 'acorn', changes: 0, repos: 1 },
    ]);
    expect(await read()).toMatchObject({ counts: {} });
    // The one in the log is up to date, and nothing of the next quarter came
    // along by chance
    const { periods } = await open();
    expect(periods).toEqual([{ id: '2026-Q4', label: 'Q4 2026', count: 1 }]);
    expect(await setup.read('github', '2026-Q4', [], () => {})).toMatchObject({
      counts: { change: 2, review: 2 },
    });
    // Read for the later quarter, the review still isn't in the earlier one
    expect(await read()).toMatchObject({ counts: {} });
  });

  it('updates the description of a change that was merged long ago', async () => {
    github.pulls = [{ number: 1, title: 'Tips', body: 'First\r\nwords' }];
    await setup.connectGitHub(TOKEN);
    await read();
    github.asked = [];
    await read();
    expect(github.asked.join()).not.toContain('/pulls/1');
    const file = join(ws.mine, 'pull-requests/acorn/shop/2026-07-15_1.md');
    // As `analyze --tag-prs` does
    writeFileSync(
      file,
      readFileSync(file, 'utf-8').replace('---\n', '---\nimpact: "minor"\n'),
    );
    github.pulls[0]!.body = '    Better words';
    await read();
    github.pulls[0]!.body = 'Better words';
    await read();
    const text = readFileSync(file, 'utf-8');
    expect(text).toContain('\nBetter words');
    expect(text).toContain('impact: "minor"');
  });

  it('shows a quarter that was read while another was open', async () => {
    addChange(ws.mine, 1, 'Earlier', { date: '2026-04-15T12:00:00Z' });
    addChange(ws.mine, 2, 'Tips');
    const session = new Session(() => Promise.reject(new Error('no agent')));
    await session.open(undefined, '2026-Q2');
    github.pulls = [
      { number: 2, title: 'Tips' },
      { number: 3, title: 'Refunds' },
    ];
    await setup.connectGitHub(TOKEN);
    await read();
    session.forget();
    expect((await session.open('own:mine', Q3)).records).toHaveLength(2);
  });

  it('reads a report’s changes with the manager’s token, and never a review', async () => {
    github.login = 'boss';
    github.pulls = [
      { number: 1, title: 'By Joss', author: 'joss' },
      { number: 2, title: 'By Mara' },
      {
        number: 3,
        title: 'Reviewed by Joss',
        reviews: [{ by: 'joss', at: '2026-07-20T12:00:00Z' }],
      },
      { number: 4, title: 'Elsewhere', author: 'joss', owner: 'birch' },
    ];
    const joss = 'report:team/joss-pell';
    const before = readFileSync(config('team'), 'utf-8');
    await setup.connectGitHub(TOKEN, joss);
    expect(readFileSync(env('team'), 'utf-8')).toContain(TOKEN);
    expect(setup.start(joss)).toMatchObject({
      name: 'Joss Pell',
      report: true,
      github: { login: 'joss', connected: true, places: ['acorn'] },
    });
    expect(await read([], joss)).toMatchObject({ counts: { change: 1 } });
    const { records, gaps } = await open(joss);
    expect(records.map((r) => r.title)).toEqual(['By Joss']);
    expect(gaps).toContain('Reviews given: not read for somebody else’s log');
    expect(github.asked.join()).not.toContain('reviewed-by');
    expect(existsSync(join(ws.joss, 'pr-reviews'))).toBe(false);
    expect(readFileSync(config('team'), 'utf-8')).toBe(before);
    expect(existsSync(join(ws.mine, 'pull-requests'))).toBe(false);
  });
});

it('suggests the quarter people look back at', () => {
  const on = (day: string) => recentQuarters(new Date(day)).suggested;
  expect(on('2026-12-28')).toBe('2026-Q4');
  expect(on('2027-01-20')).toBe('2026-Q4');
  expect(on('2027-02-15')).toBe('2027-Q1');
  expect(
    recentQuarters(new Date('2026-04-01'))
      .quarters.map((q) => q.id)
      .slice(0, 3),
  ).toEqual(['2026-Q2', '2026-Q1', '2025-Q4']);
});
