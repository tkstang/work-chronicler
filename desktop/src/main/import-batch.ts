import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runImport, type ImportRunOptions } from '@core/import/index';
import { ensureDirectory } from '@storage/writer';

import { ProblemError } from './problem';

/** Store a batch the way the import skill does, through the same checks */
export function importBatch(
  batch: Buffer[],
  workLog: string,
  options: Pick<ImportRunOptions, 'target' | 'sources' | 'range'>,
): void {
  const stagingDir = mkdtempSync(join(tmpdir(), 'wc-import-'));
  try {
    for (const [i, record] of batch.entries())
      writeFileSync(join(stagingDir, `${i + 1}.md`), record, { mode: 0o600 });
    ensureDirectory(workLog);
    const result = runImport({
      mode: 'import',
      stagingDir,
      workLogRoot: workLog,
      ...options,
    });
    for (const warning of result.warnings) console.error(warning);
    if (result.ok) return;
    const [issue] = result.issues;
    throw issue?.code === 'IMPORT_IN_PROGRESS'
      ? new ProblemError(
          'The log is being changed',
          'A work-chronicler import or filter run is under way. Try again when it’s done.',
        )
      : new ProblemError(
          options.sources.slack
            ? 'Slack messages couldn’t be stored'
            : 'Google Docs couldn’t be stored',
          issue ? `${issue.message} (${issue.code})` : '',
        );
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
