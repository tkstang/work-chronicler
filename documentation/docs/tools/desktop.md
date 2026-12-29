---
title: Mac app
description: "A first Mac app that opens your work log, has your own Codex or Claude Code sort a quarter into projects, and remembers your corrections."
---

# Mac app

An early Mac app for looking at a work log without a terminal. It opens a log
that the command line has made, sorts a quarter into projects and lets you put
the result right. Then it puts the work you choose in a folder, and has your agent
write a self-review or a report's review from it. It does not fetch work yet, and
there is no download: you build it from source.

## Build and open it

You need Node.js, pnpm and a Mac, and
[a log to open](../getting-started.md).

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

## Write a draft

Choose **Write draft**. Codex or Claude Code writes it in the background from exactly
the folder you see, with the same limits as for sorting. Under **Questions to answer**
you can paste the questions from your review form first, and save them.

When it's done, click a number in the draft to read the record behind a claim. The app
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

The app only sends something when you sort or write a draft. It goes to the agent's
provider: OpenAI for Codex, Anthropic for Claude Code.

- **Sorting** sends one line per record, with its kind, repository or channel, date and
  title. For a message, the line has the first 120 characters. When projects exist
  already, a few titles from each go along as examples.
- **A draft** sends the folder, word for word as **As sent** shows it, with instructions
  for writing.

Unticking something keeps it out of every later request for that person and quarter,
until you tick it again. A new quarter starts with everything ticked. It cannot take
back what was sent before.

Codex also reads your own `AGENTS.md` when it starts. The request tells it to set
those instructions aside.

## What it stores

The app never changes the log. Your projects, corrections and what you left out are in
a `desktop/` folder in the profile, or in the report's folder in a manager profile, with
one file per quarter. Drafts are beside it in `outputs/`, such as
`self-review-2026-Q3-draft-1`. Each has `draft.md` and the exact folder it was made from.

With a saved [filter](link-analyze-filter.md), the app uses the
filtered records, as other commands do. It counts what the filter leaves out as
hidden, and never sends it.
