#!/usr/bin/env bun
import { statSync } from "node:fs";

export type CliErrorCode = "usage" | "missing_dep" | "missing_file" | "io" | "jq";

export type CliError = {
  error: string;
  code: CliErrorCode;
  hint: string;
};

export type CliOptions = {
  path?: string;
  stdin: boolean;
  keys: boolean;
  expr?: string;
  jsonl: boolean;
  count: boolean;
  head: number;
  maxBytes: number;
  raw: boolean;
  json: boolean;
};

export type ParseResult =
  | { ok: true; kind: "help" }
  | { ok: true; kind: "check-deps"; json: boolean }
  | { ok: true; kind: "run"; options: CliOptions }
  | { ok: false; code: "usage"; message: string; hint: string; json: boolean };

export type JqResult = {
  status: number;
  stdout: string;
  stderr: string;
  truncated?: boolean;
  missingBinary?: boolean;
};

const DEFAULT_HEAD = 20;
const MIN_HEAD = 1;
const MAX_HEAD = 200;
const DEFAULT_MAX_BYTES = 4096;
const MIN_MAX_BYTES = 256;
const MAX_MAX_BYTES = 32768;
const USAGE_EXAMPLE = "bun skills/jsonq/scripts/jsonq.ts --path package.json --get .scripts";
const IO_ERROR_HINT = "Check file permissions or locks, or read from --stdin.";

export const MISSING_JQ_HINT = [
  "Install jq, then re-run: bun skills/jsonq/scripts/jsonq.ts --check-deps",
  "  Windows: winget install --exact --id jqlang.jq",
  "  macOS:   brew install jq",
  "  Linux:   sudo apt install jq",
].join("\n");

type FlagSpec = {
  readonly flags: readonly string[];
  readonly value?: string;
  readonly summary: string;
};

const FLAG_SPECS: readonly FlagSpec[] = [
  { flags: ["--path"], value: "<file>", summary: "Input JSON or JSONL file. Also accepted as a positional argument." },
  { flags: ["--stdin"], summary: "Read JSON or JSONL from stdin" },
  { flags: ["--keys"], summary: "List object keys or array indices" },
  { flags: ["--get"], value: "<expr>", summary: "jq expression to evaluate. Alias of --filter." },
  { flags: ["--filter"], value: "<expr>", summary: "Alias of --get" },
  {
    flags: ["--jsonl"],
    summary: "Treat input as newline-delimited JSON. Streams with jq -n -c, or jq -s -c with --count.",
  },
  { flags: ["--count"], summary: "Output item or key count" },
  {
    flags: ["--head"],
    value: "<n>",
    summary: `Maximum items to emit, ${MIN_HEAD} to ${MAX_HEAD}. Default is ${DEFAULT_HEAD}.`,
  },
  {
    flags: ["--max-bytes"],
    value: "<n>",
    summary: `Maximum stdout bytes before UTF-8 truncation, ${MIN_MAX_BYTES} to ${MAX_MAX_BYTES}. Default is ${DEFAULT_MAX_BYTES}.`,
  },
  { flags: ["--raw"], summary: "Emit raw strings without JSON quotes. Uses jq -r." },
  { flags: ["--json"], summary: "Emit errors as { error, code, hint } JSON on stderr" },
  { flags: ["--check-deps"], summary: "Verify jq is available on PATH and exit" },
  { flags: ["--help", "-h"], summary: "Show this help text" },
];

export const VALID_FLAGS: readonly string[] = FLAG_SPECS.flatMap((spec) => spec.flags);

function formatOptionsHelp(specs: readonly FlagSpec[]): string {
  const labels = specs.map((spec) => `${spec.flags.join(", ")}${spec.value ? ` ${spec.value}` : ""}`);
  const width = Math.max(...labels.map((label) => label.length)) + 2;
  return specs.map((spec, i) => `  ${labels[i].padEnd(width)}${spec.summary}`).join("\n");
}

function formatExtraArgHint(arg: string, expr: string | undefined): string {
  if (expr !== undefined) return `Pass a single input file. Example: ${USAGE_EXAMPLE}`;
  const quoted = arg.includes("'") ? JSON.stringify(arg) : `'${arg}'`;
  return `Pass a single input file. To pass a jq expression, use --get ${quoted}. Example: ${USAGE_EXAMPLE}`;
}

export const HELP_TEXT = `jsonq queries JSON and JSONL files or stdin non-interactively through jq with capped output.

Usage:
  bun skills/jsonq/scripts/jsonq.ts --path <file> [options]
  bun skills/jsonq/scripts/jsonq.ts <file> [options]
  bun skills/jsonq/scripts/jsonq.ts --stdin [options]
  bun skills/jsonq/scripts/jsonq.ts --check-deps [--json]

Options:
${formatOptionsHelp(FLAG_SPECS)}

Examples:
  bun skills/jsonq/scripts/jsonq.ts --check-deps
  bun skills/jsonq/scripts/jsonq.ts --path package.json --keys
  bun skills/jsonq/scripts/jsonq.ts --path package.json --get .scripts
  bun skills/jsonq/scripts/jsonq.ts --path events.jsonl --jsonl --get 'select(.ok)' --head 5
  bun skills/jsonq/scripts/jsonq.ts --stdin --get .name --raw < package.json

Exit codes:
  0  Success, including --help and --check-deps
  1  jq ran and failed, or matched null, false, or nothing. Uses jq -e.
  2  Usage error, missing file, or missing jq binary
`;

function isFlagValueMissing(value: string | undefined): boolean {
  return value === undefined || value.trim().length === 0 || value.startsWith("-");
}

function parseBoundedInt(
  flag: string,
  raw: string | undefined,
  min: number,
  max: number,
  json: boolean,
): { ok: true; value: number } | { ok: false; error: ParseResult } {
  if (isFlagValueMissing(raw)) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "usage",
        message: `Missing value for ${flag}.`,
        hint: `Example: bun skills/jsonq/scripts/jsonq.ts --path package.json ${flag} ${min}`,
        json,
      },
    };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    return {
      ok: false,
      error: {
        ok: false,
        code: "usage",
        message: `Invalid ${flag} value "${raw}". Expected an integer from ${min} to ${max}.`,
        hint: `Example: bun skills/jsonq/scripts/jsonq.ts --path package.json ${flag} ${min}`,
        json,
      },
    };
  }
  return { ok: true, value: n };
}

export function parseArgs(argv: string[]): ParseResult {
  const endOfOpts = argv.indexOf("--");
  const json = (endOfOpts === -1 ? argv : argv.slice(0, endOfOpts)).includes("--json");
  let checkDeps = false;
  let path: string | undefined;
  let stdin = false;
  let keys = false;
  let expr: string | undefined;
  let jsonl = false;
  let count = false;
  let head = DEFAULT_HEAD;
  let maxBytes = DEFAULT_MAX_BYTES;
  let raw = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--help":
      case "-h":
        return { ok: true, kind: "help" };
      case "--check-deps":
        checkDeps = true;
        break;
      case "--json":
        break;
      case "--stdin":
        stdin = true;
        break;
      case "--keys":
        keys = true;
        break;
      case "--jsonl":
        jsonl = true;
        break;
      case "--count":
        count = true;
        break;
      case "--raw":
        raw = true;
        break;
      case "--path": {
        const value = argv[++i];
        if (isFlagValueMissing(value)) {
          return {
            ok: false,
            code: "usage",
            message: "Missing value for --path.",
            hint: `Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (path !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Multiple input paths specified: "${path}" and "${value}".`,
            hint: `Pass a single input file. Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        path = value;
        break;
      }
      case "--get":
      case "--filter": {
        const value = argv[++i];
        if (value === undefined || value.trim().length === 0 || value.startsWith("--")) {
          return {
            ok: false,
            code: "usage",
            message: `Missing value for ${arg}.`,
            hint: `Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (expr !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Multiple filter expressions specified: "${expr}" and "${value}".`,
            hint: "Pass a single --get or --filter expression.",
            json,
          };
        }
        expr = value;
        break;
      }
      case "--head": {
        const parsed = parseBoundedInt("--head", argv[++i], MIN_HEAD, MAX_HEAD, json);
        if (!parsed.ok) return parsed.error;
        head = parsed.value;
        break;
      }
      case "--max-bytes": {
        const parsed = parseBoundedInt("--max-bytes", argv[++i], MIN_MAX_BYTES, MAX_MAX_BYTES, json);
        if (!parsed.ok) return parsed.error;
        maxBytes = parsed.value;
        break;
      }
      case "--": {
        const value = argv[++i];
        if (value === undefined || value.trim().length === 0) {
          return {
            ok: false,
            code: "usage",
            message: "Missing file path after --.",
            hint: `Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (path !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Unexpected extra file argument "${value}". Input is already "${path}".`,
            hint: `Pass a single input file. Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (i + 1 < argv.length) {
          return {
            ok: false,
            code: "usage",
            message: `Unexpected extra argument "${argv[i + 1]}" after -- ${value}.`,
            hint: `Pass -- followed by a single input file. Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        path = value;
        break;
      }
      default:
        if (arg.startsWith("-")) {
          return {
            ok: false,
            code: "usage",
            message: `Unknown flag "${arg}".`,
            hint: `Valid flags: ${VALID_FLAGS.join(", ")}. Run --help for examples.`,
            json,
          };
        }
        if (path !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Unexpected extra file argument "${arg}". Input is already "${path}".`,
            hint: formatExtraArgHint(arg, expr),
            json,
          };
        }
        path = arg;
    }
  }

  if (checkDeps) {
    return { ok: true, kind: "check-deps", json };
  }

  if (stdin && path !== undefined) {
    return {
      ok: false,
      code: "usage",
      message: "Cannot combine --stdin with a file path.",
      hint: `Use either --path <file> or --stdin. Example: ${USAGE_EXAMPLE}`,
      json,
    };
  }
  if (!stdin && path === undefined) {
    return {
      ok: false,
      code: "usage",
      message: "Missing input source. Pass --path <file>, a positional file, or --stdin.",
      hint: `Example: ${USAGE_EXAMPLE}`,
      json,
    };
  }

  return {
    ok: true,
    kind: "run",
    options: { path, stdin, keys, expr, jsonl, count, head, maxBytes, raw, json },
  };
}

export function buildJqFilter(opts: CliOptions): string {
  const base = opts.expr !== undefined ? `(${opts.expr})` : ".";
  const selected = opts.keys ? `${base} | keys` : base;

  if (opts.jsonl) {
    if (opts.count) {
      return opts.expr !== undefined || opts.keys ? `[.[] | ${selected}] | length` : "length";
    }
    return `limit(${opts.head}; inputs | ${selected})`;
  }

  if (opts.count) {
    return `[inputs | (${selected})] | if length == 1 and (.[0] | type == "array" or type == "object" or type == "string") then .[0] | length else length end`;
  }
  return `[limit(${opts.head + 1}; inputs | ${selected})] | if length == 1 and (.[0] | type == "array") then .[0][:${opts.head}] else .[:${opts.head}][] end`;
}

export function buildJqArgs(opts: CliOptions): string[] {
  const args = ["-e"];
  if (opts.jsonl) {
    args.push(opts.count ? "-s" : "-n", "-c");
  } else {
    args.push("-n");
  }
  if (opts.raw) args.push("-r");
  args.push(buildJqFilter(opts));
  if (opts.path !== undefined) args.push("--", opts.path);
  return args;
}

export function truncateUtf8(
  text: string,
  maxBytes: number,
  unknownTotal = false,
): { output: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { output: text, truncated: false };
  const total = unknownTotal ? `>${maxBytes} bytes` : `${buf.length} bytes total`;
  const note = `\n... [truncated: ${total}, limit ${maxBytes}. Narrow --get or raise --max-bytes.]`;
  const noteBytes = Buffer.byteLength(note, "utf8");
  let end = Math.max(0, maxBytes - noteBytes);
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { output: buf.subarray(0, end).toString("utf8") + note, truncated: true };
}

export function resolveJqErrorHint(stderrTrimmed: string): string {
  if (/Could not open file/i.test(stderrTrimmed)) return IO_ERROR_HINT;
  if (/Cannot index (?:array|string) with string/i.test(stderrTrimmed)) {
    return "Inspect the structure first with --keys or --get '.[0]' --head 1, or iterate with '.[]'.";
  }
  if (/syntax error, unexpected INVALID_CHARACTER/i.test(stderrTrimmed)) {
    return 'On PowerShell 5.1, inner " inside \'--get\' gets stripped by bun.exe. Use array projections like [.a, .b] instead of "\\(.a)" interpolation.';
  }
  return "Check the jq expression or input JSON. Run with --help for usage.";
}

export function formatError(err: CliError, json: boolean): string {
  if (json) {
    return JSON.stringify(err, null, 2);
  }
  return `Error: ${err.error}\n${err.hint}`;
}

function fail(err: CliError, json: boolean, exitCode: 1 | 2): never {
  console.error(formatError(err, json));
  process.exit(exitCode);
}

function getErrnoCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return undefined;
}

async function runJq(args: string[], stdinText?: string, maxBytes?: number): Promise<JqResult> {
  try {
    const proc = Bun.spawn(["jq", ...args], {
      stdin: stdinText !== undefined ? Buffer.from(stdinText, "utf8") : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderrPromise = new Response(proc.stderr).text();
    const reader = proc.stdout.getReader();
    const chunks: Uint8Array[] = [];
    let totalRead = 0;
    let truncated = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const keep = maxBytes !== undefined ? Math.max(0, maxBytes + 1 - totalRead) : value.byteLength;
        if (keep > 0) {
          chunks.push(keep < value.byteLength ? value.subarray(0, keep) : value);
        }
        totalRead += value.byteLength;
        if (maxBytes !== undefined && totalRead > maxBytes) {
          truncated = true;
          proc.kill();
          await reader.cancel().catch(() => {});
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }
    const [stderr, exitCode] = await Promise.all([stderrPromise, proc.exited]);
    return {
      status: exitCode,
      stdout: Buffer.concat(chunks).toString("utf8"),
      stderr,
      truncated,
    };
  } catch (err) {
    if (getErrnoCode(err) === "ENOENT") {
      return { status: 127, stdout: "", stderr: "jq binary not found on PATH", missingBinary: true };
    }
    return { status: 2, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
}

async function runCheckDeps(json: boolean): Promise<never> {
  const res = await runJq(["--version"]);
  if (res.missingBinary) {
    fail({ error: "jq binary not found on PATH.", code: "missing_dep", hint: MISSING_JQ_HINT }, json, 2);
  }
  if (res.status !== 0) {
    fail(
      {
        error: `jq --version failed: ${res.stderr.trim() || res.stdout.trim() || `exit ${res.status}`}`,
        code: "jq",
        hint: MISSING_JQ_HINT,
      },
      json,
      2,
    );
  }
  const version = res.stdout.trim();
  if (json) {
    console.log(JSON.stringify({ ok: true, jq: version }, null, 2));
  } else {
    console.log(`ok: ${version}`);
  }
  process.exit(0);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    fail({ error: parsed.message, code: parsed.code, hint: parsed.hint }, parsed.json, 2);
  }

  switch (parsed.kind) {
    case "help":
      process.stdout.write(HELP_TEXT);
      process.exit(0);
      break;
    case "check-deps":
      await runCheckDeps(parsed.json);
      break;
    case "run": {
      const opts = parsed.options;
      if (opts.path !== undefined) {
        let isFile = false;
        let ioDetail: string | undefined;
        try {
          isFile = statSync(opts.path).isFile();
        } catch (err) {
          const code = getErrnoCode(err);
          if (code !== "ENOENT" && code !== "ENOTDIR") {
            ioDetail = `Cannot access input file "${opts.path}". ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        if (ioDetail !== undefined) {
          fail({ error: ioDetail, code: "io", hint: IO_ERROR_HINT }, opts.json, 2);
        }
        if (!isFile) {
          fail(
            {
              error: `Input file not found or not a regular file: ${opts.path}`,
              code: "missing_file",
              hint: `Check the path or pass --stdin. Example: ${USAGE_EXAMPLE}`,
            },
            opts.json,
            2,
          );
        }
      }

      const stdinText = opts.stdin ? await new Response(Bun.stdin.stream()).text() : undefined;
      const res = await runJq(buildJqArgs(opts), stdinText, opts.maxBytes);
      if (res.missingBinary) {
        fail({ error: "jq binary not found on PATH.", code: "missing_dep", hint: MISSING_JQ_HINT }, opts.json, 2);
      }

      if (res.stdout.length > 0) {
        const { output } = truncateUtf8(res.stdout, opts.maxBytes, res.truncated);
        process.stdout.write(output);
      }

      if (!res.truncated && res.status !== 0) {
        const stderrTrimmed = res.stderr.trim();
        const detail = stderrTrimmed || "jq matched null, false, or empty output.";
        const isIoError = /Could not open file/i.test(stderrTrimmed);
        if (opts.json || stderrTrimmed.length > 0) {
          fail(
            {
              error: detail,
              code: isIoError ? "io" : "jq",
              hint: resolveJqErrorHint(stderrTrimmed),
            },
            opts.json,
            1,
          );
        }
        process.exit(1);
      }
      process.exit(0);
      break;
    }
    default: {
      const exhaustive: never = parsed;
      return exhaustive;
    }
  }
}

if (import.meta.main) {
  main();
}
