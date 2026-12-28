import * as stylex from '@stylexjs/stylex';
import { useEffect, useState } from 'react';

import { type Credit, type Edit, ROUTINE, UNSORTED } from '../shared/types';
import { HIDDEN, OUT, type Row } from './Projects';
import { color } from './tokens.stylex';
import { Button, Input, Link, Select } from './ui';
import { count, day, kindWord, summarize } from './words';

const styles = stylex.create({
  head: {
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '16px 20px 12px',
  },
  title: { fontSize: '17px', fontWeight: 650, letterSpacing: '-0.01em' },
  dim: { color: color.mid },
  tools: {
    alignItems: 'center',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    marginTop: '4px',
  },
  form: { display: 'flex', gap: '8px' },
  say: { display: 'flex', gap: '8px', marginTop: '6px' },
  gone: { color: color.dim, textDecoration: 'line-through' },
  field: { display: 'flex', flexDirection: 'column', flexGrow: 1 },
  list: { flexGrow: 1, overflowY: 'auto', padding: '4px 20px 20px' },
  record: {
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    contentVisibility: 'auto',
    containIntrinsicSize: 'auto 78px',
    paddingBlock: '8px',
  },
  meta: { color: color.dim, fontSize: '12px' },
  text: { fontWeight: 500, overflowWrap: 'anywhere', userSelect: 'text' },
  actions: {
    alignItems: 'center',
    display: 'flex',
    gap: '12px',
    marginTop: '5px',
  },
  move: { display: 'flex', width: '96px' },
  credit: { display: 'flex', width: '116px' },
});

const NEW = 'new';
const CREDITS: [Credit | '', string][] = [
  ['delivered', 'Delivered'],
  ['reviewed', 'Reviewed'],
  ['helped', 'Helped'],
  ['background', 'Background'],
  ['', 'Not confirmed'],
];

/** Everything in one project, and the ways to put it right */
export function ProjectPane({
  row,
  rows,
  edit,
  openLink,
  said,
  type,
  unsaved,
  renaming,
  disabled,
}: {
  row: Row;
  rows: Row[];
  /** Whether it was saved */
  edit: (edit: Edit) => Promise<boolean>;
  openLink: (key: string) => void;
  /** What the person says they did here, as they have typed it */
  said: string;
  type: (text: string) => void;
  unsaved: boolean;
  /** Whether a new name has been typed and not saved */
  renaming: (on: boolean) => void;
  disabled: boolean;
}) {
  const [name, setName] = useState<string | null>(null);
  const renamed = name !== null && name.trim() !== row.name;
  useEffect(() => {
    renaming(renamed);
    return () => renaming(false);
  }, [renaming, renamed]);
  const projects = rows
    .filter((r) => r.isProject && r.id !== row.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const canMove = ![HIDDEN, UNSORTED, OUT].includes(row.id);

  return (
    <>
      <header {...stylex.props(styles.head)}>
        {name === null ? (
          <h2 {...stylex.props(styles.title)}>{row.name}</h2>
        ) : (
          <form
            {...stylex.props(styles.form)}
            onSubmit={async (e) => {
              e.preventDefault();
              if (disabled) return;
              if (await edit({ type: 'rename', id: row.id, name }))
                setName(null);
            }}
          >
            <div {...stylex.props(styles.field)}>
              <Input
                aria-label="Project name"
                autoFocus
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setName(null);
                }}
              />
            </div>
            <Button type="submit" primary disabled={disabled || !name.trim()}>
              Save
            </Button>
            <Button onClick={() => setName(null)}>Cancel</Button>
          </form>
        )}
        {row.about && <p {...stylex.props(styles.dim)}>{row.about}</p>}
        {row.id === HIDDEN && (
          <p {...stylex.props(styles.dim)}>
            A work-chronicler filter you set in Terminal leaves these out. They
            aren’t sent anywhere.
          </p>
        )}
        <p {...stylex.props(styles.dim)}>{summarize(row.records) || 'Empty'}</p>
        {row.isProject && name === null && (
          <div {...stylex.props(styles.tools)}>
            <Button disabled={disabled} onClick={() => setName(row.name)}>
              Rename
            </Button>
            {projects.length > 0 && (
              <Select
                aria-label={`Merge ${row.name} into another project`}
                value=""
                disabled={disabled}
                onChange={(e) =>
                  edit({ type: 'merge', from: row.id, into: e.target.value })
                }
              >
                <option value="" disabled>
                  Merge into…
                </option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        )}
        {row.isProject && (
          <form
            {...stylex.props(styles.say)}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!disabled)
                await edit({ type: 'say', id: row.id, text: said });
            }}
          >
            <div {...stylex.props(styles.field)}>
              <Input
                aria-label="What you did, in a sentence"
                placeholder="What you did, in a sentence (optional)"
                value={said}
                maxLength={1000}
                onChange={(e) => type(e.target.value)}
              />
            </div>
            {unsaved && (
              <Button type="submit" disabled={disabled}>
                Save
              </Button>
            )}
          </form>
        )}
      </header>
      <ul
        aria-label={count(row.records.length, 'record')}
        {...stylex.props(styles.list)}
      >
        {row.records.map((record) => (
          <li key={record.key} {...stylex.props(styles.record)}>
            <div>
              <p {...stylex.props(styles.meta)}>
                {day(record.date)} · {kindWord(record.kind)} · {record.where}
              </p>
              <p {...stylex.props(styles.text, record.out && styles.gone)}>
                {record.title || 'No title'}
              </p>
            </div>
            <div {...stylex.props(styles.actions)}>
              {row.id !== HIDDEN && row.id !== OUT && !record.out && (
                <span {...stylex.props(styles.credit)}>
                  <Select
                    small
                    aria-label={`What you did in “${record.title}”`}
                    value={record.credit ?? ''}
                    disabled={disabled}
                    onChange={(e) =>
                      edit({
                        type: 'credit',
                        key: record.key,
                        credit: (e.target.value || null) as Credit | null,
                      })
                    }
                  >
                    {CREDITS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </span>
              )}
              {row.id !== HIDDEN && row.id !== OUT && (
                <Link
                  aria-label={`${record.out ? 'Put back' : 'Leave out'} “${record.title}”`}
                  disabled={disabled}
                  onClick={() =>
                    edit({
                      type: 'leave-out',
                      keys: [record.key],
                      out: !record.out,
                    })
                  }
                >
                  {record.out ? 'Put back' : 'Leave out'}
                </Link>
              )}
              {record.hasLink && (
                <Link onClick={() => openLink(record.key)}>Open</Link>
              )}
              {canMove && (
                <span {...stylex.props(styles.move)}>
                  <Select
                    small
                    aria-label={`Move “${record.title}”`}
                    value=""
                    disabled={disabled}
                    onChange={(e) => {
                      const to = e.target.value;
                      edit(
                        to === NEW
                          ? { type: 'move-to-new', key: record.key }
                          : {
                              type: 'move',
                              key: record.key,
                              to: to === 'none' ? null : to,
                            },
                      );
                    }}
                  >
                    <option value="" disabled>
                      Move to…
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    <option value={NEW}>A new project</option>
                    {row.id !== ROUTINE && (
                      <option value={ROUTINE}>Routine upkeep</option>
                    )}
                    {row.id !== 'none' && (
                      <option value="none">No project yet</option>
                    )}
                  </Select>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
