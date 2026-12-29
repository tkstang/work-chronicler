import { existsSync } from 'node:fs';

import type { JiraInstanceConfig } from '@config/schema';
import { RateLimitError } from '@core/github/errors';
import { assignedTo, JiraApiError, type JiraIssue } from '@core/jira/api';
import { TICKET_FIELDS, toTicket, toTicketBody } from '@core/jira/tickets';
import { getTicketFilePath } from '@storage/paths';
import { readAllTickets } from '@storage/reader';
import { writeMarkdownFile } from '@storage/writer';
import type { JiraTicketFile } from '@wc-types/ticket';
import { setProfileToken } from '@workspace/profile-manager';
import { z } from 'zod';

import type {
  JiraLogin,
  JiraProject,
  ReadProgress,
  Start,
} from '../shared/types';
import {
  aroundQuarter,
  type Ask,
  checkToken,
  connect,
  explain,
  inParts,
  isIn,
  recognize,
  search,
  whichOf,
} from './jira';
import { describeQuarter } from './period';
import { ProblemError } from './problem';
import { saveRead } from './reads';
import type { Job, Outcome, SourceReader } from './setup';
import {
  holdLog,
  notWritten,
  secretOf,
  type Target,
  updateSettings,
} from './target';

/** A Jira from the settings, and what there is to sign in with */
interface Site {
  name: string;
  host: string;
  baseUrl: string;
  email: string | null;
  token: string | null;
  /** Whose tickets, when they aren't the account's own */
  assignee: string | undefined;
  projects: string[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

function sitesOf(target: Target | null): Site[] {
  if (!target) return [];
  return (target.config.jira?.instances ?? []).map((instance) => ({
    name: instance.name,
    host: hostOf(instance.url),
    baseUrl: instance.url.replace(/\/+$/, ''),
    // In this order for the command line too
    email: instance.email || secretOf(target, 'JIRA_EMAIL'),
    token: instance.token || secretOf(target, 'JIRA_TOKEN'),
    assignee: instance.assignee,
    projects: instance.projects,
  }));
}

/** Projects in two sites can have the same key */
const idOf = (site: Site, project: string) => `${site.name}/${project}`;
/** The project keys among these IDs that a site doesn't have yet */
const newIn = (site: Site, ids: string[]) =>
  ids
    .filter((id) => id.slice(0, id.lastIndexOf('/')) === site.name)
    .map((id) => id.slice(id.lastIndexOf('/') + 1))
    .filter((key) => !site.projects.some((project) => same(project, key)));

/** `acorn.atlassian.net`, or any link into it */
function parseSite(text: string): URL {
  const typed = text.trim();
  const address = typed.includes('://') ? typed : `https://${typed}`;
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol !== 'https:' || url.username || !url.host.includes('.'))
    throw new ProblemError(
      'That isn’t a Jira address',
      'It looks like acorn.atlassian.net. A link to any page in Jira works too, if it starts with https.',
      'token',
    );
  return url;
}

type Settings = { jira?: { instances?: Partial<JiraInstanceConfig>[] } };

/** Add a site to the settings, or the email to one that has none */
function keepSite(target: Target, url: URL, email: string): void {
  updateSettings(target, (doc, current) => {
    const settings = current as Settings;
    settings.jira ??= {};
    const { jira } = settings;
    if (!jira.instances) {
      jira.instances = [];
      doc.setIn(['jira', 'instances'], doc.createNode([]));
    }
    const at = jira.instances.findIndex((one) => hostOf(one.url!) === url.host);
    const known = jira.instances[at];
    if (!known) {
      const [first] = url.host.split('.') as [string];
      const taken = jira.instances.some(({ name }) => same(name!, first));
      const site = {
        name: taken ? url.host : first,
        url: url.origin,
        email,
        projects: [],
      };
      doc.addIn(['jira', 'instances'], doc.createNode(site));
      jira.instances.push(site);
    } else if (!known.email) {
      doc.setIn(['jira', 'instances', at, 'email'], email);
      known.email = email;
    }
    return current;
  });
}

function keepProjects(target: Target, sites: Site[], add: string[]): void {
  updateSettings(target, (doc, current) => {
    const instances = (current as Settings).jira?.instances ?? [];
    for (const site of sites) {
      const at = instances.findIndex(({ name }) => name === site.name);
      const instance = instances[at];
      const keys = newIn(site, add);
      if (!instance || keys.length === 0) continue;
      if (!instance.projects) {
        instance.projects = [];
        doc.setIn(['jira', 'instances', at, 'projects'], doc.createNode([]));
      }
      for (const key of keys) {
        doc.addIn(['jira', 'instances', at, 'projects'], key);
        instance.projects.push(key);
      }
    }
    return current;
  });
}

/** The sites that take their token. One that doesn't costs only its tickets. */
async function enter(
  sites: Site[],
  signal: AbortSignal,
): Promise<{ open: (Site & { ask: Ask })[]; problems: string[] }> {
  const open: (Site & { ask: Ask })[] = [];
  const refused: ProblemError[] = [];
  for (const site of sites) {
    const { baseUrl, email, token, host } = site;
    try {
      if (!email || !token)
        throw new ProblemError(
          `${host} isn’t connected`,
          'It needs your email address and a token.',
          'token',
        );
      const ask = connect({ baseUrl, email, token }, signal);
      await checkToken(ask);
      open.push({ ...site, ask });
    } catch (error) {
      const why = explain(error, signal, host);
      if (signal.aborted || error instanceof RateLimitError) throw why;
      refused.push(why);
    }
  }
  if (open.length === 0)
    throw (
      refused[0] ??
      new ProblemError('Jira isn’t connected', 'Paste a token first.', 'token')
    );
  return {
    open,
    problems: refused.map(
      ({ problem: { title, detail } }) => `${title}. ${detail}`,
    ),
  };
}

/** The tickets somebody is assigned to, from the sites in the settings */
export class JiraReader implements SourceReader {
  start(target: Target | null): Start['jira'] {
    const sites = sitesOf(target);
    const connected = sites.filter(({ email, token }) => email && token);
    const next = sites.find((site) => !connected.includes(site)) ?? sites[0];
    return {
      sites: connected.map(({ host }) => host),
      shares: sites
        .filter((_, i) => !target?.config.jira?.instances[i]?.token)
        .map(({ host }) => host),
      login: { site: next?.host ?? '', email: next?.email ?? '' },
      projects: sites.flatMap((site) =>
        site.projects.map((key) => (sites.length > 1 ? idOf(site, key) : key)),
      ),
    };
  }

  /** Check a token with the site, and keep it once the site accepts it */
  async connect(login: JiraLogin, target: Target | null): Promise<void> {
    if (!target)
      throw new ProblemError(
        'Start with GitHub',
        'That makes the log Jira’s tickets go in.',
      );
    const url = parseSite(login.site);
    const email = login.email.trim();
    const token = login.token.trim();
    if (!z.email().safeParse(email).success)
      throw new ProblemError(
        'That isn’t an email address',
        'Use the one you sign in to Jira with.',
        'token',
      );
    if (!/^[\x21-\x7e]+$/.test(token))
      throw new ProblemError(
        'That isn’t a token',
        'Copy it from Atlassian’s page and paste all of it.',
        'token',
      );
    const sites = sitesOf(target);
    const at = sites.findIndex(({ host }) => host === url.host);
    const known = sites[at];
    const instances = target.config.jira?.instances ?? [];
    if (instances[at]?.token)
      throw new ProblemError(
        'The token for this Jira is in the settings file',
        `Change it there: ${target.configPath}`,
      );
    if (target.report && !known)
      throw new ProblemError(
        'Your manager profile reads from another Jira',
        `Change it in ${target.configPath}`,
      );
    if (known?.email && !same(known.email, email))
      throw new ProblemError(
        `This log uses ${known.email} for that Jira`,
        `The token wasn’t kept. If the address has changed, put the new one in ${target.configPath}`,
        'token',
      );
    // One token for every site that has none of its own, as in `fetch`
    const other = sites.find(
      (site, i) =>
        i !== at &&
        !instances[i]?.token &&
        site.email &&
        !same(site.email, email),
    );
    if (other)
      throw new ProblemError(
        `The saved token is ${other.email}’s, for ${other.host}`,
        `A second account’s token has to be with its site in ${target.configPath}`,
      );
    try {
      await checkToken(
        connect({ baseUrl: known?.baseUrl ?? url.origin, email, token }),
      );
      if (!target.report) keepSite(target, url, email);
    } catch (error) {
      throw explain(error, undefined, url.host);
    }
    setProfileToken(target.profile, 'JIRA_TOKEN', token);
  }

  /** The projects with tickets in a quarter, in the settings or not */
  async look(
    target: Target | null,
    period: string,
    signal: AbortSignal,
  ): Promise<{ projects: JiraProject[]; problems: string[] }> {
    const quarter = describeQuarter(period);
    const sites = sitesOf(target);
    const { open, problems } = await enter(sites, signal);
    const projects = new Map<string, JiraProject>();
    for (const site of open) {
      const jql = `${assignedTo(site.assignee)} AND ${aroundQuarter(quarter)}`;
      const fields = ['project', 'created', 'resolutiondate'];
      for await (const issues of search(site.ask, jql, fields, problems))
        for (const { fields } of issues) {
          if (!isIn(quarter, fields.resolutiondate, fields.created)) continue;
          const { key, name } = fields.project!;
          const id = idOf(site, key);
          const project = projects.get(id) ?? {
            id,
            label: sites.length > 1 ? id : key,
            name,
            tickets: 0,
            known: newIn(site, [id]).length === 0,
          };
          project.tickets += 1;
          projects.set(id, project);
        }
    }
    return {
      projects: [...projects.values()].sort(
        (a, b) =>
          Number(b.known) - Number(a.known) ||
          b.tickets - a.tickets ||
          a.id.localeCompare(b.id),
      ),
      problems,
    };
  }

  async read({ target, period, add, signal, progress }: Job): Promise<Outcome> {
    const quarter = describeQuarter(period);
    // A report's projects are the manager's to choose
    const adding = target && !target.report ? add : [];
    const sites = sitesOf(target)
      .map((site) => ({
        ...site,
        projects: [...site.projects, ...newIn(site, adding)],
      }))
      .filter(({ projects }) => projects.length > 0);
    if (!target || sites.length === 0)
      throw new ProblemError('No Jira projects are chosen yet');
    const { person } = target;
    const { open, problems } = await enter(sites, signal);

    const release = holdLog(person.workLog);
    /** Not stored, because another ticket is where it would go */
    let missed = 0;
    const save = (finished: boolean) =>
      saveRead(person, 'jira', period, { finished, missed, problems });
    try {
      // One that can't be opened could be one that was left out
      const logged = await readAllTickets(person.workLog, { strict: true });
      if (adding.length > 0) keepProjects(target, sitesOf(target), adding);
      save(false);
      const places = new Map<string, number>();
      const now: Omit<ReadProgress, 'source'> = {
        done: 0,
        total: null,
        counts: {},
        places: [],
      };
      const hosts = new Set(sitesOf(target).map(({ host }) => host));
      for (const site of open) {
        const stored = await recognize(
          site.ask,
          // By its name when its address has changed. One from another site in
          // the settings is not this site's to hear about.
          logged.filter(({ frontmatter: { org, url } }) => {
            const host = hostOf(url);
            return hosts.has(host) ? host === site.host : org === site.name;
          }),
          site.host,
        );
        const seen = new Set<string>();
        /** Keep what belongs to the quarter, and update what is in the log */
        const take = (issues: JiraIssue[], project: string) => {
          const items = issues.filter(({ id, fields }) => {
            if (seen.has(id)) return false;
            seen.add(id);
            return (
              stored.has(id) ||
              isIn(quarter, fields.resolutiondate, fields.created)
            );
          });
          for (const issue of items) {
            const have = whichOf(stored.get(issue.id), issue, quarter);
            const path =
              have?.filePath ??
              getTicketFilePath(person.workLog, site.name, project, issue.key);
            // Two sites can go by one name, and a Mac takes `Acorn` for `acorn`
            if (!have && existsSync(path)) {
              missed += 1;
              continue;
            }
            const where = store(path, site, project, issue, have);
            now.done += 1;
            const { resolutiondate, created } = issue.fields;
            if (isIn(quarter, resolutiondate, created)) {
              now.counts = { ticket: (now.counts.ticket ?? 0) + 1 };
              places.set(where, (places.get(where) ?? 0) + 1);
              now.places = [...places].sort(([, a], [, b]) => b - a);
            }
          }
          if (now.done > 0) progress({ ...now });
        };

        const whose = assignedTo(site.assignee);
        for (const project of site.projects) {
          const jql = `project = "${project}" AND ${whose} AND ${aroundQuarter(quarter)}`;
          try {
            for await (const issues of search(
              site.ask,
              jql,
              TICKET_FIELDS,
              problems,
            ))
              take(issues, project);
          } catch (error) {
            // Only what is wrong with this project leaves the others to read
            if (!(error instanceof JiraApiError) || error.status === 401)
              throw error;
            problems.push(
              error.status < 500
                ? `Jira didn’t show the project ${project}. It may be gone or have another key, or ${site.email} can’t open it${site.assignee ? `, or Jira doesn’t know ${site.assignee}` : ''}.`
                : `The project ${project} couldn’t be read to its end: Jira had a problem. Reading again may help.`,
            );
          }
        }
        // One that was reopened, or moved out of these projects, isn't found
        // by its day and project any more
        const left = [...stored]
          .filter(
            ([id, files]) =>
              !seen.has(id) &&
              files.some(({ frontmatter: ticket }) =>
                isIn(quarter, ticket.resolvedAt, ticket.createdAt),
              ),
          )
          .map(([id]) => id);
        for (const ids of inParts(left)) {
          const jql = `id in (${ids.join(', ')}) AND ${whose}`;
          for await (const issues of search(
            site.ask,
            jql,
            TICKET_FIELDS,
            problems,
          ))
            take(issues, '');
        }
      }
      if (missed > 0)
        problems.push(
          `${missed} ${missed === 1 ? 'ticket wasn’t' : 'tickets weren’t'} stored, because the log has another one in that place. If two Jiras have the same name in ${target.configPath}, give one another name.`,
        );
      save(true);
      return { person, counts: now.counts, missed, problems };
    } finally {
      release();
    }
  }

  explain = explain;
}

/**
 * Write one ticket. One that is in the log keeps the key and project it has
 * there, and with them whatever the person decided about it.
 *
 * @returns The project it's in, as the log has it
 */
function store(
  path: string,
  { name, baseUrl }: Site,
  project: string,
  issue: JiraIssue,
  have: JiraTicketFile | undefined,
): string {
  const ticket = toTicket(issue, { org: name, project, baseUrl });
  if (have) {
    const { key, org, project, linkedPRs } = have.frontmatter;
    // `link` found those out
    Object.assign(ticket, { key, org, project, linkedPRs });
  }
  try {
    writeMarkdownFile(path, ticket, toTicketBody(issue));
  } catch (error) {
    throw notWritten(error);
  }
  return ticket.project;
}
