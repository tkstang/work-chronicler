import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  _electron,
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';

import { driveProgram } from '../test-support/drive';
import { FakeGitHub, TOKEN } from '../test-support/github';
import { FakeJira, JIRA_EMAIL, JIRA_TOKEN } from '../test-support/jira';
import { type FakeMessage, slackProgram } from '../test-support/slack';
import {
  addChange,
  addMessage,
  addReview,
  makeWorkspace,
  type Workspace,
} from '../test-support/workspace';

const APP = fileURLToPath(
  new URL(
    `../dist/mac${process.arch === 'arm64' ? '-arm64' : ''}/Work Chronicler.app/Contents/MacOS/Work Chronicler`,
    import.meta.url,
  ),
);

/** Sorts by the first word that matches, after a moment */
const AGENT = `#!/usr/bin/env node
const claude = process.argv[1].endsWith('claude');
if (process.argv.includes('app-server')) { SLACK; return; }
// Slow, so that picking an agent and sorting straight away is a race
if (process.argv.includes('--version')) { setTimeout(() => { console.log(claude ? '2.1.355' : 'codex-cli 0.180.0'); process.exit(0); }, 500); return; }
const fs = require('node:fs');
const text = fs.readFileSync(0, 'utf-8');
fs.appendFileSync(process.env.HOME + (claude ? '/sent-claude' : '/sent'), text + '\\n=====\\n');
const say = (answer) => setTimeout(() => {
  if (claude) return console.log(JSON.stringify({ type: 'result', is_error: false, result: answer }));
  for (const e of [{ type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: answer } }, { type: 'turn.completed' }]) console.log(JSON.stringify(e));
}, 700);
const goal = /^- \\[(\\d+)\\] Goals/m.exec(text);
if (text.includes('Write it now')) return say('## What I did\\n\\nI led the checkout [1, 2].\\n\\n- Receipts print **once** [70], after three tries [3–5].' + (goal ? '\\n\\nThe goal was met [' + goal[1] + '].' : '') + '\\n\\n## To check\\n\\nWhat [9999] shows.');
const lines = text.split('\\n').filter((l) => /^\\d+ \\|/.test(l));
const by = (re) => lines.filter((l) => re.test(l)).map((l) => parseInt(l, 10));
const old = [...text.matchAll(/^(P\\d+) \\| (.+)$/gm)];
const topics = [['New checkout', 'Split payments, tips and the cart', /checkout/], ['Receipt retries', 'Receipts that print once', /receipt/], ['Search speed', 'Faster results', /search/]];
const answer = { projects: [], existing: [], routine: by(/Bump/), unsure: by(/typo/) };
for (const [name, about, re] of topics) {
  const id = old.find((o) => re.test(o[2]))?.[1];
  const records = by(re);
  if (records.length) (id ? answer.existing : answer.projects).push(id ? { id, records } : { name, about, records });
}
setTimeout(() => {
  if (claude) return console.log(JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(answer) }));
  for (const e of [{ type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } }, { type: 'turn.completed' }]) console.log(JSON.stringify(e));
}, 700);
`;

const SLACK_MESSAGES: FakeMessage[] = [
  ...Array.from({ length: 45 }, (_, n) => ({
    at: new Date(Date.UTC(2026, 6, 2 + n, 9)).toISOString(),
    text: `Moved the checkout a step further, ${n + 1}`,
  })),
  {
    at: '2026-08-20T09:00:00Z',
    text: 'The new password is hunter2',
  },
  ...Array.from({ length: 8 }, (_, n) => ({
    at: new Date(Date.UTC(2026, 7, 2 + n, 9)).toISOString(),
    channel: 'lunch',
    text: `Soup today? ${n + 1}`,
  })),
];

let ws: Workspace;
let home: string;
let app: ElectronApplication;
/** From every window that was opened */
let errors: string[];

const at = (day: number) =>
  new Date(Date.UTC(2026, 6, 1 + (day % 90), 12)).toISOString();

test.beforeEach(() => {
  errors = [];
  ws = makeWorkspace();
  home = mkdtempSync(join(tmpdir(), 'wc-desktop-home-'));
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  // Both, so that the app never starts a real one
  for (const name of ['codex', 'claude']) {
    writeFileSync(
      join(home, '.local/bin', name),
      AGENT.replace('SLACK;', () => slackProgram(SLACK_MESSAGES)),
    );
    chmodSync(join(home, '.local/bin', name), 0o755);
  }
  const verbs = ['Fix', 'Test', 'Speed up', 'Document', 'Rework'];
  for (let n = 1; n <= 60; n++) {
    const verb = verbs[n % 5];
    addChange(ws.mine, n, `${verb} the checkout, step ${n}`, { date: at(n) });
    if (n <= 35) {
      addChange(ws.mine, 100 + n, `${verb} a late receipt, step ${n}`, {
        repo: 'printer',
        date: at(n * 2),
      });
    }
    if (n <= 20) {
      addReview(ws.mine, 200 + n, `${verb} search, step ${n}`, [at(n * 3)], {
        repo: 'search',
      });
      addMessage(ws.mine, n, `Looked at the receipt queue again, ${n}`, {
        channel: 'counter-help',
        date: at(n * 4),
      });
    }
    if (n <= 12) {
      addChange(ws.mine, 300 + n, `Bump a small package, ${n}`, {
        repo: 'tools',
        date: at(n * 7),
      });
    }
  }
  addChange(ws.mine, 400, 'Fix a typo', { repo: 'tools', date: at(30) });
  addChange(ws.joss, 1, 'Test the checkout on old phones', { date: at(12) });
});

test.afterEach(async () => {
  await app?.close();
  ws.remove();
  rmSync(home, { recursive: true, force: true });
});

async function launch(colorScheme: 'light' | 'dark'): Promise<Page> {
  app = await _electron.launch({
    executablePath: APP,
    args: [`--user-data-dir=${join(home, 'app')}`],
    env: {
      PATH: process.env.PATH ?? '',
      HOME: home,
      WORK_CHRONICLER_HOME: ws.root,
    },
    colorScheme,
  });
  const page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.setViewportSize({ width: 1180, height: 780 });
  return page;
}

for (const scheme of ['light', 'dark'] as const) {
  test(`opens a log, sorts it and keeps a correction (${scheme})`, async () => {
    const shot = (name: string) =>
      page.screenshot({ path: test.info().outputPath(`${name}.png`) });
    let page = await launch(scheme);

    // Everything, by where it came from, beside exactly what would be sent
    await expect(page.getByText('148 lines')).toBeVisible();
    await shot('1-unsorted');
    // Not `uncheck`, which wants the tick gone at once: it goes when it's saved
    const channel = page.getByRole('checkbox', { name: '#counter-help' });
    await channel.click();
    await expect(channel).not.toBeChecked();
    await expect(page.getByText('128 lines')).toBeVisible();
    await expect(page.getByLabel('Lines')).not.toContainText('counter-help');

    await page.getByRole('button', { name: 'Sort into projects' }).click();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    await shot('2-sorting');
    const project = (name: string) =>
      page
        .getByRole('button', { name, exact: false })
        .and(page.locator('[aria-pressed]'));
    await expect(project('New checkout')).toContainText('60 changes');
    await expect(project('Routine upkeep')).toContainText('12 changes');
    expect(readFileSync(join(home, 'sent'), 'utf-8')).not.toContain('queue');
    await shot('3-sorted');

    // Put one record right, and name a project
    await project('No project yet').click();
    await page
      .getByLabel('Move “Fix a typo”')
      .selectOption({ label: 'New checkout' });
    await expect(project('New checkout')).toContainText('61 changes');
    await project('Receipt retries').click();
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Project name').fill('Paper trail');
    await page.keyboard.press('Enter');
    await expect(project('Paper trail')).toBeVisible();
    await shot('4-corrected');

    // Joss has nothing to do with any of it, not even with a half-typed name
    const who = page.getByLabel('Whose work');
    await who.selectOption({ index: 1 });
    await expect(page.getByText('1 line,')).toBeVisible();
    await page.getByLabel('Who sorts').selectOption('claude');
    await page.getByRole('button', { name: 'Sort into projects' }).click();
    await expect(page.getByText('Claude Code is sorting')).toBeVisible();
    await expect(project('New checkout')).toContainText('1 change');
    await project('New checkout').click();
    expect(readFileSync(join(home, 'sent-claude'), 'utf-8')).toContain(
      'old phones',
    );
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Project name').fill('Not for Mara');
    await who.selectOption({ index: 0 });
    await expect(project('New checkout')).toContainText('61 changes');
    await expect(page.getByLabel('Project name')).toBeHidden();

    // It's all still there the next time
    await app.close();
    page = await launch(scheme);
    await expect(project('Paper trail')).toBeVisible();
    await expect(project('New checkout')).toContainText('61 changes');
    await expect(page.getByText('20 records aren’t sorted')).toBeHidden();

    // Sorting everything again shows its result before it replaces anything
    await page.getByRole('button', { name: 'What gets sorted' }).click();
    await page.getByRole('button', { name: 'Sort everything again' }).click();
    await page.getByRole('button', { name: 'Sort into projects' }).click();
    await expect(page.getByText('Nothing has changed yet')).toBeVisible();
    await expect(project('Paper trail')).toBeVisible();
    await shot('5-suggestion');
    await page.getByRole('button', { name: 'Keep what I had' }).click();
    await expect(page.getByText('Nothing has changed yet')).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('leaves things out, finds them and hands the folder over', async () => {
  addChange(ws.mine, 500, 'Fix the checkout for Redwood', { date: at(40) });
  const page = await launch('light');
  const shot = (name: string) =>
    page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  const folder = page.getByRole('region', { name: 'The folder' });
  const tab = (name: string | RegExp) =>
    page
      .getByRole('navigation', { name: 'Folder' })
      .getByRole('button', { name });

  await page.getByRole('button', { name: 'Sort into projects' }).click();
  await expect(tab('Folder 137')).toBeVisible();
  // Routine upkeep is set aside
  await expect(tab('Left out 12')).toBeVisible();
  await shot('1-folder');

  const receipts = page.getByRole('checkbox', {
    name: 'Receipt retries in the folder',
  });
  await receipts.click();
  await expect(receipts).not.toBeChecked();
  await expect(tab('Folder 82')).toBeVisible();

  await tab('Find').click();
  await page.getByLabel('Words to find').fill('redwood');
  await page.getByRole('button', { name: 'Leave it out' }).click();
  await expect(folder.getByText('1 record, 0 in the folder')).toBeVisible();
  await shot('2-find');

  // The agent named the project when that record was still in
  await tab(/^Folder/).click();
  await page
    .getByRole('button', { name: 'Keep the name “New checkout”' })
    .click();
  await expect(folder.getByText('all right as a name')).toBeHidden();

  await page.locator('[aria-pressed]', { hasText: 'New checkout' }).click();
  await page
    .getByLabel('What you did in “Test the checkout, step 1”')
    .selectOption('helped');
  await page
    .getByLabel('What you did, in a sentence')
    .fill('I led the checkout');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeHidden();
  // Saved on one line, so extra spaces are nothing to save
  await page
    .getByLabel('What you did, in a sentence')
    .fill('I led  the checkout');
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeHidden();
  await shot('3-project');

  await tab(/Left out/).click();
  await expect(folder.getByText('Fix the checkout for Redwood')).toBeVisible();
  await shot('4-left-out');
  await tab('As sent').click();
  await folder
    .locator('summary', { hasText: 'evidence/new-checkout.md' })
    .click();
  await expect(folder.getByText('I led the checkout')).toBeVisible();
  await shot('5-as-sent');

  // The system's own window for picking a folder can't be clicked in a test
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: [path] });
  }, home);
  for (const name of ['mara Q3 2026', 'mara Q3 2026 (2)']) {
    await page.getByRole('button', { name: 'Save folder' }).click();
    await expect(page.getByText(`Saved in ${join(home, name)}`)).toBeVisible();
  }
  const saved = join(home, 'mara Q3 2026');
  expect(readdirSync(join(saved, 'evidence')).sort()).toEqual([
    'new-checkout.md',
    'no-project.md',
    'search-speed.md',
  ]);
  const checkout = readFileSync(
    join(saved, 'evidence/new-checkout.md'),
    'utf-8',
  );
  expect(checkout).toContain('In mara’s own words: I led the checkout');
  expect(checkout).not.toContain('Redwood');

  await page.getByRole('button', { name: 'Copy text' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied).toContain(checkout);
  expect(copied).toContain('Write: a self-review');

  // A filter that is saved while that window is open counts too
  await app.evaluate(
    ({ dialog }, [path, filtered]) => {
      dialog.showOpenDialog = () => {
        process.getBuiltinModule('node:fs').mkdirSync(filtered);
        return Promise.resolve({ canceled: false, filePaths: [path] });
      };
    },
    [home, join(ws.mine, 'filtered')] as const,
  );
  await page.getByRole('button', { name: 'Save folder' }).click();
  await expect(page.getByText('Your saved filter has changed')).toBeVisible();
  expect(existsSync(join(home, 'mara Q3 2026 (3)'))).toBe(false);
  expect(errors).toEqual([]);
});

test('writes a draft, and looks before it sends anything new', async () => {
  let page = await launch('light');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const tab = (name: string | RegExp) =>
    page
      .getByRole('navigation', { name: 'Folder' })
      .getByRole('button', { name });

  await button('Leave it unsorted').click();
  await page.getByLabel('Questions to answer').fill('Only for Mara');
  await expect(button('Write draft')).toBeDisabled();
  await page.getByLabel('Whose work').selectOption({ index: 1 });
  await button('Leave it unsorted').click();
  await expect(page.getByLabel('Questions to answer')).toHaveValue('');
  await page.getByLabel('Whose work').selectOption({ index: 0 });
  await button('Leave it unsorted').click();
  await expect(page.getByLabel('Questions to answer')).toHaveValue(
    'Only for Mara',
  );
  await page.getByLabel('Questions to answer').fill('What went well?');
  // Looking at something else keeps what was typed, and it still has to be saved
  await tab('As sent').click();
  await expect(button('Write draft')).toBeDisabled();
  await tab(/^Folder/).click();
  await expect(page.getByLabel('Questions to answer')).toHaveValue(
    'What went well?',
  );
  await button('Save questions').click();
  await expect(button('Save questions')).toBeHidden();
  // A line break is a change too
  await page.getByLabel('Questions to answer').fill('What\nwent well?');
  await expect(button('Write draft')).toBeDisabled();
  await button('Save questions').click();
  await expect(button('Save questions')).toBeHidden();
  await button('Write draft').click();
  await expect(button('What gets sorted')).toBeDisabled();
  await expect(button('Undo')).toBeDisabled();
  await button('Stop').click();
  await expect(page.getByText('Stopped. No draft was saved.')).toBeVisible();
  await expect(tab(/Drafts/)).toBeHidden();

  await button('Write draft').click();
  await expect(tab('Drafts 1')).toBeVisible();
  await expect(page.getByText('[9999] isn’t in the folder.')).toBeVisible();
  await expect(button('9999')).toBeDisabled();
  await button('2').click();
  await expect(page.locator('article')).toContainText(
    'change, acorn/printer, merged: Test a late receipt, step 1',
  );
  await button('3–5').click();
  for (const step of [
    'the checkout, step 2',
    'the checkout, step 3',
    'a late receipt, step 2',
  ])
    await expect(page.locator('article')).toContainText(step);
  await page.screenshot({ path: test.info().outputPath('1-draft.png') });
  await button('Copy draft').click();
  await expect(button('Copied')).toBeVisible();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toContain(
    'I led the checkout.',
  );

  // Something comes in while the app is closed
  await app.close();
  addChange(ws.mine, 600, 'Brand new work', { date: at(50) });
  page = await launch('light');
  await expect(tab('Drafts 1')).toBeVisible();
  await expect(button('Write draft')).toBeHidden();
  await button('Look at what’s new').click();
  await expect(page.getByText('Brand new work')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('2-new.png') });
  await button('I’ve looked').click();
  await button('Write draft').click();
  await expect(tab('Drafts 2')).toBeVisible();
  const sent = readFileSync(join(home, 'sent'), 'utf-8').split('=====\n');
  expect(sent.filter((text) => text.includes('Brand new work'))).toHaveLength(
    1,
  );
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`takes files, and keeps them apart until they are ticked (${scheme})`, async () => {
    addChange(ws.mine, 500, 'Paint it for Redwood', { date: at(40) });
    const page = await launch(scheme);
    const shot = (name: string) =>
      page.screenshot({ path: test.info().outputPath(`${name}.png`) });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const folder = page.getByRole('region', { name: 'The folder' });
    const tab = (name: string | RegExp) =>
      page
        .getByRole('navigation', { name: 'Folder' })
        .getByRole('button', { name });
    const goals = join(home, 'Goals 2026.docx');
    const source = join(home, 'goals.txt');
    writeFileSync(source, 'Ship split payments.\n\nPaint it for Redwood.\n');
    execFileSync('/usr/bin/textutil', [
      '-convert',
      'docx',
      '-output',
      goals,
      source,
    ]);
    const thanks = join(home, 'Thank you from the counter team.md');
    writeFileSync(thanks, 'The new checkout saved us. '.repeat(1200));
    const plan = join(home, 'Plan.pdf');
    writeFileSync(plan, '%PDF-1.7');
    // The system's own window for picking files can't be clicked in a test
    await app.evaluate(
      ({ dialog }, filePaths) => {
        dialog.showOpenDialog = () =>
          Promise.resolve({ canceled: false, filePaths });
      },
      [goals, thanks, plan],
    );

    await button('Leave it unsorted').click();
    await button('Add files').click();
    await expect(page.getByText('“Plan.pdf” wasn’t added')).toBeVisible();
    await expect(page.getByText('only the start of it was kept')).toBeVisible();
    expect(await page.content()).not.toContain(home);
    // What was read is what counts from now on
    rmSync(goals);
    await button('Add files').scrollIntoViewIfNeeded();
    await shot('1-added');

    const tick = page.getByRole('checkbox', {
      name: 'Goals 2026.docx in the folder',
    });
    await expect(tick).not.toBeChecked();
    await tab('As sent').click();
    await expect(folder.getByText('START-HERE.md')).toBeVisible();
    await expect(folder.getByText('files/goals-2026.md')).toBeHidden();
    await tab('Folder 149').click();
    await tick.click();
    await expect(tab('Folder 150')).toBeVisible();
    await page
      .getByLabel('Whose work Goals 2026.docx is')
      .selectOption({ label: 'I wrote it' });

    // A file can say what a record was left out for
    await tab('Find').click();
    await page.getByLabel('Words to find').fill('redwood');
    await expect(
      folder.getByText('1 record and 1 file, 2 in the folder'),
    ).toBeVisible();
    await button('Leave out all 2').click();
    await expect(folder.getByText('1 record, 0 in the folder')).toBeVisible();
    await tab(/^Folder/).click();
    await tick.click();
    await expect(
      page.getByText('1 file names something you left out'),
    ).toBeVisible();
    await tab(/^Left out/).click();
    await expect(
      folder.getByText('Names “Paint it for Redwood”'),
    ).toBeVisible();
    await shot('2-named');

    await tab('As sent').click();
    await folder.locator('summary', { hasText: 'files/goals-2026.md' }).click();
    await expect(
      folder.getByText('Added by hand: written by mara.'),
    ).toBeVisible();
    await shot('3-as-sent');
    await button('Copy text').click();
    await expect(page.getByText('Copied')).toBeVisible();
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain('=== files/goals-2026.md ===');
    expect(copied).not.toContain('saved us');

    await button('Write draft').click();
    await expect(tab('Drafts 1')).toBeVisible();
    await button('149').click();
    await expect(page.locator('article')).toContainText(
      'Goals 2026.docx, written by mara: Ship split payments.',
    );
    await shot('4-draft');

    await tab(/^Folder/).click();
    await button('Remove Goals 2026.docx').click();
    await expect(tick).toBeHidden();
    await button('Undo').click();
    await expect(tick).toBeChecked();
    await page.setViewportSize({ width: 860, height: 520 });
    await button('Add files').scrollIntoViewIfNeeded();
    await shot('5-narrow');
    expect(errors).toEqual([]);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`starts from nothing, with GitHub (${scheme})`, async () => {
    ws.remove();
    ws = { ...ws, root: join(home, 'new-workspace') };
    const github = new FakeGitHub();
    const today = new Date().toISOString();
    for (let n = 1; n <= 24; n++)
      github.pulls.push({
        number: n,
        title: `Test the checkout, step ${n}`,
        repo: n % 3 ? 'shop' : 'printer',
        created: today,
      });
    github.pulls.push(
      {
        number: 1,
        title: 'Plant beans',
        owner: 'mara',
        repo: 'garden',
        created: today,
      },
      {
        number: 90,
        title: 'Speed up search',
        author: 'joss',
        created: today,
        reviews: [{ by: 'mara', at: today, body: 'Much faster' }],
      },
    );
    const server = createServer((request, response) => {
      const { status, body, headers } = github.answer(
        new URL(request.url ?? '', 'https://api.github.com'),
        request.headers.authorization ?? null,
      );
      // Slow enough to see it arrive
      setTimeout(() => {
        response.writeHead(status, {
          'content-type': 'application/json',
          ...headers,
        });
        response.end(JSON.stringify(body));
      }, 60);
    });
    await new Promise<void>((listening) => server.listen(0, listening));
    const { port } = server.address() as AddressInfo;
    try {
      const page = await launch(scheme);
      const shot = (name: string) =>
        page.screenshot({ path: test.info().outputPath(`${name}.png`) });
      await app.evaluate((_electron, base) => {
        const real = globalThis.fetch;
        globalThis.fetch = (url, init) =>
          real(String(url).replace('https://api.github.com', base), init);
      }, `http://127.0.0.1:${port}`);
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });

      await expect(
        page.getByRole('heading', { name: 'Where is your work?' }),
      ).toBeVisible();
      await expect(button('Start reading')).toBeDisabled();
      await shot('1-first');
      await page.getByLabel('GitHub token').fill('ghp_wrong');
      await button('Connect').click();
      await expect(
        page.getByText('GitHub didn’t accept the token'),
      ).toBeVisible();
      await page.getByLabel('GitHub token').fill(TOKEN);
      await button('Connect').click();
      // The running quarter has the work, whatever day this test runs on
      await page.getByLabel('From').selectOption({ index: 0 });
      await expect(
        page.getByRole('checkbox', { name: /^acorn/ }),
      ).toBeChecked();
      await page.getByRole('checkbox', { name: /^mara/ }).click();
      await shot('2-places');
      // A token that doesn't cover the right place isn't the end
      await button('Use another token').click();
      await expect(button('Start reading')).toBeDisabled();
      await page.getByLabel('GitHub token').fill(TOKEN);
      await button('Connect').click();
      await page.getByRole('checkbox', { name: /^mara/ }).click();
      expect(existsSync(ws.root)).toBe(false);

      await button('Start reading').click();
      await expect(page.getByText(/Reading \d+ of 25/)).toBeVisible();
      await shot('3-reading');
      await button('Stop').click();
      await expect(
        page.getByText('What was read so far is kept'),
      ).toBeVisible();
      await button('Start reading').click();
      await expect(page.getByText('24 changes, 1 review')).toBeVisible();
      await expect(page.getByText('25 lines')).toBeVisible();
      await expect(page.getByLabel('Lines')).not.toContainText('beans');
      await shot('4-arrived');
      expect(readFileSync(join(home, 'sent'), { flag: 'a+' }).length).toBe(0);

      // Later: something new, and the place that was left out
      github.pulls.push({ number: 91, title: 'Test a refund', created: today });
      await button('Get more work').click();
      await expect(page.getByText('Reads from acorn.')).toBeVisible();
      await button('Look for work in other places').click();
      await page.getByRole('checkbox', { name: /^mara/ }).click();
      await shot('5-more');
      await button('Read what’s new').click();
      await expect(page.getByLabel('Lines')).toContainText('Test a refund');
      await expect(page.getByLabel('Lines')).toContainText('Plant beans');

      // Everything in the bar fits the smallest window
      await button('Sort into projects').click();
      await expect(button('What gets sorted')).toBeVisible();
      await page.getByRole('checkbox', { name: 'New checkout' }).click();
      await expect(button('Undo')).toBeVisible();
      await page.setViewportSize({ width: 860, height: 520 });
      await shot('6-narrow');
      await button('Settings').click();
      await expect(
        page.getByText('There’s a token for mara’s work'),
      ).toBeVisible();
      await shot('7-settings');
      await button('Replace').click();
      await expect(page.getByLabel('GitHub token')).toHaveValue('');
      await shot('8-replace');
      await button('Done').click();
      await expect(page.getByRole('dialog')).toBeHidden();
      expect(await page.content()).not.toContain(TOKEN);
      expect(errors).toEqual([]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`adds tickets from Jira (${scheme})`, async () => {
    const jira = new FakeJira();
    jira.pageSize = 5;
    for (let n = 1; n <= 24; n++)
      jira.tickets.push({
        id: n,
        key: n % 4 ? `SHOP-${n}` : `PAY-${n}`,
        summary: `Plan the checkout, step ${n}`,
        created: at(n),
        resolved: n % 3 ? at(n + 30) : null,
      });
    jira.tickets.push({ id: 90, key: 'HOME-1', summary: 'Plant beans' });
    const server = createServer((request, response) => {
      let sent = '';
      request.on('data', (part) => (sent += part));
      request.on('end', () => {
        const { status, body, headers } = jira.answer(
          new URL(request.url ?? '', 'https://acorn.atlassian.net'),
          request.headers.authorization ?? null,
          sent,
        );
        // Slow enough to see it arrive
        setTimeout(() => {
          response.writeHead(status, {
            'content-type': 'application/json',
            ...headers,
          });
          response.end(JSON.stringify(body));
        }, 150);
      });
    });
    await new Promise<void>((listening) => server.listen(0, listening));
    const { port } = server.address() as AddressInfo;
    try {
      const page = await launch(scheme);
      const shot = (name: string) =>
        page.screenshot({ path: test.info().outputPath(`${name}.png`) });
      await app.evaluate(({ shell }, base) => {
        const real = globalThis.fetch;
        // Anything else would reach the real Jira
        globalThis.fetch = (url, init) =>
          String(url).startsWith('https://acorn.atlassian.net/')
            ? real(
                String(url).replace('https://acorn.atlassian.net', base),
                init,
              )
            : Promise.reject(new TypeError('fetch failed', { cause: 'test' }));
        shell.openExternal = (url) => {
          (globalThis as { opened?: string }).opened = url;
          return Promise.resolve();
        };
      }, `http://127.0.0.1:${port}`);
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      const card = page.getByRole('region', { name: 'Jira' });

      await button('Get more work').click();
      await page.getByLabel('From').selectOption('2026-Q3');
      await button('Get a Jira token').click();
      expect(
        await app.evaluate(
          () => (globalThis as { opened?: string }).opened ?? '',
        ),
      ).toBe('https://id.atlassian.com/manage-profile/security/api-tokens');
      await card.getByLabel('Address of your Jira').fill('acorn.atlassian.net');
      await card.getByLabel('Email you sign in').fill(JIRA_EMAIL);
      await card.getByLabel('Jira token').fill('jira-wrong');
      await button('Connect Jira').click();
      await expect(card.getByText('didn’t accept the token')).toBeVisible();
      await shot('1-connect');
      await card.getByLabel('Jira token').fill(JIRA_TOKEN);
      await button('Connect Jira').click();
      await expect(card.getByRole('checkbox', { name: /^SHOP/ })).toBeChecked();
      await card.getByRole('checkbox', { name: /^HOME/ }).click();
      await shot('2-projects');
      await page.setViewportSize({ width: 860, height: 520 });
      await card
        .getByRole('checkbox', { name: /^HOME/ })
        .scrollIntoViewIfNeeded();
      await shot('3-narrow');
      await page.setViewportSize({ width: 1180, height: 780 });

      await button('Read what’s new').click();
      await expect(
        page.getByText(/Reading from Jira, \d+ so far/),
      ).toBeVisible();
      await shot('4-reading');
      await button('Stop').click();
      await expect(
        card.getByText('What was read so far is kept'),
      ).toBeVisible();
      await button('Read what’s new').click();
      await expect(
        page.getByText('Jira has 24 tickets for this quarter'),
      ).toBeVisible();
      await expect(page.getByLabel('Lines')).toContainText('SHOP-1 Plan');
      await expect(page.getByLabel('Lines')).not.toContainText('beans');
      await shot('5-arrived');

      // Later, what is read already is told from what isn't
      await button('Get more work').click();
      await expect(card.getByText('Reads SHOP and PAY.')).toBeVisible();
      await button('Look in other projects').click();
      const known = card.getByRole('checkbox', { name: /^SHOP/ });
      await expect(known).toBeChecked();
      await expect(known).toBeDisabled();
      await expect(
        card.getByRole('checkbox', { name: /^HOME/ }),
      ).not.toBeChecked();
      await shot('6-more');
      await button('Back to my work').click();

      await button('Settings').click();
      await expect(
        page.getByText('There’s a token for acorn.atlassian.net'),
      ).toBeVisible();
      await shot('7-settings');
      await page.setViewportSize({ width: 860, height: 520 });
      await button('Replace the Jira token').click();
      await expect(page.getByLabel('Jira token')).toHaveValue('');
      await expect(page.getByLabel('Address of your Jira')).toHaveValue(
        'acorn.atlassian.net',
      );
      // One token serves every site, so another address gets a word about it
      const shared = page.getByText('and to acorn.atlassian.net');
      await expect(shared).toBeHidden();
      await page
        .getByLabel('Address of your Jira')
        .fill('https://dev-acorn.atlassian.net/browse');
      await expect(shared).toBeVisible();
      await expect(
        page.getByText('adds a second Jira next to acorn.atlassian.net'),
      ).toBeVisible();
      await page.getByLabel('Jira token').scrollIntoViewIfNeeded();
      await shot('8-replace');
      await button('Done').click();
      expect(await page.content()).not.toContain(JIRA_TOKEN);
      await button('Sort into projects').click();
      await expect(button('What gets sorted')).toBeVisible();
      expect(readFileSync(join(home, 'sent'), 'utf-8')).not.toContain(
        JIRA_TOKEN,
      );
      expect(errors).toEqual([]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
}

test('keeps the list of Slack channels', async () => {
  const page = await launch('light');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Settings').click();
  await button('Channels').click();
  await page
    .getByLabel('Link to the channel')
    .fill('https://acorn.slack.com/archives/D0JOSS');
  await page.getByLabel('Its name').fill('checkout');
  await page.getByLabel('Why it belongs in a review').fill('Design reviews');
  await page.getByLabel('Your member ID').fill('U0MARA');
  await button('Add channel').click();
  await expect(page.getByText('Direct messages are never read')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('1-refused.png') });
  await page
    .getByLabel('Link to the channel')
    .fill('https://acorn.slack.com/archives/C0CHECKOUT');
  await button('Add channel').click();
  await expect(page.getByText('1 channel in acorn')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('2-added.png') });
  await button('Remove #checkout').click();
  await expect(page.getByText('No channels yet')).toBeVisible();
  expect(errors).toEqual([]);
});

test('gets work for somebody whose log is still empty', async () => {
  rmSync(ws.joss, { recursive: true });
  const page = await launch('light');
  await expect(page.getByText('148 lines')).toBeVisible();
  await page.getByLabel('Whose work').selectOption({ index: 1 });
  await expect(
    page.getByRole('heading', { name: 'Get more work' }),
  ).toBeVisible();
  await expect(page.getByText('joins Joss Pell’s log')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the log' }).click();
  await expect(page.getByLabel('Whose work')).toHaveValue('own:mine');
  await expect(page.getByText('148 lines')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`finds the person’s Slack channels and reads them (${scheme})`, async () => {
    const page = await launch(scheme);
    const shot = (name: string) =>
      page.screenshot({ path: test.info().outputPath(`${name}.png`) });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await expect(page.getByText('148 lines')).toBeVisible();
    await button('Get more work').click();
    await expect(button('Read what’s new')).toBeDisabled();
    await shot('1-before');
    await button('Find my channels').click();
    await expect(page.getByText(/Looking at day \d+ of 92/)).toBeVisible();
    await shot('2-looking');
    await page.getByRole('checkbox', { name: /#checkout/ }).click();
    await page
      .getByLabel('Why #checkout belongs in a review')
      .fill('Where the new checkout was built');
    await shot('3-found');
    await button('Add 1 channel').click();
    await expect(
      page.getByRole('checkbox', { name: 'Read #checkout' }),
    ).toBeChecked();
    await button('Read what’s new').click();
    await expect(
      page.getByText('Reading channel 1 of 1 from Slack'),
    ).toBeVisible();
    await shot('4-reading');
    await expect(
      page.getByText('Slack has 45 messages for this quarter.'),
    ).toBeVisible();
    await expect(page.getByText('it was left in Slack')).toBeVisible();
    await expect(page.getByLabel('Lines')).toContainText('a step further, 45');
    await expect(page.getByLabel('Lines')).not.toContainText('Soup');
    await shot('5-arrived');
    expect(errors).toEqual([]);
  });
}

test('reads Google Docs only for the selected account and remembers it without opting in again', async () => {
  writeFileSync(
    join(home, '.local/bin/codex'),
    AGENT.replace('SLACK;', () => driveProgram),
  );
  const page = await launch('dark');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Get more work').click();
  await button('Find Google accounts').click();
  await page
    .getByRole('combobox', { name: 'Google account' })
    .selectOption('mara@example.com');
  const tick = page.getByRole('checkbox', {
    name: 'Read Docs owned by mara@example.com',
  });
  await expect(button('Read what’s new')).toBeDisabled();
  await tick.check();
  await page.screenshot({ path: test.info().outputPath('google-docs.png') });
  await button('Read what’s new').click();
  await expect(
    page.getByText('Google Docs has 1 document for this quarter.'),
  ).toBeVisible();
  await expect(page.getByLabel('Lines')).toContainText(
    'Split checkout proposal',
  );
  await button('Get more work').click();
  await expect(tick).not.toBeChecked();
  await expect(button('Read what’s new')).toBeDisabled();
  expect(errors).toEqual([]);
});
