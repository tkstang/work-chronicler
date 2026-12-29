import { type ConfigUpdate, updateConfigFile } from '@config/config-file';
import { buildReportConfig } from '@config/report-config';
import { type Config, ConfigSchema } from '@config/schema';
import { createProcessEnv } from '@core/import/import-fs';
import { lockFs, nodeSubsetFs } from '@storage/filtered-subset';
import { acquireWorkLogLock } from '@storage/work-log-lock';
import { ensureDirectory } from '@storage/writer';
import type { ReportConfig } from '@wc-types/manager';
import { loadProfileConfig, readProfileEnv } from '@workspace/profile-manager';
import { getReport, loadManagerConfig } from '@workspace/report-manager';
import { getProfileConfigPath } from '@workspace/resolver';

import { listPeople, type Person } from './log';
import { ProblemError } from './problem';

/** Whose log is read into, and the settings that say from where */
export interface Target {
  person: Person;
  profile: string;
  /** For a report, made from the manager's settings as `fetch` does */
  config: Config;
  /** The report's own settings, or null for the person using the app */
  report: { id: string; config: ReportConfig } | null;
  configPath: string;
}

/** @returns Null when there is no profile on this Mac yet */
export function findTarget(personId?: string): Target | null {
  const { people, currentId, broken } = listPeople();
  if (people.length === 0) {
    if (broken.length === 0) return null;
    throw new ProblemError(
      'Your profiles couldn’t be opened',
      `Their settings can’t be read: ${broken.join(', ')}. Run “work-chronicler status” in Terminal to see why.`,
    );
  }
  const person = people.find((p) => p.id === (personId ?? currentId));
  const [, profile, reportId] =
    /^(?:own|report):([^/]+)(?:\/(.+))?$/.exec(person?.id ?? '') ?? [];
  if (!person || !profile)
    throw new ProblemError('That person isn’t in your settings any more');
  const configPath = getProfileConfigPath(profile);
  if (!reportId)
    return {
      person,
      profile,
      config: loadProfileConfig(profile),
      report: null,
      configPath,
    };
  const manager = loadManagerConfig(profile);
  const report = getReport(manager, reportId);
  if (!report)
    throw new ProblemError('That person isn’t in your settings any more');
  return {
    person,
    profile,
    config: buildReportConfig(manager, report),
    report: { id: reportId, config: report },
    configPath,
  };
}

/**
 * A variable from the profile's `.env`, where the command line looks too.
 * Not from this app's own environment: that is whatever started it, and the
 * person can't see it.
 */
export const secretOf = (
  target: Target,
  name: 'GITHUB_TOKEN' | 'JIRA_TOKEN' | 'JIRA_EMAIL',
): string | null => readProfileEnv(target.profile)[name] || null;

/**
 * Change the settings of the person's own profile. Only add to them, so that
 * comments and anything unknown in the file stay.
 */
export const updateSettings = (
  target: Target,
  edit: ConfigUpdate['edit'],
): void => {
  updateConfigFile({
    path: target.configPath,
    validate: (value) => {
      const { success, error } = ConfigSchema.safeParse(value);
      return success ? [] : error.issues.map((issue) => issue.message);
    },
    edit,
  });
};

export const notWritten = (error: unknown): ProblemError =>
  new ProblemError(
    'Your log couldn’t be written to',
    `${(error as Error).message}. What was read before that is kept.`,
    'failed',
    { cause: error },
  );

/** `import` and `filter` wait for this, and this for them */
export function holdLog(workLog: string): () => void {
  let lock: ReturnType<typeof acquireWorkLogLock>;
  try {
    ensureDirectory(workLog);
    lock = acquireWorkLogLock({
      fs: lockFs(nodeSubsetFs),
      env: createProcessEnv(),
      dir: workLog,
      command: 'Mac app',
    });
  } catch (error) {
    throw notWritten(error);
  }
  if (!lock.held)
    throw new ProblemError(
      'The log is being changed',
      'A work-chronicler import or filter run is under way. Try again when it’s done.',
    );
  return () => {
    for (const warning of lock.release()) console.error(warning);
  };
}
