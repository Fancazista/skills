import { resolve } from "node:path";

type HookInput = {
  toolCall?: {
    name?: string;
    args?: {
      CommandLine?: string;
    };
  };
};

export type HookDecision = { decision: "allow" } | { decision: "deny"; reason: string };

type CommandSegment = {
  raw: string;
  setsAllowEnv: boolean;
  runsPrStatus: boolean;
  ghViolation: "pr checks" | "run view --log" | null;
};

const ALLOW: HookDecision = { decision: "allow" };
const LEADING_ENV_ASSIGN_RE =
  /^\s*(?:env\s+)?(?:FANCA_ALLOW_RAW_GH=1|\$env:FANCA_ALLOW_RAW_GH\s*=\s*['"]?1['"]?)(?:$|\s)/i;
const LEADING_WRAPPER_RE = /^(?:\s*(?:cmd(?:\.exe)?\s+\/[cC]\s+|&\s*|\$\())+/i;
const SEGMENT_SPLIT_RE = /\r?\n|&&|\|\||[;|&]|\$\(/;
const RUNS_PR_STATUS_RE = /^\s*(?:env\s+\S+=\S+\s+)*(?:bun|node)(?:\.exe)?\s+["']?[^"']*pr-status\.ts["']?(?:$|\s)/i;
const GH_PR_CHECKS_RE = /^\s*(?:env\s+\S+=\S+\s+)*gh(?:\.exe)?\s+pr\s+checks\b/i;
const GH_RUN_VIEW_LOG_RE = /^\s*(?:env\s+\S+=\S+\s+)*gh(?:\.exe)?\s+run\s+view\b.*?(?:--log-failed|--log)\b/i;
const HELP_FLAG_RE = /(?:^|\s)(?:--help|-h)(?:$|\s)/;

function toPosixPath(p: string): string {
  return p.replaceAll("\\", "/");
}

function buildDenyReason(pluginRoot: string): string {
  const scriptPath = `${toPosixPath(pluginRoot).replace(/\/+$/, "")}/skills/pr-status/scripts/pr-status.ts`;
  return [
    "Use fanca's pr-status CLI instead of raw `gh pr checks` or `gh run view --log`:",
    `  bun "${scriptPath}" [--pr <n>] [--repo <owner/name>] [--watch] [--json]`,
    "To intentionally run raw gh, prefix with FANCA_ALLOW_RAW_GH=1 (or $env:FANCA_ALLOW_RAW_GH=1; in PowerShell).",
  ].join("\n");
}

function normalizeSegment(raw: string): string {
  let text = raw.trim();
  while (LEADING_WRAPPER_RE.test(text)) {
    text = text.replace(LEADING_WRAPPER_RE, "").trim();
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/^\)+|\)+$/g, "").trim();
}

export function parseSegments(commandLine: string): CommandSegment[] {
  const parts = commandLine.split(SEGMENT_SPLIT_RE);
  return parts.map((raw) => {
    const normalized = normalizeSegment(raw);
    const setsAllowEnv = LEADING_ENV_ASSIGN_RE.test(normalized);
    const body = setsAllowEnv ? normalized.replace(LEADING_ENV_ASSIGN_RE, "").trim() : normalized;
    const runsPrStatus = RUNS_PR_STATUS_RE.test(body);
    let ghViolation: CommandSegment["ghViolation"] = null;
    if (!runsPrStatus && !HELP_FLAG_RE.test(body)) {
      if (GH_PR_CHECKS_RE.test(body)) ghViolation = "pr checks";
      else if (GH_RUN_VIEW_LOG_RE.test(body)) ghViolation = "run view --log";
    }
    return { raw, setsAllowEnv, runsPrStatus, ghViolation };
  });
}

export function evaluateCommand(commandLine: string, pluginRoot: string): HookDecision {
  if (!commandLine || commandLine.trim().length === 0) return ALLOW;

  let allowFromPrevious = false;
  for (const seg of parseSegments(commandLine)) {
    if (seg.setsAllowEnv && seg.ghViolation === null) {
      allowFromPrevious = true;
      continue;
    }
    if (seg.ghViolation !== null && !seg.setsAllowEnv && !allowFromPrevious) {
      return { decision: "deny", reason: buildDenyReason(pluginRoot) };
    }
  }
  return ALLOW;
}

export function parseHookInput(raw: string): HookInput | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as HookInput;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const raw = await new Response(Bun.stdin.stream()).text();
  const input = parseHookInput(raw);
  if (input === null) {
    process.stdout.write(JSON.stringify(ALLOW));
    return;
  }

  const commandLine = input.toolCall?.args?.CommandLine ?? "";
  const pluginRoot = process.env.PLUGIN_ROOT ?? resolve(import.meta.dir, "..");
  const decision = evaluateCommand(commandLine, pluginRoot);
  process.stdout.write(JSON.stringify(decision));
}

if (import.meta.main) {
  main();
}
