# Fanca defaults

- Do not write ad-hoc polling scripts for GitHub PR status or CI checks; use `skills/pr-status/scripts/pr-status.ts`.
- Only use the `FANCA_ALLOW_RAW_GH=1` or `FANCA_ALLOW_RAW_JSON=1` hook bypasses when the task explicitly requires raw `gh` output or inline JSON parsing.
