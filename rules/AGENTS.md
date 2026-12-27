# Fanca defaults

- For GitHub PR status, CI checks, and failing Actions logs, use the `pr-status` skill at `skills/pr-status/scripts/pr-status.ts` instead of raw `gh pr checks`, `gh run view --log`, or ad-hoc polling scripts.
- Use `FANCA_ALLOW_RAW_GH=1`, or `$env:FANCA_ALLOW_RAW_GH=1;` in PowerShell, only when raw `gh` output is explicitly required.
- Use the `jsonq` skill at `skills/jsonq/scripts/jsonq.ts` to query, filter, or inspect JSON and JSONL files or stdin instead of inline `python -c`, `py -c`, `node -e`, `bun -e`, or PowerShell `ConvertFrom-Json` commands.
- Use `FANCA_ALLOW_RAW_JSON=1`, or `$env:FANCA_ALLOW_RAW_JSON=1;` in PowerShell, only when a task requires inline JSON parsing.
