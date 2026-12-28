import { join } from 'node:path';

import { updateConfigFile } from '@config/config-file';
import { type Config, ConfigSchema } from '@config/schema';
import { DIRECTORIES } from '@storage/paths';
import { ensureDirectory } from '@storage/writer';
import { normalizeGitHubName } from '@wc-types/github';
import {
  createProfile,
  initializeWorkspaceWithProfile,
  listProfiles,
  setProfileToken,
} from '@workspace/profile-manager';
import { profileExists } from '@workspace/resolver';

import type { Place, Start } from '../shared/types';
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
import { describeQuarter } from './period';
import { ProblemError } from './problem';
import { saveRead } from './reads';
import type { Job, Outcome, SourceReader } from './setup';
import { findTarget, holdLog, secretOf, type Target } from './target';

/** The profile a first log goes in: the name the command line falls back to */
const FIRST_PROFILES = ['default', 'my-work'];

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

/** Add places to the settings, and whose work it is if they don't say */
function keepPlaces(target: Target, login: string, add: string[]): Target {
  const { username } = target.config.github;
  updateConfigFile({
    path: target.configPath,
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
  return findTarget(target.person.id) as Target;
}

/** Changes and reviews from GitHub. The only source that can start a log. */
export class GitHubReader implements SourceReader {
  /** A token that GitHub accepted, while there is no profile to keep it in */
  private pending: { token: string; login: string } | null = null;

  start(target: Target | null): Start['github'] {
    const orgs = target?.config.github.orgs ?? [];
    return {
      login: target?.config.github.username || this.pending?.login || null,
      connected: this.tokenOf(target) !== null,
      places: orgs.map((org) =>
        isWhole(org)
          ? org.name
          : `${org.name} (${org.repos.length} ${org.repos.length === 1 ? 'repository' : 'repositories'})`,
      ),
    };
  }

  /** Check a token with GitHub, and keep it once GitHub accepts it */
  async connect(text: string, target: Target | null): Promise<void> {
    const token = text.trim();
    if (!/^[\x21-\x7e]+$/.test(token))
      throw new ProblemError(
        'That isn’t a token',
        'Copy it from GitHub’s page and paste all of it.',
        'token',
      );
    if (target?.config.github.token)
      throw new ProblemError(
        'This profile’s token is in its settings file',
        `Change it there: ${target.configPath}`,
      );
    let login: string;
    try {
      login = await whoseToken(connect(token));
    } catch (error) {
      throw explain(error);
    }
    // A report's work is read with the manager's token
    const whose = target?.report ? null : target?.config.github.username;
    if (whose && !same(whose, login))
      throw new ProblemError(
        `That token is ${login}’s`,
        `This log is for ${whose}’s work, so the token wasn’t kept. Sign in to GitHub as ${whose} and make one there.`,
        'token',
      );
    if (target) setProfileToken(target.profile, 'GITHUB_TOKEN', token);
    else this.pending = { token, login };
  }

  /** Where the person worked in a quarter, in the settings or not */
  async look(
    target: Target | null,
    period: string,
    signal: AbortSignal,
  ): Promise<{ places: Place[]; problems: string[] }> {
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
  }

  async read({
    target: before,
    period,
    add,
    signal,
    progress,
  }: Job): Promise<Outcome> {
    const quarter = describeQuarter(period);
    const { octokit, login, found } = await this.find(before, period, signal);
    const target = before ?? this.makeProfile(login, add, quarter);
    const { person } = target;

    const release = holdLog(person.workLog);
    const { problems } = found;
    const save = (finished: boolean, missed: number) =>
      saveRead(person, 'github', period, { finished, missed, problems });
    try {
      const logged = await readLogged(person.workLog);
      checkOwner(logged, login);
      const stored = await asStored(octokit, found.items, logged);
      // Only now that it will be read. A report's places are the manager's.
      const { config } =
        before && !before.report ? keepPlaces(before, login, add) : target;
      const items = stored.filter((one) => covers(config.github.orgs, one));
      save(false, 0);
      let counts: Outcome['counts'] = {};
      const missed = await readWork({
        octokit,
        login,
        quarter,
        items,
        logged,
        workLog: person.workLog,
        signal,
        progress: (now) => {
          ({ counts } = now);
          progress(now);
        },
      });
      // As after `fetch --reviews`: it tells "none" from "never read"
      if (!target.report && missed === 0 && problems.length === 0)
        ensureDirectory(join(person.workLog, DIRECTORIES.PR_REVIEWS));
      save(true, missed);
      return { person, counts, missed, problems };
    } finally {
      release();
    }
  }

  explain = explain;

  private tokenOf(target: Target | null): string | null {
    if (!target) return this.pending?.token ?? null;
    return target.config.github.token || secretOf(target, 'GITHUB_TOKEN');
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
    const found = await findWork(octokit, login, describeQuarter(period), {
      // The command line doesn't keep a report's reviews either
      reviews: !target?.report,
    });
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
    return findTarget(`own:${profile}`) as Target;
  }
}
