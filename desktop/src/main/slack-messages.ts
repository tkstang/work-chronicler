import type { ImportSubject, MessageRecord } from '@wc-types/imported-record';
import type { SlackSettings } from '@wc-types/slack';

/**
 * Slack's search results as records: the rules of the import skill
 * (`work-chronicler-import-slack`) as code.
 */

/** One message as the search shows it */
export interface FoundMessage {
  channel: { id: string; name: string };
  author: string;
  /** Slack's time of it, which is also its ID within the channel */
  ts: string;
  link: string;
  replies: number;
  /** What was written, in Slack's markup */
  text: string;
}

export interface FoundPage {
  messages: FoundMessage[];
  /** Results that don't look the way they always did */
  unreadable: number;
  next: string | null;
}

/**
 * Read one page of results. Every line of a message has a mark before it, so
 * nothing anyone writes can pass for the start of a result.
 *
 * @throws When the page isn't what it always was: going on would leave out
 *   messages without a word
 */
export function parsePage(answer: string): FoundPage {
  const page = JSON.parse(answer) as {
    results: string;
    pagination_info: string;
  };
  const next = /\buse cursor `([^`]+)`/.exec(page.pagination_info)?.[1] ?? null;
  const blocks = page.results
    .split(/^### Result \d+ of \d+[^\S\n]*$/m)
    .slice(1);
  if (
    (!next && !/no more pages/i.test(page.pagination_info)) ||
    (blocks.length === 0 && !/^No results found/m.test(page.results))
  )
    throw new Error('Slack’s answer has changed, so it can’t be read safely');
  const messages = blocks.flatMap((block) => {
    const [head = '', ...rest] = block.split(/^Text:/m);
    const line = (name: string) =>
      new RegExp(`^${name}: (.*)$`, 'm').exec(head)?.[1]?.trim() ?? '';
    const channel = /^#?(\S*) \(ID: ([A-Z0-9]+)\)$/.exec(line('Channel'));
    const author = /\(ID: ([UW][A-Z0-9]+)\)$/.exec(line('From'))?.[1];
    const ts = /^\d+\.\d+$/.exec(line('Message_ts'))?.[0];
    const link = /\((https:\/\/[^)\s]+)\)/.exec(line('Permalink'))?.[1];
    if (!channel || !author || !ts || !link || rest.length === 0) return [];
    return [
      {
        channel: { id: channel[2]!, name: channel[1]! },
        author,
        ts,
        link,
        replies: Number(/^\d+/.exec(line('Reply count'))?.[0] ?? 0),
        text: rest
          .join('Text:')
          .split('\n')
          .filter((part) => part.startsWith('>'))
          .map((part) => part.replace(/^> ?/, ''))
          .join('\n'),
      },
    ];
  });
  return { messages, unreadable: blocks.length - messages.length, next };
}

/** Slack's markup as what the person typed, without anybody's name */
export function plainText(text: string): string {
  let plain = text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .split('\n')
    // Quoted from somebody else
    .filter((line) => !line.startsWith('> '))
    .join('\n');
  for (let before = ''; before !== plain;) {
    before = plain;
    plain = plain
      .replace(/<@[UW][A-Z0-9]*(?:\|[^>]*)?>/g, '@someone')
      .replace(/<#[A-Z0-9]+(?:\|[^>]*)?>/g, '#channel')
      .replace(
        /<!(here|channel|everyone)(?:\|[^>]*)?>/gi,
        (_all, who: string) => `@${who.toLowerCase()}`,
      )
      .replace(/<!subteam\^[^>]*>/gi, '@group')
      .replace(/<!date\^[^>|]*(?:\|([^>]*))?>/gi, (_all, day?: string) =>
        day ? day : '(date)',
      )
      .replace(/<mailto:[^>]*>/gi, '(email)')
      .replace(/<(?:tel|sms):[^>]*>/gi, '(phone)')
      .replace(/<((?:https?|ftp|slack):[^\s|>]*)(?:\|[^>]*)?>/gi, '$1')
      // Links to somebody's profile have their ID in them
      .replace(
        /https:\/\/[\w.-]*\bslack\.com\/(?:team|\S*\buser_profile)\/[UW][A-Z0-9]+(?:[/?#]\S*)?|slack:\/\/user\?\S*/g,
        '@someone',
      );
  }
  return plain.trim();
}

/** What keys and passwords look like. A message with one is held back whole. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/,
  /\bxox[a-z]-[A-Za-z0-9-]{8,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\bATATT[A-Za-z0-9_=-]{16,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}/,
  /\bauthorization:\s*\S+/i,
  /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  // `password: x`, `DB_PASSWORD=x`, `"apiKey": "x"`
  /(?:password|passwd|passcode|pwd|secret|token|api[ _-]?key)["'`]?\s*[:=]\s*\S+/i,
  // “The password for staging is hunter2”: only what isn't an ordinary word
  /\b(?:password|passcode|pwd|secret|token|api key)\b[^.!?\n]{0,40}\bis\b:?\s*["'`]?(?=\S*[\d!@#$%^&*_])[^\s"'`]{5,}/i,
  // The same with a plain word or a few digits, unless it's how things stand
  /\b(?:password|passcode|passwd|pwd)\b(?:\s+(?:for|to|of|on)\s[^.!?\n]{1,40}?)?\s+is:?\s+["'`]?(?!(?:not|now|still|also|in|on|at|the|a|an|too|already|being|required|needed|optional|wrong|right|correct|incorrect|invalid|valid|expired|missing|empty|weak|strong|secure|safe|fine|ok|okay|good|fixed|broken|gone|set|reset|changed|updated|rotated|stored|saved|sent|shared|hidden|visible|encrypted|hashed|working|failing)\b)[^\s"'`]+["'`]?\s*(?:[.!?,;)]|$|(?:until|till|for (?:today|now|this|the next))\b)/im,
  // Four digits in a row are a code, whatever comes after them
  /\b(?:password|passcode|passwd|pwd)\b[^.!?\n]{0,40}\bis:?\s+["'`]?[^\s"'`]*\d{4}/i,
  /:\/\/[^\s/:@]+:[^\s/@]+@/,
  /\bshare\.1password\.com\/|\bsend\.bitwarden\.com\/|\bonetimesecret\.com\//i,
];
export const hasSecret = (text: string): boolean =>
  SECRETS.some((secret) => secret.test(text));

export type Skipped = 'elsewhere' | 'empty' | 'secret';

/** The record of a message, or why there is none */
export function toRecord(
  found: FoundMessage,
  settings: SlackSettings,
  subject: ImportSubject,
  now: Date,
): { record: MessageRecord; body: string } | Skipped {
  const { ts, author, replies } = found;
  const channel = settings.channels.find((c) => c.id === found.channel.id);
  if (!channel || channel.private || author !== settings.user)
    return 'elsewhere';
  const body = plainText(found.text);
  if (!body) return 'empty';
  // In what Slack sent as well: rewriting must not hide one
  if (hasSecret(body) || hasSecret(found.text)) return 'secret';

  const { origin, searchParams } = new URL(found.link);
  const at = (time: string) =>
    `${origin}/archives/${channel.id}/p${time.replace('.', '')}`;
  const parent = searchParams.get('thread_ts');
  const thread =
    parent && parent !== ts
      ? { parentId: parent, parentUrl: at(parent) }
      : null;
  return {
    body,
    record: {
      schemaVersion: 1,
      type: 'message',
      source: 'slack',
      sourceAccount: settings.workspace,
      sourceId: `${channel.id}/${ts}`,
      url: thread
        ? `${at(ts)}?thread_ts=${thread.parentId}&cid=${channel.id}`
        : at(ts),
      occurredAt: new Date(Math.floor(Number(ts)) * 1000)
        .toISOString()
        .replace('.000Z', 'Z'),
      updatedAt: null,
      capturedAt: now.toISOString(),
      subject,
      attribution: { status: 'verified', authorId: settings.user },
      mentions: {
        tickets: [
          ...new Set(body.match(/\b[A-Z][A-Z0-9_]*-[1-9]\d*\b/g) ?? []),
        ].slice(0, 500),
        pullRequests: [
          ...new Set(
            body.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g) ??
              [],
          ),
        ].slice(0, 500),
      },
      message: {
        container: { id: channel.id, name: channel.name },
        thread,
        replyCount: thread ? 0 : replies,
        replyParticipantCount: 0,
      },
    },
  };
}
