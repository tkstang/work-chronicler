import {
  chmodSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

import type { PullRequest } from '@wc-types/pr';
import type { PRReviewRecord } from '@wc-types/pr-review';
import type { JiraTicket } from '@wc-types/ticket';
import { stringify as stringifyYaml } from 'yaml';

/**
 * Valid frontmatter types for markdown files.
 *
 * Union type representing the structured data that can be written
 * as YAML frontmatter in work-log markdown files.
 */
export type MarkdownFrontmatter = PullRequest | JiraTicket | PRReviewRecord;

/**
 * Write a markdown file with YAML frontmatter.
 *
 * Creates parent directories if they don't exist. The frontmatter
 * is serialized as YAML with double-quoted strings for consistency. The file
 * is replaced in one step: a write that fails (a full disk) or is cut short
 * leaves the earlier one, which can hold reviews no fetch brings back.
 *
 * @param filePath - Absolute path where the file should be written
 * @param frontmatter - Structured data to serialize as YAML frontmatter
 * @param body - Markdown body content (typically PR/ticket description)
 *
 * @example
 * ```ts
 * writeMarkdownFile(
 *   '/path/to/work-log/pull-requests/org/repo/2024-01-15_123.md',
 *   { title: 'Add feature', prNumber: 123, ... },
 *   'This PR adds a new feature...'
 * );
 * ```
 */
export function writeMarkdownFile(
  filePath: string,
  frontmatter: MarkdownFrontmatter,
  body: string,
): void {
  const dir = dirname(filePath);

  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  // Not a name that ends in `.md`, so a leftover is never read as a record
  const temp = join(dir, `.${basename(filePath)}.${process.pid}.tmp`);
  try {
    writeFileSync(temp, serializeMarkdownFile(frontmatter, body), 'utf-8');
    // Somebody may have closed the earlier one to other accounts
    if (existsSync(filePath)) chmodSync(temp, statSync(filePath).mode);
    renameSync(temp, filePath);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/**
 * The exact text `writeMarkdownFile` writes for a frontmatter and body.
 *
 * @param frontmatter - Structured data to serialize as YAML frontmatter
 * @param body - Markdown body content
 * @returns File contents
 */
export function serializeMarkdownFile(
  frontmatter: MarkdownFrontmatter,
  body: string,
): string {
  const yamlContent = stringifyYaml(frontmatter, {
    lineWidth: 0,
    defaultStringType: 'QUOTE_DOUBLE',
    defaultKeyType: 'PLAIN',
  });
  return `---\n${yamlContent}---\n\n${body}\n`;
}

/**
 * Ensure a directory exists, creating it recursively if needed.
 *
 * @param dirPath - Absolute path to the directory
 *
 * @example
 * ```ts
 * ensureDirectory('/path/to/work-log/pull-requests/org/repo');
 * ```
 */
export function ensureDirectory(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}
