import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AgentName } from '../shared/types';
import { askAgent, findAgents, killAgents } from './agent';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wc-agent-test-'));
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  vi.stubEnv('HOME', home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Put a stand-in where the app looks for the real program first */
function install(name: AgentName, script: string): void {
  const path = join(home, '.local/bin', name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
}
const ask = (name: AgentName, signal = new AbortController().signal) =>
  askAgent(name, 'the secret titles', signal);

const codexSays = (item: object) =>
  [
    { type: 'thread.started' },
    { type: 'turn.started' },
    { type: 'item.completed', item },
    { type: 'turn.completed' },
  ]
    .map((event) => `echo '${JSON.stringify(event)}'`)
    .join('\n');

it.each([
  ['codex', codexSays({ type: 'agent_message', text: 'sorted' })],
  ['claude', `echo '{"type":"result","is_error":false,"result":"sorted"}'`],
] as const)(
  'gives %s the text where no other program sees it, in an empty folder',
  async (name, reply) => {
    install(
      name,
      `cat > "$HOME/in"; printf '%s ' "$@" > "$HOME/args"; ls -A > "$HOME/folder"; env > "$HOME/env"\n${reply}`,
    );
    vi.stubEnv('GITHUB_TOKEN', 'a-token');
    expect(await ask(name)).toBe('sorted');
    const seen = (file: string) => readFileSync(join(home, file), 'utf-8');
    expect(seen('in')).toBe('the secret titles');
    expect(seen('args')).not.toContain('secret');
    expect(seen('folder')).toBe('');
    expect(seen('env')).not.toContain('a-token');
  },
);

it('refuses an answer that came with a tool', async () => {
  install(
    'codex',
    `cat >/dev/null\n${codexSays({ type: 'command_execution' })}`,
  );
  await expect(ask('codex')).rejects.toMatchObject({
    problem: { detail: expect.stringContaining('tried to use a tool') },
  });
});

it('passes on what the agent says went wrong', async () => {
  install(
    'codex',
    `cat >/dev/null; echo '{"type":"turn.failed","error":{"message":"You are out of usage until 5 PM."}}'; exit 1`,
  );
  await expect(ask('codex')).rejects.toMatchObject({
    problem: { detail: expect.stringContaining('out of usage until 5 PM') },
  });
});

it.each([
  ['', 'what it started'],
  ['trap "" TERM; exec >/dev/null 2>&1;', 'what it started and let go of'],
])('stops the agent and $1', async (start) => {
  install(
    'claude',
    `(${start} sleep 1; touch "$HOME/still-running") &\ntouch "$HOME/started"; wait`,
  );
  const stop = new AbortController();
  const asked = ask('claude', stop.signal);
  await vi.waitFor(() => expect(existsSync(join(home, 'started'))).toBe(true));
  stop.abort();
  await expect(asked).rejects.toMatchObject({ problem: { kind: 'cancelled' } });
  await new Promise((resolve) => setTimeout(resolve, 1300));
  expect(existsSync(join(home, 'still-running'))).toBe(false);
});

it('leaves nothing running when the app quits, even what won’t stop', async () => {
  install(
    'claude',
    'trap "" TERM\ntouch "$HOME/started"; sleep 1; touch "$HOME/still-running"',
  );
  const stop = new AbortController();
  const asked = ask('claude', stop.signal);
  await vi.waitFor(() => expect(existsSync(join(home, 'started'))).toBe(true));
  stop.abort();
  killAgents();
  await expect(asked).rejects.toMatchObject({ problem: { kind: 'cancelled' } });
  await new Promise((resolve) => setTimeout(resolve, 1300));
  expect(existsSync(join(home, 'still-running'))).toBe(false);
});

it('reads the version, and says when it is untried', async () => {
  install('codex', 'echo "codex-cli 0.180.2"');
  install('claude', 'echo "3.0.0 (Claude Code)"');
  expect(await findAgents()).toEqual([
    { name: 'codex', version: '0.180.2', tested: true },
    { name: 'claude', version: '3.0.0', tested: false },
  ]);
});
