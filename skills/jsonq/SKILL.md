---
name: jsonq
description: >-
  Queries, filters, counts, and lists keys in JSON and JSONL files or stdin with
  a non-interactive Bun CLI that wraps `jq` and caps output to 20 items and 4096
  bytes by default. Use for JSON or JSONL inspection instead of inline
  `python -c`, `py -c`, `node -e`, `bun -e`, or PowerShell `ConvertFrom-Json`
  commands.
---

# jsonq

Use [jsonq.ts](./scripts/jsonq.ts) to query JSON and JSONL files or stdin. It runs non-interactively and caps output with `--head` and `--max-bytes`.

## Prerequisites

- `bun` on `PATH`
- `jq` on `PATH`. Run `bun ./scripts/jsonq.ts --check-deps` to verify `jq` or print install commands.

## Usage

Run these commands from any directory. Adjust the script path when running outside this skill folder:

```sh
bun ./scripts/jsonq.ts --check-deps
bun ./scripts/jsonq.ts --path package.json --keys
bun ./scripts/jsonq.ts --path package.json --get .scripts
bun ./scripts/jsonq.ts --path package.json --filter '.dependencies | keys' --head 10
bun ./scripts/jsonq.ts --path events.jsonl --jsonl --get 'select(.ok)' --head 5
bun ./scripts/jsonq.ts --path events.jsonl --jsonl --count
bun ./scripts/jsonq.ts --stdin --get .name --raw < package.json
bun ./scripts/jsonq.ts --path large.json --max-bytes 2048
bun ./scripts/jsonq.ts --help
```

Without `--jsonl`, `--count` returns container length for a single array, object, or string, and emitted-item count otherwise. Use `--jsonl` to treat each emitted value as one item on single-element nested arrays such as `[[1,2,3]] --get .[]`.

## Exit codes

- `0`: success, including `--help` and `--check-deps`
- `1`: `jq` returned an error, or matched `null`, `false`, or nothing. Uses `jq -e`.
- `2`: usage error, missing file, or missing `jq` binary

With `--json`, stderr contains `{ error, code, hint }` for exit `1` and exit `2`.

## Verification

Verify the CLI and its `jq` dependency:

```sh
bun ./scripts/jsonq.ts --help
bun ./scripts/jsonq.ts --check-deps
```

## Raw JSON escape hatch

The plugin `PreToolUse` hook denies inline JSON parsing commands:

- `python -c`, `python3 -c`, or `py -c` with `json`
- `node -e`, `node --eval`, `node -p`, `node --print`, `bun -e`, `bun --eval`, `bun -p`, or `bun --print` with `JSON.parse`
- PowerShell `ConvertFrom-Json`

The hook allows `.py`, `.ts`, and `.js` script files, raw `jq`, `--help`, and `read_file` on config files.

To run inline JSON parsing, set `FANCA_ALLOW_RAW_JSON=1`:

- Git Bash or Unix: `FANCA_ALLOW_RAW_JSON=1 python -c "import json; ..."`
- PowerShell: `$env:FANCA_ALLOW_RAW_JSON=1; Get-Content data.json | ConvertFrom-Json`
