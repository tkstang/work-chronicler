import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { z } from 'zod';

import type { AgentName, Agents, Reply } from '../shared/types';
import { askAgent, findAgents } from './agent';
import { ProblemError } from './problem';
import { Session } from './session';
import { chooseAgent, chosenAgent } from './settings';
import { createWindow, hardenSession } from './window';

const work = new Session(askAgent);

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
  handle('preview', (mode) => work.preview(Mode.parse(mode)));
  handle('sort', async (id) => {
    const { chosen } = await agents();
    if (!chosen) {
      throw new ProblemError(
        'Codex or Claude Code is needed to sort',
        'Neither is on this Mac. Install one, sign in there and try again.',
      );
    }
    return work.sort(Id.parse(id), chosen);
  });
  handle('cancel', () => {
    work.cancel();
    return null;
  });
  handle('settle', (use) => work.settle(z.boolean().parse(use)));
  handle('agents', (choose) => agents(Agent.optional().parse(choose)));
  handle('open-link', async (key) => {
    const url = work.link(Id.parse(key));
    // Only the address stored with a record, and only a web address
    if (url && /^https?:\/\//i.test(url)) await shell.openExternal(url);
    return null;
  });

  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  // Nothing keeps running once the app is gone
  app.on('will-quit', () => work.cancel());
  void app.whenReady().then(() => {
    hardenSession(session.defaultSession);
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
