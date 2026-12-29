// A stand-in for GitHub's API with invented work, so no test reaches the
// real one. It answers what the app asks: who the token is for, searches by
// author, reviewer and date, one pull request, and its reviews.

export interface FakePullRequest {
  owner?: string;
  repo?: string;
  number: number;
  title: string;
  author?: string;
  created?: string;
  merged?: string | null;
  updated?: string;
  body?: string;
  reviews?: { by: string; at: string; body?: string }[];
}

export interface Answer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export const TOKEN = 'ghp_invented';

export class FakeGitHub {
  login = 'mara';
  pulls: FakePullRequest[] = [];
  /** Paths that were asked for, with their query */
  asked: string[] = [];
  /** Answers that go before the ordinary ones, by the start of the path */
  instead: Record<string, Answer> = {};
  /** How many searches to refuse, as when there were too many in a minute */
  busy = 0;
  headers: Record<string, string> = {};
  /** What a repository is called now, by its earlier name */
  renamed: Record<string, string> = {};

  answer(url: URL, authorization: string | null): Answer {
    this.asked.push(decodeURIComponent(url.pathname + url.search));
    const other = Object.entries(this.instead).find(([path]) =>
      url.pathname.startsWith(path),
    );
    if (other) return other[1];
    if (authorization !== `token ${TOKEN}`)
      return { status: 401, body: { message: 'Bad credentials' } };
    if (url.pathname === '/user')
      return { status: 200, body: { login: this.login } };
    if (url.pathname === '/search/issues' && this.busy-- > 0)
      return {
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-resource': 'search',
          'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) - 1),
        },
      };
    if (url.pathname === '/search/issues')
      return {
        status: 200,
        headers: this.headers,
        body: this.search(url.searchParams),
      };
    const name = /^\/repos\/([^/]+\/[^/]+)$/.exec(url.pathname)?.[1];
    if (name) {
      const now = this.renamed[name] ?? name;
      return this.pulls
        .map(complete)
        .some((p) => `${p.owner}/${p.repo}` === now)
        ? { status: 200, body: { full_name: now } }
        : { status: 404, body: { message: 'Not Found' } };
    }
    const [, owner, repo, number, rest] =
      /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)(?:\/(\w+))?$/.exec(
        url.pathname,
      ) ?? [];
    const pull = this.pulls
      .map(complete)
      .find(
        (p) =>
          p.owner === owner && p.repo === repo && p.number === Number(number),
      );
    if (!pull) return { status: 404, body: { message: 'Not Found' } };
    if (rest === 'comments') return { status: 200, body: [] };
    if (rest === 'reviews')
      return {
        status: 200,
        body: pull.reviews.map((review, i) => ({
          id: pull.number * 100 + i,
          user: { login: review.by },
          state: 'APPROVED',
          submitted_at: review.at,
          html_url: pull.html_url,
          body: review.body ?? '',
        })),
      };
    return {
      status: 200,
      body: {
        ...pull.listed,
        additions: 10,
        deletions: 2,
        changed_files: 1,
        merged_at: pull.merged,
        base: { repo: { name: pull.repo } },
      },
    };
  }

  private search(params: URLSearchParams) {
    const q = params.get('q') ?? '';
    const word = (name: string) =>
      new RegExp(`(?:^| )${name}:(\\S+)`).exec(q)?.[1];
    const within = (date: string | null, name: string) => {
      const range = word(name);
      if (!range) return true;
      if (!date) return false;
      if (range.startsWith('<')) return date.slice(0, 10) < range.slice(1);
      const [from, to = '9999'] = range.replace('>=', '').split('..');
      return date.slice(0, 10) >= from! && date.slice(0, 10) <= to;
    };
    const found = this.pulls
      .map(complete)
      .filter(
        (p) =>
          (word('author') ?? p.author) === p.author &&
          word('-author') !== p.author &&
          (!word('reviewed-by') ||
            p.reviews.some((r) => r.by === word('reviewed-by'))) &&
          within(p.created, 'created') &&
          within(p.merged, 'merged') &&
          within(p.updated, 'updated'),
      );
    const size = Number(params.get('per_page'));
    const page = Number(params.get('page'));
    return {
      total_count: found.length,
      incomplete_results: false,
      items: found.slice((page - 1) * size, page * size).map((p) => p.listed),
    };
  }
}

function complete(pull: FakePullRequest) {
  const {
    owner = 'acorn',
    repo = 'shop',
    author = 'mara',
    created = '2026-07-15T12:00:00Z',
    merged = created,
    updated = merged ?? created,
    reviews = [],
  } = pull;
  const html_url = `https://github.com/${owner}/${repo}/pull/${pull.number}`;
  return {
    ...pull,
    owner,
    repo,
    author,
    created,
    merged,
    updated,
    reviews,
    html_url,
    listed: {
      number: pull.number,
      title: pull.title,
      state: merged ? 'closed' : 'open',
      user: { login: author },
      created_at: created,
      closed_at: merged,
      updated_at: updated,
      html_url,
      repository_url: `https://api.github.com/repos/${owner}/${repo}`,
      pull_request: { merged_at: merged },
      labels: [],
      body: pull.body ?? null,
    },
  };
}
