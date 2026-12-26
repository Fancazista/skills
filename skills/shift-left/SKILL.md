---
name: shift-left
description: >-
  Convert a correction to the agent into a permanent upstream change so the
  same mistake does not repeat. Invoke with /shift-left after correcting a
  recurring agent mistake. Not for ordinary feature work, one-off output edits,
  or debugging app code with no agent mistake.
disable-model-invocation: true
---

# Shift Left

Turn a correction into the earliest permanent check that stops the mistake from recurring.

## Steps

1. Name the agent mistake that required correction.
2. Pick the earliest fix: test, lint, type, hook, or script first. Use a rule or skill only when judgment cannot be encoded structurally, and state why.
3. Choose the right scope (repo config, tests, or `.agents/` for project issues; global `~/.gemini/config/` for cross-project habits).
4. If the change is a preference, ambiguous, or destructive, propose the exact diff and stop for confirmation. Otherwise apply it.

## Verification

- For structural fixes: prove the check fails on the mistake case and passes on the corrected case.
- For rule or skill edits: confirm the wording stays minimal, has no duplicates, and fits the project's existing customization files.
