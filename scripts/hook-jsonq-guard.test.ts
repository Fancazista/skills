import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { evaluateCommand, parseHookInput } from "./hook-jsonq-guard";

const ROOT = "C:/Users/example/.gemini/config/plugins/fanca";
const SCRIPT_PATH = resolve(import.meta.dir, "hook-jsonq-guard.ts");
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
  it("denies ad-hoc inline JSON parsing commands across Python, Node, Bun, and PowerShell", () => {
    const basic = evaluateCommand("python -c \"import json; print(json.load(open('package.json')))\"", ROOT, true);
    expect(basic.decision).toBe("deny");
    if (basic.decision === "deny") {
      expect(basic.reason).toContain(`${ROOT}/skills/jsonq/scripts/jsonq.ts`);
      expect(basic.reason).toContain("FANCA_ALLOW_RAW_JSON=1");
      expect(basic.reason).toContain("python3 -c");
      expect(basic.reason).toContain("--eval");
      expect(basic.reason).toContain("-p");
      expect(basic.reason).toContain("--print");
      expect(basic.reason).not.toContain("winget install");
    }

    const denied = [
      "python3 -c \"import sys; import json; print(json.loads('{}'))\"",
      "py -3 -c \"import json; print(json.loads('{}'))\"",
      "python.exe -c 'print(json.dumps({\"a\": 1}))'",
      "python -c \"from json import loads; print(loads('{}'))\"",
      'python -X utf8 -c "import json; print(1)"',
      'python -W ignore -c "import json; print(1)"',
      'python -uc "import json; print(1)"',
      'python3.12 -c "import json; print(1)"',
      '/usr/bin/python3 -c "import json; print(1)"',
      'C:\\Python315\\python.exe -c "import json; print(1)"',
      "python -c \"import os, json; print(json.loads('{}'))\"",
      "python -c \"__import__('json').loads('{}')\"",
      "node -e \"console.log(JSON.parse('{}'))\"",
      "node --no-warnings --input-type=module -e \"console.log(JSON.parse('{}'))\"",
      "node -p \"JSON.parse('{}')\"",
      "bun -e \"console.log(JSON.parse(await Bun.file('a.json').text()))\"",
      "bun --smol --bun -e \"console.log(JSON.parse('{}'))\"",
      "bun -e \"JSON.parse('{}')\" jsonq.ts",
      "Get-Content package.json -Raw | ConvertFrom-Json",
      "Get-Content package.json -Raw | Microsoft.PowerShell.Utility\\ConvertFrom-Json",
      'git status && python -c "import json; print(1)"',
      'echo FANCA_ALLOW_RAW_JSON=1 && python -c "import json"',
      'echo jsonq.ts && python -c "import json; print(1)"',
      'cmd /c "python -c \\"import json; print(1)\\""',
      'cmd /d /s /c "echo ok && python -c \\"import json; print(1)\\""',
      "powershell -Command \"python -c 'import sys; import json'\"",
      "powershell -Command \"& 'python' -c 'import json; print(1)'\"",
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content a.json | ConvertFrom-Json"',
      "pwsh -NoProfile -c \"node -e 'JSON.parse(1)'\"",
      "bash -c \"python3 -c 'import json; print(1)'\"",
      '$(python3 -c "import json; print(json.dumps({}))")',
      "(Get-Content a.json | ConvertFrom-Json)",
      '{ python -c "import json; print(1)"; }',
      "Get-Content a.json | ConvertFrom`-Json",
      "Get-Content a.json | Convert`From-Json",
      "Get-Content a.json | Microsoft.PowerShell.Utility\\Convert`From-Json",
      'powershell -Command "python -c `"import json; print(1)`""',
      'powershell -Command "if ($true) { Get-Content a.json | ConvertFrom-Json }"',
      'powershell -Command "foreach ($f in $files) { Get-Content $f | ConvertFrom-Json }"',
      'powershell -Command "try { Get-Content a.json | ConvertFrom-Json } catch {}"',
      'powershell -Command "1..2 | ForEach-Object { Get-Content a.json | ConvertFrom-Json }"',
      'powershell -Command "$x = (Get-Content a.json | ConvertFrom-Json)"',
      'powershell -Command "if ($false) { echo ok } else { Get-Content a.json | ConvertFrom-Json }"',
      'cmd /c "python -c \\"import os; os.path.join(\\\\\\"a\\\\\\", \\\\\\"b\\\\\\"); import json\\""',
      Array.from({ length: 6 }).reduce<string>((acc) => `bash -c ${JSON.stringify(acc)}`, 'python -c "import json"'),
    ];
    for (const cmd of denied) {
      expect(evaluateCommand(cmd, ROOT, true).decision, cmd).toBe("deny");
    }
  });

  it("scopes POSIX FANCA_ALLOW_RAW_JSON=1 to its own segment while PowerShell $env carries over", () => {
    expect(
      evaluateCommand('FANCA_ALLOW_RAW_JSON=1 python -c "import json" && python -c "import json"', ROOT, true).decision,
    ).toBe("deny");
    expect(evaluateCommand('FANCA_ALLOW_RAW_JSON=1 echo ok && python -c "import json"', ROOT, true).decision).toBe(
      "deny",
    );
    expect(evaluateCommand('FANCA_ALLOW_RAW_JSON=1 && python -c "import json"', ROOT, true).decision).toBe("deny");
    expect(
      evaluateCommand('FANCA_ALLOW_RAW_JSON=1 python -c "import json" | python -c "import json"', ROOT, true).decision,
    ).toBe("deny");
    expect(
      evaluateCommand('$env:FANCA_ALLOW_RAW_JSON=1; python -c "print(1)"; python -c "import json"', ROOT, true),
    ).toEqual({
      decision: "allow",
    });
    expect(
      evaluateCommand(
        'powershell -Command "$env:FANCA_ALLOW_RAW_JSON=1; Get-Content a.json | ConvertFrom-Json"',
        ROOT,
        true,
      ),
    ).toEqual({ decision: "allow" });
  });

  it("appends cross-OS jq install hints when jq is unavailable on PATH", () => {
    const res = evaluateCommand('python -c "import json; print(1)"', ROOT, false);
    expect(res.decision).toBe("deny");
    if (res.decision === "deny") {
      expect(res.reason).toContain("winget install --exact --id jqlang.jq");
      expect(res.reason).toContain("brew install jq");
      expect(res.reason).toContain("sudo apt install jq");
    }
  });

  it("allows escape hatches, jsonq invocations, raw jq, --help, script files, and non-JSON inline commands", () => {
    expect(evaluateCommand('FANCA_ALLOW_RAW_JSON=1 python -c "import json; print(1)"', ROOT, true)).toEqual({
      decision: "allow",
    });
    expect(evaluateCommand('$env:FANCA_ALLOW_RAW_JSON=1; python3 -c "import json; print(1)"', ROOT, true)).toEqual({
      decision: "allow",
    });
    expect(evaluateCommand("$env:FANCA_ALLOW_RAW_JSON='1'; Get-Content a.json | ConvertFrom-Json", ROOT, true)).toEqual(
      {
        decision: "allow",
      },
    );
    expect(evaluateCommand(`bun "${ROOT}/skills/jsonq/scripts/jsonq.ts" --path package.json --keys`, ROOT)).toEqual({
      decision: "allow",
    });
    expect(evaluateCommand("jq .scripts package.json", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('python -c "import json" --help', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("python --help", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("python scripts/build.py", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("python3 tools/parse_json.py --input data.json", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('python -c "print(1 + 2)"', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('node -e "console.log(1 + 2)"', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("echo ConvertFrom-Json", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('rg "ConvertFrom-Json" README.md', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('rg "JSON.parse" src/', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("git grep json.loads", ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand('cmd /c "echo ok"', ROOT, true)).toEqual({ decision: "allow" });
    expect(evaluateCommand("", ROOT, true)).toEqual({ decision: "allow" });
  });

  it("normalizes Windows backslashes in PLUGIN_ROOT", () => {
    const res = evaluateCommand('python -c "import json"', "C:\\Users\\alice\\.gemini\\config\\plugins\\fanca", true);
    expect(res.decision).toBe("deny");
    if (res.decision === "deny") {
      expect(res.reason).toContain("C:/Users/alice/.gemini/config/plugins/fanca/skills/jsonq/scripts/jsonq.ts");
    }
  });
});

describe("parseHookInput", () => {
  it("parses valid JSON objects and returns null for empty, malformed, non-object, or non-string CommandLine payloads", () => {
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":"python -c \\"import json\\""}}}')).toEqual({
      toolCall: { args: { CommandLine: 'python -c "import json"' } },
    });
    expect(parseHookInput("")).toBeNull();
    expect(parseHookInput("{not json")).toBeNull();
    expect(parseHookInput("[]")).toBeNull();
    expect(parseHookInput("null")).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":123}}}')).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":["python","-c","import json"]}}}')).toBeNull();
    expect(parseHookInput('{"toolCall":{"args":{"CommandLine":null}}}')).toBeNull();
  });
});

describe("hook CLI", () => {
  it("allows non-string CommandLine with exit 0 and treats blank PLUGIN_ROOT as unset", () => {
    const nonStr = runHook('{"toolCall":{"args":{"CommandLine":123}}}');
    expect(nonStr.exitCode).toBe(0);
    expect(JSON.parse(nonStr.stdout)).toEqual({ decision: "allow" });

    for (const root of ["", "   "]) {
      const blankRoot = runHook('{"toolCall":{"args":{"CommandLine":"python -c \\"import json\\""}}}', {
        PLUGIN_ROOT: root,
      });
      expect(blankRoot.exitCode).toBe(0);
      const parsed = JSON.parse(blankRoot.stdout);
      expect(parsed.decision).toBe("deny");
      expect(parsed.reason).toContain(`${REPO_ROOT}/skills/jsonq/scripts/jsonq.ts`);
    }
  });
});
