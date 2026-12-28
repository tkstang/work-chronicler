import { ConfigUpdateError } from '@config/config-file';
import {
  type SlackSettingsOwner,
  updateSlackSettings,
} from '@config/slack-config';
import {
  SlackChannelIdSchema,
  SlackChannelNameSchema,
  SlackChannelSchema,
  type SlackSettings,
  SlackUserIdSchema,
} from '@wc-types/slack';
import { loadProfileConfig } from '@workspace/profile-manager';
import { getReport, loadManagerConfig } from '@workspace/report-manager';
import { getProfileConfigPath } from '@workspace/resolver';

import type { NewChannel, Slack } from '../shared/types';
import { listPeople, type Person } from './log';
import { ProblemError } from './problem';

/**
 * Whose Slack messages may come into a log, and from which channels: the
 * same settings as `slack configure` and `slack channels`. Nothing here
 * contacts Slack.
 */

interface Owner {
  person: Person;
  profile: string;
  owner: SlackSettingsOwner;
}

function find(personId: string): Owner {
  const person = listPeople().people.find((p) => p.id === personId);
  const [, kind, profile, reportId] =
    /^(own|report):([^/]+)(?:\/(.+))?$/.exec(personId) ?? [];
  if (!person || !kind || !profile)
    throw new ProblemError('That person isn’t in your settings any more');
  return {
    person,
    profile,
    owner:
      kind === 'report' && reportId
        ? { kind: 'report', reportId }
        : { kind: 'ic' },
  };
}

const settingsOf = ({ profile, owner }: Owner): SlackSettings | undefined =>
  owner.kind === 'report'
    ? getReport(loadManagerConfig(profile), owner.reportId)?.slack
    : loadProfileConfig(profile).slack;

export function readSlack(personId: string): Slack {
  const found = find(personId);
  const settings = settingsOf(found);
  return {
    name: found.person.name,
    report: found.person.report,
    workspace: settings?.workspace ?? null,
    user: settings?.user ?? null,
    channels: (settings?.channels ?? []).map(({ id, name, reason, ...c }) => ({
      id,
      name,
      reason,
      private: c.private,
    })),
  };
}

const refuse = (title: string, detail = ''): never => {
  throw new ProblemError(title, detail);
};

/** What “Copy link” gives for a channel or a message in it */
export function parseLink(text: string): { workspace: string; id: string } {
  const link = text.trim();
  const [, workspace, id] =
    /^https:\/\/([a-z0-9-]+)(?:\.enterprise)?\.slack\.com\/archives\/([A-Z0-9]+)(?:[/?#].*)?$/.exec(
      link,
    ) ??
    /^https:\/\/app\.slack\.com\/client\/([TE][A-Z0-9]+)\/([A-Z0-9]+)(?:[/?#].*)?$/.exec(
      link,
    ) ??
    [];
  if (!workspace || !id)
    return refuse(
      'That isn’t a link to a channel',
      'In Slack, right-click the channel and choose Copy, then Copy link.',
    );
  if (id.startsWith('D')) return refuse('Direct messages are never read');
  if (!SlackChannelIdSchema.safeParse(id).success)
    return refuse('That link isn’t to a channel');
  return { workspace, id };
}

/** `T0ACORN` and `acorn` can be one workspace, but nothing here can tell */
const isId = (workspace: string) => /^[TE][A-Z0-9]+$/.test(workspace);

/** The settings' own reasons are written for the command line */
function change(
  found: Owner,
  what: Parameters<typeof updateSlackSettings>[0]['change'],
): void {
  try {
    const { warnings } = updateSlackSettings({
      configPath: getProfileConfigPath(found.profile),
      owner: found.owner,
      change: what,
      workLog: found.person.workLog,
    });
    for (const warning of warnings) console.error(warning);
  } catch (error) {
    if (!(error instanceof ConfigUpdateError)) throw error;
    throw new ProblemError(
      'The channel list wasn’t changed',
      error.message,
      'failed',
      { cause: error },
    );
  }
}

/** Add a channel, and with the first one the workspace and the person */
export function addChannel(personId: string, channel: NewChannel): Slack {
  const found = find(personId);
  const settings = settingsOf(found);
  const { workspace, id } = parseLink(channel.link);
  if (settings && isId(settings.workspace) !== isId(workspace))
    refuse(
      'That link doesn’t say if it’s the same workspace',
      isId(settings.workspace)
        ? `This log takes messages from ${settings.workspace}. Open the channel in a browser and paste its address, which has that ID in it.`
        : `This log takes messages from ${settings.workspace}. In Slack, right-click the channel, then Copy and Copy link.`,
    );
  if (settings && settings.workspace !== workspace)
    refuse(
      'That channel is in another workspace',
      `This log takes messages from ${settings.workspace}, and the link is from ${workspace}.`,
    );
  const name = channel.name.trim().replace(/^#/, '');
  if (!SlackChannelNameSchema.safeParse(name).success)
    refuse('That isn’t a channel’s name', 'It has no spaces, like “checkout”.');
  const reason = channel.reason.replace(/\s+/g, ' ').trim();
  if (!reason || reason.length > 200)
    refuse(
      'Say in one line why it belongs in a review',
      'Up to 200 characters.',
    );
  if (id.startsWith('G') && !channel.private)
    refuse(
      'That channel is private',
      'Tick “It’s a private channel” to add it.',
    );
  if (found.owner.kind === 'report' && !channel.shared)
    refuse(
      'It has to be a channel you’re both in',
      `Check in Slack that ${found.person.name} is a member too, then tick it.`,
    );
  const user = settings?.user ?? channel.user.trim();
  if (!SlackUserIdSchema.safeParse(user).success)
    refuse(
      'That isn’t a member ID',
      'It starts with U or W. In Slack, open the profile, then ⋮ and Copy member ID.',
    );
  // Everything else an import would refuse, before anything is saved
  const whole = SlackChannelSchema.safeParse({
    id,
    name,
    reason,
    private: channel.private,
  });
  if (!whole.success)
    refuse(
      'That channel can’t be added',
      whole.error.issues.map((issue) => issue.message).join('. '),
    );

  if (!settings) change(found, { kind: 'configure', workspace, user });
  change(found, {
    kind: 'add-channel',
    channel: {
      id,
      name,
      reason,
      private: channel.private,
      ...(found.owner.kind === 'report' && { sharedWithManager: true }),
    },
  });
  return readSlack(personId);
}

/**
 * Add channels that the app found in the person's own messages, all of them
 * or none
 */
export function addFoundChannels(
  personId: string,
  { workspace, user }: { workspace: string; user: string },
  channels: { id: string; name: string; reason: string }[],
): void {
  const found = find(personId);
  const checked = channels.map((channel) => {
    const one = SlackChannelSchema.safeParse({
      ...channel,
      reason: channel.reason.replace(/\s+/g, ' '),
    });
    return one.success
      ? one.data
      : refuse(
          `#${channel.name} can’t be added`,
          one.error.issues.map((issue) => issue.message).join('. '),
        );
  });
  if (!settingsOf(found)) change(found, { kind: 'configure', workspace, user });
  for (const channel of checked)
    change(found, { kind: 'add-channel', channel });
}

/** Records that came from it stay in the log */
export function removeChannel(personId: string, id: string): Slack {
  change(find(personId), { kind: 'remove-channel', id });
  return readSlack(personId);
}
