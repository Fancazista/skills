import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { evaluateCommand, parseHookInput } from "./hook-pr-guard";

const ROOT = "C:/Users/example/.gemini/config/plugins/fanca";
const SCRIPT_PATH = resolve(import.meta.dir, "hook-pr-guard.ts");
const REPO_ROOT = resolve(import.meta.dir, "..").replaceAll("\\", "/");

function runHook(stdin: string, envOverrides: Record<string, string> = {}): { exitCode: number; stdout: string } {
  const proc = Bun.spawnSync([process.execPath, SCRIPT_PATH], {
    stdin: Buffer.from(stdin, "utf8"),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...envOverrides },
  });
  return { exitCode: proc.exitCode ?? 1, stdout: proc.stdout.toString("utf8") };
}

describe("evaluateCommand", () => {
  it("splits deny reasons by violation and appends gh install hints when gh is missing", () => {
    const checks = evaluateCommand("gh pr checks 42", ROOT, true);
    expect(checks.decision).toBe("deny");
    if (checks.decision === "deny") {
      expect(checks.reason).toContain(`${ROOT}/skills/pr-status/scripts/pr-status.ts`);
      expect(checks.reason).toContain("--all-checks");
      expect(checks.reason).not.toContain("GitHub.cli");
    }

    const checksMissing = evaluateCommand("gh pr checks 42", ROOT, false);
    expect(checksMissing.decision).toBe("deny");
    if (checksMissing.decision === "deny") {
      expect(checksMissing.reason).toContain("GitHub.cli");
      expect(checksMissing.reason).toContain("gh auth login");
    }

    const logs = evaluateCommand("gh run view 12345 --log-failed", ROOT, true);
    expect(logs.decision).toBe("deny");
    if (logs.decision === "deny") {
      expect(logs.reason).toContain(`${ROOT}/skills/pr-status/scripts/pr-status.ts`);
      expect(logs.reason).toContain("--log-tail");
    }
  });

  it("denies raw gh pr checks and gh run view --log commands", () => {
    const checks = evaluateCommand("gh pr checks 42", ROOT);
    expect(checks.decision).toBe("deny");
    if (checks.decision === "deny") {
      expect(checks.reason).toContain(`${ROOT}/skills/pr-status/scripts/pr-status.ts`);
      expect(checks.reason).toContain("FANCA_ALLOW_RAW_GH=1");
    }

    const denied = [
      "gh pr checks --watch",
      "git status && gh run view 12345 --log-failed",
      "gh.exe run view 12345 --log",
      "echo FANCA_ALLOW_RAW_GH=1 && gh pr checks",
      "echo pr-status.ts && gh pr checks",
      'cmd /c "gh pr checks"',
      'cmd /d /s /c "echo ok && gh pr checks"',
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "gh pr checks 42"',
      'pwsh -NoProfile -c "gh run view 123 --log-failed"',
      'bash -lc "gh pr checks 42"',
      "sh -c 'gh run view 123 --log'",
      "$(gh pr checks)",
      "{ gh pr checks; }",
      "if ($true) { gh pr checks }",
      "foreach ($n in 1..2) { gh pr checks $n }",
      "if ($false) { echo ok } else { gh run view 123 --log }",
      "try { gh pr checks } catch { echo fail }",
      "1..2 | ForEach-Object { gh pr checks $_ }",
      "$out = (gh pr checks)",
      "powershell -Command \"& 'gh' pr checks\"",
    ];
    for (const cmd of denied) {
      expect(evaluateCommand(cmd, ROOT).decision, cmd).toBe("deny");
    }
  });

  it("scopes POSIX FANCA_ALLOW_RAW_GH=1 to its own segment while PowerShell $env carries over", () => {
    expect(evaluateCommand("FANCA_ALLOW_RAW_GH=1 gh pr checks 42 && gh pr checks 43", ROOT).decision).toBe("deny");
    expect(evaluateCommand("FANCA_ALLOW_RAW_GH=1 echo ok && gh pr checks 42", ROOT).decision).toBe("deny");
    expect(evaluateCommand("FANCA_ALLOW_RAW_GH=1 && gh pr checks 42", ROOT).decision).toBe("deny");
    expect(evaluateCommand("FANCA_ALLOW_RAW_GH=1 gh pr checks 42 | gh run view 1 --log", ROOT).decision).toBe("deny");
    expect(evaluateCommand("$env:FANCA_ALLOW_RAW_GH=1; echo ok; gh pr checks 42", ROOT)).toEqual({
      decision: "allow",
    });
  });

  it("unwraps nested wrappers past depth 4 up to MAX_WRAPPER_DEPTH", () => {
    let deep = "gh pr checks";
    for (let i = 0; i < 6; i++) {
      deep = `bash -c ${JSON.stringify(deep)}`;
    }
    expect(evaluateCommand(deep, ROOT).decision).toBe("deny");
  });

  it("allows escape hatches, help flags, and pr-status invocations", () => {
    expect(evaluateCommand("FANCA_ALLOW_RAW_GH=1 gh pr checks 42", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("$env:FANCA_ALLOW_RAW_GH=1; gh run view 123 --log-failed", ROOT)).toEqual({
      decision: "allow",
    });
    expect(evaluateCommand("$env:FANCA_ALLOW_RAW_GH='1'; gh pr checks", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("gh pr checks --help", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("gh run view -h", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand(`bun "${ROOT}/skills/pr-status/scripts/pr-status.ts" --pr 42`, ROOT)).toEqual({
      decision: "allow",
    });
  });

  it("does not trigger on non-command mentions or unrelated gh commands", () => {
    expect(evaluateCommand('rg "gh pr checks" README.md', ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("gh pr view 42 --json url", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("gh run list --limit 5", ROOT)).toEqual({ decision: "allow" });
    expect(evaluateCommand("", ROOT)).toEqual({ decision: "allow" });
  });

  it("normalizes Windows backslashes in PLUGIN_ROOT", () => {
    const res = evaluateCommand("gh pr checks", "C:\\Users\\alice\\.gemini\\config\\plugins\\fanca");
    expect(res.decision).toBe("deny");
    if (res.decision === "deny") {
      expect(res.reason).toContain("C:/Users/alice/.gemini/config/plugins/fanca/skills/pr-status/scripts/pr-status.ts");
    }
  });
});

describe("parseHookInput", () => {
  it("parses valid JSON objects and returns null for empty, malformed, non-object, or non-string CommandLine payloads", () => {
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":"gh pr checks"}}}')).toEqual({
      toolCall: { args: { CommandLine: "gh pr checks" } },
    });
    expect(parseHookInput("")).toBeNull();
    expect(parseHookInput("{not json")).toBeNull();
    expect(parseHookInput("[]")).toBeNull();
    expect(parseHookInput("null")).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":123}}}')).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":["gh","pr","checks"]}}}')).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":null}}}')).toBeNull();
  });
});

describe("hook CLI", () => {
  it("allows non-string CommandLine with exit 0 and treats blank PLUGIN_ROOT as unset", () => {
    const nonStr = runHook('{"toolCall":{"args":{"CommandLine":123}}}');
    expect(nonStr.exitCode).toBe(0);
    expect(JSON.parse(nonStr.stdout)).toEqual({ decision: "allow" });

    for (const root of ["", "   "]) {
      const blankRoot = runHook('{"toolCall":{"args":{"CommandLine":"gh pr checks"}}}', {
        PLUGIN_ROOT: root,
      });
      expect(blankRoot.exitCode).toBe(0);
      const parsed = JSON.parse(blankRoot.stdout);
      expect(parsed.decision).toBe("deny");
      expect(parsed.reason).toContain(`${REPO_ROOT}/skills/pr-status/scripts/pr-status.ts`);
    }
  });
});
