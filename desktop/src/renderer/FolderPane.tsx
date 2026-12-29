import * as stylex from '@stylexjs/stylex';
import { type ReactNode, useEffect, useState } from 'react';

import {
  type Edit,
  type FolderFile,
  type Found,
  type Snapshot,
  UNSORTED,
  type ViewRecord,
} from '../shared/types';
import { DraftView } from './DraftView';
import { Files } from './Files';
import type { Row } from './Projects';
import { color } from './tokens.stylex';
import { Button, Input, Link, TextArea } from './ui';
import {
  count,
  countBoth,
  day,
  kindWord,
  markWords,
  SOURCES,
  summarize,
} from './words';

export type FolderView =
  | 'folder'
  | 'sent'
  | 'out'
  | 'gaps'
  | 'find'
  | 'new'
  | 'draft';

const styles = stylex.create({
  nav: {
    backgroundColor: color.bar,
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'flex',
    flexShrink: 0,
    gap: '2px',
    padding: '8px 12px',
  },
  tab: {
    backgroundColor: { default: 'transparent', ':hover': color.line },
    borderRadius: '6px',
    borderWidth: 0,
    color: color.mid,
    outline: { default: 'none', ':focus-visible': `2px solid ${color.mark}` },
    padding: '4px 9px',
    whiteSpace: 'nowrap',
  },
  tabOn: { backgroundColor: color.wash, color: color.accent, fontWeight: 600 },
  body: { flexGrow: 1, overflowY: 'auto', padding: '16px 20px 24px' },
  h1: { fontSize: '17px', fontWeight: 650, letterSpacing: '-0.01em' },
  h2: { fontSize: '13px', fontWeight: 650, marginBottom: '4px' },
  part: { marginTop: '18px' },
  dim: { color: color.mid, fontSize: '12px' },
  row: {
    alignItems: 'center',
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    display: 'flex',
    gap: '12px',
    paddingBlock: '7px',
  },
  grow: { flexGrow: 1, minWidth: 0, overflowWrap: 'anywhere' },
  strong: { fontWeight: 600 },
  file: {
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: '11px',
    marginTop: '8px',
    overflowWrap: 'anywhere',
    userSelect: 'text',
    whiteSpace: 'pre-wrap',
  },
  search: { display: 'flex', flexDirection: 'column', marginBlock: '10px' },
});

const Item = ({
  title,
  note,
  action,
}: {
  title: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
}) => (
  <li {...stylex.props(styles.row)}>
    <div {...stylex.props(styles.grow)}>
      <p {...stylex.props(styles.strong)}>{title}</p>
      {note && <p {...stylex.props(styles.dim)}>{note}</p>}
    </div>
    {action}
  </li>
);

const about = (record: ViewRecord) =>
  `${day(record.date)}, ${kindWord(record.kind)}, ${record.where}`;

export function FolderNav({
  view,
  show,
  snapshot,
}: {
  view: FolderView | null;
  show: (view: FolderView) => void;
  snapshot: Snapshot;
}) {
  const inside = [...snapshot.records, ...snapshot.files].filter(
    (r) => r.inFolder,
  ).length;
  const out = snapshot.records.filter(
    (r) => !r.inFolder && r.status !== 'hidden',
  ).length;
  const n = (value: number) => value.toLocaleString('en-US');
  const tabs: [FolderView, string][] = [
    ['folder', `Folder ${n(inside)}`],
    ['out', `Left out ${n(out)}`],
    ['gaps', `Gaps ${n(snapshot.gaps.length)}`],
    ['find', 'Find'],
    ['sent', 'As sent'],
    ...(snapshot.drafts.length > 0
      ? [
          ['draft', `Drafts ${n(snapshot.drafts.length)}`] as [
            FolderView,
            string,
          ],
        ]
      : []),
  ];
  return (
    <nav aria-label="Folder" {...stylex.props(styles.nav)}>
      {tabs.map(([name, label]) => (
        <button
          key={name}
          type="button"
          aria-current={view === name}
          onClick={() => show(name)}
          {...stylex.props(styles.tab, view === name && styles.tabOn)}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

interface PaneProps {
  snapshot: Snapshot;
  rows: Row[];
  edit: (edit: Edit) => Promise<boolean>;
  addFiles: () => Promise<void>;
  show: (view: FolderView) => void;
  choose: (id: string) => void;
  /** The questions as they have been typed */
  questions: string;
  typeQuestions: (text: string) => void;
  disabled: boolean;
}

export function FolderPane({
  view,
  ...props
}: PaneProps & { view: FolderView }) {
  return (
    <div {...stylex.props(styles.body)}>
      {view === 'folder' && <Overview {...props} />}
      {view === 'sent' && <AsSent {...props} />}
      {view === 'out' && <LeftOut {...props} />}
      {view === 'gaps' && <Gaps {...props} />}
      {view === 'find' && <Find {...props} />}
      {view === 'new' && <New {...props} />}
      {view === 'draft' && (
        <DraftView
          // A new draft is shown when it arrives
          key={props.snapshot.drafts[0]?.id}
          snapshot={props.snapshot}
        />
      )}
    </div>
  );
}

function Overview({
  snapshot,
  rows,
  edit,
  addFiles,
  show,
  choose,
  questions,
  typeQuestions,
  disabled,
}: PaneProps) {
  const unsaved = questions.trim() !== snapshot.questions;
  const inside = snapshot.records.filter((r) => r.inFolder);
  const unnamed = rows.filter((r) => snapshot.unnamed.includes(r.id));
  const loose = rows.find((r) => r.id === 'none');
  const files = snapshot.files.filter((f) => f.inFolder);
  const naming = new Set(snapshot.mentions.map((m) => m.key));
  const filesNaming = files.filter((f) => naming.has(f.id)).length;
  const look = [
    snapshot.tooLong && (
      <Item
        key="long"
        title="This is too long for one request"
        note="Leave out some projects or files, or save the folder for an agent that can open files."
      />
    ),
    snapshot.fresh.length > 0 && (
      <Item
        key="new"
        title={`${count(snapshot.fresh.length, 'record')} ${snapshot.fresh.length === 1 ? 'is' : 'are'} new or changed since you last looked`}
        note="Go through them before a draft is written."
        action={<Link onClick={() => show('new')}>Look</Link>}
      />
    ),
    ...unnamed.map((row) => (
      <Item
        key={row.id}
        title={`Is “${row.name}” all right as a name?`}
        note="The agent named it when something that’s out now was still in. Until you say so, the folder calls it by a number."
        action={
          <>
            <Link onClick={() => choose(row.id)}>Rename</Link>
            <Button
              aria-label={`Keep the name “${row.name}”`}
              disabled={disabled}
              onClick={() =>
                edit({ type: 'rename', id: row.id, name: row.name })
              }
            >
              Keep it
            </Button>
          </>
        }
      />
    )),
    naming.size > 0 && (
      <Item
        key="mentions"
        title={`${countBoth(naming.size - filesNaming, filesNaming)} ${naming.size === 1 ? 'names' : 'name'} something you left out`}
        note="Other wording can’t be found this way."
        action={<Link onClick={() => show('out')}>Look</Link>}
      />
    ),
    snapshot.gaps.length > 0 && (
      <Item
        key="gaps"
        title={count(snapshot.gaps.length, 'gap')}
        note={`${snapshot.gaps.join('. ')}.`}
        action={<Link onClick={() => show('gaps')}>Look</Link>}
      />
    ),
    loose && loose.records.length > 0 && (
      <Item
        key="loose"
        title={`${count(loose.records.length, 'record')} in no project`}
        action={<Link onClick={() => choose(loose.id)}>Look</Link>}
      />
    ),
  ].filter(Boolean);
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>The folder your agent gets</h2>
      <p {...stylex.props(styles.dim)}>
        {inside.length + files.length === 0
          ? 'It’s empty. Tick a project on the left.'
          : `${[summarize(inside), files.length > 0 && count(files.length, 'file')].filter(Boolean).join(', ')}. Click a project to go through it.`}
      </p>
      {look.length > 0 && (
        <section {...stylex.props(styles.part)}>
          <h3 {...stylex.props(styles.h2)}>Worth a look first</h3>
          <ul>{look}</ul>
        </section>
      )}
      <form
        {...stylex.props(styles.part)}
        onSubmit={(e) => {
          e.preventDefault();
          void edit({ type: 'ask', text: questions });
        }}
      >
        <h3 {...stylex.props(styles.h2)}>Questions to answer</h3>
        <p {...stylex.props(styles.dim)}>
          Optional. Paste the ones from your review form. Without them, the
          draft follows the work.
        </p>
        <div {...stylex.props(styles.search)}>
          <TextArea
            aria-label="Questions to answer"
            value={questions}
            maxLength={10_000}
            onChange={(e) => typeQuestions(e.target.value)}
          />
        </div>
        {unsaved && (
          <Button type="submit" disabled={disabled}>
            Save questions
          </Button>
        )}
      </form>
      <Files
        snapshot={snapshot}
        edit={edit}
        addFiles={addFiles}
        showSent={() => show('sent')}
        disabled={disabled}
      />
    </>
  );
}

function New({ snapshot, edit, show, disabled }: PaneProps) {
  const fresh = new Set(snapshot.fresh);
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>New or changed since you last looked</h2>
      {fresh.size === 0 ? (
        <p {...stylex.props(styles.dim)}>Nothing.</p>
      ) : (
        <>
          <p {...stylex.props(styles.dim)}>
            Leave out what shouldn’t go, then say you’ve looked.
          </p>
          <div {...stylex.props(styles.part)}>
            <Button
              primary
              disabled={disabled}
              onClick={async () => {
                if (await edit({ type: 'seen' })) show('folder');
              }}
            >
              I’ve looked
            </Button>
          </div>
        </>
      )}
      <ul>
        {snapshot.records
          .filter((r) => fresh.has(r.key))
          .map((record) => (
            <Item
              key={record.key}
              title={record.title}
              note={about(record)}
              action={
                <Button
                  aria-label={`Leave out “${record.title}”`}
                  disabled={disabled}
                  onClick={() =>
                    edit({ type: 'leave-out', keys: [record.key], out: true })
                  }
                >
                  Leave out
                </Button>
              }
            />
          ))}
      </ul>
    </>
  );
}

function AsSent({ snapshot }: PaneProps) {
  const [files, setFiles] = useState<FolderFile[] | null>(null);
  useEffect(() => {
    let current = true;
    void window.chronicler.folder().then((reply) => {
      if (current && reply.ok) setFiles(reply.value);
    });
    return () => {
      current = false;
    };
  }, [snapshot.revision, snapshot.proposal]);
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>Exactly what’s in the folder</h2>
      <p {...stylex.props(styles.dim)}>
        Long texts are cut short, more so when there are many. Nothing else goes
        along.
      </p>
      {files?.map((file, i) => (
        <details key={file.path} open={i === 0} {...stylex.props(styles.part)}>
          <summary>{file.path}</summary>
          <p {...stylex.props(styles.file)}>{file.text}</p>
        </details>
      ))}
    </>
  );
}

function LeftOut({ snapshot, rows, edit, disabled }: PaneProps) {
  const records = new Map(snapshot.records.map((r) => [r.key, r]));
  const out = snapshot.records.filter((r) => r.out && r.status !== 'hidden');
  const wholeRows = rows.filter(
    (r) => snapshot.rowsOut.includes(r.id) && r.records.length > 0,
  );
  const places = snapshot.off.map((place) => {
    const inPlace = snapshot.records.filter(
      (r) => r.source === place || r.place === place,
    );
    return {
      place,
      name:
        SOURCES[place as keyof typeof SOURCES] ??
        inPlace.at(-1)?.where ??
        place,
      records: inPlace,
    };
  });
  const back = (label: string, change: Edit) => (
    <Button
      aria-label={`Put back ${label}`}
      disabled={disabled}
      onClick={() => edit(change)}
    >
      Put back
    </Button>
  );
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>Left out</h2>
      <p {...stylex.props(styles.dim)}>
        None of this is in the folder or in any later request. What was sent for
        sorting before you left it out can’t be taken back.
      </p>
      {snapshot.mentions.length > 0 && (
        <section {...stylex.props(styles.part)}>
          <h3 {...stylex.props(styles.h2)}>Still named in the folder</h3>
          <ul>
            {snapshot.mentions.map(({ key, of }) => (
              <Item
                key={`${key} ${of}`}
                title={
                  records.get(key)?.title ??
                  snapshot.files.find((f) => f.id === key)?.name
                }
                note={`Names “${of}”`}
                action={
                  <Button
                    disabled={disabled}
                    onClick={() =>
                      edit({ type: 'leave-out', keys: [key], out: true })
                    }
                  >
                    Leave out too
                  </Button>
                }
              />
            ))}
          </ul>
        </section>
      )}
      {wholeRows.length + places.length > 0 && (
        <section {...stylex.props(styles.part)}>
          <h3 {...stylex.props(styles.h2)}>As a whole</h3>
          <ul>
            {wholeRows.map((row) => (
              <Item
                key={row.id}
                title={row.name}
                note={summarize(row.records)}
                action={back(row.name, { type: 'row', id: row.id, on: true })}
              />
            ))}
            {places.map((p) => (
              <Item
                key={p.place}
                title={p.name}
                note={summarize(p.records) || 'Nothing in this quarter'}
                action={back(p.name, {
                  type: 'tick',
                  place: p.place,
                  on: true,
                })}
              />
            ))}
          </ul>
        </section>
      )}
      {out.length > 0 && (
        <section {...stylex.props(styles.part)}>
          <h3 {...stylex.props(styles.h2)}>One by one</h3>
          <ul>
            {out.map((record) => (
              <Item
                key={record.key}
                title={record.title}
                note={about(record)}
                action={back(`“${record.title}”`, {
                  type: 'leave-out',
                  keys: [record.key],
                  out: false,
                })}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Gaps({ snapshot }: PaneProps) {
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>Gaps</h2>
      <p {...stylex.props(styles.dim)}>
        {snapshot.gaps.length > 0
          ? 'The agent is told about these, so that the draft says what it couldn’t see. For GitHub and Jira, the log doesn’t say when they were last read.'
          : 'None that the app can see.'}
      </p>
      <ul>
        {snapshot.gaps.map((gap) => (
          <Item key={gap} title={gap} />
        ))}
      </ul>
    </>
  );
}

/** More than this and nobody goes through them */
const MAX_SHOWN = 200;

function Find({ snapshot, rows, edit, show, choose, disabled }: PaneProps) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    let current = true;
    void window.chronicler.find(words).then((reply) => {
      if (current) setFound(reply.ok ? reply.value : []);
    });
    return () => {
      current = false;
    };
  }, [words, snapshot.revision]);
  const records = new Map(snapshot.records.map((r) => [r.key, r]));
  const rowOf = new Map(
    rows.flatMap((row) => row.records.map((r) => [r.key, row] as const)),
  );
  const files = new Map(snapshot.files.map((f) => [f.id, f]));
  // Only files that are in the folder are found
  const inside = found.filter(
    (f) => files.has(f.key) || records.get(f.key)?.inFolder,
  );
  const filesFound = found.filter((f) => files.has(f.key)).length;
  const typed = words.trim().length > 1;
  return (
    <>
      <h2 {...stylex.props(styles.h1)}>Find</h2>
      <div {...stylex.props(styles.search)}>
        <Input
          type="search"
          autoFocus
          aria-label="Words to find"
          placeholder="A name, a customer, a word…"
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
      </div>
      {typed && (
        <div {...stylex.props(styles.row)}>
          <p {...stylex.props(styles.grow)}>
            {countBoth(found.length - filesFound, filesFound)}, {inside.length}{' '}
            in the folder
          </p>
          {inside.length > 0 && (
            <Button
              disabled={disabled}
              onClick={() =>
                edit({
                  type: 'leave-out',
                  keys: inside.map((f) => f.key),
                  out: true,
                })
              }
            >
              {inside.length === 1
                ? 'Leave it out'
                : `Leave out all ${inside.length}`}
            </Button>
          )}
        </div>
      )}
      <ul aria-label="Found">
        {found.slice(0, MAX_SHOWN).map(({ key, text }) => {
          const file = files.get(key);
          if (file)
            return (
              <Item
                key={key}
                title={text}
                note={`In your file ${file.name}, ${markWords(file.mark, snapshot).replace('Background', 'background')}`}
                action={<Link onClick={() => show('folder')}>Look</Link>}
              />
            );
          const record = records.get(key);
          const row = rowOf.get(key);
          if (!record || !row) return null;
          return (
            <Item
              key={key}
              title={text}
              note={`${about(record)}, ${record.inFolder ? `in ${row.name}` : 'left out'}`}
              action={
                row.id !== UNSORTED && (
                  <Link onClick={() => choose(row.id)}>Look</Link>
                )
              }
            />
          );
        })}
      </ul>
      {found.length > MAX_SHOWN && (
        <p {...stylex.props(styles.dim)}>
          These are the first {MAX_SHOWN}. Type more words to narrow it down.
        </p>
      )}
    </>
  );
}
