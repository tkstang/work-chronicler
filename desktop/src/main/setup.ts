import { homedir } from 'node:os';
import { join } from 'node:path';

import { updateConfigFile } from '@config/config-file';
import { type Config, ConfigSchema } from '@config/schema';
import { createProcessEnv } from '@core/import/import-fs';
import {
  getFilteredSubsetState,
  lockFs,
  nodeSubsetFs,
} from '@storage/filtered-subset';
import { DIRECTORIES } from '@storage/paths';
import { acquireWorkLogLock } from '@storage/work-log-lock';
import { ensureDirectory } from '@storage/writer';
import { normalizeGitHubName } from '@wc-types/github';
import {
  createProfile,
  initializeWorkspaceWithProfile,
  listProfiles,
  loadProfileConfig,
  readProfileEnv,
  setProfileToken,
} from '@workspace/profile-manager';
import {
  getProfileConfigPath,
  getWorkspaceRoot,
  profileExists,
} from '@workspace/resolver';

import type { Place, ReadProgress, ReadResult, Start } from '../shared/types';
import {
  asStored,
  checkOwner,
  connect,
  explain,
  type FoundItem,
  findWork,
  isIn,
  readLogged,
  readWork,
  whoseToken,
} from './github';
import { listPeople, type Person } from './log';
import { describeQuarter, recentQuarters } from './period';
import { ProblemError } from './problem';
import { saveRead } from './reads';

/** The profile a first log goes in: the name the command line falls back to */
const FIRST_PROFILES = ['default', 'my-work'];

/** The person's own profile, or null when there is none yet */
interface Target {
  person: Person;
  profile: string;
  config: Config;
}

/** How much of an account the settings say to read */
type Org = Config['github']['orgs'][number];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWhole = (org: Org) => org.repos.includes('*');
/** Under its own name or the one in the log: the settings may have either */
const covers = (orgs: Org[], { owner, repo, storedAs }: FoundItem) =>
  [{ owner, repo }, storedAs].some((place) =>
    orgs.some(
      (org) =>
        same(org.name, place.owner) &&
        (isWhole(org) || org.repos.some((name) => same(name, place.repo))),
    ),
  );

/** Everything that belongs to a place on the list, by the place's ID */
function toPlaces(items: FoundItem[], orgs: Org[]): Place[] {
  const places = new Map<string, Place & { names: Set<string> }>();
  for (const found of items) {
    const {
      kind,
      storedAs: { owner, repo },
    } = found;
    const known = covers(orgs, found);
    // Somebody who listed repositories meant those, so others are offered
    // one by one
    const id =
      known || !orgs.some((org) => same(org.name, owner))
        ? owner
        : `${owner}/${repo}`;
    const key = `${known} ${id}`.toLowerCase();
    const place = places.get(key) ?? {
      id,
      changes: 0,
      reviews: 0,
      repos: 0,
      known,
      names: new Set(),
    };
    if (kind === 'change') place.changes += 1;
    else place.reviews += 1;
    place.names.add(repo.toLowerCase());
    places.set(key, place);
  }
  return [...places.values()]
    .map(({ names, ...place }) => ({ ...place, repos: names.size }))
    .sort(
      (a, b) =>
        Number(b.known) - Number(a.known) ||
        b.changes + b.reviews - (a.changes + a.reviews),
    );
}

/**
 * Starting a log and adding to it: the person's token, the places they
 * worked in, and reading them. The one part of the app that writes to a log,
 * and only what GitHub says, the way the command line stores it.
 */
export class Setup {
  /** A token that GitHub accepted, while there is no profile to keep it in */
  private pending: { token: string; login: string } | null = null;
  private running: AbortController | null = null;

  start(personId?: string): Start {
    const target = this.target(personId);
    const orgs = target?.config.github.orgs ?? [];
    return {
      login: target?.config.github.username || this.pending?.login || null,
      connected: this.tokenOf(target) !== null,
      places: orgs.map((org) =>
        isWhole(org)
          ? org.name
          : `${org.name} (${org.repos.length} ${org.repos.length === 1 ? 'repository' : 'repositories'})`,
      ),
      ...recentQuarters(new Date()),
      folder: getWorkspaceRoot().replace(homedir(), '~'),
    };
  }

  /** Check a token with GitHub, and keep it once GitHub accepts it */
  async connect(text: string, personId?: string): Promise<Start> {
    const token = text.trim();
    if (!/^[\x21-\x7e]+$/.test(token))
      throw new ProblemError(
        'That isn’t a token',
        'Copy it from GitHub’s page and paste all of it.',
        'token',
      );
    const target = this.target(personId);
    if (target?.config.github.token)
      throw new ProblemError(
        'This profile’s token is in its settings file',
        `Change it there: ${getProfileConfigPath(target.profile)}`,
      );
    let login: string;
    try {
      login = await whoseToken(connect(token));
    } catch (error) {
      throw explain(error);
    }
    const whose = target?.config.github.username;
    if (whose && !same(whose, login))
      throw new ProblemError(
        `That token is ${login}’s`,
        `This log is for ${whose}’s work, so the token wasn’t kept. Sign in to GitHub as ${whose} and make one there.`,
        'token',
      );
    if (target) setProfileToken(target.profile, 'GITHUB_TOKEN', token);
    else this.pending = { token, login };
    return this.start(personId);
  }

  async look(
    period: string,
    personId?: string,
  ): Promise<{ places: Place[]; problems: string[] }> {
    const target = this.target(personId);
    return this.run(async (signal) => {
      const { octokit, found } = await this.find(target, period, signal);
      const items = target
        ? await asStored(
            octokit,
            found.items,
            await readLogged(target.person.workLog),
          )
        : found.items;
      const quarter = describeQuarter(period);
      return {
        places: toPlaces(
          items.filter((one) => isIn(quarter, one)),
          target?.config.github.orgs ?? [],
        ),
        problems: found.problems,
      };
    });
  }

  /** Read a quarter into the person's log, which is made if there is none */
  async read(
    period: string,
    add: string[],
    progress: (now: ReadProgress) => void,
    personId?: string,
  ): Promise<ReadResult> {
    const before = this.target(personId);
    return this.run(async (signal) => {
      const quarter = describeQuarter(period);
      const { octokit, login, found } = await this.find(before, period, signal);
      const { person } = before ?? this.makeProfile(login, add, quarter);

      const release = this.lock(person.workLog);
      const { problems } = found;
      const save = (finished: boolean, missed: number) =>
        saveRead(person.choicesDir, period, { finished, missed, problems });
      try {
        const logged = await readLogged(person.workLog);
        checkOwner(logged, login);
        const stored = await asStored(octokit, found.items, logged);
        // Only now that it will be read
        const { config } = this.keepPlaces(person.id, login, before ? add : []);
        const items = stored.filter((one) => covers(config.github.orgs, one));
        save(false, 0);
        const last = { changes: 0, reviews: 0 };
        const missed = await readWork({
          octokit,
          login,
          quarter,
          items,
          logged,
          workLog: person.workLog,
          signal,
          progress: (now) => {
            Object.assign(last, { changes: now.changes, reviews: now.reviews });
            progress(now);
          },
        });
        // As after `fetch --reviews`: it tells "none" from "never read"
        if (missed === 0 && problems.length === 0)
          ensureDirectory(join(person.workLog, DIRECTORIES.PR_REVIEWS));
        save(true, missed);
        return {
          personId: person.id,
          ...last,
          missed,
          problems,
          filtered: getFilteredSubsetState(person.workLog).status !== 'none',
        };
      } finally {
        release();
      }
    });
  }

  stop(): void {
    this.running?.abort();
  }

  /** One at a time, so there is never a question which one Stop stops */
  private async run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.running) throw new ProblemError('It’s already reading');
    const running = new AbortController();
    this.running = running;
    try {
      return await work(running.signal);
    } catch (error) {
      throw explain(error, running.signal);
    } finally {
      this.running = null;
    }
  }

  private target(personId?: string): Target | null {
    const { people, currentId, broken } = listPeople();
    if (people.length === 0) {
      if (broken.length === 0) return null;
      throw new ProblemError(
        'Your profiles couldn’t be opened',
        `Their settings can’t be read: ${broken.join(', ')}. Run “work-chronicler status” in Terminal to see why.`,
      );
    }
    const person = people.find((p) => p.id === (personId ?? currentId));
    if (!person || person.report)
      throw new ProblemError(
        'Only your own work can be read here for now',
        'For someone who reports to you, use the work-chronicler command line, then read the log again.',
      );
    const profile = person.id.slice('own:'.length);
    return { person, profile, config: loadProfileConfig(profile) };
  }

  /**
   * The token, where the command line looks for it. Not in this app's own
   * environment: that is whatever started it, and the person can't see it.
   */
  private tokenOf(target: Target | null): string | null {
    if (!target) return this.pending?.token ?? null;
    return (
      target.config.github.token ||
      readProfileEnv(target.profile).GITHUB_TOKEN ||
      null
    );
  }

  private async find(
    target: Target | null,
    period: string,
    signal: AbortSignal,
  ) {
    const token = this.tokenOf(target);
    if (!token)
      throw new ProblemError(
        'GitHub isn’t connected',
        'Paste a token first.',
        'token',
      );
    const octokit = connect(token, signal);
    const login =
      target?.config.github.username ||
      this.pending?.login ||
      (await whoseToken(octokit));
    const found = await findWork(octokit, login, describeQuarter(period));
    return { octokit, login, found };
  }

  private makeProfile(
    login: string,
    add: string[],
    quarter: { start: string },
  ): Target {
    const profile = FIRST_PROFILES.find((name) => !profileExists(name));
    if (!profile || !this.pending)
      throw new ProblemError('A log couldn’t be started here');
    const first = listProfiles().length === 0;
    createProfile(
      profile,
      ConfigSchema.parse({
        github: { username: login, orgs: add.map((name) => ({ name })) },
        fetch: { since: quarter.start },
      }),
    );
    setProfileToken(profile, 'GITHUB_TOKEN', this.pending.token);
    if (first) initializeWorkspaceWithProfile(profile);
    this.pending = null;
    return this.target(`own:${profile}`) as Target;
  }

  /** Add places to the settings, and whose work it is if they don't say */
  private keepPlaces(personId: string, login: string, add: string[]): Target {
    const target = this.target(personId) as Target;
    const { username } = target.config.github;
    const path = getProfileConfigPath(target.profile);
    updateConfigFile({
      path,
      validate: (value) => {
        const { success, error } = ConfigSchema.safeParse(value);
        return success ? [] : error.issues.map((issue) => issue.message);
      },
      edit: (doc, current) => {
        // Only added to, so comments and anything unknown in it stay
        const { github } = current as {
          github: {
            username?: string;
            orgs?: { name: string; repos?: string[] }[];
          };
        };
        if (!username) {
          doc.setIn(['github', 'username'], login);
          github.username = login;
        }
        if (!github.orgs) {
          doc.setIn(['github', 'orgs'], doc.createNode([]));
          github.orgs = [];
        }
        for (const place of add) {
          const [owner, repo] = place.split('/') as [string, string?];
          const at = github.orgs.findIndex(({ name }) =>
            same(normalizeGitHubName(name), owner),
          );
          const org = github.orgs[at];
          if (!org) {
            const added = { name: owner, repos: [repo ?? '*'] };
            doc.addIn(['github', 'orgs'], doc.createNode(added));
            github.orgs.push(added);
          } else if (repo && org.repos) {
            doc.addIn(['github', 'orgs', at, 'repos'], repo);
            org.repos.push(repo);
          }
        }
        return current;
      },
    });
    return this.target(personId) as Target;
  }

  /** `import` and `filter` wait for this, and this for them */
  private lock(workLog: string): () => void {
    ensureDirectory(workLog);
    const lock = acquireWorkLogLock({
      fs: lockFs(nodeSubsetFs),
      env: createProcessEnv(),
      dir: workLog,
      command: 'Mac app',
    });
    if (!lock.held)
      throw new ProblemError(
        'The log is being changed',
        'A work-chronicler import or filter run is under way. Try again when it’s done.',
      );
    return () => {
      for (const warning of lock.release()) console.error(warning);
    };
  }
}
