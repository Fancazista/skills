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

Use [jsonq.ts](./scripts/jsonq.ts) for JSON and JSONL inspection. Run `bun ./scripts/jsonq.ts --help` for flags, examples, and exit codes, or `--check-deps` to verify `jq`.

Without `--jsonl`, `--count` returns container length for a single array, object, or string, and emitted-item count otherwise. Use `--jsonl` to treat each emitted value as one item on single-element nested arrays such as `[[1,2,3]] --get .[]`.

On Windows PowerShell 5.1, unescaped `"` inside single-quoted `--get` args is stripped before reaching `bun.exe`. Prefer array projections (`--get '[.a, .b]'`) over string interpolation (`"\(.a)"`), and inspect unknown shapes first with `--keys` or `--get '.[0]' --head 1`.
