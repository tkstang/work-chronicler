// Invented work logs for the tests, written the way the command line stores
// them. No real person, project or company is in here.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const file = (path: string, frontmatter: object, body = '') => {
  mkdirSync(dirname(path), { recursive: true });
  // JSON is YAML
  writeFileSync(
    path,
    `---\n${JSON.stringify(frontmatter, null, 1)}\n---\n\n${body}\n`,
  );
};

export function addChange(
  workLog: string,
  number: number,
  title: string,
  {
    repo = 'shop',
    date = '2026-07-15T12:00:00Z',
    body = '',
    merged = true,
    author = 'mara',
  } = {},
): void {
  file(
    join(
      workLog,
      'pull-requests/acorn',
      repo,
      `${date.slice(0, 10)}_${number}.md`,
    ),
    {
      title,
      prNumber: number,
      repository: repo,
      org: 'acorn',
      author,
      state: merged ? 'merged' : 'open',
      createdAt: date,
      mergedAt: merged ? date : null,
      closedAt: merged ? date : null,
      url: `https://github.com/acorn/${repo}/pull/${number}`,
      additions: 10,
      deletions: 2,
      changedFiles: 1,
    },
    body,
  );
}

export function addReview(
  workLog: string,
  number: number,
  title: string,
  dates: string[],
  { reviewer = 'mara', repo = 'shop' } = {},
): void {
  const url = `https://github.com/acorn/${repo}/pull/${number}`;
  file(join(workLog, 'pr-reviews/acorn', repo, `${number}.md`), {
    type: 'pr-review',
    reviewer,
    pr: {
      url,
      org: 'acorn',
      repository: repo,
      prNumber: number,
      title,
      author: 'joss',
      state: 'merged',
    },
    prUpdatedAt: dates.at(-1),
    reviews: dates.map((submittedAt, i) => ({
      reviewId: number * 100 + i,
      state: 'APPROVED',
      submittedAt,
      url,
    })),
  });
}

export function addMessage(
  workLog: string,
  number: number,
  text: string,
  {
    channel = 'checkout',
    channelId = `C0${channel.toUpperCase()}`,
    date = '2026-08-03T09:00:00Z',
  } = {},
): void {
  const sourceId = `${channelId}/${number}`;
  const hash = createHash('sha256')
    .update(JSON.stringify(['message', 'slack', 'T0ACORN', sourceId]))
    .digest('hex')
    .slice(0, 32);
  file(
    join(workLog, 'messages/slack', `${hash}.md`),
    {
      schemaVersion: 1,
      type: 'message',
      source: 'slack',
      sourceAccount: 'T0ACORN',
      sourceId,
      occurredAt: date,
      capturedAt: '2026-10-01T00:00:00Z',
      subject: { kind: 'ic' },
      attribution: { status: 'verified', authorId: 'U0MARA' },
      message: {
        container: { id: channelId, name: channel },
      },
    },
    text,
  );
}

export function addDocument(
  workLog: string,
  title: string,
  text: string,
  {
    read = '2026-10-01T00:00:00Z',
    url = `https://docs.example.com/d/doc-${title.length}/edit`,
  }: { read?: string; url?: string | null } = {},
): void {
  const sourceId = `doc-${title.length}`;
  const hash = createHash('sha256')
    .update(JSON.stringify(['document', 'google-docs', 'mara', sourceId]))
    .digest('hex')
    .slice(0, 32);
  file(
    join(workLog, 'documents/google-docs', `${hash}.md`),
    {
      schemaVersion: 1,
      type: 'document',
      source: 'google-docs',
      sourceAccount: 'mara',
      sourceId,
      url,
      occurredAt: '2026-08-20T09:00:00Z',
      capturedAt: read,
      subject: { kind: 'ic' },
      attribution: { status: 'unverified' },
      document: {
        title,
        mimeType: 'application/vnd.google-apps.document',
        createdAt: '2026-08-01T09:00:00Z',
        truncated: false,
      },
    },
    text,
  );
}

export function addTicket(
  workLog: string,
  key: string,
  summary: string,
  status = 'Done',
): void {
  const [project] = key.split('-') as [string];
  file(join(workLog, 'jira/acorn', project, `${key}.md`), {
    key,
    summary,
    project,
    org: 'acorn',
    issueType: 'Task',
    status,
    storyPoints: null,
    url: `https://acorn.example.com/browse/${key}`,
    createdAt: '2026-07-01T09:00:00Z',
    resolvedAt: '2026-07-25T09:00:00Z',
  });
}

export interface Workspace {
  root: string;
  /** Mara's own log */
  mine: string;
  /** The log of Joss, who reports to Mara */
  joss: string;
  remove: () => void;
}

/** A workspace with Mara's own profile, and one where Joss reports to them */
export function makeWorkspace(): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'wc-desktop-test-'));
  const config = (profile: string, value: object) => {
    const path = join(root, 'profiles', profile, 'config.yaml');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  writeFileSync(
    join(root, 'config.json'),
    JSON.stringify({ activeProfile: 'mine' }),
  );
  config('mine', {
    github: { username: 'mara', orgs: [{ name: 'acorn' }] },
    fetch: { since: '2026-01-01' },
  });
  config('team', {
    mode: 'manager',
    github: { org: 'acorn' },
    fetch: { since: '2026-01-01' },
    reports: [{ name: 'Joss Pell', github: 'joss', email: 'joss@example.com' }],
  });
  return {
    root,
    mine: join(root, 'profiles/mine/work-log'),
    joss: join(root, 'profiles/team/reports/joss-pell/work-log'),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
