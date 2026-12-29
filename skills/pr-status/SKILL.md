---
name: pr-status
description: >-
  Checks GitHub pull request status, CI check buckets, and stripped failing
  GitHub Actions log tails with a compact Bun CLI. Use whenever inspecting PR
  checks, watching CI settle, or diagnosing failed GitHub Actions runs instead
  of running raw `gh pr checks` or `gh run view --log`.
---

# PR Status

Use [pr-status.ts](./scripts/pr-status.ts) for GitHub PR and CI status. Run `bun ./scripts/pr-status.ts --help` for flags, examples, and exit codes, or `--check-deps` to verify `gh`.

## Scope

Reports PR metadata, CI check counts (including PRs with 0 checks), and stripped failing Actions log tails. Does not gate merges on conflicts, drafts, `CHANGES_REQUESTED`, unresolved review threads, or stacked PR queues.
