import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { patchSpecShotAssetPath } from "./media-gen";

const CLI_SCRIPT = resolve(import.meta.dir, "viral-hook.ts");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "viral-hook-mediagen-"));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[], stdinText?: string) {
  return Bun.spawnSync(["bun", CLI_SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdinText !== undefined ? new TextEncoder().encode(stdinText) : undefined,
  });
}

function writeSampleSpec(dir: string) {
  const specPath = join(dir, "launch.spec.json");
  const spec = {
    template: "dynamic",
    target: { url: "https://acme.example", capture: "playwright" },
    video: { durationSeconds: 6, fps: 60, width: 1920, height: 1080, pacing: "steady" },
    brand: { designMdPath: "DESIGN.md", logoPath: "public/brand/logo.png", colors: ["#e7124d"], fonts: ["Inter"] },
    audio: { mode: "silent", targetLufs: -15 },
    shots: [
      { id: "art-1", kind: "nano-banana", subject: "Hero art", prompt: "Minimal brand graphic" },
      { id: "clip-1", kind: "flow-clip", subject: "Motion", prompt: "Smooth camera push", backend: "gemini-api" },
      { id: "ui-1", kind: "screenshot", subject: "App", assetPath: "public/brand/page-0.png" },
    ],
  };
  writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
  return specPath;
}

describe("media generate CLI", () => {
  test("--help prints usage, flags, and examples", () => {
    const res = runCli(["media", "generate", "--help"]);
    expect(res.exitCode).toBe(0);
    const out = res.stdout.toString("utf8");
    expect(out).toContain("--allow-paid");
    expect(out).toContain("nano-banana");
    expect(out).toContain("flow-clip");
    expect(out).toContain("Examples:");
  });

  test("blocks paid media generation without --allow-paid and lists fallbacks", () => {
    const dir = makeTempDir();
    const res = runCli([
      "media",
      "generate",
      "--kind",
      "flow-clip",
      "--prompt",
      "Slow dolly over hero card",
      "--out",
      join(dir, "public", "brand", "clip.mp4"),
      "--dry-run",
      "--json",
    ]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; hint: string };
    expect(err.code).toBe("external");
    expect(err.hint).toContain("--allow-paid");
  });

  test("dry-run builds exact gemini-api image command for nano-banana without writing", () => {
    const dir = makeTempDir();
    const outPath = join(dir, "public", "brand", "hero.png");
    const refPath = join(dir, "public", "brand", "logo.png");
    const specPath = writeSampleSpec(dir);

    const res = runCli([
      "media",
      "generate",
      "--kind",
      "nano-banana",
      "--prompt",
      "Clean geometric backdrop",
      "--input",
      refPath,
      "--aspect-ratio",
      "16:9",
      "--size",
      "2K",
      "--background",
      "transparent",
      "--out",
      outPath,
      "--spec",
      specPath,
      "--shot",
      "art-1",
      "--allow-paid",
      "--dry-run",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    expect(existsSync(outPath)).toBe(false);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      dryRun: boolean;
      kind: string;
      command: string[];
      specAssetPath: string;
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.kind).toBe("nano-banana");
    expect(payload.command).toEqual([
      "gemini-api",
      "image",
      "Clean geometric backdrop",
      "--aspect-ratio",
      "16:9",
      "--image-size",
      "2K",
      "--background",
      "transparent",
      "--output-mime-type",
      "image/png",
      "-i",
      resolve(refPath),
      "--out",
      resolve(outPath),
    ]);
    expect(payload.specAssetPath).toBe("public/brand/hero.png");
  });

  test("dry-run builds exact gemini-api video command for flow-clip", () => {
    const dir = makeTempDir();
    const outPath = join(dir, "public", "brand", "clip.mp4");
    const specPath = writeSampleSpec(dir);

    const res = runCli([
      "media",
      "generate",
      "--kind",
      "flow-clip",
      "--prompt",
      "Orbital glass card reveal",
      "--aspect-ratio",
      "9:16",
      "--resolution",
      "1080p",
      "--model",
      "gemini-omni-1.2-flash",
      "--out",
      outPath,
      "--spec",
      specPath,
      "--shot",
      "clip-1",
      "--allow-paid",
      "--dry-run",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    expect(existsSync(outPath)).toBe(false);
    const payload = JSON.parse(res.stdout.toString("utf8")) as { command: string[]; specAssetPath: string };
    expect(payload.command).toEqual([
      "gemini-api",
      "video",
      "Orbital glass card reveal",
      "--aspect-ratio",
      "9:16",
      "--resolution",
      "1080p",
      "--model",
      "gemini-omni-1.2-flash",
      "--out",
      resolve(outPath),
    ]);
    expect(payload.specAssetPath).toBe("public/brand/clip.mp4");
  });

  test("rejects mismatched flags, existing output without --force, and invalid --spec/--shot pairing", () => {
    const dir = makeTempDir();
    const outPath = join(dir, "clip.mp4");
    const specPath = writeSampleSpec(dir);

    expect(
      runCli([
        "media",
        "generate",
        "--kind",
        "flow-clip",
        "--prompt",
        "x",
        "--background",
        "transparent",
        "--out",
        outPath,
        "--allow-paid",
      ]).exitCode,
    ).toBe(2);

    expect(
      runCli([
        "media",
        "generate",
        "--kind",
        "nano-banana",
        "--prompt",
        "x",
        "--resolution",
        "1080p",
        "--out",
        outPath,
        "--allow-paid",
      ]).exitCode,
    ).toBe(2);

    expect(
      runCli([
        "media",
        "generate",
        "--kind",
        "nano-banana",
        "--prompt",
        "x",
        "--out",
        outPath,
        "--spec",
        specPath,
        "--allow-paid",
      ]).exitCode,
    ).toBe(2);

    writeFileSync(outPath, "existing");
    expect(
      runCli(["media", "generate", "--kind", "flow-clip", "--prompt", "x", "--out", outPath, "--allow-paid"]).exitCode,
    ).toBe(2);
  });
});

describe("patchSpecShotAssetPath", () => {
  test("updates matching shot assetPath atomically and rejects wrong shot kind or missing id", () => {
    const dir = makeTempDir();
    const specPath = writeSampleSpec(dir);

    const ok = patchSpecShotAssetPath(specPath, "clip-1", "flow-clip", "public/brand/clip.mp4");
    expect(ok.ok).toBe(true);
    const updated = JSON.parse(readFileSync(specPath, "utf8")) as {
      shots: Array<{ id: string; assetPath?: string }>;
    };
    expect(updated.shots.find((s) => s.id === "clip-1")?.assetPath).toBe("public/brand/clip.mp4");

    const wrongKind = patchSpecShotAssetPath(specPath, "ui-1", "flow-clip", "public/brand/clip.mp4");
    expect(wrongKind.ok).toBe(false);

    const missing = patchSpecShotAssetPath(specPath, "nope", "nano-banana", "public/brand/art.png");
    expect(missing.ok).toBe(false);
  });
});
