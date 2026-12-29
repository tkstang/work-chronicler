import { randomBytes } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { type Config, ConfigSchema } from '@core/config/schema';
import { nodeImportFs, removeQuietly } from '@core/import/import-fs';
import { parse as parseEnv } from 'dotenv';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import {
  getActiveProfile,
  loadGlobalConfig,
  saveGlobalConfig,
} from './global-config';
import {
  ensureProfileDirs,
  getProfileConfigPath,
  getProfileDir,
  getProfileEnvPath,
  getProfilesDir,
  profileExists,
} from './resolver';
import { validateProfileName } from './types';

// Re-export validateProfileName for backwards compatibility
export { validateProfileName } from './types';

/**
 * List all available profiles
 */
export function listProfiles(): string[] {
  const profilesDir = getProfilesDir();

  if (!existsSync(profilesDir)) {
    return [];
  }

  const entries = readdirSync(profilesDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Create a new profile with the given config.
 *
 * @throws Error if profile already exists or name is invalid
 */
export function createProfile(profileName: string, config: Config): void {
  validateProfileName(profileName);

  if (profileExists(profileName)) {
    throw new Error(`Profile '${profileName}' already exists`);
  }

  // Create directories
  ensureProfileDirs(profileName);

  // Write config file
  saveProfileConfig(profileName, config);

  // Create placeholder .env (0600) so users have a stable path to edit later
  ensureProfileEnvFile(profileName);
}

/**
 * Delete a profile and all its data.
 *
 * @throws Error if profile name is invalid, doesn't exist, or is the active profile
 */
export function deleteProfile(profileName: string): void {
  validateProfileName(profileName);

  if (!profileExists(profileName)) {
    throw new Error(`Profile '${profileName}' does not exist`);
  }

  const active = getActiveProfile();
  if (profileName === active) {
    throw new Error(
      `Cannot delete active profile '${profileName}'. Switch to another profile first.`,
    );
  }

  const profileDir = getProfileDir(profileName);
  rmSync(profileDir, { recursive: true, force: true });
}

/**
 * Load a profile's config.
 *
 * @throws Error if profile name is invalid, doesn't exist, or config is invalid
 */
export function loadProfileConfig(profileName: string): Config {
  validateProfileName(profileName);
  const configPath = getProfileConfigPath(profileName);

  if (!existsSync(configPath)) {
    throw new Error(`Profile '${profileName}' has no config file`);
  }

  const content = readFileSync(configPath, 'utf-8');
  const raw = parseYaml(content);

  const result = ConfigSchema.safeParse(raw);
  if (!result.success) {
    const errors = result.error.issues
      .map((e) => `  - ${e.path.join('.')}: ${e.message}`)
      .join('\n');
    throw new Error(`Invalid profile config for '${profileName}':\n${errors}`);
  }

  return result.data;
}

/**
 * Save a profile's config.
 *
 * @throws Error if profile name is invalid
 */
export function saveProfileConfig(profileName: string, config: Config): void {
  validateProfileName(profileName);
  ensureProfileDirs(profileName);
  const configPath = getProfileConfigPath(profileName);
  const content = stringifyYaml(config, {
    defaultStringType: 'QUOTE_DOUBLE',
    defaultKeyType: 'PLAIN',
  });
  writeFileSync(configPath, content, 'utf-8');
}

/**
 * Escape a value for .env file format.
 * Wraps in double quotes and escapes internal quotes, backslashes, and newlines.
 */
function escapeEnvValue(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

/**
 * Save environment variables to a profile's .env file.
 * File is written with 0600 permissions (owner read/write only) for security.
 *
 * @throws Error if profile name is invalid
 */
export function saveProfileEnv(
  profileName: string,
  env: { githubToken?: string; jiraToken?: string; jiraEmail?: string },
): void {
  validateProfileName(profileName);
  ensureProfileDirs(profileName);
  const envPath = getProfileEnvPath(profileName);

  const lines: string[] = [
    '# work-chronicler profile environment variables',
    '# These tokens are used for API authentication',
    '',
  ];

  if (env.githubToken) {
    lines.push(`GITHUB_TOKEN=${escapeEnvValue(env.githubToken)}`);
  }

  if (env.jiraToken) {
    lines.push(`JIRA_TOKEN=${escapeEnvValue(env.jiraToken)}`);
  }

  if (env.jiraEmail) {
    lines.push(`JIRA_EMAIL=${escapeEnvValue(env.jiraEmail)}`);
  }

  writeFileSync(envPath, `${lines.join('\n')}\n`, {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

/**
 * The variables in a profile's .env file (none when there is no file).
 *
 * @throws Error if profile name is invalid
 */
export function readProfileEnv(profileName: string): Record<string, string> {
  validateProfileName(profileName);
  const envPath = getProfileEnvPath(profileName);
  return existsSync(envPath) ? parseEnv(readFileSync(envPath)) : {};
}

/**
 * Set one token in a profile's .env file and keep everything else in it. The
 * file is replaced in one step, readable by its owner only, so a crash
 * leaves the old one.
 *
 * @throws Error if the profile name is invalid, or the change would alter
 *   another variable (nothing is written)
 */
export function setProfileToken(
  profileName: string,
  name: 'GITHUB_TOKEN' | 'JIRA_TOKEN',
  token: string,
): void {
  ensureProfileEnvFile(profileName);
  const before = readProfileEnv(profileName);
  // A linked .env stays a link
  const envPath = realpathSync(getProfileEnvPath(profileName));
  const text = readFileSync(envPath, 'utf-8');
  const line = `${name}=${escapeEnvValue(token)}`;
  let placed = false;
  let next = text.replace(
    new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*[=:].*$`, 'gm'),
    () => {
      if (placed) return '';
      placed = true;
      return line;
    },
  );
  if (!placed) next = `${text.replace(/\n*$/, '\n')}${line}\n`;
  if (!isDeepStrictEqual(parseEnv(next), { ...before, [name]: token })) {
    throw new Error(
      `${envPath} could not be updated without changing something else in it. It was not changed; edit it by hand.`,
    );
  }
  const temp = `${envPath}.tmp-${randomBytes(8).toString('hex')}`;
  try {
    nodeImportFs.writeFile(temp, Buffer.from(next, 'utf-8'), 0o600);
    nodeImportFs.rename(temp, envPath);
  } catch (error) {
    removeQuietly(() => nodeImportFs.unlink(temp));
    throw error;
  }
  nodeImportFs.syncDirectory(dirname(envPath));
}

function ensureProfileEnvFile(profileName: string): void {
  const envPath = getProfileEnvPath(profileName);
  if (existsSync(envPath)) {
    return;
  }

  const content = [
    '# work-chronicler profile environment variables',
    '# These tokens are used for API authentication',
    '',
  ].join('\n');

  writeFileSync(envPath, `${content}\n`, { encoding: 'utf-8', mode: 0o600 });
}

/**
 * Set a profile as the first/default profile (for new workspaces)
 *
 * @throws Error if profile name is invalid
 */
export function initializeWorkspaceWithProfile(profileName: string): void {
  validateProfileName(profileName);
  const config = loadGlobalConfig();
  config.activeProfile = profileName;
  saveGlobalConfig(config);
}
