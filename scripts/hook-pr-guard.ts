import { resolve } from "node:path";
import { MISSING_GH_HINT } from "../skills/pr-status/scripts/pr-status";
import {
  ALLOW,
  binPattern,
  buildAllowEnvRegexes,
  expandSegments,
  type HookDecision,
  parseHookInput,
  resolvePluginRoot,
  toPosixPath,
} from "./hook-guard-lib";

export type { HookDecision } from "./hook-guard-lib";
export { parseHookInput } from "./hook-guard-lib";

type CommandSegment = {
  raw: string;
  setsAllowEnv: boolean;
  persistsAllowEnv: boolean;
  runsPrStatus: boolean;
  ghViolation: "pr checks" | "run view --log" | null;
};

const { psRe: LEADING_PS_ALLOW_ENV_RE, posixRe: LEADING_POSIX_ALLOW_ENV_RE } =
  buildAllowEnvRegexes("FANCA_ALLOW_RAW_GH");
const RUNS_PR_STATUS_RE = new RegExp(
  `^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("(?:bun|node)(?:\\.exe)?")}\\s+["']?[^"']*pr-status\\.ts["']?(?:$|\\s)`,
  "i",
);
const GH_PR_CHECKS_RE = new RegExp(`^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("gh(?:\\.exe)?")}\\s+pr\\s+checks\\b`, "i");
const GH_RUN_VIEW_LOG_RE = new RegExp(
  `^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("gh(?:\\.exe)?")}\\s+run\\s+view\\b.*?(?:--log-failed|--log)\\b`,
  "i",
);
const HELP_FLAG_RE = /(?:^|\s)(?:--help|-h)(?:$|\s)/;
const isAllowEnv = (text: string): boolean =>
  LEADING_PS_ALLOW_ENV_RE.test(text) || LEADING_POSIX_ALLOW_ENV_RE.test(text);

type GhViolation = "pr checks" | "run view --log";

function isGhAvailable(): boolean {
  return Bun.which("gh") !== null;
}

function buildDenyReason(pluginRoot: string, violation: GhViolation, ghAvailable: boolean): string {
  const scriptPath = `${toPosixPath(pluginRoot).replace(/\/+$/, "")}/skills/pr-status/scripts/pr-status.ts`;
  const lines =
    violation === "run view --log"
      ? [
          "Use fanca's pr-status CLI instead of raw `gh run view --log`:",
          `  bun "${scriptPath}" [--pr <n>] [--repo <owner/name>] [--log-tail <n>] [--json]`,
        ]
      : [
          "Use fanca's pr-status CLI instead of raw `gh pr checks`:",
          `  bun "${scriptPath}" [--pr <n>] [--repo <owner/name>] [--watch] [--all-checks] [--json]`,
        ];
  lines.push(
    "To run raw gh, prefix the command with FANCA_ALLOW_RAW_GH=1, or $env:FANCA_ALLOW_RAW_GH=1; in PowerShell.",
  );
  if (!ghAvailable) {
    lines.push(MISSING_GH_HINT);
  }
  return lines.join("\n");
}

export function parseSegments(commandLine: string): CommandSegment[] {
  return expandSegments(commandLine, isAllowEnv).map((raw) => {
    const persistsAllowEnv = LEADING_PS_ALLOW_ENV_RE.test(raw);
    const setsAllowEnv = persistsAllowEnv || LEADING_POSIX_ALLOW_ENV_RE.test(raw);
    const body = persistsAllowEnv
      ? raw.replace(LEADING_PS_ALLOW_ENV_RE, "").trim()
      : setsAllowEnv
        ? raw.replace(LEADING_POSIX_ALLOW_ENV_RE, "").trim()
        : raw;
    const runsPrStatus = RUNS_PR_STATUS_RE.test(body);
    let ghViolation: CommandSegment["ghViolation"] = null;
    if (!runsPrStatus && !HELP_FLAG_RE.test(body)) {
      if (GH_PR_CHECKS_RE.test(body)) ghViolation = "pr checks";
      else if (GH_RUN_VIEW_LOG_RE.test(body)) ghViolation = "run view --log";
    }
    return { raw, setsAllowEnv, persistsAllowEnv, runsPrStatus, ghViolation };
  });
}

export function evaluateCommand(
  commandLine: string,
  pluginRoot: string,
  ghAvailable: boolean = isGhAvailable(),
): HookDecision {
  if (!commandLine || commandLine.trim().length === 0) return ALLOW;

  let allowFromPrevious = false;
  for (const seg of parseSegments(commandLine)) {
    if (seg.persistsAllowEnv) {
      allowFromPrevious = true;
      continue;
    }
    if (seg.ghViolation !== null && !seg.setsAllowEnv && !allowFromPrevious) {
      return { decision: "deny", reason: buildDenyReason(pluginRoot, seg.ghViolation, ghAvailable) };
    }
  }
  return ALLOW;
}

async function main(): Promise<void> {
  const raw = await new Response(Bun.stdin.stream()).text();
  const input = parseHookInput(raw);
  if (input === null) {
    process.stdout.write(JSON.stringify(ALLOW));
    return;
  }

  const commandLine = input.toolCall?.args?.CommandLine ?? "";
  const pluginRoot = resolvePluginRoot(process.env.PLUGIN_ROOT, resolve(import.meta.dir, ".."));
  const decision = evaluateCommand(commandLine, pluginRoot);
  process.stdout.write(JSON.stringify(decision));
}

if (import.meta.main) {
  main();
}
