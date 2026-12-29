import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import {
  GoogleAccountSchema,
  GOOGLE_DOC_MIME_TYPE,
} from '@wc-types/google-docs';
import { z } from 'zod';

import { CODEX_OFF, environment, findProgram, trackGroup } from './agent';
import { ProblemError } from './problem';

export interface Search {
  user: string;
  /** Only in this channel. Null is every public one. */
  channel: string | null;
  /** Between two times, in seconds */
  from: number;
  to: number;
  cursor: string | null;
}

/**
 * Slack, through the connection that the person's own Codex has to it. No
 * agent takes part: the app asks for one thing at a time and Codex passes it
 * on. That connection could also post and delete, so the two questions below
 * are all there is. Nothing else in the app can reach it.
 */
export interface SlackLink {
  /** The member ID of the person Slack is linked for */
  whoAmI(): Promise<string>;
  /** One page of what somebody wrote in public channels, oldest first */
  search(what: Search): Promise<string>;
  close(): void;
}
export type OpenSlack = (signal: AbortSignal) => Promise<SlackLink>;

/** Only the main process can see the link IDs or issue these three reads. */
export interface DriveLink {
  accounts: string[];
  search(
    account: string,
    since: string,
    until: string,
    page: string | null,
  ): Promise<unknown>;
  metadata(account: string, id: string): Promise<unknown>;
  text(account: string, id: string): Promise<unknown>;
  close(): void;
}
export type OpenDrive = (signal: AbortSignal) => Promise<DriveLink>;

const slackTools = ['slack_read_user_profile', 'slack_search_public'] as const;
const driveTools = [
  'search',
  'get_file_metadata',
  'get_document_text',
] as const;
/** Everything an agent could do with, but not its connections */
const OFF = CODEX_OFF.filter((feature) => feature !== 'apps');
const TIME_LIMIT_MS = 60_000;
const WAIT_MS = 30_000;
const MAX_WAITS = 4;

interface Message {
  id?: number;
  method?: string;
  result?: unknown;
  error?: { message?: string };
}

/** Lines of JSON over the program's standard input and output */
class Server {
  private readonly waiting = new Map<
    number,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  private failure?: Error;
  private last = 0;
  private buffer = '';

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.setEncoding('utf-8').on('data', (part: string) => {
      this.buffer += part;
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) this.heard(line);
    });
    // Its log. It may name what was asked, so it isn't kept.
    child.stderr.resume();
    child.stdin.on('error', () => {});
    const ended = () =>
      this.fail(
        new ProblemError(
          'Codex ended',
          'What was saved so far is kept. Try reading again.',
        ),
      );
    child.on('error', ended).on('close', ended);
  }

  private heard(line: string): void {
    const message = JSON.parse(line) as Message;
    if (message.id === undefined) return;
    if (message.method) {
      // It asks for a permission or an answer: there is nobody to give one
      this.send({ id: message.id, error: { code: -32000, message: 'No' } });
      return;
    }
    const one = this.waiting.get(message.id);
    this.waiting.delete(message.id);
    if (message.error) one?.reject(new Error(message.error.message));
    else one?.resolve(message.result);
  }

  fail(error: Error): void {
    this.failure = error;
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  send(message: object): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async ask<T>(method: string, params: object): Promise<T> {
    if (this.failure) throw this.failure;
    const id = ++this.last;
    const answer = new Promise<unknown>((resolve, reject) =>
      this.waiting.set(id, { resolve, reject }),
    );
    this.send({ id, method, params });
    const limit = setTimeout(
      () =>
        this.fail(
          new ProblemError(
            'Codex didn’t answer',
            'What was saved so far is kept. Try reading again.',
          ),
        ),
      TIME_LIMIT_MS,
    );
    try {
      return (await answer) as T;
    } finally {
      clearTimeout(limit);
    }
  }
}

const notLinked = (name: string) =>
  new ProblemError(
    `${name} isn’t linked to your Codex`,
    'Link it in ChatGPT, under Settings, then Apps, with the account Codex is signed in to. Your company may have to allow it.',
  );

async function connect(signal: AbortSignal, name: 'Slack' | 'Google Drive') {
  const tools = name === 'Slack' ? slackTools : driveTools;
  const prefix = name === 'Slack' ? 'slack' : 'google_drive';
  const program = findProgram('codex');
  if (!program)
    throw new ProblemError(
      'Codex isn’t on this Mac',
      `The app reads ${name} through Codex. Install it, sign in there, and link ${name} in ChatGPT.`,
    );
  signal.throwIfAborted();
  const cwd = mkdtempSync(join(tmpdir(), 'work-chronicler-'));
  const child = spawn(
    program,
    [
      'app-server',
      ...OFF.flatMap((feature) => ['--disable', feature]),
      '-c',
      'mcp_servers={}',
    ],
    { cwd, env: environment(), detached: true },
  );
  const release = trackGroup(child);
  const server = new Server(child);
  const close = () => {
    signal.removeEventListener('abort', stop);
    release();
    rmSync(cwd, { recursive: true, force: true });
  };
  const stop = () => {
    server.fail(new Error('Stopped'));
    close();
  };
  signal.addEventListener('abort', stop, { once: true });

  try {
    await server.ask('initialize', {
      clientInfo: {
        name: 'work_chronicler',
        title: 'Work Chronicler',
        version: '0.1.0',
      },
      capabilities: { experimentalApi: true },
    });
    server.send({ method: 'initialized' });
    const { apps } = await server.ask<{
      apps: { id: string; runtimeName?: string | null; callable?: boolean }[];
    }>('app/installed', { forceRefresh: true });
    const linked = apps.find((app) => app.runtimeName === name);
    if (!linked?.callable) throw notLinked(name);
    const { thread } = await server.ask<{ thread: { id: string } }>(
      'thread/start',
      {
        ephemeral: true,
        cwd,
        sandbox: 'read-only',
        approvalPolicy: 'never',
        config: {
          web_search: 'disabled',
          project_doc_max_bytes: 0,
          apps: {
            _default: { enabled: false },
            [linked.id]: {
              enabled: true,
              default_tools_enabled: false,
              destructive_enabled: false,
              tools: Object.fromEntries(
                tools.map((tool) => [
                  tool,
                  { enabled: true, approval_mode: 'approve' },
                ]),
              ),
            },
          },
        },
      },
    );
    const call = async (tool: (typeof tools)[number], args: object) => {
      if (!tools.some((allowed) => allowed === tool))
        throw new Error('Unavailable tool');
      for (let waits = 0; ; waits++) {
        const { isError, content, structuredContent } = await server.ask<{
          isError?: boolean | null;
          structuredContent?: unknown;
          content: { text?: string }[];
        }>('mcpServer/tool/call', {
          server: 'codex_apps',
          threadId: thread.id,
          tool: `${prefix}.${tool}`,
          arguments: args,
        });
        const text = content.map((part) => part.text ?? '').join('');
        if (!isError) return { text, structuredContent };
        if (!/rate.?limit/i.test(text) || waits === MAX_WAITS)
          throw new Error(text.slice(0, 200));
        await wait(WAIT_MS, undefined, { signal });
      }
    };
    return { call, close, server, thread };
  } catch (error) {
    if (!signal.aborted) close();
    throw error;
  }
}

export const openSlack: OpenSlack = async (signal) => {
  const { call, close } = await connect(signal, 'Slack');
  return {
    whoAmI: async () => {
      const { text } = await call('slack_read_user_profile', {
        response_format: 'detailed',
      });
      const id = /\bUser ID:\s*([UW][A-Z0-9]{2,31})\b/.exec(text)?.[1];
      if (!id) throw new Error('Slack didn’t say who you are');
      return id;
    },
    search: async ({ user, channel, from, to, cursor }) =>
      (
        await call('slack_search_public', {
          query: `from:<@${user}>${channel ? ` in:<#${channel}>` : ''}`,
          after: String(from),
          before: String(to),
          content_types: 'messages',
          // Messages next to it are other people's
          include_context: false,
          response_format: 'detailed',
          sort: 'timestamp',
          sort_dir: 'asc',
          limit: 20,
          ...(cursor && { cursor }),
        })
      ).text,
    close,
  };
};

/** Codex advertises the linked accounts in the search tool's link_id description. */
const Accounts = z.array(
  z.object({ link_id: z.string().min(1), profile_email: GoogleAccountSchema }),
);
async function driveAccounts(server: Server, threadId: string) {
  const { data } = await server.ask<{
    data: {
      name: string;
      tools: Record<
        string,
        { inputSchema: { properties: { link_id?: { description?: string } } } }
      >;
    }[];
  }>('mcpServerStatus/list', { threadId, limit: 100 });
  const description = data.find((s) => s.name === 'codex_apps')?.tools[
    'google_drive.search'
  ]?.inputSchema.properties.link_id?.description;
  if (!description) throw notLinked('Google Drive');
  const accounts = Accounts.parse(
    JSON.parse(
      description.slice(
        description.indexOf('['),
        description.lastIndexOf(']') + 1,
      ),
    ),
  );
  if (!accounts.length) throw notLinked('Google Drive');
  return new Map(accounts.map((a) => [a.profile_email, a.link_id]));
}

export const openDrive: OpenDrive = async (signal) => {
  const { server, thread, call, close } = await connect(signal, 'Google Drive');
  try {
    const links = await driveAccounts(server, thread.id);
    const read = async (
      account: string,
      tool: (typeof driveTools)[number],
      args: object,
    ): Promise<unknown> => {
      const link_id = links.get(account);
      if (!link_id) throw notLinked('Google Drive');
      const result = await call(tool, { ...args, link_id });
      return result.structuredContent ?? JSON.parse(result.text);
    };
    return {
      accounts: [...links.keys()],
      search: (account, since, until, page) =>
        read(account, 'search', {
          item_type: 'document',
          topn: 20,
          best_effort_fetch: false,
          special_filter_query_str: `'me' in owners and trashed = false and mimeType = '${GOOGLE_DOC_MIME_TYPE}' and modifiedTime >= '${since}' and modifiedTime <= '${until}'`,
          ...(page && { page_token: page }),
        }),
      metadata: (account, id) =>
        read(account, 'get_file_metadata', {
          fileId: id,
          fields:
            'id,name,permissions(role,type,emailAddress),mimeType,createdTime,modifiedTime,driveId',
        }),
      text: (account, id) =>
        read(account, 'get_document_text', { document_id: id }),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
};
