import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import {
  buildJqArgs,
  buildJqFilter,
  formatError,
  HELP_TEXT,
  MISSING_JQ_HINT,
  parseArgs,
  resolveJqErrorHint,
  truncateUtf8,
  VALID_FLAGS,
} from "./jsonq";

const SCRIPT_PATH = resolve(import.meta.dir, "jsonq.ts");

function makeEnvWithoutJq(): { env: NodeJS.ProcessEnv; emptyDir: string } {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === "path") continue;
    env[k] = v;
  }
  const emptyDir = mkdtempSync(join(tmpdir(), "jsonq-empty-path-"));
  env.PATH = emptyDir;
  env.Path = emptyDir;
  return { env, emptyDir };
}

function makeEnvWithJq(): { env: NodeJS.ProcessEnv; found: boolean } {
  if (Bun.which("jq")) {
    return { env: { ...process.env }, found: true };
  }
  const wingetDir = join(
    process.env.LOCALAPPDATA ?? "",
    "Microsoft",
    "WinGet",
    "Packages",
    "jqlang.jq_Microsoft.Winget.Source_8wekyb3d8bbwe",
  );
  const jqPath = Bun.which("jq", { PATH: wingetDir });
  if (jqPath) {
    const existing = process.env.PATH ?? process.env.Path ?? "";
    const merged = `${wingetDir}${delimiter}${existing}`;
    return { env: { ...process.env, PATH: merged, Path: merged }, found: true };
  }
  return { env: { ...process.env }, found: false };
}

function runCli(
  args: string[],
  options: { stdin?: string; env?: NodeJS.ProcessEnv } = {},
): { exitCode: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync([process.execPath, SCRIPT_PATH, ...args], {
    stdin: options.stdin !== undefined ? Buffer.from(options.stdin, "utf8") : "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: options.env ?? process.env,
  });
  return {
    exitCode: proc.exitCode ?? 2,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };
}

describe("parseArgs", () => {
  it("parses --help, -h, and --check-deps", () => {
    expect(parseArgs(["--help"])).toEqual({ ok: true, kind: "help" });
    expect(parseArgs(["-h"])).toEqual({ ok: true, kind: "help" });
    expect(parseArgs(["--check-deps"])).toEqual({ ok: true, kind: "check-deps", json: false });
    expect(parseArgs(["--check-deps", "--json"])).toEqual({ ok: true, kind: "check-deps", json: true });
    expect(HELP_TEXT).toContain("Exit codes:");
  });

  it("parses defaults with positional file and --filter alias", () => {
    const res = parseArgs(["data.json", "--filter", ".name", "--raw", "--jsonl", "--count"]);
    expect(res).toEqual({
      ok: true,
      kind: "run",
      options: {
        path: "data.json",
        stdin: false,
        keys: false,
        expr: ".name",
        jsonl: true,
        count: true,
        head: 20,
        maxBytes: 4096,
        raw: true,
        json: false,
      },
    });
  });

  it("parses --path, --get, --keys, --head, --max-bytes, --json", () => {
    const res = parseArgs([
      "--path",
      "package.json",
      "--keys",
      "--get",
      ".scripts",
      "--head",
      "5",
      "--max-bytes",
      "512",
      "--json",
    ]);
    expect(res).toEqual({
      ok: true,
      kind: "run",
      options: {
        path: "package.json",
        stdin: false,
        keys: true,
        expr: ".scripts",
        jsonl: false,
        count: false,
        head: 5,
        maxBytes: 512,
        raw: false,
        json: true,
      },
    });
  });

  it("rejects missing input source, conflicting input sources, duplicate exprs, and out-of-range bounds", () => {
    expect(parseArgs([]).ok).toBe(false);
    expect(parseArgs(["--stdin", "file.json"]).ok).toBe(false);
    expect(parseArgs(["--path", "a.json", "b.json"]).ok).toBe(false);
    expect(parseArgs(["--get", ".a", "--filter", ".b", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--head", "0", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--head", "201", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--max-bytes", "255", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--max-bytes", "32769", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--head", "1", "--stdin"]).ok).toBe(true);
    expect(parseArgs(["--head", "200", "--stdin"]).ok).toBe(true);
    expect(parseArgs(["--max-bytes", "256", "--stdin"]).ok).toBe(true);
    expect(parseArgs(["--max-bytes", "32768", "--stdin"]).ok).toBe(true);
    expect(parseArgs(["--unknown", "--stdin"]).ok).toBe(false);
    expect(parseArgs(["--get", ".a", "--", "-dash.json"])).toMatchObject({
      ok: true,
      kind: "run",
      options: { path: "-dash.json", expr: ".a" },
    });
    const missingGet = parseArgs(["--get", "--json", "--stdin"]);
    expect(missingGet.ok).toBe(false);
    if (!missingGet.ok) {
      expect(missingGet.json).toBe(true);
    }
    expect(parseArgs(["--", "--json"])).toMatchObject({
      ok: true,
      kind: "run",
      options: { path: "--json", json: false },
    });
  });

  it("lists every valid flag in unknown-flag hints and keeps VALID_FLAGS in sync with parseArgs", () => {
    const unknown = parseArgs(["--max-items", "50", "--path", "data.json"]);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.message).toContain('Unknown flag "--max-items"');
      for (const flag of VALID_FLAGS) {
        expect(unknown.hint).toContain(flag);
        expect(HELP_TEXT).toContain(flag);
      }
      expect(unknown.hint).toContain("--head");
      expect(unknown.hint).toContain("--max-bytes");
      expect(unknown.hint).toContain("-h");
    }

    for (const flag of VALID_FLAGS) {
      const res = parseArgs([flag]);
      if (!res.ok) {
        expect(res.message).not.toContain("Unknown flag");
      }
    }
  });

  it("suggests --get with safe quoting on extra positional args only when expr is unset", () => {
    const jqExpr = ".projects[] | {name, title, updateTime}";
    const extraNoExpr = parseArgs(["data.json", jqExpr]);
    expect(extraNoExpr.ok).toBe(false);
    if (!extraNoExpr.ok) {
      expect(extraNoExpr.hint).toContain(`--get '${jqExpr}'`);
    }

    const withSingleQuote = "select(.name == 'a')";
    const extraSingleQuote = parseArgs(["data.json", withSingleQuote]);
    expect(extraSingleQuote.ok).toBe(false);
    if (!extraSingleQuote.ok) {
      expect(extraSingleQuote.hint).toContain(`--get ${JSON.stringify(withSingleQuote)}`);
    }

    const extraWithExpr = parseArgs(["data.json", "--get", ".a", "other.json"]);
    expect(extraWithExpr.ok).toBe(false);
    if (!extraWithExpr.ok) {
      expect(extraWithExpr.hint).not.toContain("--get 'other.json'");
    }
  });
});

describe("buildJqFilter and buildJqArgs", () => {
  const base = {
    stdin: true,
    keys: false,
    jsonl: false,
    count: false,
    head: 5,
    maxBytes: 4096,
    raw: false,
    json: false,
  };

  it("builds filters for identity, keys, get, count, and jsonl", () => {
    expect(buildJqFilter(base)).toBe(
      '[limit(6; inputs | .)] | if length == 1 and (.[0] | type == "array") then .[0][:5] else .[:5][] end',
    );
    expect(buildJqFilter({ ...base, jsonl: true })).toBe("limit(5; inputs | .)");
    expect(buildJqFilter({ ...base, keys: true })).toContain("keys");
    expect(buildJqFilter({ ...base, expr: ".scripts", keys: true })).toContain("(.scripts) | keys");
    expect(buildJqFilter({ ...base, count: true })).toBe(
      '[inputs | (.)] | if length == 1 and (.[0] | type == "array" or type == "object" or type == "string") then .[0] | length else length end',
    );
    expect(buildJqFilter({ ...base, expr: ".items", count: true })).toBe(
      '[inputs | ((.items))] | if length == 1 and (.[0] | type == "array" or type == "object" or type == "string") then .[0] | length else length end',
    );
    expect(buildJqFilter({ ...base, jsonl: true, count: true })).toBe("length");
    expect(buildJqFilter({ ...base, jsonl: true, expr: "select(.ok)", count: true })).toBe(
      "[.[] | (select(.ok))] | length",
    );
    const streamArgs = buildJqArgs({ ...base, jsonl: true, raw: true });
    expect(streamArgs).toContain("-n");
    expect(streamArgs).not.toContain("-s");
    expect(streamArgs).toContain("-c");
    expect(streamArgs).toContain("-r");
    expect(buildJqArgs({ ...base, count: true })).toContain("-n");
    expect(buildJqArgs({ ...base, jsonl: true, count: true })).toContain("-s");
    const pathArgs = buildJqArgs({ ...base, path: "-a.json", stdin: false });
    expect(pathArgs.slice(-2)).toEqual(["--", "-a.json"]);
  });
});

describe("truncateUtf8 and formatError", () => {
  it("leaves short strings untouched and truncates multibyte UTF-8 cleanly within maxBytes", () => {
    expect(truncateUtf8("hello", 256)).toEqual({ output: "hello", truncated: false });
    const long = "é".repeat(300);
    const res = truncateUtf8(long, 256);
    expect(res.truncated).toBe(true);
    expect(res.output).toContain("truncated");
    expect(res.output).not.toContain("\uFFFD");
    expect(Buffer.byteLength(res.output, "utf8")).toBeLessThanOrEqual(256);
  });

  it("formats human and structured JSON errors", () => {
    const err = { error: "jq binary not found on PATH.", code: "missing_dep" as const, hint: MISSING_JQ_HINT };
    expect(formatError(err, false)).toContain("winget install --exact --id jqlang.jq");
    expect(formatError(err, false)).toContain("brew install jq");
    expect(formatError(err, false)).toContain("sudo apt install jq");
    expect(JSON.parse(formatError(err, true))).toEqual(err);
  });

  it("returns actionable jq error hints for shape mismatches and PowerShell quote stripping", () => {
    expect(resolveJqErrorHint('jq: error (at <stdin>:1): Cannot index array with string ("tasks")')).toContain(
      "--keys",
    );
    expect(resolveJqErrorHint('jq: error (at <stdin>:1): Cannot index string with string ("name")')).toContain(".[]");
    expect(
      resolveJqErrorHint("jq: error: syntax error, unexpected INVALID_CHARACTER at <top-level>, line 1, column 22"),
    ).toContain("PowerShell 5.1");
    expect(resolveJqErrorHint("jq: error: Could not open file missing.json")).toContain("--stdin");
    expect(resolveJqErrorHint("jq: error: some other jq failure")).toBe(
      "Check the jq expression or input JSON. Run with --help for usage.",
    );
  });
});

describe("CLI end-to-end", () => {
  it("prints help and exits 0", () => {
    const res = runCli(["--help"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("Usage:");
  });

  it("exits 2 with OS install hints when jq is missing", () => {
    const { env, emptyDir } = makeEnvWithoutJq();
    try {
      const checkRes = runCli(["--check-deps", "--json"], { env });
      expect(checkRes.exitCode).toBe(2);
      const parsed = JSON.parse(checkRes.stderr);
      expect(parsed.code).toBe("missing_dep");
      expect(parsed.hint).toContain("winget install --exact --id jqlang.jq");
      expect(parsed.hint).toContain("brew install jq");
      expect(parsed.hint).toContain("sudo apt install jq");
      expect(parsed.hint).toContain("--check-deps");

      const runRes = runCli(["--stdin"], { stdin: '{"a":1}', env });
      expect(runRes.exitCode).toBe(2);
      expect(runRes.stderr).toContain("winget install --exact --id jqlang.jq");
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("exits 2 on missing file, directory input, and invalid usage", () => {
    const missing = runCli(["--path", "definitely-does-not-exist-jsonq.json", "--json"]);
    expect(missing.exitCode).toBe(2);
    expect(JSON.parse(missing.stderr).code).toBe("missing_file");

    const dir = mkdtempSync(join(tmpdir(), "jsonq-dir-"));
    try {
      const dirRes = runCli(["--path", dir, "--json"]);
      expect(dirRes.exitCode).toBe(2);
      expect(JSON.parse(dirRes.stderr).code).toBe("missing_file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const usage = runCli(["--json"]);
    expect(usage.exitCode).toBe(2);
    expect(JSON.parse(usage.stderr).code).toBe("usage");
  });

  const jqEnv = makeEnvWithJq();
  it.skipIf(!jqEnv.found)(
    "runs --check-deps, --keys, --get, --jsonl, --count, --head, --stdin, --max-bytes, and exit 1 on errors",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "jsonq-e2e-"));
      const jsonFile = join(dir, "sample.json");
      const jsonlFile = join(dir, "items.jsonl");
      const corruptLateFile = join(dir, "late-corrupt.jsonl");
      const dashFile = join(dir, "-dash.json");
      const emptyFile = join(dir, "empty.json");
      const invalidFile = join(dir, "invalid.json");
      try {
        writeFileSync(
          jsonFile,
          JSON.stringify({
            b: 2,
            a: 1,
            nested: { x: "ok" },
            arr: Array.from({ length: 30 }, (_, i) => i),
          }),
          "utf8",
        );
        writeFileSync(
          jsonlFile,
          ['{"id":1,"ok":true}', '{"id":2,"ok":false}', '{"id":3,"ok":true}', '{"id":4,"ok":true}'].join("\n"),
          "utf8",
        );
        const lateLines = Array.from({ length: 100 }, (_, i) => JSON.stringify({ id: i + 1, ok: true }));
        lateLines.push("{not valid json");
        writeFileSync(corruptLateFile, lateLines.join("\n"), "utf8");
        writeFileSync(dashFile, '{"ok":42}', "utf8");
        writeFileSync(emptyFile, "", "utf8");
        writeFileSync(invalidFile, "{broken", "utf8");

        const check = runCli(["--check-deps"], { env: jqEnv.env });
        expect(check.exitCode).toBe(0);
        expect(check.stdout).toContain("jq");

        const keys = runCli(["--path", jsonFile, "--keys"], { env: jqEnv.env });
        expect(keys.exitCode).toBe(0);
        expect(JSON.parse(keys.stdout)).toEqual(["a", "arr", "b", "nested"]);

        const get = runCli(["--path", jsonFile, "--get", ".nested.x", "--raw"], { env: jqEnv.env });
        expect(get.exitCode).toBe(0);
        expect(get.stdout.trim()).toBe("ok");

        const head = runCli(["--path", jsonFile, "--get", ".arr", "--head", "3"], { env: jqEnv.env });
        expect(head.exitCode).toBe(0);
        expect(JSON.parse(head.stdout)).toEqual([0, 1, 2]);

        const nestedArrays = runCli(["--stdin", "--get", ".[]", "--head", "2"], {
          stdin: "[[1,2,3],[4,5,6],[7,8,9]]",
          env: jqEnv.env,
        });
        expect(nestedArrays.exitCode).toBe(0);
        const parsedNested = JSON.parse(`[${nestedArrays.stdout.trim().replaceAll(/\]\s*\[/g, "],[")}]`);
        expect(parsedNested).toEqual([
          [1, 2, 3],
          [4, 5, 6],
        ]);

        const multiSelectArrays = runCli(["--stdin", "--get", ".a, .b, .c", "--head", "2"], {
          stdin: '{"a":[1,2,3],"b":[4,5,6],"c":[7,8,9]}',
          env: jqEnv.env,
        });
        expect(multiSelectArrays.exitCode).toBe(0);
        const parsedMultiSelect = JSON.parse(`[${multiSelectArrays.stdout.trim().replaceAll(/\]\s*\[/g, "],[")}]`);
        expect(parsedMultiSelect).toEqual([
          [1, 2, 3],
          [4, 5, 6],
        ]);

        const multiValue = runCli(["--stdin", "--get", ".a", "--head", "2"], {
          stdin: '{"a":1}\n{"a":2}\n{"a":3}',
          env: jqEnv.env,
        });
        expect(multiValue.exitCode).toBe(0);
        expect(multiValue.stdout.trim().split(/\r?\n/)).toEqual(["1", "2"]);

        const count = runCli(["--path", jsonFile, "--get", ".arr", "--count"], { env: jqEnv.env });
        expect(count.exitCode).toBe(0);
        expect(count.stdout.trim()).toBe("30");

        const countCases: Array<[string, string]> = [
          ['{"a":1}\n{"a":2}\n{"a":3}', "3"],
          ["[1,2,3]", "3"],
          ['{"a":1,"b":2}', "2"],
          ['"hello"', "5"],
          ["42", "1"],
          ["null", "1"],
          ["", "0"],
        ];
        for (const [input, expected] of countCases) {
          const res = runCli(["--stdin", "--count"], { stdin: input, env: jqEnv.env });
          expect(res.exitCode, input).toBe(0);
          expect(res.stdout.trim(), input).toBe(expected);
        }

        const jsonlCount = runCli(["--path", jsonlFile, "--jsonl", "--get", "select(.ok)", "--count"], {
          env: jqEnv.env,
        });
        expect(jsonlCount.exitCode).toBe(0);
        expect(jsonlCount.stdout.trim()).toBe("3");

        const jsonlHead = runCli(["--path", jsonlFile, "--jsonl", "--get", "select(.ok)", "--head", "2"], {
          env: jqEnv.env,
        });
        expect(jsonlHead.exitCode).toBe(0);
        const rows = jsonlHead.stdout
          .trim()
          .split(/\r?\n/)
          .map((line) => JSON.parse(line));
        expect(rows).toEqual([
          { id: 1, ok: true },
          { id: 3, ok: true },
        ]);

        const lateCorrupt = runCli(["--path", corruptLateFile, "--jsonl", "--get", "select(.ok)", "--head", "2"], {
          env: jqEnv.env,
        });
        expect(lateCorrupt.exitCode).toBe(0);
        const lateRows = lateCorrupt.stdout
          .trim()
          .split(/\r?\n/)
          .map((line) => JSON.parse(line));
        expect(lateRows).toEqual([
          { id: 1, ok: true },
          { id: 2, ok: true },
        ]);

        const dashRes = runCli(["--get", ".ok", "--", dashFile], { env: jqEnv.env });
        expect(dashRes.exitCode).toBe(0);
        expect(dashRes.stdout.trim()).toBe("42");

        const fromStdin = runCli(["--stdin", "--get", ".hello", "--raw"], {
          stdin: '{"hello":"world"}',
          env: jqEnv.env,
        });
        expect(fromStdin.exitCode).toBe(0);
        expect(fromStdin.stdout.trim()).toBe("world");

        const truncated = runCli(["--stdin", "--max-bytes", "256"], {
          stdin: JSON.stringify({ data: "x".repeat(2000) }),
          env: jqEnv.env,
        });
        expect(truncated.exitCode).toBe(0);
        expect(truncated.stdout).toContain("truncated");
        expect(Buffer.byteLength(truncated.stdout, "utf8")).toBeLessThanOrEqual(256);

        const missingKey = runCli(["--stdin", "--get", ".nope", "--json"], {
          stdin: '{"a":1}',
          env: jqEnv.env,
        });
        expect(missingKey.exitCode).toBe(1);
        expect(JSON.parse(missingKey.stderr)).toMatchObject({ code: "jq" });
        expect(typeof JSON.parse(missingKey.stderr).error).toBe("string");
        expect(typeof JSON.parse(missingKey.stderr).hint).toBe("string");

        const emptyMatch = runCli(["--stdin", "--get", "select(.a == 99)"], {
          stdin: '{"a":1}',
          env: jqEnv.env,
        });
        expect(emptyMatch.exitCode).toBe(1);

        const emptyRes = runCli(["--path", emptyFile, "--json"], { env: jqEnv.env });
        expect(emptyRes.exitCode).toBe(1);
        expect(JSON.parse(emptyRes.stderr)).toMatchObject({ code: "jq" });

        const invalidRes = runCli(["--path", invalidFile, "--json"], { env: jqEnv.env });
        expect(invalidRes.exitCode).toBe(1);
        expect(JSON.parse(invalidRes.stderr)).toMatchObject({ code: "jq" });

        const badFilter = runCli(["--stdin", "--get", ".a[[["], {
          stdin: '{"a":1}',
          env: jqEnv.env,
        });
        expect(badFilter.exitCode).toBe(1);

        expect(runCli(["--stdin", "--get", "."], { stdin: "false", env: jqEnv.env }).exitCode).toBe(1);
        expect(runCli(["--stdin", "--get", "."], { stdin: "null", env: jqEnv.env }).exitCode).toBe(1);
        const zeroRes = runCli(["--stdin", "--get", "."], { stdin: "0", env: jqEnv.env });
        expect(zeroRes.exitCode).toBe(0);
        expect(zeroRes.stdout.trim()).toBe("0");
        const emptyStrRes = runCli(["--stdin", "--get", "."], { stdin: '""', env: jqEnv.env });
        expect(emptyStrRes.exitCode).toBe(0);
        expect(emptyStrRes.stdout.trim()).toBe('""');

        const bigJsonlFile = join(dir, "big.jsonl");
        const chunkLine = `${JSON.stringify({ payload: "x".repeat(200) })}\n`;
        writeFileSync(bigJsonlFile, chunkLine.repeat(20_000), "utf8");
        const streamTrunc = runCli(["--path", bigJsonlFile, "--jsonl", "--head", "200", "--max-bytes", "512"], {
          env: jqEnv.env,
        });
        expect(streamTrunc.exitCode).toBe(0);
        expect(streamTrunc.stdout).toContain(">512 bytes");
        expect(Buffer.byteLength(streamTrunc.stdout, "utf8")).toBeLessThanOrEqual(512);

        if (process.platform === "win32") {
          const lockedFile = join(dir, "locked.json");
          writeFileSync(lockedFile, '{"ok":true}', "utf8");
          const locker = Bun.spawn(
            [
              "powershell.exe",
              "-NoProfile",
              "-Command",
              `$s = [System.IO.File]::Open('${lockedFile.replaceAll("'", "''")}', 'Open', 'ReadWrite', 'None'); [Console]::Out.WriteLine('READY'); [Console]::In.ReadLine() | Out-Null; $s.Close()`,
            ],
            { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
          );
          try {
            const reader = locker.stdout.getReader();
            await reader.read();
            reader.releaseLock();
            const ioRes = runCli(["--path", lockedFile, "--json"], { env: jqEnv.env });
            expect(ioRes.exitCode).toBe(1);
            expect(JSON.parse(ioRes.stderr)).toMatchObject({ code: "io" });
          } finally {
            locker.stdin.end();
            await locker.exited;
          }
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
