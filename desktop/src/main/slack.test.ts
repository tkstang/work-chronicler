import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addMessage,
  makeWorkspace,
  type Workspace,
} from '../../test-support/workspace';
import type { NewChannel } from '../shared/types';
import { addChannel, parseLink, readSlack, removeChannel } from './slack';

const ME = 'own:mine';
const JOSS = 'report:team/joss-pell';
const CHECKOUT: NewChannel = {
  link: 'https://acorn.slack.com/archives/C0CHECKOUT',
  name: '#checkout',
  reason: 'Design reviews for the new checkout',
  private: false,
  user: 'U0MARA',
  shared: false,
};
let ws: Workspace;

beforeEach(() => {
  ws = makeWorkspace();
  vi.stubEnv('WORK_CHRONICLER_HOME', ws.root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  ws.remove();
});
const settings = (profile: string) =>
  readFileSync(join(ws.root, 'profiles', profile, 'config.yaml'), 'utf-8');

describe('the channel list', () => {
  it('starts with the first channel, and takes one away', () => {
    expect(readSlack(ME)).toMatchObject({ workspace: null, channels: [] });
    expect(addChannel(ME, CHECKOUT)).toEqual({
      name: 'mara',
      report: false,
      workspace: 'acorn',
      user: 'U0MARA',
      channels: [
        {
          id: 'C0CHECKOUT',
          name: 'checkout',
          reason: 'Design reviews for the new checkout',
          private: false,
        },
      ],
    });
    // The person is asked for once
    addChannel(ME, {
      ...CHECKOUT,
      link: 'https://acorn.slack.com/archives/C0REFUNDS/p1700000000',
      name: 'refunds',
      user: '',
    });
    expect(removeChannel(ME, 'C0CHECKOUT').channels.map((c) => c.id)).toEqual([
      'C0REFUNDS',
    ]);
  });

  it('refuses what an import would refuse, and changes nothing', () => {
    const before = settings('mine');
    for (const wrong of [
      { link: 'https://acorn.slack.com/archives/D0JOSS' },
      { link: 'https://example.com/archives/C0CHECKOUT' },
      { link: 'https://acorn.slack.com/archives/G0SECRET' },
      { name: 'mpdm-mara--joss-1' },
      { name: 'two words' },
      { reason: ' ' },
      { user: 'mara' },
    ])
      expect(
        () => addChannel(ME, { ...CHECKOUT, ...wrong }),
        JSON.stringify(wrong),
      ).toThrow();
    expect(settings('mine')).toBe(before);
  });

  it('keeps to one workspace', () => {
    addChannel(ME, CHECKOUT);
    expect(() =>
      addChannel(ME, {
        ...CHECKOUT,
        link: 'https://birch.slack.com/archives/C0OTHER',
      }),
    ).toThrow('That channel is in another workspace');
    // An ID can't be compared with an address
    expect(() =>
      addChannel(ME, {
        ...CHECKOUT,
        link: 'https://app.slack.com/client/T0BIRCH/C0OTHER',
      }),
    ).toThrow('doesn’t say if it’s the same workspace');
    expect(readSlack(ME).channels).toHaveLength(1);
  });

  it('doesn’t mix two people’s messages in one log', () => {
    addMessage(ws.mine, 1, 'Shipped it');
    expect(() => addChannel(ME, { ...CHECKOUT, user: 'U0JOSS' })).toThrow();
    expect(readSlack(ME).user).toBeNull();
  });

  it('keeps a report’s channels under the report, and only shared ones', () => {
    const theirs = { ...CHECKOUT, user: 'U0JOSS' };
    expect(() => addChannel(JOSS, theirs)).toThrow('you’re both in');
    expect(addChannel(JOSS, { ...theirs, shared: true })).toMatchObject({
      name: 'Joss Pell',
      user: 'U0JOSS',
      channels: [{ id: 'C0CHECKOUT' }],
    });
    expect(readSlack(ME).channels).toEqual([]);
    expect(settings('team')).toContain('sharedWithManager');
  });
});

it('reads the links Slack gives', () => {
  expect(parseLink(' https://acorn.slack.com/archives/C0A/p1?x=1 ')).toEqual({
    workspace: 'acorn',
    id: 'C0A',
  });
  expect(parseLink('https://acorn.enterprise.slack.com/archives/C0AB')).toEqual(
    { workspace: 'acorn', id: 'C0AB' },
  );
  expect(parseLink('https://app.slack.com/client/T0ACORN/C0AB')).toEqual({
    workspace: 'T0ACORN',
    id: 'C0AB',
  });
});
