# Fanca Defaults

- For GitHub PR status, CI checks, and failing Actions logs, use the `pr-status` skill (`skills/pr-status/scripts/pr-status.ts`) instead of raw `gh pr checks`, `gh run view --log`, or ad-hoc polling scripts.
- Use `FANCA_ALLOW_RAW_GH=1` (or `$env:FANCA_ALLOW_RAW_GH=1;` in PowerShell) only when raw `gh` output is explicitly required.
