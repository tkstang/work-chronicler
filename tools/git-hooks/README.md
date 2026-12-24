# Git Hooks

`pnpm install` turns these hooks on. Its `prepare` script runs
`tools/install-hooks.mjs`, which sets `core.hooksPath` to `tools/git-hooks` in
the repository's Git config. The main checkout and all worktrees share that
setting, and each one runs the hooks from its own branch. The install works from
any of them, and fails if Git can't save the setting.

pnpm skips `prepare` when dependencies are already up to date. To turn the hooks
on without reinstalling, run `pnpm run prepare`.

## Hooks

- `pre-commit`: Runs `lint-staged` (`oxlint --fix` + `oxfmt --write` on staged files)
- `commit-msg`: Validates commit messages with `commitlint`
- `pre-push`: Runs `pnpm typecheck` (no test suite; run the full checks before opening a PR)
- `post-checkout`: Runs `pnpm install --frozen-lockfile` in a new worktree, or after a branch switch that changed `pnpm-lock.yaml`

The hooks use the project's dependencies, so run `pnpm install` in each worktree.

## Skipping hooks

Set `GIT_HOOKS=0` for one command:

```bash
GIT_HOOKS=0 git commit ...
```

`GIT_HOOKS=0 pnpm install` still turns the hooks on. To turn them off for the
whole clone until `prepare` next runs, point Git at a path with no hooks:

```bash
git config core.hooksPath /dev/null
```

## Hooks not running

Check the setting, which should print `tools/git-hooks`:

```bash
git config core.hooksPath
```

If it prints nothing, run `pnpm run prepare` on a current branch. Branches from
before `tools/install-hooks.mjs` use an older installer that removes the setting
for every worktree. Git then falls back to `.git/hooks`, so leave any old hook
links there until those branches are gone.
