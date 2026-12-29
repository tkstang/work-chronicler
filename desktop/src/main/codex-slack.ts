import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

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

type Tool = 'slack_read_user_profile' | 'slack_search_public';
const TOOLS: Tool[] = ['slack_read_user_profile', 'slack_search_public'];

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
    const ended = () => this.fail(new Error('Codex ended'));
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
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  send(message: object): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async ask<T>(method: string, params: object): Promise<T> {
    const id = ++this.last;
    const answer = new Promise<unknown>((resolve, reject) =>
      this.waiting.set(id, { resolve, reject }),
    );
    this.send({ id, method, params });
    const limit = setTimeout(
      () => this.fail(new Error('Codex didn’t answer')),
      TIME_LIMIT_MS,
    );
    try {
      return (await answer) as T;
    } finally {
      clearTimeout(limit);
    }
  }
}

const notLinked = () =>
  new ProblemError(
    'Slack isn’t linked to your Codex',
    'Link it in ChatGPT, under Settings, then Apps, with the account Codex is signed in to. Your company may have to allow it.',
  );

export const openSlack: OpenSlack = async (signal) => {
  const program = findProgram('codex');
  if (!program)
    throw new ProblemError(
      'Codex isn’t on this Mac',
      'The app reads Slack through Codex. Install it, sign in there, and link Slack in ChatGPT.',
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
    const slack = apps.find((app) => app.runtimeName === 'Slack');
    if (!slack?.callable) throw notLinked();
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
            [slack.id]: {
              enabled: true,
              default_tools_enabled: false,
              destructive_enabled: false,
              tools: Object.fromEntries(
                TOOLS.map((tool) => [
                  tool,
                  { enabled: true, approval_mode: 'approve' },
                ]),
              ),
            },
          },
        },
      },
    );
    const call = async (tool: Tool, args: object): Promise<string> => {
      for (let waits = 0; ; waits++) {
        const { isError, content } = await server.ask<{
          isError?: boolean | null;
          content: { text?: string }[];
        }>('mcpServer/tool/call', {
          server: 'codex_apps',
          threadId: thread.id,
          tool: `slack.${tool}`,
          arguments: args,
        });
        const text = content.map((part) => part.text ?? '').join('');
        if (!isError) return text;
        if (!/rate.?limit/i.test(text) || waits === MAX_WAITS)
          throw new Error(text.slice(0, 200));
        await wait(WAIT_MS, undefined, { signal });
      }
    };
    return {
      whoAmI: async () => {
        const text = await call('slack_read_user_profile', {
          response_format: 'detailed',
        });
        const id = /\bUser ID:\s*([UW][A-Z0-9]{2,31})\b/.exec(text)?.[1];
        if (!id) throw new Error('Slack didn’t say who you are');
        return id;
      },
      search: ({ user, channel, from, to, cursor }) =>
        call('slack_search_public', {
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
        }),
      close,
    };
  } catch (error) {
    if (!signal.aborted) close();
    throw error;
  }
};
