import { describe, expect, it } from "bun:test";
import { evaluateCommand, parseHookInput } from "./hook-pr-guard";

const ROOT = "C:/Users/example/.gemini/config/plugins/fanca";

describe("evaluateCommand", () => {
  it("denies raw gh pr checks and gh run view --log commands", () => {
    const checks = evaluateCommand("gh pr checks 42", ROOT);
    expect(checks.decision).toBe("deny");
    if (checks.decision === "deny") {
      expect(checks.reason).toContain(`${ROOT}/skills/pr-status/scripts/pr-status.ts`);
      expect(checks.reason).toContain("FANCA_ALLOW_RAW_GH=1");
    }

    expect(evaluateCommand("gh pr checks --watch", ROOT).decision).toBe("deny");
    expect(evaluateCommand("git status && gh run view 12345 --log-failed", ROOT).decision).toBe("deny");
    expect(evaluateCommand("gh.exe run view 12345 --log", ROOT).decision).toBe("deny");
    expect(evaluateCommand("echo FANCA_ALLOW_RAW_GH=1 && gh pr checks", ROOT).decision).toBe("deny");
    expect(evaluateCommand("echo pr-status.ts && gh pr checks", ROOT).decision).toBe("deny");
    expect(evaluateCommand('cmd /c "gh pr checks"', ROOT).decision).toBe("deny");
    expect(evaluateCommand("$(gh pr checks)", ROOT).decision).toBe("deny");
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
  it("parses valid JSON objects and returns null for empty, malformed, or non-object payloads", () => {
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":"gh pr checks"}}}')).toEqual({
      toolCall: { args: { CommandLine: "gh pr checks" } },
    });
    expect(parseHookInput("")).toBeNull();
    expect(parseHookInput("{not json")).toBeNull();
    expect(parseHookInput("[]")).toBeNull();
    expect(parseHookInput("null")).toBeNull();
  });
});
