---
title: Mac app
description: "A first Mac app that opens your work log, has your own Codex or Claude Code sort a quarter into projects, and remembers your corrections."
---

# Mac app

An early Mac app for looking at a work log without a terminal. It opens a log
that the command line has made, sorts a quarter into projects and lets you put
the result right. It does not fetch work or write drafts yet, and there is no
download: you build it from source.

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
starts it in the background on that account, without tools, web access or a saved
session, and it uses your plan like any other request.

## Put it right

Rename a project, merge it into another, or move a record. **Undo** takes back
the last change. Records that arrive later join the projects you have.
**Sort everything again** leaves alone what you renamed, merged or moved, and
shows its result before it replaces anything.

## What leaves your Mac

Only sorting sends anything, and only when you choose it: one line per record,
with its kind, repository or channel, date and title. For a message, the line has
the first 120 characters. When projects exist already, their names and a few
example titles go along. It goes to the agent's provider: OpenAI for Codex,
Anthropic for Claude Code.

Unticking something keeps it out of every later request. It cannot take back what
was sent before.

Codex also reads your own `AGENTS.md` when it starts. The request tells it to set
those instructions aside.

## What it stores

The app never changes the log. Your projects and corrections are in a `desktop/`
folder in the profile, or in the report's folder in a manager profile, with one
file per quarter. Records that a saved [filter](link-analyze-filter.md) leaves out
show as hidden and are never sent.
