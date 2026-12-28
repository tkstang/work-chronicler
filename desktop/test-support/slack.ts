// A stand-in for the Slack connection in Codex, with invented messages in the
// exact form the real one answers in. No test reaches the real one.

export interface FakeMessage {
  /** `2026-07-15T12:00:00Z`, with what makes it unique in `n` */
  at: string;
  n?: number;
  text: string;
  channel?: string;
  user?: string;
  /** The first message of the thread this is a reply in */
  thread?: string;
  replies?: number;
  host?: string;
  /** Who it says it is by, when a search for somebody else finds it */
  by?: string;
}

/** Everything in here has to stay in here: a program is made from its text */
export function answerSearch(
  all: FakeMessage[],
  args: {
    query: string;
    after: string;
    before: string;
    cursor?: string;
    limit: number;
  },
): string {
  const user = /from:<@(\w+)>/.exec(args.query)?.[1];
  const only = /in:<#(\w+)>/.exec(args.query)?.[1];
  const idOf = (channel: string) =>
    `C0${channel.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
  const found = all
    .map((m) => ({
      ...m,
      channel: m.channel ?? 'checkout',
      ts: `${Date.parse(m.at) / 1000}.${String(m.n ?? 1).padStart(6, '0')}`,
    }))
    .filter(
      (m) =>
        (m.user ?? 'U0MARA') === user &&
        (!only || idOf(m.channel) === only) &&
        Number(m.ts) >= Number(args.after) &&
        Number(m.ts) <= Number(args.before),
    )
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  const first = Number(args.cursor?.replace('page-', '') ?? 0);
  const page = found.slice(first, first + args.limit);
  // It gives 20 pages, and says there are no more
  const more =
    first + args.limit < found.length && first + args.limit < args.limit * 20;
  const results = page.map((m, i) => {
    const id = idOf(m.channel);
    const thread = m.thread ?? m.ts;
    return [
      `### Result ${i + 1} of ${page.length}`,
      `Channel: #${m.channel} (ID: ${id})`,
      `From: Mara Linden <mara@example.com> (ID: ${m.by ?? user}) `,
      `Time: ${m.at}`,
      `Message_ts: ${m.ts}`,
      ...(m.replies ? [`Reply count: ${m.replies}`] : []),
      `Permalink: [link](https://${m.host ?? 'acorn'}.enterprise.slack.com/archives/${id}/p${m.ts.replace('.', '')}?thread_ts=${thread}&cid=${id})`,
      'Text: ',
      ...m.text.split('\n').map((line) => `> ${line}`),
      '',
      '---',
      '',
      '',
    ].join('\n');
  });
  return JSON.stringify({
    results: `# Search Results for: ${args.query}\n\n${
      page.length > 0
        ? `## Messages (${page.length} results)\n${results.join('')}`
        : 'No results found.\n'
    }`,
    pagination_info: more
      ? `For the next page of results use cursor \`page-${first + args.limit}\`\n`
      : 'End of results - No more pages available.\n',
  });
}

/** What `codex app-server` does, as far as the app asks it */
export const slackProgram = (messages: FakeMessage[]): string => `
const answerSearch = ${answerSearch.toString()};
const all = ${JSON.stringify(messages)};
let rest = '';
process.stdin.on('data', (part) => {
  rest += part;
  const lines = rest.split('\\n');
  rest = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const say = (result, after = 0) => setTimeout(() => console.log(JSON.stringify({ id, result })), after);
    if (method === 'initialize') say({});
    else if (method === 'app/installed') say({ apps: [{ id: 'app-1', runtimeName: 'Slack', enabled: true, callable: true }] });
    else if (method === 'thread/start') {
      const { tools, ...app } = params.config.apps['app-1'];
      if (app.default_tools_enabled !== false || Object.keys(tools).join() !== 'slack_read_user_profile,slack_search_public') process.exit(9);
      say({ thread: { id: 't1' } });
    }
    else if (params.tool === 'slack.slack_read_user_profile') say({ content: [{ text: 'User ID: U0MARA\\nUsername: mara' }] });
    else if (params.tool === 'slack.slack_search_public') say({ content: [{ text: answerSearch(all, params.arguments) }] }, 150);
    else process.exit(9);
  }
});
`;
