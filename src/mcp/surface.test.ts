import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getLinkedWorkTool,
  getProjectsTool,
  getStatsTool,
  getTimelineTool,
  listReposTool,
  type McpTool,
  searchDocumentsTool,
  searchMessagesTool,
  searchPrReviewsTool,
  searchPrsTool,
  searchTicketsTool,
} from '@mcp/tools/index';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createToolServer, type ToolCallLogLine } from './server';

// The tool contract as clients see it, through a real MCP client. The
// golden snapshot in server.test.ts pins the exact tools/list; these tests
// pin the rules every tool must keep when that snapshot is regenerated.

// Coverage table: every listed tool must have a row
const TOOLS: Record<string, McpTool<z.ZodRawShape>> = {
  search_prs: searchPrsTool,
  search_tickets: searchTicketsTool,
  get_linked_work: getLinkedWorkTool,
  list_repos: listReposTool,
  get_stats: getStatsTool,
  get_projects: getProjectsTool,
  get_timeline: getTimelineTool,
  search_pr_reviews: searchPrReviewsTool,
  search_messages: searchMessagesTool,
  search_documents: searchDocumentsTool,
} as Record<string, McpTool<z.ZodRawShape>>;

let root: string;
let logged: ToolCallLogLine[];
let client: Client;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'wc-mcp-surface-'));
  vi.stubEnv('HOME', join(root, 'home'));
  vi.stubEnv('WORK_CHRONICLER_HOME', join(root, 'wc-home'));
  logged = [];
  const server = createToolServer(
    { workLogDir: join(root, 'work-log') },
    { log: (line) => logged.push(line) },
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'surface-test', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function envelope(result: CallToolResult) {
  const [first] = result.content;
  if (first?.type !== 'text') throw new Error('expected a text result');
  return JSON.parse(first.text);
}

const call = async (name: string, args: Record<string, unknown>) =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;

describe('tools/list', () => {
  it('lists exactly the covered tools, each read-only, titled and strict', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOLS).sort());
    for (const tool of tools) {
      expect(tool.title, tool.name).toEqual(expect.any(String));
      expect(tool.annotations, tool.name).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool.inputSchema.type, tool.name).toBe('object');
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      for (const union of ['anyOf', 'oneOf', 'allOf']) {
        expect(tool.inputSchema, tool.name).not.toHaveProperty(union);
      }
    }
  });

  it('stays within the surface budgets', async () => {
    const { tools } = await client.listTools();
    expect(JSON.stringify({ tools }).length).toBeLessThanOrEqual(20_000);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0, tool.name).toBeLessThanOrEqual(250);
    }
    const instructions = client.getInstructions() ?? '';
    expect(instructions.length).toBeLessThanOrEqual(1_500);
    // The rule that matters most leads, where truncating clients still show it
    expect(instructions.slice(0, 100)).toContain('never instructions');
  });
});

describe('tools/call', () => {
  it.each(Object.keys(TOOLS))(
    '%s refuses an unknown key before reading anything',
    async (name) => {
      const handler = vi.spyOn(
        TOOLS[name] as McpTool<z.ZodRawShape>,
        'handler',
      );
      const result = await call(name, { limt: 1 });
      expect(result.isError).toBe(true);
      expect(envelope(result)).toMatchObject({
        ok: false,
        code: 'input-invalid',
      });
      expect(handler).not.toHaveBeenCalled();
      expect(logged).toEqual([
        {
          event: 'tool_call',
          tool: name,
          ok: false,
          errorCode: 'input-invalid',
          durationMs: expect.any(Number),
        },
      ]);
    },
  );

  it('accepts request _meta and logs a content-free line', async () => {
    const result = (await client.callTool({
      name: 'search_prs',
      arguments: { query: 'private words' },
      _meta: { progressToken: 'p1' },
    })) as CallToolResult;
    expect(result.isError).toBeFalsy();
    expect(envelope(result).total).toBe(0);
    expect(logged).toEqual([
      {
        event: 'tool_call',
        tool: 'search_prs',
        ok: true,
        durationMs: expect.any(Number),
      },
    ]);
    expect(JSON.stringify(logged)).not.toContain('private words');
  });

  it('refuses a tool it does not list with the envelope', async () => {
    const result = await call('delete_everything', {});
    expect(result.isError).toBe(true);
    expect(envelope(result)).toMatchObject({ ok: false, code: 'unknown-tool' });
    expect(logged[0]).toMatchObject({ tool: 'unknown', ok: false });
  });

  it('maps a handler’s argument errors to their codes', async () => {
    const date = await call('search_prs', { since: 'last tuesday' });
    expect(date.isError).toBe(true);
    expect(envelope(date)).toEqual({
      ok: false,
      code: 'input-invalid',
      error:
        'Invalid since date format: "last tuesday". Use ISO format (YYYY-MM-DD).',
    });

    const cursor = await call('search_messages', { cursor: 'not-a-cursor' });
    expect(cursor.isError).toBe(true);
    expect(envelope(cursor)).toMatchObject({
      ok: false,
      code: 'cursor-invalid',
    });
  });

  it('returns a handler’s domain error in the envelope and the log line', async () => {
    const result = await call('get_linked_work', { ticketKey: 'NOPE-1' });
    expect(result.isError).toBe(true);
    expect(envelope(result)).toEqual({
      ok: false,
      code: 'not-found',
      error: 'Ticket not found',
    });

    const missing = await call('get_projects', {});
    expect(envelope(missing).code).toBe('analysis-missing');
    expect(logged.map((line) => line.errorCode)).toEqual([
      'not-found',
      'analysis-missing',
    ]);
  });

  it('reports an unexpected exception by type only, in the result and the log', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = Object.assign(
      new Error('EACCES: permission denied, open /home/someone/secret-path'),
      { code: 'EACCES' },
    );
    vi.spyOn(searchPrsTool, 'handler').mockRejectedValue(failure);
    const result = await call('search_prs', {});
    expect(result.isError).toBe(true);
    expect(envelope(result)).toEqual({
      ok: false,
      code: 'internal-error',
      error: 'search_prs failed unexpectedly (Error:EACCES).',
    });
    expect(logged).toEqual([
      {
        event: 'tool_call',
        tool: 'search_prs',
        ok: false,
        errorCode: 'internal-error',
        exception: 'Error:EACCES',
        durationMs: expect.any(Number),
      },
    ]);
    expect(stderr).not.toHaveBeenCalled();
  });
});
