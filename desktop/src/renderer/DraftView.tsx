import * as stylex from '@stylexjs/stylex';
import { Fragment, useEffect, useState } from 'react';

import {
  AGENT_LABEL,
  type Draft,
  type Problem,
  type Snapshot,
} from '../shared/types';
import { color } from './tokens.stylex';
import { Button, Select } from './ui';

const styles = stylex.create({
  tools: {
    alignItems: 'center',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    marginBottom: '12px',
  },
  dim: { color: color.mid, fontSize: '12px' },
  warn: {
    backgroundColor: color.warnWash,
    borderRadius: '8px',
    color: color.warn,
    marginBottom: '10px',
    padding: '8px 12px',
  },
  text: { fontSize: '14px', lineHeight: 1.6, userSelect: 'text' },
  h2: { fontSize: '15px', fontWeight: 650, marginTop: '18px' },
  p: { marginTop: '8px' },
  item: { marginInlineStart: '18px', marginTop: '6px' },
  mark: {
    marginInlineStart: '-14px',
    position: 'absolute',
  },
  ref: {
    backgroundColor: { default: color.wash, ':hover': color.line },
    borderRadius: '4px',
    borderWidth: 0,
    color: color.accent,
    fontSize: '11.5px',
    marginInline: '2px',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.mark}` },
    paddingInline: '5px',
  },
  refOpen: { backgroundColor: color.accent, color: color.onAccent },
  refUnknown: { backgroundColor: color.warnWash, color: color.warn },
  evidence: {
    backgroundColor: color.bar,
    borderInlineStartColor: color.mark,
    borderInlineStartStyle: 'solid',
    borderInlineStartWidth: '3px',
    borderRadius: '0 8px 8px 0',
    fontSize: '13px',
    lineHeight: 1.5,
    marginBlock: '8px',
    overflowWrap: 'anywhere',
    padding: '8px 12px',
    whiteSpace: 'pre-line',
  },
});

/** A draft, with the records behind each claim one click away */
export function DraftView({ snapshot }: { snapshot: Snapshot }) {
  const [id, setId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [copied, setCopied] = useState(false);
  const { drafts, revision } = snapshot;
  const shown = drafts.find((d) => d.id === id) ?? drafts[0];
  const shownId = shown?.id;

  useEffect(() => {
    if (!shownId) return undefined;
    let current = true;
    void window.chronicler.draft(shownId).then((reply) => {
      if (!current) return;
      setDraft(reply.ok ? reply.value : null);
      setProblem(reply.ok ? null : reply.problem);
    });
    return () => {
      current = false;
    };
  }, [shownId, revision]);

  if (!shown) return <p>There are no drafts yet.</p>;
  const when = (created: string) =>
    new Date(created).toLocaleString('en-US', {
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  return (
    <>
      <div {...stylex.props(styles.tools)}>
        <Select
          aria-label="Which draft"
          value={shown.id}
          onChange={(e) => {
            setId(e.target.value);
            setCopied(false);
          }}
        >
          {drafts.map((d, i) => (
            <option key={d.id} value={d.id}>
              Draft {drafts.length - i}, {when(d.created)}
            </option>
          ))}
        </Select>
        <Button
          onClick={async () => {
            const reply = await window.chronicler.copyDraft(shown.id);
            setCopied(reply.ok);
          }}
        >
          {copied ? 'Copied' : 'Copy without numbers'}
        </Button>
        <Button onClick={() => window.chronicler.showDraft(shown.id)}>
          Show in Finder
        </Button>
      </div>
      {problem && (
        <p role="status" {...stylex.props(styles.warn)}>
          {problem.title}. {problem.detail}
        </p>
      )}
      {draft?.id === shown.id && (
        <>
          {draft.unknown.length > 0 && (
            <p role="status" {...stylex.props(styles.warn)}>
              {draft.unknown.map((n) => `[${n}]`).join(', ')}{' '}
              {draft.unknown.length === 1 ? 'isn’t' : 'aren’t'} in the folder.
              Don’t trust what {draft.unknown.length === 1 ? 'it' : 'they'}{' '}
              should show.
            </p>
          )}
          <p {...stylex.props(styles.dim)}>
            {AGENT_LABEL[draft.agent].name} wrote this. Click a number to read
            the record behind it, and check that it shows what the sentence
            says.
            {draft.changed && ' The folder has changed since.'}
          </p>
          <article {...stylex.props(styles.text)}>
            <Text key={draft.id} draft={draft} />
          </article>
        </>
      )}
    </>
  );
}

/** Headings, paragraphs and lists. Anything else is shown as it is. */
function Text({ draft }: { draft: Draft }) {
  const [open, setOpen] = useState<string | null>(null);
  const blocks = draft.text
    .split(/\n(?=\s*(?:[-*]|#+|\d+\.) )|\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  return blocks.map((block, at) => {
    const heading = /^#+ (.*)$/s.exec(block)?.[1];
    const item = /^[-*] (.*)$/s.exec(block)?.[1];
    const words = (heading ?? item ?? block).replace(/\*\*/g, '');
    const shownRef = open?.startsWith(`${at}:`) ? open.split(':')[1]! : null;
    const content = words
      .split(/(\[\d+(?:\s*[,;–-]\s*\d+)*\])/)
      .map((part, i) =>
        i % 2 === 0 ? (
          // The parts of a finished text never move
          // oxlint-disable-next-line react/no-array-index-key
          <Fragment key={i}>{part}</Fragment>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key
          <Fragment key={i}>
            {part
              .slice(1, -1)
              .split(/\s*[,;]\s*/)
              .map((number) => {
                const known =
                  (number.split(/\s*[–-]\s*/)[0] ?? '') in draft.evidence;
                const key = `${at}:${number}`;
                return (
                  <button
                    key={number}
                    type="button"
                    aria-expanded={known ? open === key : undefined}
                    disabled={!known}
                    onClick={() => setOpen(open === key ? null : key)}
                    {...stylex.props(
                      styles.ref,
                      open === key && styles.refOpen,
                      !known && styles.refUnknown,
                    )}
                  >
                    {number}
                  </button>
                );
              })}
          </Fragment>
        ),
      );
    return (
      // oxlint-disable-next-line react/no-array-index-key
      <Fragment key={at}>
        {heading !== undefined ? (
          <h2 {...stylex.props(styles.h2)}>{content}</h2>
        ) : (
          <p {...stylex.props(styles.p, item !== undefined && styles.item)}>
            {item !== undefined && (
              <span aria-hidden {...stylex.props(styles.mark)}>
                •
              </span>
            )}
            {content}
          </p>
        )}
        {shownRef && (
          <p {...stylex.props(styles.evidence)}>
            {shownRef
              .split(/\s*[–-]\s*/)
              .map((number) => draft.evidence[number])
              .filter(Boolean)
              .join('\n')}
          </p>
        )}
      </Fragment>
    );
  });
}
