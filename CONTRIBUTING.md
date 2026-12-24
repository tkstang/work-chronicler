# Contributing

## Setup

Use the Node.js version in `.nvmrc` and the pnpm version pinned in
`package.json` (`packageManager`; Corepack picks it up).

```bash
pnpm install     # also installs the git hooks in tools/git-hooks/
pnpm build
pnpm test
pnpm cli status  # run the CLI from source
```

`pnpm install` works from the main checkout or any worktree and turns the hooks
on for all of them. If they are off and dependencies are already up to date, run
`pnpm run prepare` instead. To skip the hooks for one command, set `GIT_HOOKS=0`, for
example `GIT_HOOKS=0 git push`. See `tools/git-hooks/README.md`.

When you run the CLI against real data during development, point it at a
scratch workspace so your own profiles are untouched:

```bash
WORK_CHRONICLER_HOME="$(mktemp -d)" pnpm cli init
```

To try a published version with `npx work-chronicler@<version>`, run it from
an isolated temporary directory outside any npm project or workspace (for
example `cd "$(mktemp -d)"`). Inside this repository, or a project that
links a checkout, npx may resolve the local package instead of the
published version.

## Checks

The `package.json` scripts are the source of truth for linting, formatting,
type checking and tests. Before opening a pull request, run the lint, format,
type-check and test scripts listed there, plus `pnpm build` when you change
entry points, exports, path aliases or the published `files` list. CI runs
lint (oxlint), a format check (oxfmt), type checking, tests, the build and a
publish dry-run on ready pull requests, and verifies the docs app (docs check,
nav sync check, docs build and manifest freshness); draft pull requests skip
CI. Application tests are co-located as `src/**/*.test.ts`.

### Workflow helpers

The jobs run TypeScript directly on Node 24. Keep helpers in `tools/ci/`
independent of installed packages. The release job checks npm before installing
dependencies. Run `pnpm typecheck` and `pnpm test tools/ci` to check the
helpers and exercise their command lines with disposable stand-ins for npm,
Git, OAT and pnpm. The full `pnpm test` includes these cases.

After installing both dependency trees, run the real docs gate from the root
with a clean, tracked manifest. It rebuilds the app and regenerates the index.

```sh
PATH="$PWD/documentation/node_modules/.bin:$PATH" \
  DOCS_ROOT=documentation DOCS_CONTENT=documentation/docs \
  DOCS_TOOLING=fumadocs DOCS_BUILD_SCRIPT=build \
  DOCS_MANIFEST=documentation/index.md node tools/ci/verify-docs.ts
```

Run `actionlint` from the repository root. The release workflow keeps
`queue: max` so new tags cannot evict a waiting release. Remove the
release-only exception in `.github/actionlint.yaml` once actionlint
recognizes that key.

## Documentation

The docs are a Fumadocs app in `documentation/` with its own pnpm install root
and lockfile: run `pnpm install` in `documentation/` (the root install does not
include it). Authored pages live in `documentation/docs/`,
starting at `documentation/docs/index.md`; update them in the same pull request
as the behavior they describe. To preview the site, run `pnpm dev` in
`documentation/`. Before opening a pull request that changes the docs, run the
checks in `documentation/AGENTS.md` (format, nav sync, docs check and build);
`documentation/docs/contributing/` holds the authoring contract, the supported
Markdown features and the toolchain guide.

## Branches and commits

- Branch from `main` with a short topic name such as `feat/<topic>`,
  `fix/<topic>` or `docs/<topic>`.
- Write [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`, `ci:`). The
  `commit-msg` hook enforces this with commitlint.
- Mark breaking changes with `!` or a `BREAKING CHANGE:` footer, and note them
  in `CHANGELOG.md`.

## Pull requests

- Fill in the pull request template: Purpose, Changes, Testing and Notes.
- Add user-visible changes to the `## [Unreleased]` section of `CHANGELOG.md`.
- Pull requests are squash-merged; the merge subject carries the PR number.

## Skills

Skills live in `.agents/skills/<name>/`. Skills prefixed `work-chronicler-`
ship in the npm package and are installed with `work-chronicler skills install`.
Unprefixed skills, such as `release-notes`, are maintainer tools and are not
published. See `AGENTS.md` for skill conventions.

## Releases

Releases are tag-driven. A maintainer bumps `version` in `package.json`, moves
the `Unreleased` changelog entries under the new version, merges to `main`, and
pushes a `v<version>` tag. The release workflow tests the tag, publishes to npm
and creates the GitHub Release. Do not publish or create releases by hand.
