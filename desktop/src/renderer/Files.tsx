import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';

import { type Edit, type Mark, MARKS, type Snapshot } from '../shared/types';
import { color } from './tokens.stylex';
import { Button, Check, Link, Select } from './ui';
import { count, markWords } from './words';

const styles = stylex.create({
  part: { marginTop: '18px' },
  h2: { fontSize: '13px', fontWeight: 650, marginBottom: '4px' },
  dim: { color: color.mid, fontSize: '12px' },
  list: { marginBottom: '10px' },
  file: {
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    paddingBlock: '8px',
  },
  name: { fontWeight: 600, overflowWrap: 'anywhere' },
  actions: {
    alignItems: 'center',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px',
    marginTop: '5px',
  },
  tick: { alignItems: 'center', display: 'flex', gap: '6px' },
  mark: { display: 'flex', width: '130px' },
  add: { marginTop: '10px' },
});

/** What the person adds by hand. It stays apart until they tick it. */
export function Files({
  snapshot,
  edit,
  addFiles,
  showSent,
  disabled,
}: {
  snapshot: Snapshot;
  edit: (edit: Edit) => Promise<boolean>;
  addFiles: () => Promise<void>;
  /** Go to what the agent gets, word for word */
  showSent: () => void;
  disabled: boolean;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="Your files" {...stylex.props(styles.part)}>
      <h3 {...stylex.props(styles.h2)}>Your files</h3>
      <p {...stylex.props(styles.dim)}>
        Optional. Goals, a past review, a thank-you note: text, Markdown, RTF,
        Word or HTML. They’re kept apart until you tick them.
      </p>
      {snapshot.files.length > 0 && (
        <ul {...stylex.props(styles.list)}>
          {snapshot.files.map((file) => (
            <li key={file.id} {...stylex.props(styles.file)}>
              <p {...stylex.props(styles.name)}>{file.name}</p>
              <p {...stylex.props(styles.dim)}>
                {count(file.words, 'word')}
                {file.cut &&
                  '. It’s a long file, so only the start of it was kept'}
              </p>
              {!/\.(?:txt|md|markdown)$/i.test(file.name) && (
                <p {...stylex.props(styles.dim)}>
                  Only its words are read, and hidden or crossed-out ones can be
                  among them.{' '}
                  {file.inFolder ? (
                    <Link onClick={showSent}>Read what goes</Link>
                  ) : (
                    'Tick it to read what would go, under As sent.'
                  )}
                </p>
              )}
              <div {...stylex.props(styles.actions)}>
                <label {...stylex.props(styles.tick)}>
                  <Check
                    aria-label={`${file.name} in the folder`}
                    checked={file.inFolder}
                    disabled={disabled}
                    onChange={(e) =>
                      edit({
                        type: 'leave-out',
                        keys: [file.id],
                        out: !e.target.checked,
                      })
                    }
                  />
                  In the folder
                </label>
                <span {...stylex.props(styles.mark)}>
                  <Select
                    small
                    aria-label={`Whose work ${file.name} is`}
                    value={file.mark}
                    disabled={disabled}
                    onChange={(e) =>
                      edit({
                        type: 'mark',
                        id: file.id,
                        mark: e.target.value as Mark,
                      })
                    }
                  >
                    {MARKS.map((mark) => (
                      <option key={mark} value={mark}>
                        {markWords(mark, snapshot)}
                      </option>
                    ))}
                  </Select>
                </span>
                <Link
                  aria-label={`Remove ${file.name}`}
                  disabled={disabled}
                  onClick={() => edit({ type: 'remove-file', id: file.id })}
                >
                  Remove
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div {...stylex.props(styles.add)}>
        <Button
          disabled={disabled || adding}
          onClick={async () => {
            setAdding(true);
            await addFiles();
            setAdding(false);
          }}
        >
          Add files
        </Button>
      </div>
    </section>
  );
}
