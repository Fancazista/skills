import { resolve } from "node:path";

type HookInput = {
  toolCall?: {
    name?: string;
    args?: {
      CommandLine?: string;
    };
  };
};

export type HookDecision =
  | { decision: "allow" }
  | { decision: "deny"; reason: string };

const ALLOW: HookDecision = { decision: "allow" };
const ESCAPE_RE = /(?:^|[\s;&|])(?:FANCA_ALLOW_RAW_GH=1|\$env:FANCA_ALLOW_RAW_GH\s*=\s*['"]?1['"]?)(?:$|[\s;&|])/;
const SEGMENT_SPLIT_RE = /\r?\n|&&|\|\||[;|&]/;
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

export function evaluateCommand(commandLine: string, pluginRoot: string): HookDecision {
  if (!commandLine || commandLine.trim().length === 0) return ALLOW;
  if (ESCAPE_RE.test(commandLine)) return ALLOW;
  if (commandLine.includes("pr-status.ts")) return ALLOW;

  const segments = commandLine.split(SEGMENT_SPLIT_RE);
  for (const segment of segments) {
    if (HELP_FLAG_RE.test(segment)) continue;
    if (GH_PR_CHECKS_RE.test(segment) || GH_RUN_VIEW_LOG_RE.test(segment)) {
      return { decision: "deny", reason: buildDenyReason(pluginRoot) };
    }
  }
  return ALLOW;
}

async function main(): Promise<void> {
  const raw = await new Response(Bun.stdin.stream()).text();
  let input: HookInput;
  try {
    input = JSON.parse(raw) as HookInput;
  } catch {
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
