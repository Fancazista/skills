import { describe, expect, it } from "bun:test";
import {
  checkDeps,
  extractFailureWindow,
  formatError,
  formatHuman,
  HELP_TEXT,
  interpretChecksResult,
  MISSING_GH_HINT,
  parseArgs,
  parsePrChecksJson,
  parsePrViewJson,
  parseRunId,
  summarizeChecks,
  type CheckSummary,
  type PrStatusSummary,
} from "./pr-status";

describe("parseArgs", () => {
  it("parses defaults with no arguments", () => {
    const res = parseArgs([]);
    expect(res).toEqual({
      ok: true,
      kind: "run",
      options: {
        pr: undefined,
        repo: undefined,
        watch: false,
        intervalSec: 15,
        timeoutSec: 900,
        logTail: 40,
        allChecks: false,
        json: false,
      },
    });
  });

  it("supports --pr, --repo, --watch, --interval, --timeout, --log-tail, --all-checks, --json", () => {
    const res = parseArgs([
      "--pr",
      "42",
      "--repo",
      "owner/repo",
      "--watch",
      "--interval",
      "10",
      "--timeout",
      "120",
      "--log-tail",
      "25",
      "--all-checks",
      "--json",
    ]);
    expect(res).toEqual({
      ok: true,
      kind: "run",
      options: {
        pr: "42",
        repo: "owner/repo",
        watch: true,
        intervalSec: 10,
        timeoutSec: 120,
        logTail: 25,
        allChecks: true,
        json: true,
      },
    });
  });

  it("supports --help, -h, and --check-deps", () => {
    expect(parseArgs(["--help"])).toEqual({ ok: true, kind: "help" });
    expect(parseArgs(["-h"])).toEqual({ ok: true, kind: "help" });
    expect(parseArgs(["--check-deps"])).toEqual({ ok: true, kind: "check-deps", json: false });
    expect(parseArgs(["--check-deps", "--json"])).toEqual({ ok: true, kind: "check-deps", json: true });
    expect(HELP_TEXT).toContain("Examples:");
    expect(HELP_TEXT).toContain("--check-deps");
  });

  it("reports gh availability and install hints via checkDeps", () => {
    expect(checkDeps(false, true)).toEqual({ exitCode: 0, stream: "stdout", output: "gh: ok" });
    expect(checkDeps(true, true)).toEqual({ exitCode: 0, stream: "stdout", output: '{"ok":true,"gh":true}' });

    const missingHuman = checkDeps(false, false);
    expect(missingHuman.exitCode).toBe(2);
    expect(missingHuman.stream).toBe("stderr");
    expect(missingHuman.output).toContain("GitHub.cli");
    expect(missingHuman.output).toContain("gh auth login");

    const missingJson = checkDeps(true, false);
    expect(missingJson.exitCode).toBe(2);
    expect(missingJson.stream).toBe("stderr");
    expect(JSON.parse(missingJson.output)).toEqual({
      error: "gh CLI not found on PATH.",
      code: "missing_dep",
      hint: MISSING_GH_HINT,
    });
  });

  it("rejects duplicate PR targets", () => {
    const res = parseArgs(["12", "--pr", "34"]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.message).toContain("Multiple PR targets");
    }

    const resPos = parseArgs(["12", "34"]);
    expect(resPos.ok).toBe(false);
    if (!resPos.ok) {
      expect(resPos.message).toContain("Unexpected extra PR argument");
    }
  });

  it("rejects flag-shaped or missing values", () => {
    const repoFlag = parseArgs(["--repo", "--json"]);
    expect(repoFlag.ok).toBe(false);
    if (!repoFlag.ok) {
      expect(repoFlag.message).toContain("Missing value for --repo");
      expect(repoFlag.json).toBe(true);
    }

    const missingTimeout = parseArgs(["--timeout"]);
    expect(missingTimeout.ok).toBe(false);
    if (!missingTimeout.ok) {
      expect(missingTimeout.message).toContain("Missing value for --timeout");
    }

    const badInterval = parseArgs(["--interval", "2"]);
    expect(badInterval.ok).toBe(false);
    if (!badInterval.ok) {
      expect(badInterval.message).toContain("Invalid --interval");
    }
  });
});

describe("parseRunId", () => {
  it("extracts Actions run id from URL", () => {
    expect(parseRunId("https://github.com/org/repo/actions/runs/123456789/job/99")).toBe("123456789");
    expect(parseRunId("https://example.com/status")).toBeNull();
    expect(parseRunId(null)).toBeNull();
  });
});

describe("summarizeChecks", () => {
  it("buckets pass, skipping, fail, cancel, and pending", () => {
    const checks: CheckSummary[] = [
      { name: "a", state: "SUCCESS", bucket: "pass", workflow: "CI", link: null },
      { name: "b", state: "SKIPPED", bucket: "skipping", workflow: "CI", link: null },
      { name: "c", state: "FAILURE", bucket: "fail", workflow: "CI", link: null },
      { name: "d", state: "CANCELLED", bucket: "cancel", workflow: "CI", link: null },
      { name: "e", state: "IN_PROGRESS", bucket: "pending", workflow: "CI", link: null },
    ];
    expect(summarizeChecks(checks)).toEqual({
      total: 5,
      passed: 2,
      failed: 2,
      pending: 1,
    });
  });
});

describe("extractFailureWindow", () => {
  it("strips post-job cleanup markers", () => {
    const raw = [
      "step 1 ok",
      "AssertionError: expected true to be false",
      "Post job cleanup.",
      "Cleaning up orphan processes",
    ].join("\n");
    const out = extractFailureWindow(raw, 40);
    expect(out).toContain("AssertionError");
    expect(out).not.toContain("Post job cleanup");
    expect(out).not.toContain("orphan processes");
  });

  it("keeps context around error hits when exceeding maxLines", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    lines[15] = "##[error] build failed";
    const out = extractFailureWindow(lines.join("\n"), 10);
    expect(out).toContain("##[error] build failed");
    expect(out).toContain("line 12");
    expect(out).toContain("line 18");
    expect(out.split("\n").length).toBeLessThanOrEqual(10);
  });

  it("falls back to tail with omitted line count when no error markers match", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `info ${i}`);
    const out = extractFailureWindow(lines.join("\n"), 5);
    expect(out).toContain("15 earlier lines omitted");
    expect(out).toContain("info 19");
  });
});

describe("formatHuman and formatError", () => {
  it("includes url and duration in human output", () => {
    const summary: PrStatusSummary = {
      number: 4,
      title: "docs: add install command",
      state: "MERGED",
      mergeStateStatus: "UNKNOWN",
      mergeable: "UNKNOWN",
      headRefName: "docs/install",
      baseRefName: "main",
      url: "https://github.com/Fancazista/skills/pull/4",
      durationSec: 12,
      checks: { total: 1, passed: 1, failed: 0, pending: 0, items: [] },
      failedRunLogs: [],
    };
    const text = formatHuman(summary);
    expect(text).toContain("url: https://github.com/Fancazista/skills/pull/4");
    expect(text).toContain("duration: 12s");
  });

  it("formats actionable errors for human and JSON modes", () => {
    const err = { error: "boom", code: "usage" as const, hint: "Use --pr 42" };
    expect(formatError(err, false)).toBe("Error: boom\n  Use --pr 42");
    expect(JSON.parse(formatError(err, true))).toEqual(err);
  });
});

describe("boundary JSON parsers", () => {
  it("validates gh pr view JSON payloads", () => {
    const valid = JSON.stringify({
      number: 42,
      title: "feat: harden checks",
      state: "OPEN",
      mergeStateStatus: "CLEAN",
      mergeable: "MERGEABLE",
      headRefName: "feat/checks",
      baseRefName: "main",
      url: "https://github.com/Fancazista/skills/pull/42",
    });
    expect(parsePrViewJson(valid).ok).toBe(true);
    expect(parsePrViewJson("not json").ok).toBe(false);
    expect(parsePrViewJson(JSON.stringify({ title: "missing number" })).ok).toBe(false);
    expect(parsePrViewJson("[]").ok).toBe(false);
  });

  it("validates gh pr checks JSON payloads", () => {
    const valid = JSON.stringify([
      { name: "validate", state: "SUCCESS", bucket: "pass", workflow: "CI", link: "https://example.com/1" },
      { name: "lint", state: "SUCCESS", bucket: "pass", workflow: null, link: null },
    ]);
    expect(parsePrChecksJson(valid).ok).toBe(true);
    expect(parsePrChecksJson("{}").ok).toBe(false);
    expect(parsePrChecksJson(JSON.stringify([{ name: "missing-bucket" }])).ok).toBe(false);
    expect(parsePrChecksJson("not json").ok).toBe(false);
  });

  it("classifies gh pr checks results by exit status before parsing JSON", () => {
    const sample = JSON.stringify([{ name: "validate", state: "SUCCESS", bucket: "pass", workflow: "CI", link: null }]);
    expect(interpretChecksResult({ status: 0, stdout: sample, stderr: "" }).ok).toBe(true);
    expect(interpretChecksResult({ status: 8, stdout: sample, stderr: "" }).ok).toBe(true);
    expect(interpretChecksResult({ status: 1, stdout: "", stderr: "no checks reported on the 'main' branch" })).toEqual(
      {
        ok: true,
        checks: [],
      },
    );

    const ghErr = interpretChecksResult({ status: 2, stdout: "[error] bad gateway", stderr: "" });
    expect(ghErr.ok).toBe(false);
    if (!ghErr.ok) expect(ghErr.code).toBe("gh");

    const parseErr = interpretChecksResult({ status: 0, stdout: "[bad json", stderr: "" });
    expect(parseErr.ok).toBe(false);
    if (!parseErr.ok) expect(parseErr.code).toBe("parse");
  });
});
