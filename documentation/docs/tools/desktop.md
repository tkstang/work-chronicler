---
title: Mac app
description: "A Mac app that reads GitHub, Jira, Slack and Google Docs into a log, has your own Codex or Claude Code sort a quarter into projects, and drafts your review."
---

# Mac app

An early Mac app for a work log without a terminal. It reads GitHub, Jira,
Slack and Google Docs into a log, or opens the one the command line has made. It sorts a quarter into projects
and lets you put the result right. Then it puts the work you choose in a folder, and
has your agent write a self-review or a report's review from it. There is no
download yet: you build it from source.

## Build and open it

You need Node.js, pnpm and a Mac.

```bash
git clone https://github.com/tkstang/work-chronicler.git
cd work-chronicler
pnpm install
cd desktop
pnpm install
pnpm package
open "dist/mac-arm64/Work Chronicler.app"
```

On an Intel Mac the app is in `dist/mac`.

## Get your work from GitHub

Without a log, the app starts here. With one, choose **Get more work**.

1. Pick the quarter.
2. Choose **Get a token**. GitHub opens with a new token that can only read pull
   requests. Under **Resource owner**, choose where your work is, then **All
   repositories**. Paste the token in the app and choose **Connect**.
3. The app shows where you worked in that quarter. Untick what doesn't belong in your
   log, then choose **Start reading**.

A read-only token covers one organization, and some organizations have to approve it
first. If you work in several, use a classic token with `repo` instead. An
organization with single sign-on also has to allow a classic token, on the token's
page on GitHub.

- **What it reads:** pull requests you created or merged in the quarter, and the
  reviews you gave in it, in the places you ticked.
- **Stop** keeps what was read. Reading again goes on from there, and updates what has
  changed on GitHub.
- **What it couldn't read** is listed as a gap, in the app and in the folder.
- **A place you left out:** choose **Look for work in other places**.
- **A renamed repository** keeps the name it has in your log, so what you left out of it
  stays out.

It is the same log and the same settings as the command line's, so `fetch` and the
other commands work with it.
For someone who reports to you, the app reads their changes with your token, from where
your manager profile says. It doesn't read their reviews, and lists that as a gap. If your log has a saved
[filter](link-analyze-filter.md), new records stay hidden until you run `filter` again.

**Settings** has the tokens, your Slack channels, the agent and where your logs are.

## Add your tickets from Jira

Jira's tickets go into a log that is there, so start with GitHub. Then choose **Get more
work**.

1. Under **Jira**, type the address, such as `acorn.atlassian.net`, or paste a link to any
   page there. Add the email address you sign in with.
2. Choose **Get a Jira token**. On Atlassian's page choose **Create API token**, not the one
   with scopes: that kind doesn't work with your Jira's own address. Paste the token and
   choose **Connect**.
3. The app shows the projects you have tickets in for that quarter. Untick what doesn't
   belong in your log, then choose **Read what's new**.

- **What it reads:** tickets assigned to you that were resolved in the quarter, and open
  ones that were created in it. `fetch` only finds tickets by the day they were created, so
  the app can find more.
- **Quarters** start and end in UTC, whatever the time zone of your Jira profile is.
- **A ticket that changed** is updated when you read its quarter again. One that was resolved
  later moves to that later quarter.
- **A ticket that was moved to another project** keeps the key it has in your log, so what
  you left out stays out. The app asks Jira which ticket an old key belongs to. `fetch`
  doesn't, and stores a moved ticket again under its new key.
- **A project that can't be read** doesn't stop the others. The app says which one it was,
  and lists a gap.
- **When Jira asks to wait,** the app does so for up to a minute and a half. If it takes
  longer, it stops and says when to try again.

Projects from your settings are always read, also with several Jira sites. If the
settings file has a token for a site, that one is used, as in the command line, and you
change it there. To add a second site,
choose **Use another Jira token** and type its address. A second account needs its token in
the [settings file](configuration.md).

If your Jira gets a new address, change the address in the settings file and keep its name
there. The app then still knows your tickets. Connecting the new address in the app adds a
second Jira, and its tickets come in as new ones, also those you left out.

For someone who reports to you, the app reads the tickets assigned to them, from the Jira and
the projects in your manager profile, with your token.

## Get your messages from Slack

The app reads Slack through Codex, on the account Codex is signed in to. For that, Codex has
to be on this Mac and Slack has to be linked in ChatGPT, under **Settings**, then **Apps**.
Your company may have to allow it. No agent takes part and nothing is written in Slack: the
app only asks who you are and searches for your own messages.

1. Choose **Get more work**, then **Find my channels**. It goes through what you wrote in
   public channels in that quarter, and keeps only the names of the channels.
2. Tick the channels that belong in a review, and say why in a line. Nothing is saved until
   you choose **Add**.
3. Choose **Read what's new**.

- **What it reads:** only what you wrote yourself, in the public channels on your list. Other
  people's names in it become "@someone", and lines you quoted are dropped.
- **What it never reads:** direct messages, and private channels. For private channels, use
  the [import skill](../workflows/import-slack.md).
- **Passwords and keys:** a message that looks like it has one stays in Slack, and the app
  says how many there were. It goes by patterns, so check what came in.
- **Where it goes:** the messages pass through OpenAI on their way to this Mac. To go on
  without Slack, untick **Read** on its card.

**Settings**, then **Channels**, has the same list as [`slack channels`](slack.md). There
you can add a channel by its link, also a private one or one you share with someone who
reports to you. The app doesn't read those two kinds itself; the import skill does.

## Add Google Docs you own

Start with a log of your own. Link Google Drive in ChatGPT under **Settings**,
then **Apps**, using the account Codex is signed in to on this Mac.

1. Choose **Get more work** and pick a quarter.
2. Under **Google Docs**, choose **Find Google accounts**. This lists linked
   accounts without opening Docs. If you have several, choose one. If your
   profile already has a [Google account](google-docs.md), the app shows it instead.
3. Tick **Read Docs owned by** the address shown. Check the other sources
   selected on this screen, then choose **Read what’s new**.

The app saves the owner address in your profile. You choose whether to read
Docs each time. It checks that Drive lists you as the sole owner before
requesting text. Shared drives and other people's Docs are excluded.
For someone who reports to you, use the [import skill](../workflows/import-google-docs.md).

The Doc's last edit determines its quarter in UTC. Reading again updates
changed Docs by file ID. A later edit can move a Doc into another quarter.
The log keeps the title and up to 16 KiB of text. Ownership alone doesn't
tell the agent who wrote it.

The app counts Docs it couldn't verify or read as gaps. It also skips empty
text and titles or excerpts that look like they contain a password or key.
Check what came in before sorting. **Stop** keeps completed batches.

## Sort a quarter

1. Pick a person and a quarter at the top. A manager profile lists each report.
2. On the left, untick any source, repository or channel your agent should not
   get. On the right you see every line it would get, and the instructions.
3. Choose **Sort into projects**.

Sorting needs Codex or Claude Code, installed and signed in on this Mac. The app
looks for `codex` and `claude` in `~/.local/bin`, `/opt/homebrew/bin`,
`/usr/local/bin` and `~/.npm-global/bin`, whatever your shell's `PATH` says. It
starts it in the background on that account, without tools, web access or a saved
session, and it uses your plan like any other request.

## Put it right

Rename a project, merge it into another, or move a record. **Undo** takes back
the last change. After a later fetch or import, choose **Read the log again**, then
**Sort them** and **Sort into projects**: new records can join the projects you
have.

**Sort everything again** leaves alone what you renamed, merged, moved, described or left out, and
shows its result before it replaces anything.

## Choose what goes in the folder

The right side shows the folder an agent gets. Everything you leave out stays out of
it and of every later request.

- **Whole projects:** untick them on the left. Routine upkeep starts unticked.
- **One record:** open its project and choose **Leave out**.
- **Everything with a word in it:** search in **Find**, then leave it all out.

**Left out** lists all of it, with a way to put it back. It also shows records in the
folder that name something that isn't in it, by number, link or title. Other wording
is not caught, so use **Find** for names that matter.

For each record you can say what you did: delivered, reviewed, helped or background.
Open work, tickets and Google Docs start as not confirmed, because the log can't tell. You can
also describe your part in a project in a sentence, and the agent gets your words.

Your agent names projects after the records in them. Once one of those is left out, the
folder calls the project by a number until you keep or change its name.

## Add your own files

Under **Your files**, below the questions, choose **Add files** for something the log
doesn't have: goals, a past review, a thank-you note.

- **What works:** text, Markdown, RTF, Word (`.doc` and `.docx`) and HTML. From a PDF,
  copy the words into a text file and add that. The app keeps the first 30,000
  characters of a file, and says so when there was more.
- **Hidden words:** the app reads only the words of a Word, RTF or HTML file. Hidden or
  crossed-out ones can be among them, so read the file under **As sent**.
- **Kept apart:** a file isn't in the folder until you tick **In the folder**. Then it
  goes along whole, as a file of its own. It's never sent for sorting.
- **Whose work it is:** a file starts as **Background**, which the draft may not claim as
  your work. Choose **I wrote it** or **I contributed** when that is so. For somebody who
  reports to you, the choices have their name.
- **What was read counts:** the app keeps the text. Changing or moving the file on your Mac
  changes nothing. To use a newer version, remove the file and add it again.

**Find** looks in ticked files too, and **Left out** shows the ones that name a record you
left out.

## Write a draft

Choose **Write draft**. Codex or Claude Code writes it in the background from exactly
the folder you see, with the same limits as for sorting. Under **Questions to answer**
you can paste the questions from your review form first, and save them.

When it's done, click a number in the draft to read the record, or the part of your file,
behind a claim. The app
warns about numbers that aren't in the folder. It can't check that a record shows what
the sentence says, so do that yourself. **Copy draft** copies the text without numbers.

- **Something new:** if records came in or changed since you last looked, the app shows
  them first, and writes nothing until you choose **I've looked**. Sorting shows its own
  list of what it would send.
- **Stop:** saves nothing, and leaves earlier drafts alone.
- **Trying again:** always uses the folder as it is then.

## Hand it to another agent

**As sent** shows every file word for word. Long descriptions, messages and documents
are cut short, more so in a full quarter, to fit in one request. If that isn't enough,
the app says so.

- **Save folder** writes the files where you choose, for an agent that can open files.
  Point it at `START-HERE.md`.
- **Copy text** copies everything for an agent that can't.

Both include a list of what the log does not have, so that the draft can say so.

## What leaves your Mac

Your work only goes to an AI agent when you sort or write a draft. It goes to the
agent's provider: OpenAI for Codex, Anthropic for Claude Code. Reading GitHub asks
GitHub, and reading Jira asks the address you gave, each with its own token, and nobody
else. Reading Slack and Google Docs goes through OpenAI using your Codex
connections. For Docs, the text passes through OpenAI before the app cuts it
to an excerpt on your Mac.

- **Sorting** sends one line per record, with its kind, repository or channel, date and
  title. For a message, the line has the first 120 characters. When projects exist
  already, a few titles from each go along as examples.
- **A draft** sends the folder, word for word as **As sent** shows it, with instructions
  for writing. The files you ticked are part of it.

Unticking something keeps it out of every later request for that person and quarter,
until you tick it again. A new quarter starts with everything ticked. It cannot take
back what was sent before.

Codex also reads your own `AGENTS.md` when it starts. The request tells it to set
those instructions aside.

## What it stores

Reading GitHub, Jira, Slack and Google Docs adds to the log and updates it, the way `fetch` and `import`
do. Nothing else in the app changes the log. Your tokens are in the profile's `.env`, which
only your account can read. The app never shows them again and never gives them to an agent.

Your projects, corrections, what you left out and the text of files you added are in
a `desktop/` folder in the profile, or in the report's folder in a manager profile, with
one file per quarter. Drafts are beside it in `outputs/`, such as
`self-review-2026-Q3-draft-1`. Each has `draft.md` and the exact folder it was made from.

With a saved [filter](link-analyze-filter.md), the app uses the
filtered records, as other commands do. It counts what the filter leaves out as
hidden, and never sends it.
