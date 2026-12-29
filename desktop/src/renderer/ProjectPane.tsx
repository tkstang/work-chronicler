import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';

import { type Edit, ROUTINE } from '../shared/types';
import { HIDDEN, OUT, type Row, UNSORTED } from './Projects';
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
  field: { display: 'flex', flexDirection: 'column', flexGrow: 1 },
  list: { flexGrow: 1, overflowY: 'auto', padding: '4px 20px 20px' },
  record: {
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    contentVisibility: 'auto',
    containIntrinsicSize: 'auto 56px',
    alignItems: 'center',
    display: 'flex',
    gap: '12px',
    paddingBlock: '8px',
  },
  meta: { color: color.dim, fontSize: '12px' },
  text: { fontWeight: 500, overflowWrap: 'anywhere', userSelect: 'text' },
  words: { flexGrow: 1, minWidth: 0 },
  actions: {
    alignItems: 'center',
    display: 'flex',
    flexShrink: 0,
    gap: '10px',
  },
  move: { display: 'flex', width: '96px' },
});

const NEW = 'new';

/** Everything in one project, and the ways to put it right */
export function ProjectPane({
  row,
  rows,
  edit,
  openLink,
  disabled,
}: {
  row: Row;
  rows: Row[];
  /** Whether it was saved */
  edit: (edit: Edit) => Promise<boolean>;
  openLink: (key: string) => void;
  disabled: boolean;
}) {
  const [name, setName] = useState<string | null>(null);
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
      </header>
      <ul
        aria-label={count(row.records.length, 'record')}
        {...stylex.props(styles.list)}
      >
        {row.records.map((record) => (
          <li key={record.key} {...stylex.props(styles.record)}>
            <div {...stylex.props(styles.words)}>
              <p {...stylex.props(styles.meta)}>
                {day(record.date)} · {kindWord(record.kind)} · {record.where}
              </p>
              <p {...stylex.props(styles.text)}>{record.title || 'No title'}</p>
            </div>
            <div {...stylex.props(styles.actions)}>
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
