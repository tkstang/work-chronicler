# AGENTS: the Mac app

Applies inside `desktop/`. The repository-root AGENTS file stays authoritative.

## What it is

An Electron app that reads GitHub, Jira, Slack and Google Docs into a work log or opens the one the command
line made, has the user's own Codex or Claude Code sort one quarter into
projects, and remembers the user's corrections. `src/main` does all the work, `src/preload` is the only
door between it and the window, and `src/renderer` shows what it is told.

## Rules

- **Only a `SourceReader` (`from-*.ts`, run by `setup.ts`) writes to a work log,**
  and only what its source says, with `src/core/`'s writers and under the work-log
  lock. It records how the read ended with `saveRead`, for the list of gaps. Nothing the
  user does with a record changes it. The app keeps its choices beside it, in the
  profile's (or the report's) `desktop/<quarter>.json`, and drafts in `outputs/`,
  each with the folder it was made from. It never writes over a draft.
- **Read a log with `src/core/`**, not with code of its own. The app bundles
  it, so both tools read a log the same way.
- **What is shown is what is sent.** `Session.sort` only sends a request that
  `Session.preview` built and the window showed. Build every request from what
  may go (`mayGo` in `sort.ts` is the one rule): nothing unticked, left out or
  hidden may be in a line, an example or the folder. A name the agent made up
  may repeat it, so requests leave names out and the folder checks them.
- **A file the person adds stays apart until they tick it.** `files.ts` reads it
  once, and its text is kept with the choices. Unticked, it is in no folder,
  draft or search. It is never sent for sorting. What it says is numbered like
  records and set in, so it can't pass for one.
- **The user wins.** Nothing the agent answers may undo a rename, a merge or a
  move, and an answer that comes after a change is thrown away.
- **The agent gets no tools.** It runs in an empty folder on its existing
  sign-in, and the text goes in over standard input. The app never handles its
  sign-in.
- **`codex-apps.ts` is the only way to Slack and Drive.** The connection it uses could also
  post and delete, so it exposes only two Slack reads and three Drive reads. What comes back
  is checked again in `slack-messages.ts` and by `src/core/import/`: the person's
  own words, from public channels on their list.
- **Read Google Docs only for the selected individual profile.** Check the linked
  account, then the Doc’s ID, owner, MIME type, shared drive and modification time
  before asking for text. Keep only a capped excerpt, with unverified authorship.
  Never show connector errors or pass link IDs to the renderer.
- **Tokens stay in the main process.** One goes from the window to
  `Setup.connectGitHub` or `connectJira` once and into the profile's `.env`, and
  never back, into an agent's environment, a log line or an error. Jira's goes
  only to the address the person gave, and what a site answers is never shown.
- **What was left out stays out.** Before a reader adds something, it asks the
  source whether the log has it under an earlier name or key. It never guesses,
  and adds nothing while the source can't say.
- **The window imports no Electron and no Node.** It gets no file paths beyond
  those in an error message.
- Style with StyleX and the colors in `src/renderer/tokens.stylex.ts`.
- Use invented data only, from `test-support/`. `github.ts` and `jira.ts`
  there answer for GitHub and Jira, so no test reaches a real one. For a manual run,
  set `WORK_CHRONICLER_HOME` to a temporary directory.

## Commands

The app uses packages of both install roots, so install the root first:

```bash
pnpm install
cd desktop
pnpm install
pnpm dev          # with hot reload
pnpm typecheck
pnpm test
pnpm test:e2e     # packages the app and drives it, with a stand-in agent
pnpm package      # dist/mac-arm64/Work Chronicler.app, for this Mac only
```

`pnpm lint` and `pnpm format` at the repository root cover this folder. CI runs
the type check and both kinds of tests on a Mac when this folder changes. It
doesn't run for a change in `src/core/` alone, so run them yourself then.
