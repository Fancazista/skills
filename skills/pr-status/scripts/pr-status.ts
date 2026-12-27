#!/usr/bin/env bun
export interface CheckSummary {
  name: string;
  state: string;
  bucket: string;
  workflow: string | null;
  link: string | null;
}

export interface FailedRunLog {
  runId: string;
  job: string;
  tail: string;
}

export interface CheckCounts {
  total: number;
  passed: number;
  failed: number;
  pending: number;
}

export interface PrStatusSummary {
  number: number;
  title: string;
  state: string;
  mergeStateStatus: string;
  mergeable: string;
  headRefName: string;
  baseRefName: string;
  url: string;
  durationSec: number;
  checks: CheckCounts & {
    items: CheckSummary[];
  };
  failedRunLogs: FailedRunLog[];
}

export type CliOptions = {
  pr?: string;
  repo?: string;
  watch: boolean;
  intervalSec: number;
  timeoutSec: number;
  logTail: number;
  allChecks: boolean;
  json: boolean;
};

export type CliErrorCode = "usage" | "missing_dep" | "gh" | "parse";

export type CliError = {
  error: string;
  code: CliErrorCode;
  hint: string;
};

export type ParseResult =
  | { ok: true; kind: "help" }
  | { ok: true; kind: "check-deps"; json: boolean }
  | { ok: true; kind: "run"; options: CliOptions }
  | { ok: false; code: "usage"; message: string; hint: string; json: boolean };

export type PrViewPayload = Omit<PrStatusSummary, "durationSec" | "checks" | "failedRunLogs">;

export type JsonParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type GhResult = {
  status: number;
  stdout: string;
  stderr: string;
  missingBinary?: boolean;
};

export type ChecksInterpretation =
  | { ok: true; checks: CheckSummary[] }
  | { ok: false; code: "parse" | "gh"; error: string };

const DEFAULT_INTERVAL_SEC = 15;
const DEFAULT_TIMEOUT_SEC = 900;
const DEFAULT_LOG_TAIL = 40;
const USAGE_EXAMPLE = "bun skills/pr-status/scripts/pr-status.ts --pr 42 --repo owner/name";

export const MISSING_GH_HINT = [
  "Install GitHub CLI (gh), then run: bun skills/pr-status/scripts/pr-status.ts --check-deps",
  "  Windows: winget install --exact --id GitHub.cli",
  "  macOS:   brew install gh",
  "  Linux:   sudo apt install gh",
  "Then authenticate: gh auth login",
].join("\n");

export const HELP_TEXT = `pr-status - compact GitHub PR and CI summary with failing log tails only

Usage:
  bun skills/pr-status/scripts/pr-status.ts [--pr <number>] [options]
  bun skills/pr-status/scripts/pr-status.ts [pr-number] [options]
  bun skills/pr-status/scripts/pr-status.ts --check-deps [--json]

Options:
  --pr <number>         Target PR number (default: current branch PR via gh)
  --repo <owner/name>   Target repository (default: current git repo via gh)
  --watch               Poll until checks settle or --timeout is reached
  --interval <sec>      Poll interval in seconds, 5..300 (default: ${DEFAULT_INTERVAL_SEC})
  --timeout <sec>       Max total watch duration in seconds, 10..3600 (default: ${DEFAULT_TIMEOUT_SEC})
  --log-tail <n>        Max lines kept per failing run log, 5..400 (default: ${DEFAULT_LOG_TAIL})
  --all-checks          Include passing and skipped checks in output
  --json                Emit machine-readable JSON (errors go to stderr as JSON)
  --check-deps          Verify gh is available on PATH and exit
  --help, -h            Show this help text

Examples:
  bun skills/pr-status/scripts/pr-status.ts --check-deps
  bun skills/pr-status/scripts/pr-status.ts
  bun skills/pr-status/scripts/pr-status.ts --pr 42
  bun skills/pr-status/scripts/pr-status.ts --pr 42 --repo owner/name --json
  bun skills/pr-status/scripts/pr-status.ts --pr 42 --watch --interval 15 --timeout 600
  bun skills/pr-status/scripts/pr-status.ts --pr 42 --all-checks --log-tail 80

Exit codes:
  0  PR checks all passing (or --help / --check-deps)
  1  One or more checks failed or canceled
  2  Usage, missing dependency, parse, or gh error
  8  One or more checks still pending (non-watch or --timeout reached)
`;

const CLEANUP_MARKER_RE = /Cleaning up orphan processes|Removing credentials config|Post job cleanup/;
const ERROR_LINE_RE = /##\[error\]|Process completed with exit code|AssertionError|\bFAIL\b|\berror:/i;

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
        hint: `Example: bun skills/pr-status/scripts/pr-status.ts ${flag} ${min}`,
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
        message: `Invalid ${flag} value "${raw}" (expected integer ${min}..${max}).`,
        hint: `Example: bun skills/pr-status/scripts/pr-status.ts ${flag} ${min}`,
        json,
      },
    };
  }
  return { ok: true, value: n };
}

export function parseArgs(argv: string[]): ParseResult {
  const json = argv.includes("--json");
  if (argv.includes("--help") || argv.includes("-h")) {
    return { ok: true, kind: "help" };
  }
  if (argv.includes("--check-deps")) {
    return { ok: true, kind: "check-deps", json };
  }
  let pr: string | undefined;
  let repo: string | undefined;
  let watch = false;
  let intervalSec = DEFAULT_INTERVAL_SEC;
  let timeoutSec = DEFAULT_TIMEOUT_SEC;
  let logTail = DEFAULT_LOG_TAIL;
  let allChecks = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--json":
        break;
      case "--watch":
        watch = true;
        break;
      case "--all-checks":
        allChecks = true;
        break;
      case "--pr": {
        const value = argv[++i];
        if (isFlagValueMissing(value)) {
          return {
            ok: false,
            code: "usage",
            message: "Missing value for --pr.",
            hint: `Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (pr !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Multiple PR targets specified ("${pr}" and "${value}").`,
            hint: `Pass a single PR target, e.g. ${USAGE_EXAMPLE}`,
            json,
          };
        }
        pr = value;
        break;
      }
      case "--repo": {
        const value = argv[++i];
        if (isFlagValueMissing(value)) {
          return {
            ok: false,
            code: "usage",
            message: "Missing value for --repo.",
            hint: `Example: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        repo = value;
        break;
      }
      case "--interval": {
        const parsed = parseBoundedInt("--interval", argv[++i], 5, 300, json);
        if (!parsed.ok) return parsed.error;
        intervalSec = parsed.value;
        break;
      }
      case "--timeout": {
        const parsed = parseBoundedInt("--timeout", argv[++i], 10, 3600, json);
        if (!parsed.ok) return parsed.error;
        timeoutSec = parsed.value;
        break;
      }
      case "--log-tail": {
        const parsed = parseBoundedInt("--log-tail", argv[++i], 5, 400, json);
        if (!parsed.ok) return parsed.error;
        logTail = parsed.value;
        break;
      }
      default:
        if (arg.startsWith("-")) {
          return {
            ok: false,
            code: "usage",
            message: `Unknown flag "${arg}".`,
            hint: `Run with --help, or use: ${USAGE_EXAMPLE}`,
            json,
          };
        }
        if (pr !== undefined) {
          return {
            ok: false,
            code: "usage",
            message: `Unexpected extra PR argument "${arg}" (already targeting "${pr}").`,
            hint: `Pass a single PR target, e.g. ${USAGE_EXAMPLE}`,
            json,
          };
        }
        pr = arg;
    }
  }

  return {
    ok: true,
    kind: "run",
    options: { pr, repo, watch, intervalSec, timeoutSec, logTail, allChecks, json },
  };
}

export function parseRunId(link: string | null): string | null {
  if (!link) return null;
  const match = link.match(/\/actions\/runs\/(\d+)/);
  return match ? match[1] : null;
}

export function summarizeChecks(checks: CheckSummary[]): CheckCounts {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const c of checks) {
    switch (c.bucket) {
      case "pass":
      case "skipping":
        passed++;
        break;
      case "fail":
      case "cancel":
        failed++;
        break;
      default:
        pending++;
    }
  }
  return { total: checks.length, passed, failed, pending };
}

export function extractFailureWindow(text: string, maxLines: number): string {
  const rawLines = text.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const cleanupIdx = rawLines.findIndex((line) => CLEANUP_MARKER_RE.test(line));
  const lines = cleanupIdx > 0 ? rawLines.slice(0, cleanupIdx) : rawLines;
  if (lines.length <= maxLines) return lines.join("\n");

  const hitIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_LINE_RE.test(lines[i])) hitIndices.push(i);
  }
  if (hitIndices.length === 0) {
    return [`... (${lines.length - maxLines} earlier lines omitted)`, ...lines.slice(-maxLines)].join("\n");
  }

  const keep = new Set<number>();
  for (const idx of hitIndices.slice(-4)) {
    for (let j = Math.max(0, idx - 3); j <= Math.min(lines.length - 1, idx + 3); j++) {
      keep.add(j);
    }
  }
  const sorted = [...keep].toSorted((a, b) => a - b);
  const selected = sorted.length > maxLines ? sorted.slice(-maxLines) : sorted;
  const out: string[] = [];
  let prev = -2;
  for (const idx of selected) {
    if (prev !== -2 && idx > prev + 1) out.push("...");
    out.push(lines[idx]);
    prev = idx;
  }
  return out.join("\n");
}

export function formatHuman(summary: PrStatusSummary): string {
  const lines = [
    `PR #${summary.number} [${summary.state}] ${summary.title}`,
    `url: ${summary.url}`,
    `branch: ${summary.headRefName} -> ${summary.baseRefName} | mergeable=${summary.mergeable} (${summary.mergeStateStatus})`,
    `checks: ${summary.checks.passed}/${summary.checks.total} passed, ${summary.checks.failed} failed, ${summary.checks.pending} pending`,
    `duration: ${summary.durationSec}s`,
  ];
  for (const c of summary.checks.items) {
    lines.push(`  - [${c.bucket}] ${c.name} (${c.state})${c.workflow ? ` [${c.workflow}]` : ""}`);
  }
  for (const f of summary.failedRunLogs) {
    lines.push(`\n--- failed log tail: run ${f.runId} (${f.job}) ---`);
    lines.push(f.tail);
  }
  return lines.join("\n");
}

export function formatError(err: CliError, json: boolean): string {
  if (json) {
    return JSON.stringify(err, null, 2);
  }
  return `Error: ${err.error}\n  ${err.hint}`;
}

function fail(err: CliError, json: boolean): never {
  console.error(formatError(err, json));
  process.exit(2);
}

function runGh(args: string[]): GhResult {
  try {
    const proc = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" });
    return {
      status: proc.exitCode ?? 2,
      stdout: proc.stdout.toString("utf8"),
      stderr: proc.stderr.toString("utf8"),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { status: 127, stdout: "", stderr: "gh CLI not found on PATH", missingBinary: true };
    }
    return { status: 2, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
}

export function checkDeps(
  json: boolean,
  ghAvailable: boolean = Bun.which("gh") !== null,
): { exitCode: 0 | 2; stream: "stdout" | "stderr"; output: string } {
  if (ghAvailable) {
    return {
      exitCode: 0,
      stream: "stdout",
      output: json ? JSON.stringify({ ok: true, gh: true }) : "gh: ok",
    };
  }
  const err: CliError = {
    error: "gh CLI not found on PATH.",
    code: "missing_dep",
    hint: MISSING_GH_HINT,
  };
  return {
    exitCode: 2,
    stream: "stderr",
    output: formatError(err, json),
  };
}

function ghErrorHint(res: GhResult): string {
  if (res.missingBinary) {
    return MISSING_GH_HINT;
  }
  const combined = `${res.stderr}\n${res.stdout}`.toLowerCase();
  if (combined.includes("auth") || combined.includes("gh auth login")) {
    return "Authenticate first: gh auth login";
  }
  if (combined.includes("no pull requests found")) {
    return `Specify a PR explicitly: ${USAGE_EXAMPLE}`;
  }
  return `Verify repo/PR and auth: gh auth status && ${USAGE_EXAMPLE}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePrViewJson(raw: string): JsonParseResult<PrViewPayload> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (!isRecord(data)) {
    return { ok: false, error: "Expected JSON object from gh pr view." };
  }
  if (typeof data.number !== "number" || !Number.isInteger(data.number)) {
    return { ok: false, error: "Expected integer field 'number' from gh pr view." };
  }
  const stringFields = [
    "title",
    "state",
    "mergeStateStatus",
    "mergeable",
    "headRefName",
    "baseRefName",
    "url",
  ] as const;
  for (const field of stringFields) {
    if (typeof data[field] !== "string") {
      return { ok: false, error: `Expected string field '${field}' from gh pr view.` };
    }
  }
  return {
    ok: true,
    value: {
      number: data.number,
      title: data.title as string,
      state: data.state as string,
      mergeStateStatus: data.mergeStateStatus as string,
      mergeable: data.mergeable as string,
      headRefName: data.headRefName as string,
      baseRefName: data.baseRefName as string,
      url: data.url as string,
    },
  };
}

export function parsePrChecksJson(raw: string): JsonParseResult<CheckSummary[]> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (!Array.isArray(data)) {
    return { ok: false, error: "Expected JSON array from gh pr checks." };
  }
  const out: CheckSummary[] = [];
  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    if (!isRecord(item)) {
      return { ok: false, error: `Expected check object at index ${i}.` };
    }
    if (typeof item.name !== "string" || typeof item.state !== "string" || typeof item.bucket !== "string") {
      return { ok: false, error: `Expected string fields name/state/bucket at check index ${i}.` };
    }
    if (item.workflow !== null && item.workflow !== undefined && typeof item.workflow !== "string") {
      return { ok: false, error: `Expected string or null field 'workflow' at check index ${i}.` };
    }
    if (item.link !== null && item.link !== undefined && typeof item.link !== "string") {
      return { ok: false, error: `Expected string or null field 'link' at check index ${i}.` };
    }
    out.push({
      name: item.name,
      state: item.state,
      bucket: item.bucket,
      workflow: typeof item.workflow === "string" ? item.workflow : null,
      link: typeof item.link === "string" ? item.link : null,
    });
  }
  return { ok: true, value: out };
}

export function interpretChecksResult(res: GhResult): ChecksInterpretation {
  const trimmed = res.stdout.trim();
  const noChecks = res.stderr.toLowerCase().includes("no checks reported");
  if (res.status === 0 || res.status === 1 || res.status === 8) {
    if (trimmed.length === 0 && noChecks) return { ok: true, checks: [] };
    if (trimmed.startsWith("[")) {
      const parsed = parsePrChecksJson(trimmed);
      if (!parsed.ok) return { ok: false, code: "parse", error: parsed.error };
      return { ok: true, checks: parsed.value };
    }
    if (res.status === 0 && trimmed.length === 0) return { ok: true, checks: [] };
    return { ok: false, code: "gh", error: res.stderr.trim() || trimmed };
  }
  if (noChecks) return { ok: true, checks: [] };
  return { ok: false, code: "gh", error: res.stderr.trim() || trimmed };
}

function fetchStatus(opts: CliOptions, startedAtMs: number): { summary: PrStatusSummary; exitCode: number } {
  const repoArgs = opts.repo ? ["-R", opts.repo] : [];
  const viewArgs = [
    "pr",
    "view",
    ...(opts.pr ? [opts.pr] : []),
    ...repoArgs,
    "--json",
    "number,title,state,mergeStateStatus,mergeable,headRefName,baseRefName,url",
  ];
  const viewRes = runGh(viewArgs);
  if (viewRes.status !== 0) {
    fail(
      {
        error: `gh pr view failed: ${viewRes.stderr.trim() || viewRes.stdout.trim()}`,
        code: viewRes.missingBinary ? "missing_dep" : "gh",
        hint: ghErrorHint(viewRes),
      },
      opts.json,
    );
  }

  const prParsed = parsePrViewJson(viewRes.stdout);
  if (!prParsed.ok) {
    fail(
      {
        error: `Failed to parse gh pr view JSON: ${prParsed.error}`,
        code: "parse",
        hint: `Re-run with: gh pr view${opts.pr ? ` ${opts.pr}` : ""}${opts.repo ? ` -R ${opts.repo}` : ""} --json number,url`,
      },
      opts.json,
    );
  }
  const pr = prParsed.value;

  const checksArgs = ["pr", "checks", String(pr.number), ...repoArgs, "--json", "name,state,bucket,workflow,link"];
  const checksRes = runGh(checksArgs);
  // gh pr checks exits 0 (pass), 1 (fail), 8 (pending) while still returning valid JSON.
  const interpreted = interpretChecksResult(checksRes);
  if (!interpreted.ok) {
    if (interpreted.code === "parse") {
      fail(
        {
          error: `Failed to parse gh pr checks JSON: ${interpreted.error}`,
          code: "parse",
          hint: `Re-run with: gh pr checks ${pr.number}${opts.repo ? ` -R ${opts.repo}` : ""}`,
        },
        opts.json,
      );
    }
    fail(
      {
        error: `gh pr checks failed: ${interpreted.error}`,
        code: "gh",
        hint: ghErrorHint(checksRes),
      },
      opts.json,
    );
  }
  const rawChecks = interpreted.checks;

  const counts = summarizeChecks(rawChecks);
  const failedRunIds = new Map<string, string>();
  for (const c of rawChecks) {
    if (c.bucket === "fail" || c.bucket === "cancel") {
      const id = parseRunId(c.link);
      if (id && !failedRunIds.has(id)) failedRunIds.set(id, c.name);
    }
  }

  const failedRunLogs: FailedRunLog[] = [];
  for (const [runId, job] of failedRunIds) {
    const logRes = runGh(["run", "view", runId, ...repoArgs, "--log-failed"]);
    const body = logRes.status === 0 ? logRes.stdout : logRes.stderr;
    failedRunLogs.push({ runId, job, tail: extractFailureWindow(body.trim() || "(empty log)", opts.logTail) });
  }

  const items = opts.allChecks ? rawChecks : rawChecks.filter((c) => c.bucket !== "pass" && c.bucket !== "skipping");

  const durationSec = Math.max(0, Math.round((Date.now() - startedAtMs) / 1000));
  const summary: PrStatusSummary = {
    ...pr,
    durationSec,
    checks: { ...counts, items },
    failedRunLogs,
  };

  const exitCode = counts.failed > 0 ? 1 : counts.pending > 0 ? 8 : 0;
  return { summary, exitCode };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    fail({ error: parsed.message, code: parsed.code, hint: parsed.hint }, parsed.json);
  }
  if (parsed.kind === "help") {
    process.stdout.write(HELP_TEXT);
    process.exit(0);
  }
  if (parsed.kind === "check-deps") {
    const dep = checkDeps(parsed.json);
    const stream = dep.stream === "stdout" ? process.stdout : process.stderr;
    stream.write(`${dep.output}\n`);
    process.exit(dep.exitCode);
  }

  const opts = parsed.options;
  const startedAtMs = Date.now();
  const deadlineMs = startedAtMs + opts.timeoutSec * 1000;

  let result = fetchStatus(opts, startedAtMs);
  while (opts.watch && result.exitCode === 8) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      if (!opts.json) {
        console.error(
          `Watch timeout reached after ${opts.timeoutSec}s with ${result.summary.checks.pending} check(s) still pending.`,
        );
      }
      break;
    }
    const sleepMs = Math.min(opts.intervalSec * 1000, remainingMs);
    if (!opts.json) {
      console.error(
        `Pending: ${result.summary.checks.pending}/${result.summary.checks.total} checks. Sleeping ${Math.round(sleepMs / 1000)}s...`,
      );
    }
    await Bun.sleep(sleepMs);
    result = fetchStatus({ ...opts, pr: String(result.summary.number) }, startedAtMs);
  }

  if (opts.json) {
    console.log(JSON.stringify(result.summary, null, 2));
  } else {
    console.log(formatHuman(result.summary));
  }
  process.exit(result.exitCode);
}

if (import.meta.main) {
  main();
}
