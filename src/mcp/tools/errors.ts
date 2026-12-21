import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/**
 * Every code a tool error carries. The set is closed: callers branch on the
 * code, never on the message text, which may change.
 */
export const TOOL_ERROR_CODES = [
  /** Arguments outside the tool's schema: an unknown key, a wrong type, a bad date */
  'input-invalid',
  /** A `cursor` that is malformed, from another tool, or for other filters */
  'cursor-invalid',
  /** A tool name the server does not list */
  'unknown-tool',
  /** The PR or ticket looked up is not in the work log */
  'not-found',
  /** A bare PR number that matches several PRs */
  'ambiguous-pr',
  /** The analysis file the tool reads has not been generated */
  'analysis-missing',
  /** The selected filtered subset is being replaced or was left mid-swap */
  'subset-unavailable',
  /** The selected subset changed while the call was reading it */
  'subset-changed',
  /** An import is storing a batch, or one needs recovery */
  'import-unavailable',
  /** Anything else; the server's stderr log has the detail */
  'internal-error',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

/**
 * A failure a handler reports to the caller with a closed code. Thrown from
 * anywhere under a handler; the server turns it into {@link errorResult}.
 */
export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

/**
 * The one error envelope every tool returns: `isError: true` and JSON text
 * `{ ok: false, code, error, ...details }`. `error` is the human-readable
 * message (the field name predates the code); `details` adds fields such as
 * `note` or `matches`.
 */
export function errorResult(
  code: ToolErrorCode,
  message: string,
  details: Record<string, unknown> = {},
): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({ ok: false, code, error: message, ...details }),
      },
    ],
    isError: true,
  };
}
