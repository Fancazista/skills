import { resolve } from "node:path";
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
  runsJsonq: boolean;
  violatesInlineJson: boolean;
};

const { psRe: LEADING_PS_ALLOW_ENV_RE, posixRe: LEADING_POSIX_ALLOW_ENV_RE } =
  buildAllowEnvRegexes("FANCA_ALLOW_RAW_JSON");
const RUNS_JSONQ_RE = new RegExp(
  `^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("(?:bun|node)(?:\\.exe)?")}\\s+(?:"[^"]*jsonq\\.ts"|'[^']*jsonq\\.ts'|[^\\s"']*jsonq\\.ts)(?:$|\\s)`,
  "i",
);
const PY_INLINE_C_RE = new RegExp(
  `^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("(?:python(?:\\d+(?:\\.\\d+)*)?|py)(?:\\.exe)?")}(?:\\s+(?:-[XW]\\s+\\S+|-[A-Za-z0-9.]+))*\\s+-[A-Za-z]*c\\b`,
  "i",
);
const PY_JSON_USAGE_RE =
  /\b(?:import\s+(?:[\w.]+,\s*)*json\b|from\s+json\s+import\b|__import__\s*\(\s*['"]json['"]\s*\)|json\.loads?\b|json\.dumps?\b)/;
const JS_INLINE_E_RE = new RegExp(
  `^(?:env\\s+\\S+=\\S+\\s+)*${binPattern("(?:node|bun)(?:\\.exe)?")}(?:\\s+(?:--[A-Za-z0-9-]+(?:=\\S+)?|-[A-Za-z0-9]+))*\\s+(?:-e|--eval|-p|--print)\\b`,
  "i",
);
const JS_JSON_USAGE_RE = /\bJSON\.parse\b/;
const PS_CONVERT_FROM_JSON_RE = /^(?:Microsoft\.PowerShell\.Utility\\)?ConvertFrom-Json\b/i;
const HELP_FLAG_RE = /(?:^|\s)(?:--help|-h)(?:$|\s)/;
const isAllowEnv = (text: string): boolean =>
  LEADING_PS_ALLOW_ENV_RE.test(text) || LEADING_POSIX_ALLOW_ENV_RE.test(text);

function isJqAvailable(): boolean {
  return Bun.which("jq") !== null;
}

function buildDenyReason(pluginRoot: string, jqAvailable: boolean): string {
  const scriptPath = `${toPosixPath(pluginRoot).replace(/\/+$/, "")}/skills/jsonq/scripts/jsonq.ts`;
  const lines = [
    "Use fanca's jsonq CLI instead of inline python -c, python3 -c, py -c, node -e/--eval/-p/--print, bun -e/--eval/-p/--print, or ConvertFrom-Json for JSON and JSONL parsing:",
    `  bun "${scriptPath}" --path <file> [--keys | --get <expr> | --count] [--head <n>]`,
    "To run inline JSON parsing, prefix the command with FANCA_ALLOW_RAW_JSON=1, or $env:FANCA_ALLOW_RAW_JSON=1; in PowerShell.",
  ];
  if (!jqAvailable) {
    lines.push(
      "jq is not on PATH. Install jq:",
      "  Windows: winget install --exact --id jqlang.jq",
      "  macOS:   brew install jq",
      "  Linux:   sudo apt install jq",
    );
  }
  return lines.join("\n");
}

function isInlineJsonViolation(body: string): boolean {
  if (PY_INLINE_C_RE.test(body) && PY_JSON_USAGE_RE.test(body)) return true;
  if (JS_INLINE_E_RE.test(body) && JS_JSON_USAGE_RE.test(body)) return true;
  if (PS_CONVERT_FROM_JSON_RE.test(body.replaceAll("`", ""))) return true;
  return false;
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
    const runsJsonq = RUNS_JSONQ_RE.test(body);
    const violatesInlineJson = !runsJsonq && !HELP_FLAG_RE.test(body) && isInlineJsonViolation(body);
    return { raw, setsAllowEnv, persistsAllowEnv, runsJsonq, violatesInlineJson };
  });
}

export function evaluateCommand(commandLine: string, pluginRoot: string, jqAvailable = isJqAvailable()): HookDecision {
  if (!commandLine || commandLine.trim().length === 0) return ALLOW;

  let allowFromPrevious = false;
  for (const seg of parseSegments(commandLine)) {
    if (seg.persistsAllowEnv) {
      allowFromPrevious = true;
      continue;
    }
    if (seg.violatesInlineJson && !seg.setsAllowEnv && !allowFromPrevious) {
      return { decision: "deny", reason: buildDenyReason(pluginRoot, jqAvailable) };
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
