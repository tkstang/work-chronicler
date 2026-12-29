import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { MAX_FILE_TEXT, readFiles } from './files';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wc-files-test-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (name: string, content: string | Buffer) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

it('reads text, Markdown, RTF, Word and HTML', async () => {
  const text = 'My goals\r\n\r\n\r\n\r\nFinish the “café” \t\r\nThe end\r\n';
  const paths = [put('a.txt', text), put('B.MD', text)];
  const source = put('source', 'My goals\n\nFinish the “café”\nThe end\n');
  for (const type of ['rtf', 'doc', 'docx']) {
    const path = join(dir, `it’s; $(a) "word".${type}`);
    execFileSync('/usr/bin/textutil', [
      '-convert',
      type,
      '-inputencoding',
      'UTF-8',
      '-output',
      path,
      source,
    ]);
    paths.push(path);
  }
  const { files, problem } = await readFiles(paths);
  expect(problem).toBeNull();
  expect(files.map((f) => f.name)).toEqual([
    'a.txt',
    'B.MD',
    'it’s; $(a) "word".rtf',
    'it’s; $(a) "word".doc',
    'it’s; $(a) "word".docx',
  ]);
  for (const file of files)
    expect(file).toMatchObject({
      text: 'My goals\n\nFinish the “café”\nThe end',
      cut: false,
    });

  const pages = await readFiles([
    put('new.html', '<p>A “café”</p><script>no()</script>'),
    put(
      'old.htm',
      Buffer.from('<meta charset="windows-1252"><p>A caf\xe9</p>', 'latin1'),
    ),
  ]);
  expect(pages.files.map((f) => f.text)).toEqual(['A “café”', 'A café']);
});

it('says why a file can’t be read and what works, and reads the others', async () => {
  const program = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 1, 0, 0]);
  const one = await readFiles([put('plan.pdf', '%PDF-1.7'), put('a.md', 'Hi')]);
  expect(one.files.map((f) => f.name)).toEqual(['a.md']);
  expect(one.problem).toEqual({
    kind: 'failed',
    title: '“plan.pdf” wasn’t added',
    detail:
      'The app can’t read this kind of file. Text, Markdown, RTF, Word and HTML files work. From anything else, such as a PDF, copy the words into a text file and add that.',
  });

  const { files, problem } = await readFiles([
    put('program.docx', program),
    put('program.txt', program),
    put('nul.md', 'a\0b'),
    put('empty.docx', ''),
    put('broken.rtf', program),
    join(dir, 'gone.txt'),
  ]);
  expect(files).toEqual([]);
  expect(problem?.title).toBe('6 files weren’t added');
  expect(problem?.detail).toContain('“program.docx”: What’s in it isn’t text.');
  expect(problem?.detail).toContain('“program.txt”: What’s in it isn’t text.');
  expect(problem?.detail).toContain('“nul.md”: What’s in it isn’t text.');
  expect(problem?.detail).toContain('“empty.docx”: There’s no text in it.');
  expect(problem?.detail).toContain('“broken.rtf”: There’s no text in it.');
  expect(problem?.detail).toContain('“gone.txt”: It couldn’t be opened.');
});

it('keeps the start of a long file, and says so', async () => {
  const { files } = await readFiles([put('long.txt', '🙂'.repeat(30_001))]);
  expect(MAX_FILE_TEXT).toBe(30_000);
  expect(files[0]).toMatchObject({ text: '🙂'.repeat(30_000), cut: true });
});
