import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validatePlugin } from "./validate";

function withFixture(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "fanca-validate-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, content, "utf8");
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function canCreateFileSymlink(): boolean {
  const dir = mkdtempSync(join(tmpdir(), "fanca-symprobe-"));
  try {
    const target = join(dir, "target.txt");
    writeFileSync(target, "ok", "utf8");
    symlinkSync(target, join(dir, "link.txt"));
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (process.platform === "win32" && (code === "EPERM" || code === "EACCES")) {
      return false;
    }
    throw err;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const CAN_CREATE_SYMLINK = canCreateFileSymlink();

const VALID_MANIFEST = JSON.stringify({
  name: "fanca",
  description: "Test plugin",
  version: "0.1.0",
});

describe("validatePlugin", () => {
  it("accepts a minimal valid manifest", () => {
    withFixture({ "plugin.json": VALID_MANIFEST }, (dir) => {
      const res = validatePlugin(dir);
      expect(res.ok).toBe(true);
      expect(res.checksRun).toBeGreaterThanOrEqual(1);
      expect(res.findings).toEqual([]);
    });
  });

  it("rejects unknown top-level plugin.json keys and non-https URLs", () => {
    withFixture(
      {
        "plugin.json": JSON.stringify({
          name: "fanca",
          description: "Test plugin",
          license: "MIT",
          homepage: "http://example.com",
        }),
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.message.includes("license"))).toBe(true);
        expect(res.findings.some((f) => f.message.includes("homepage"))).toBe(true);
      },
    );
  });

  it("rejects nested hooks/hooks.json and malformed PreToolUse hooks", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "hooks/hooks.json": "{}",
        "hooks.json": JSON.stringify({
          guard: {
            PreToolUse: [{ type: "command", command: "echo hi" }],
            SessionStart: [{ type: "http", command: "" }],
          },
        }),
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.file === "hooks/hooks.json")).toBe(true);
        expect(res.findings.some((f) => f.check === "hooks" && f.message.includes("hooks"))).toBe(true);
      },
    );
  });

  it("accepts valid root hooks.json", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "hooks.json": JSON.stringify({
          guard: {
            enabled: true,
            PreToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: "echo ok", timeout: 10 }] }],
            SessionStart: [{ command: "echo start" }],
          },
        }),
      },
      (dir) => {
        expect(validatePlugin(dir).ok).toBe(true);
      },
    );
  });

  it("enforces fanca- prefix and valid transport on mcp_config.json", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "mcp_config.json": JSON.stringify({
          mcpServers: {
            search: { url: "https://example.com/mcp" },
            "fanca-bad": { url: "ftp://example.com" },
            "fanca-ok": { command: "bun", args: ["run", "server.ts"] },
          },
        }),
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.message.includes('"search"'))).toBe(true);
        expect(res.findings.some((f) => f.message.includes('"fanca-bad"'))).toBe(true);
      },
    );
  });

  it("validates skill frontmatter and rejects duplicate skill names", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: >-\n  Does alpha.\n---\nBody",
        "skills/beta/SKILL.md": "---\nname: alpha\ndescription: Duplicate\n---\nBody",
        "skills/gamma/README.md": "missing skill file",
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.message.includes("Duplicate skill name: alpha"))).toBe(true);
        expect(res.findings.some((f) => f.file === "skills/gamma")).toBe(true);
      },
    );
  });

  it("rejects oversized rules and empty agents", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "rules/AGENTS.md": "a".repeat(24_001),
        "agents/empty.md": "   ",
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.check === "rules")).toBe(true);
        expect(res.findings.some((f) => f.check === "agents")).toBe(true);
      },
    );
  });

  it("validates themes, reserved labels, hex seeds, and SVG wallpapers", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "assets/bg.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        "themes/good.json": JSON.stringify({
          id: "fanca-night",
          label: "Fanca Night",
          mode: "dark",
          seeds: { background: "#111111", foreground: "#eeeeee", primary: "#33aaee" },
          wallpapers: { home: { src: "assets/bg.svg", opacity: 0.8 } },
        }),
      },
      (dir) => {
        expect(validatePlugin(dir).ok).toBe(true);
      },
    );

    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "themes/bad.json": JSON.stringify({
          label: "Tokyo Night",
          mode: "sepia",
          seeds: { background: "#111111ff" },
          wallpapers: { home: { src: "../escape.svg", opacity: 2 } },
        }),
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.message.includes("reserved built-in label"))).toBe(true);
        expect(res.findings.some((f) => f.message.includes("mode must be"))).toBe(true);
        expect(res.findings.some((f) => f.message.includes("opaque #rgb"))).toBe(true);
        expect(res.findings.some((f) => f.message.includes("escapes the plugin root"))).toBe(true);
      },
    );
  });

  it("validates nested YAML and reports malformed YAML frontmatter", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "skills/nested/SKILL.md":
          "---\nname: nested\ndescription: >-\n  Handles nested metadata.\nmetadata:\n  category: tooling\n  tags:\n    - cli\n---\nBody",
        "skills/broken/SKILL.md": "---\nname: broken\ndescription: [unterminated\n---\nBody",
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.file === "skills/nested/SKILL.md")).toBe(false);
        expect(
          res.findings.some(
            (f) => f.file === "skills/broken/SKILL.md" && f.message.includes("Invalid YAML frontmatter"),
          ),
        ).toBe(true);
      },
    );
  });

  it.skipIf(!CAN_CREATE_SYMLINK)("rejects symlinked theme wallpaper escaping the plugin root", () => {
    const outsideDir = mkdtempSync(join(tmpdir(), "fanca-outside-"));
    const outsideSvg = join(outsideDir, "outside.svg");
    writeFileSync(outsideSvg, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', "utf8");
    try {
      withFixture(
        {
          "plugin.json": VALID_MANIFEST,
          "themes/linked.json": JSON.stringify({
            id: "linked",
            label: "Fanca Linked",
            mode: "dark",
            wallpapers: { home: { src: "assets/escape.svg" } },
          }),
        },
        (dir) => {
          mkdirSync(join(dir, "assets"), { recursive: true });
          symlinkSync(outsideSvg, join(dir, "assets", "escape.svg"));
          const res = validatePlugin(dir);
          expect(res.ok).toBe(false);
          expect(res.findings.some((f) => f.message.includes("resolves outside the plugin root"))).toBe(true);
        },
      );
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "win32")(
    "rejects junctioned theme wallpaper directory escaping the plugin root",
    () => {
      const outsideDir = mkdtempSync(join(tmpdir(), "fanca-outside-junc-"));
      writeFileSync(join(outsideDir, "outside.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', "utf8");
      try {
        withFixture(
          {
            "plugin.json": VALID_MANIFEST,
            "themes/junction.json": JSON.stringify({
              id: "junction",
              label: "Fanca Junction",
              mode: "dark",
              wallpapers: { home: { src: "assets/escape/outside.svg" } },
            }),
          },
          (dir) => {
            mkdirSync(join(dir, "assets"), { recursive: true });
            symlinkSync(outsideDir, join(dir, "assets", "escape"), "junction");
            const res = validatePlugin(dir);
            expect(res.ok).toBe(false);
            expect(res.findings.some((f) => f.message.includes("resolves outside the plugin root"))).toBe(true);
          },
        );
      } finally {
        rmSync(outsideDir, { recursive: true, force: true });
      }
    },
  );

  it("rejects skill folder names that are not kebab-case or do not match frontmatter name", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "skills/Wrong_Name/SKILL.md": "---\nname: right-name\ndescription: Mismatch test\n---\nBody",
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.check === "skills" && f.file === "skills/Wrong_Name")).toBe(true);
        expect(res.findings.some((f) => f.check === "skills" && f.message.includes("match folder name"))).toBe(true);
      },
    );
  });

  it("rejects hooks.json referencing missing local scripts", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "hooks.json": JSON.stringify({
          guard: {
            PreToolUse: [
              { matcher: "run_command", hooks: [{ type: "command", command: "bun scripts/does-not-exist.ts" }] },
            ],
          },
        }),
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.check === "hooks" && f.file === "hooks.json")).toBe(true);
      },
    );
  });

  it("rejects empty version, whitespace suggestedPrompts, and oversized logo", () => {
    withFixture(
      {
        "plugin.json": JSON.stringify({
          name: "fanca",
          description: "Test plugin",
          version: "",
          suggestedPrompts: ["   "],
          logo: "assets/big.svg",
        }),
        "assets/big.svg": `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(600_000)}</svg>`,
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.check === "manifest" && f.message.includes("version"))).toBe(true);
        expect(res.findings.some((f) => f.check === "manifest" && f.message.includes("suggestedPrompts"))).toBe(true);
        expect(res.findings.some((f) => f.check === "manifest" && f.message.includes("logo"))).toBe(true);
      },
    );
  });

  it("requires boolean disable-model-invocation when set in skill frontmatter", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "skills/valid/SKILL.md":
          "---\nname: valid\ndescription: Valid skill\ndisable-model-invocation: true\n---\nBody",
        "skills/invalid/SKILL.md":
          '---\nname: invalid\ndescription: Invalid skill\ndisable-model-invocation: "true"\n---\nBody',
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(res.findings.some((f) => f.file === "skills/valid/SKILL.md")).toBe(false);
        expect(
          res.findings.some(
            (f) =>
              f.file === "skills/invalid/SKILL.md" && f.message.includes("disable-model-invocation must be a boolean"),
          ),
        ).toBe(true);
      },
    );
  });

  it("rejects skill helper scripts that import from root scripts/", () => {
    withFixture(
      {
        "plugin.json": VALID_MANIFEST,
        "scripts/shared.ts": "export const x = 1;\n",
        "skills/bad/SKILL.md": "---\nname: bad\ndescription: Bad skill\n---\nBody",
        "skills/bad/scripts/run.ts": 'import { x } from "../../../scripts/shared";\nconsole.log(x);\n',
        "skills/good/SKILL.md": "---\nname: good\ndescription: Good skill\n---\nBody",
        "skills/good/scripts/local.ts": "export const y = 2;\n",
        "skills/good/scripts/run.ts": 'import { y } from "./local";\nconsole.log(y);\n',
      },
      (dir) => {
        const res = validatePlugin(dir);
        expect(res.ok).toBe(false);
        expect(
          res.findings.some((f) => f.file === "skills/bad/scripts/run.ts" && f.message.includes("root scripts/")),
        ).toBe(true);
        expect(res.findings.some((f) => f.file.startsWith("skills/good/"))).toBe(false);
      },
    );
  });
});
