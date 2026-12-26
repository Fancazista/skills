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
- Authenticated `gh` CLI (`gh auth login`)

## Usage

Run from any directory (adjust the path if running from outside this skill folder):

```sh
bun ./scripts/pr-status.ts
bun ./scripts/pr-status.ts --pr 42
bun ./scripts/pr-status.ts --pr 42 --repo owner/name --json
bun ./scripts/pr-status.ts --pr 42 --watch --interval 15 --timeout 600
bun ./scripts/pr-status.ts --pr 42 --all-checks --log-tail 80
bun ./scripts/pr-status.ts --help
```

`--dry-run`, `--yes`, and `--stdin` are not applicable because this command is read-only and idempotent.

## Exit codes

- `0`: all checks passing or `--help`
- `1`: one or more checks failed or canceled
- `2`: usage, parse, or `gh` error (JSON mode emits `{ error, code, hint }` on stderr)
- `8`: one or more checks still pending (non-watch or `--timeout` reached)

## Verification

Verify the CLI is runnable and matches the documented options:

```sh
bun ./scripts/pr-status.ts --help
```

## Raw `gh` escape hatch

The plugin `PreToolUse` hook denies raw `gh pr checks` and `gh run view ... --log` calls so agents default to this CLI. If you explicitly need raw `gh` output:

- Git Bash / Unix: `FANCA_ALLOW_RAW_GH=1 gh pr checks 42`
- PowerShell: `$env:FANCA_ALLOW_RAW_GH=1; gh pr checks 42`
