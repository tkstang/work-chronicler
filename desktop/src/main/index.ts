import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { getWorkspaceRoot } from '@workspace/resolver';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  session,
  shell,
} from 'electron';
import { z } from 'zod';

import {
  type AgentName,
  type Agents,
  type FilesAdded,
  MARKS,
  type ReadProgress,
  type Reply,
} from '../shared/types';
import { askAgent, findAgents, killAgents } from './agent';
import { openSlack } from './codex-apps';
import { readFiles } from './files';
import { ProblemError } from './problem';
import { Session } from './session';
import { chooseAgent, chosenAgent } from './settings';
import { Setup } from './setup';
import { addChannel, readSlack, removeChannel } from './slack';
import { createWindow, hardenSession } from './window';

/** Reading is all it needs, for one account or for every one */
const TOKEN_PAGES = {
  one: 'https://github.com/settings/personal-access-tokens/new?name=Work+Chronicler&description=Reads+your+pull+requests+and+reviews&expires_in=90&pull_requests=read',
  all: 'https://github.com/settings/tokens/new?description=Work+Chronicler&scopes=repo',
  jira: 'https://id.atlassian.com/manage-profile/security/api-tokens',
};

const work = new Session(askAgent);
const setup = new Setup(openSlack);

const Id = z.string().max(2000);
const Mode = z.enum(['new', 'all']);
const Agent = z.enum(['codex', 'claude']);
const EditSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('move'),
    key: Id,
    to: Id.nullable(),
  }),
  z.strictObject({ type: z.literal('move-to-new'), key: Id }),
  z.strictObject({ type: z.literal('rename'), id: Id, name: Id }),
  z.strictObject({ type: z.literal('merge'), from: Id, into: Id }),
  z.strictObject({ type: z.literal('tick'), place: Id, on: z.boolean() }),
  z.strictObject({
    type: z.literal('leave-out'),
    keys: z.array(Id).max(100_000),
    out: z.boolean(),
  }),
  z.strictObject({ type: z.literal('row'), id: Id, on: z.boolean() }),
  z.strictObject({
    type: z.literal('credit'),
    key: Id,
    credit: z
      .enum(['delivered', 'reviewed', 'helped', 'background'])
      .nullable(),
  }),
  z.strictObject({ type: z.literal('say'), id: Id, text: Id }),
  z.strictObject({ type: z.literal('ask'), text: z.string().max(20_000) }),
  z.strictObject({ type: z.literal('mark'), id: Id, mark: z.enum(MARKS) }),
  z.strictObject({ type: z.literal('remove-file'), id: Id }),
  z.strictObject({ type: z.literal('seen') }),
]);

/** Answer the window, with a problem it can show instead of an exception */
function handle<T>(channel: string, work: (...args: unknown[]) => T): void {
  ipcMain.handle(
    channel,
    async (_event, ...args: unknown[]): Promise<Reply<Awaited<T>>> => {
      try {
        return { ok: true, value: await work(...args) };
      } catch (error) {
        if (error instanceof ProblemError)
          return { ok: false, problem: error.problem };
        console.error(error);
        return {
          ok: false,
          problem: {
            kind: 'failed',
            title: 'Something went wrong',
            detail: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  );
}

/** How far a read is */
function tellWindow(now: ReadProgress): void {
  for (const window of BrowserWindow.getAllWindows())
    window.webContents.send('progress', now);
}

/** Save the folder where the person says, never over something else */
async function saveFolder(revision: number): Promise<string | null> {
  // Before the person picks a place, and again after: much can change while
  // that window is open
  work.handOver(revision);
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Save the folder in',
    buttonLabel: 'Save here',
    properties: ['openDirectory', 'createDirectory'],
  });
  const [parent] = filePaths;
  if (canceled || !parent) return null;
  const { name, files } = work.handOver(revision);
  for (let n = 1; ; n++) {
    const folder = join(parent, n === 1 ? name : `${name} (${n})`);
    try {
      mkdirSync(folder);
      for (const { path, text } of files) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
      }
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw new ProblemError(
        'The folder couldn’t be saved',
        (error as Error).message,
        'failed',
        { cause: error },
      );
    }
  }
}

/** The window learns what they are called, never where they are */
async function addFiles(): Promise<FilesAdded | null> {
  const where = work.where();
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Add files',
    buttonLabel: 'Add',
    properties: ['openFile', 'multiSelections'],
  });
  if (canceled) return null;
  const { files, problem } = await readFiles(filePaths);
  return { snapshot: work.addFiles(where, files), problem };
}

async function agents(choose?: AgentName): Promise<Agents> {
  if (choose) chooseAgent(choose);
  const found = await findAgents();
  const wanted = chosenAgent();
  const chosen = found.find((a) => a.name === wanted) ?? found[0];
  return { found, chosen: chosen?.name ?? null };
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  handle('open', (person, period) =>
    work.open(Id.optional().parse(person), Id.optional().parse(period)),
  );
  handle('edit', (edit) => work.edit(EditSchema.parse(edit)));
  handle('undo', () => work.undo());
  handle('add-files', addFiles);
  handle('preview', (mode) => work.preview(Mode.parse(mode)));
  // The window says which agent, so it's the one it showed
  handle('sort', (id, agent) => work.sort(Id.parse(id), Agent.parse(agent)));
  handle('cancel', () => {
    work.cancel();
    return null;
  });
  handle('settle', (use) => work.settle(z.boolean().parse(use)));
  const Revision = z.number();
  handle('folder', () => work.folder());
  handle('find', (words) => work.find(Id.parse(words)));
  handle('save-folder', (revision) => saveFolder(Revision.parse(revision)));
  handle('copy-folder', (revision) => {
    clipboard.writeText(work.handOver(Revision.parse(revision)).text);
    return null;
  });
  handle('write', (revision, agent) =>
    work.write(Revision.parse(revision), Agent.parse(agent)),
  );
  handle('draft', (id) => work.draft(Id.parse(id)));
  handle('copy-draft', (id) => {
    clipboard.writeText(work.draftToCopy(Id.parse(id)));
    return null;
  });
  handle('show-draft', (id) => {
    shell.showItemInFolder(work.draftPath(Id.parse(id)));
    return null;
  });
  handle('agents', (choose) => agents(Agent.optional().parse(choose)));
  handle('open-link', async (key) => {
    const url = work.link(Id.parse(key));
    // Only the address stored with a record, and only a web address
    if (url && /^https?:\/\//i.test(url)) await shell.openExternal(url);
    return null;
  });

  handle('start', (person) => setup.start(Id.optional().parse(person)));
  handle('connect-github', (token, person) =>
    setup.connectGitHub(Id.parse(token), Id.optional().parse(person)),
  );
  const Quarter = z.string().regex(/^\d{4}-Q[1-4]$/);
  handle('look', (quarter, person) =>
    setup.look(Quarter.parse(quarter), Id.optional().parse(person)),
  );
  const Source = z.enum(['github', 'jira', 'slack', 'google-docs']);
  handle('read', (source, quarter, add, person) =>
    setup
      .read(
        Source.parse(source),
        Quarter.parse(quarter),
        z.array(Id).max(1000).parse(add),
        tellWindow,
        Id.optional().parse(person),
      )
      // Stopped halfway, it has still written something
      .finally(() => work.forget()),
  );
  handle('stop-reading', () => {
    setup.stop();
    return null;
  });
  handle('token-page', async (kind) => {
    await shell.openExternal(
      TOKEN_PAGES[z.enum(['one', 'all', 'jira']).parse(kind)],
    );
    return null;
  });
  handle('show-logs', async () => {
    await shell.openPath(getWorkspaceRoot());
    return null;
  });
  handle('drive-accounts', (person) =>
    setup.driveAccounts(Id.optional().parse(person)),
  );
  handle('find-channels', (quarter, person) =>
    setup.findChannels(
      Quarter.parse(quarter),
      tellWindow,
      Id.optional().parse(person),
    ),
  );
  handle('add-found-channels', (channels, person) =>
    setup.addFoundChannels(
      z
        .array(z.strictObject({ id: Id, reason: Id }))
        .max(1000)
        .parse(channels),
      Id.optional().parse(person),
    ),
  );
  handle('connect-jira', (login, person) =>
    setup.connectJira(
      z.strictObject({ site: Id, email: Id, token: Id }).parse(login),
      Id.optional().parse(person),
    ),
  );
  handle('look-in-jira', (quarter, person) =>
    setup.lookInJira(Quarter.parse(quarter), Id.optional().parse(person)),
  );
  handle('slack', (person) => readSlack(Id.parse(person)));
  handle('add-channel', (person, channel) =>
    addChannel(
      Id.parse(person),
      z
        .strictObject({
          link: Id,
          name: Id,
          reason: Id,
          private: z.boolean(),
          user: Id,
          shared: z.boolean(),
        })
        .parse(channel),
    ),
  );
  handle('remove-channel', (person, id) =>
    removeChannel(Id.parse(person), Id.parse(id)),
  );

  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => {
    // A new window couldn't show how far it is. What was read is kept.
    setup.stop();
    if (process.platform !== 'darwin') app.quit();
  });
  // Nothing keeps running once the app is gone
  app.on('will-quit', killAgents);
  void app.whenReady().then(() => {
    hardenSession(session.defaultSession);
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
