---
name: pr-status
description: >-
  Checks GitHub pull request status, CI check buckets, and stripped failing
  GitHub Actions log tails with a compact Bun CLI. Use whenever inspecting PR
  checks, watching CI settle, or diagnosing failed GitHub Actions runs instead
  of running raw `gh pr checks` or `gh run view --log`.
---

# PR Status

Use [pr-status.ts](./scripts/pr-status.ts) as the default non-interactive CLI for GitHub PR and CI status. It strips Actions post-job cleanup and outputs only failing log tails.

## Prerequisites

- `bun` on `PATH`
- Authenticated `gh` CLI (`gh auth login`). Run `bun ./scripts/pr-status.ts --check-deps` to verify `gh` or print install commands.

## Scope

`pr-status.ts` reports PR metadata, CI check counts including PRs with 0 checks, `0`/`1`/`8`/`2` exit codes, and stripped failing Actions log tails. It does not gate merges on conflicts, drafts, `CHANGES_REQUESTED`, unresolved review threads, or stacked PR queues.

## Usage

Run from any directory (adjust the path if running from outside this skill folder):

```sh
bun ./scripts/pr-status.ts --check-deps
bun ./scripts/pr-status.ts
bun ./scripts/pr-status.ts --pr 42
bun ./scripts/pr-status.ts --pr 42 --repo owner/name --json
bun ./scripts/pr-status.ts --pr 42 --watch --interval 15 --timeout 600
bun ./scripts/pr-status.ts --pr 42 --all-checks --log-tail 80
bun ./scripts/pr-status.ts --help
```

`--dry-run`, `--yes`, and `--stdin` are not applicable because this command is read-only and idempotent.

## Exit codes

- `0`: all checks passing, `--help`, or `--check-deps`
- `1`: one or more checks failed or canceled
- `2`: usage, missing dependency (`missing_dep`), parse, or `gh` error (JSON mode emits `{ error, code, hint }` on stderr)
- `8`: one or more checks still pending (non-watch or `--timeout` reached)

## Verification

Verify the CLI and `gh` dependency:

```sh
bun ./scripts/pr-status.ts --help
bun ./scripts/pr-status.ts --check-deps
```

## Raw `gh` escape hatch

The plugin `PreToolUse` hook denies raw `gh pr checks` and `gh run view ... --log` calls so agents default to this CLI. If you explicitly need raw `gh` output:

- Git Bash / Unix: `FANCA_ALLOW_RAW_GH=1 gh pr checks 42`
- PowerShell: `$env:FANCA_ALLOW_RAW_GH=1; gh pr checks 42`
