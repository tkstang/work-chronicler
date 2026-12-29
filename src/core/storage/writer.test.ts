import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PullRequest } from '@wc-types/pr';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { writeMarkdownFile } from './writer';

const record = { title: 'Split payments' } as PullRequest;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wc-writer-'));
});
afterEach(() => {
  chmodSync(dir, 0o700);
  rmSync(dir, { recursive: true, force: true });
});

it('leaves the earlier file when a write fails', () => {
  const file = join(dir, '1.md');
  writeMarkdownFile(file, record, 'First words');
  const before = readFileSync(file, 'utf-8');
  // The file itself can still be written: only replacing it can't be done
  chmodSync(dir, 0o500);
  expect(() => writeMarkdownFile(file, record, 'Second words')).toThrow();
  expect(readFileSync(file, 'utf-8')).toBe(before);
  chmodSync(dir, 0o700);
  writeMarkdownFile(file, record, 'Second words');
  expect(readFileSync(file, 'utf-8')).toContain('Second words');
  expect(readdirSync(dir)).toEqual(['1.md']);
});

it('leaves a file as private as it was', () => {
  const file = join(dir, '1.md');
  writeMarkdownFile(file, record, 'First words');
  chmodSync(file, 0o600);
  writeMarkdownFile(file, record, 'Second words');
  expect(statSync(file).mode & 0o777).toBe(0o600);
});
