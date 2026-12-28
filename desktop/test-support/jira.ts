// A stand-in for Jira's API with invented tickets, so no test reaches a real
// one. It answers what the app asks: who the token is for, searches by
// project, assignee, day and ID, and which issue a key belongs to.
import type { Answer } from './github';

export interface FakeTicket {
  /** Jira's own, which a ticket keeps for good */
  id: number;
  key: string;
  /** Keys it had in other projects */
  before?: string[];
  summary: string;
  assignee?: string;
  created?: string;
  resolved?: string | null;
  text?: string;
}

export const JIRA_EMAIL = 'mara@example.com';
export const JIRA_TOKEN = 'jira-invented';

const projectOf = (key: string) => key.replace(/-\d+$/, '');

export class FakeJira {
  email = JIRA_EMAIL;
  token = JIRA_TOKEN;
  tickets: FakeTicket[] = [];
  /** Paths that were asked for, with what was sent along */
  asked: string[] = [];
  /** Hours from UTC in the person's Jira profile */
  zone = 0;
  pageSize = 50;
  /** Projects that exist but aren't shown to this account */
  hidden: string[] = [];
  /** Goes before the ordinary answer, when it gives one */
  instead: (path: string, sent: string) => Answer | undefined = () => undefined;

  answer(url: URL, authorization: string | null, sent = ''): Answer {
    const path = url.pathname;
    this.asked.push(`${path} ${sent}`);
    const other = this.instead(path, sent);
    if (other) return other;
    const valid =
      authorization ===
      `Basic ${Buffer.from(`${this.email}:${this.token}`).toString('base64')}`;
    if (path === '/rest/api/3/myself')
      return valid
        ? { status: 200, body: { accountId: '5b10invented' } }
        : { status: 401, body: 'Client must be authenticated' };
    // What Jira does with a token it doesn't take: it answers a stranger
    const visible = valid
      ? this.tickets.filter(({ key }) => !this.hidden.includes(projectOf(key)))
      : [];
    const named = (name: string) =>
      visible.find(({ id, key, before = [] }) =>
        [String(id), key, ...before].includes(name),
      );
    if (path === '/rest/api/3/search/jql')
      return this.search(JSON.parse(sent), visible);
    if (path === '/rest/api/3/issue/bulkfetch') {
      const { issueIdsOrKeys } = JSON.parse(sent) as {
        issueIdsOrKeys: string[];
      };
      const found = new Set(issueIdsOrKeys.map(named));
      return {
        status: 200,
        body: {
          issues: [...found].flatMap((ticket) =>
            ticket ? [this.complete(ticket)] : [],
          ),
          issueErrors: [],
        },
      };
    }
    const [, name] = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path) ?? [];
    const ticket = name && named(name);
    return ticket
      ? { status: 200, body: this.complete(ticket) }
      : { status: 404, body: { errorMessages: ['Issue does not exist'] } };
  }

  private search(
    { jql, nextPageToken = '0' }: { jql: string; nextPageToken?: string },
    visible: FakeTicket[],
  ): Answer {
    const project = /project = "([^"]+)"/.exec(jql)?.[1];
    const exists = visible.some(({ key }) => projectOf(key) === project);
    if (project && !exists)
      return {
        status: 400,
        body: {
          errorMessages: [
            `The value '${project}' does not exist for the field 'project'.`,
          ],
        },
      };
    const [, assignee = this.email] =
      /assignee = (?:"([^"]+)"|currentUser\(\))/.exec(jql) ?? [];
    const ids = /id in \(([^)]+)\)/.exec(jql)?.[1]?.split(', ');
    /** Days start at midnight where the person is */
    const within = (field: string, date: string | null | undefined) => {
      const [, from, to] =
        new RegExp(`${field} >= "([^"]+)" AND ${field} < "([^"]+)"`).exec(
          jql,
        ) ?? [];
      const starts = (day: string) =>
        Date.parse(`${day}T00:00:00Z`) - this.zone * 3_600_000;
      return (
        !!date &&
        !!from &&
        Date.parse(date) >= starts(from) &&
        Date.parse(date) < starts(to!)
      );
    };
    const found = visible
      .filter(
        (ticket) =>
          (ticket.assignee ?? this.email) === assignee &&
          (!project || projectOf(ticket.key) === project) &&
          (ids
            ? ids.includes(String(ticket.id))
            : within('created', this.createdOf(ticket)) ||
              within('resolved', ticket.resolved)),
      )
      .map((ticket) => this.complete(ticket));
    const start = Number(nextPageToken);
    const end = start + this.pageSize;
    const isLast = end >= found.length;
    return {
      status: 200,
      body: {
        issues: found.slice(start, end),
        isLast,
        ...(!isLast && { nextPageToken: String(end) }),
      },
    };
  }

  private createdOf = ({ created = '2026-07-15T12:00:00Z' }: FakeTicket) =>
    created;

  private complete(ticket: FakeTicket) {
    /** Jira gives times in the person's time zone too */
    const time = (date: string) => {
      const zone = `${this.zone < 0 ? '-' : '+'}${String(Math.abs(this.zone)).padStart(2, '0')}00`;
      return new Date(Date.parse(date) + this.zone * 3_600_000)
        .toISOString()
        .replace('Z', zone);
    };
    const { id, key, summary, resolved, text } = ticket;
    const project = projectOf(key);
    return {
      id: String(id),
      key,
      fields: {
        summary,
        project: { key: project, name: `The ${project.toLowerCase()}` },
        issuetype: { name: 'Task' },
        status: { name: resolved ? 'Done' : 'In Progress' },
        created: time(this.createdOf(ticket)),
        resolutiondate: resolved ? time(resolved) : null,
        description: text && {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        },
      },
    };
  }
}
