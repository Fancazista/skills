import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildAudioNormalizeArgs, synthesizeSfxWav } from "./audio";

const CLI_ENTRY = resolve(import.meta.dir, "viral-hook.ts");
const HOOK_TIMELINE_TS = resolve(import.meta.dir, "..", "templates", "hook", "src", "timeline.ts");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "viral-hook-cli-"));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[], stdinText?: string) {
  return Bun.spawnSync(["bun", CLI_ENTRY, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdinText !== undefined ? Buffer.from(stdinText, "utf8") : undefined,
  });
}

function sampleSnapshot() {
  return {
    targetUrl: "https://acme.example",
    pages: [
      {
        url: "https://acme.example/",
        path: "/",
        status: 200,
        depth: 0,
        title: "Acme — Fast Launch Videos",
        description: "Turn product pages into kinetic launch clips.",
        siteName: "Acme",
        dark: false,
        screenshots: ["page-0.png", "page-1.png"],
        colorVotes: [
          { hex: "#e7124d", score: 12000 },
          { hex: "#111827", score: 4000 },
        ],
        surfaceBg: "#ffffff",
        inkColor: "#111827",
        typeSamples: [
          { role: "headline-lg", fontFamily: "Inter", fontSize: "48px", fontWeight: 700, lineHeight: "1.1" },
          { role: "body-md", fontFamily: "Inter", fontSize: "16px", fontWeight: 400, lineHeight: "1.5" },
        ],
        spacings: ["4px", "8px", "16px", "32px"],
        radii: ["4px", "8px", "9999px"],
        motionSamples: [{ duration: "200ms", delay: "0ms", timingFunction: "ease-out" }],
        strings: [
          { text: "Launch faster", role: "h1" },
          { text: "Pricing", role: "nav" },
          { text: "Docs", role: "nav" },
          { text: "Blog", role: "nav" },
          { text: "Get started", role: "button" },
          { text: "npm i acme", role: "code" },
        ],
      },
    ],
    media: [
      {
        id: "med-0001",
        sha256: "a".repeat(64),
        kind: "svg",
        source: "inline-svg",
        localPath: "media/files/svg-aaaaaaaaaaaa.svg",
        mime: "image/svg+xml",
        bytes: 320,
        width: 32,
        height: 32,
        context: "header",
        pages: ["/"],
        classification: "unclassified",
      },
      {
        id: "med-0002",
        sha256: "b".repeat(64),
        kind: "image",
        source: "img",
        url: "https://acme.example/hero.png",
        localPath: "media/files/image-bbbbbbbbbbbb.png",
        mime: "image/png",
        bytes: 4096,
        width: 1200,
        height: 780,
        alt: "Product dashboard",
        pages: ["/"],
        classification: "unclassified",
      },
    ],
  };
}

describe("viral-hook CLI help and routing", () => {
  test("root --help lists resources and examples without dumping subcommand manuals", () => {
    const res = runCli(["--help"]);
    const out = res.stdout.toString("utf8");
    expect(res.exitCode).toBe(0);
    expect(out).toContain("extract");
    expect(out).toContain("design");
    expect(out).toContain("media");
    expect(out).toContain("plan");
    expect(out).toContain("audio");
    expect(out).toContain("sheet");
    expect(out).toContain("Examples:");
    expect(out).not.toContain("--max-media-mb");
  });

  test("resource --help prints verbs and examples", () => {
    for (const resource of ["extract", "design", "media", "plan", "audio", "sheet"]) {
      const res = runCli([resource, "--help"]);
      const out = res.stdout.toString("utf8");
      expect(res.exitCode).toBe(0);
      expect(out).toContain("Verbs:");
      expect(out).toContain("Examples:");
    }
  });

  test("unknown resource or verb fails fast with exit 2 and example hint", () => {
    const badResource = runCli(["bogus", "run", "--json"]);
    expect(badResource.exitCode).toBe(2);
    const err1 = JSON.parse(badResource.stderr.toString("utf8")) as { code: string; hint: string };
    expect(err1.code).toBe("usage");
    expect(err1.hint).toContain("viral-hook");

    const badVerb = runCli(["media", "destroy", "--json"]);
    expect(badVerb.exitCode).toBe(2);
    const err2 = JSON.parse(badVerb.stderr.toString("utf8")) as { code: string; error: string };
    expect(err2.code).toBe("usage");
    expect(err2.error).toContain("destroy");
  });
});

describe("extract, media, and design workflow", () => {
  test("extract run --dry-run reports plan and ecosystem status without creating output dir", () => {
    const dir = join(makeTempDir(), "should-not-exist");
    const res = runCli([
      "extract",
      "run",
      "--dry-run",
      "--url",
      "https://example.com",
      "--max-pages",
      "5",
      "--out",
      dir,
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    expect(existsSync(dir)).toBe(false);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      dryRun: boolean;
      targetUrl: string;
      limits: { maxPages: number };
      ecosystem: { designmd: boolean; raea: boolean; geminiApi: boolean };
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.targetUrl).toBe("https://example.com/");
    expect(payload.limits.maxPages).toBe(5);
    expect(typeof payload.ecosystem.designmd).toBe("boolean");
  });

  test("extract run --stdin produces all artifacts with valid DESIGN.md lint, status, media, and design commands", () => {
    const dir = makeTempDir();
    const extractRes = runCli(
      [
        "extract",
        "run",
        "--stdin",
        "--out",
        dir,
        "--export",
        "css-vars,dtcg",
        "--use-stitch",
        "--stitch-project",
        "proj_abc",
        "--json",
      ],
      JSON.stringify(sampleSnapshot()),
    );
    expect(extractRes.exitCode).toBe(0);
    const extractJson = JSON.parse(extractRes.stdout.toString("utf8")) as {
      ok: boolean;
      domain: string;
      stringsCount: number;
      mediaTotal: number;
      mediaUnclassified: number;
      designMdLint: { available: boolean; errors: number; ok: boolean };
    };
    expect(extractJson.ok).toBe(true);
    expect(extractJson.domain).toBe("acme.example");
    expect(extractJson.mediaTotal).toBe(2);
    expect(extractJson.mediaUnclassified).toBe(2);
    expect(extractJson.stringsCount).toBeGreaterThanOrEqual(5);
    expect(extractJson.designMdLint.available).toBe(true);
    expect(extractJson.designMdLint.errors).toBe(0);

    for (const rel of [
      "site-report.json",
      "strings.json",
      "media/manifest.json",
      "media/CLASSIFY.md",
      "DESIGN.md",
      "tokens.css",
      "tokens.dtcg.json",
      "BRAND-AUDIT.md",
      "src/brand.json",
      "public/brand/site.json",
    ]) {
      expect(existsSync(join(dir, rel))).toBe(true);
    }

    const brandJson = JSON.parse(readFileSync(join(dir, "src/brand.json"), "utf8")) as {
      accent: string;
      intro: string[];
      chips: string[];
      keys: string[];
      words: string[];
      topics: string[];
      rows: unknown[];
      icons: string[];
    };
    expect(brandJson.accent).toMatch(/^#[0-9a-f]{6}$/i);
    expect(brandJson.intro).toHaveLength(3);
    expect(brandJson.chips).toHaveLength(3);
    expect(brandJson.keys).toHaveLength(2);
    expect(brandJson.words).toHaveLength(4);
    expect(brandJson.topics).toHaveLength(8);
    expect(brandJson.rows).toHaveLength(4);
    expect(brandJson.icons).toHaveLength(9);

    const auditMd = readFileSync(join(dir, "BRAND-AUDIT.md"), "utf8");
    expect(auditMd).toContain("proj_abc");
    expect(auditMd).toContain("create_design_system_from_design_md");

    const statusRes = runCli(["extract", "status", "--dir", dir, "--json"]);
    expect(statusRes.exitCode).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout.toString("utf8")) as {
      domain: string;
      media: { total: number; unclassified: number; classified: number };
      designMd: { exists: boolean; lint: { errors: number } };
    };
    expect(statusJson.domain).toBe("acme.example");
    expect(statusJson.media.total).toBe(2);
    expect(statusJson.media.unclassified).toBe(2);
    expect(statusJson.media.classified).toBe(0);
    expect(statusJson.designMd.lint.errors).toBe(0);

    const listRes = runCli(["media", "list", "--dir", dir, "--unclassified", "--json"]);
    expect(listRes.exitCode).toBe(0);
    const listJson = JSON.parse(listRes.stdout.toString("utf8")) as { filtered: number; items: Array<{ id: string }> };
    expect(listJson.filtered).toBe(2);
    expect(listJson.items.map((i) => i.id)).toEqual(["med-0001", "med-0002"]);

    const promptRes = runCli(["media", "prompt", "--dir", dir]);
    expect(promptRes.exitCode).toBe(0);
    const promptOut = promptRes.stdout.toString("utf8");
    expect(promptOut).toContain("med-0001");
    expect(promptOut).toContain("med-0002");

    const patchPayload = JSON.stringify({
      items: [
        {
          id: "med-0001",
          classification: "logo-mark",
          confidence: 0.98,
          videoRole: "corner-pin",
          notes: "header mark",
        },
        { id: "med-9999", classification: "other" },
      ],
    });
    const apply1 = runCli(["media", "apply", "--dir", dir, "--stdin", "--json"], patchPayload);
    expect(apply1.exitCode).toBe(0);
    const apply1Json = JSON.parse(apply1.stdout.toString("utf8")) as {
      matched: number;
      updated: number;
      unknownIds: string[];
      remainingUnclassified: number;
      siteReportUpdated: boolean;
    };
    expect(apply1Json.matched).toBe(1);
    expect(apply1Json.updated).toBe(1);
    expect(apply1Json.unknownIds).toEqual(["med-9999"]);
    expect(apply1Json.remainingUnclassified).toBe(1);
    expect(apply1Json.siteReportUpdated).toBe(true);

    const apply2 = runCli(["media", "apply", "--dir", dir, "--stdin", "--json"], patchPayload);
    expect(apply2.exitCode).toBe(0);
    const apply2Json = JSON.parse(apply2.stdout.toString("utf8")) as { matched: number; updated: number };
    expect(apply2Json.matched).toBe(1);
    expect(apply2Json.updated).toBe(0);

    const updatedReport = JSON.parse(readFileSync(join(dir, "site-report.json"), "utf8")) as {
      media: Array<{ id: string; classification: string }>;
    };
    expect(updatedReport.media.find((m) => m.id === "med-0001")?.classification).toBe("logo-mark");

    const badPatch = runCli(
      ["media", "apply", "--dir", dir, "--stdin", "--json"],
      JSON.stringify({ items: [{ id: "med-0002", classification: "not-a-category" }] }),
    );
    expect(badPatch.exitCode).toBe(2);

    const lintRes = runCli(["design", "lint", "--file", join(dir, "DESIGN.md"), "--json"]);
    expect(lintRes.exitCode).toBe(0);
    const lintJson = JSON.parse(lintRes.stdout.toString("utf8")) as { errors: number; ok: boolean };
    expect(lintJson.errors).toBe(0);
    expect(lintJson.ok).toBe(true);

    const exportRes = runCli(["design", "export", "--file", join(dir, "DESIGN.md"), "--format", "css-vars"]);
    expect(exportRes.exitCode).toBe(0);
    expect(exportRes.stdout.toString("utf8")).toContain("--");
  });

  test("extract run without --force preserves existing classifications by sha256", () => {
    const dir = makeTempDir();
    const first = runCli(["extract", "run", "--stdin", "--out", dir, "--json"], JSON.stringify(sampleSnapshot()));
    expect(first.exitCode).toBe(0);
    const patch = runCli(
      ["media", "apply", "--dir", dir, "--stdin", "--json"],
      JSON.stringify({ items: [{ id: "med-0001", classification: "logo-mark", confidence: 0.99 }] }),
    );
    expect(patch.exitCode).toBe(0);

    const rerun = runCli(["extract", "run", "--stdin", "--out", dir, "--json"], JSON.stringify(sampleSnapshot()));
    expect(rerun.exitCode).toBe(0);
    const rerunJson = JSON.parse(rerun.stdout.toString("utf8")) as { mediaUnclassified: number };
    expect(rerunJson.mediaUnclassified).toBe(1);

    const forced = runCli(
      ["extract", "run", "--stdin", "--out", dir, "--force", "--json"],
      JSON.stringify(sampleSnapshot()),
    );
    expect(forced.exitCode).toBe(0);
    const forcedJson = JSON.parse(forced.stdout.toString("utf8")) as { mediaUnclassified: number };
    expect(forcedJson.mediaUnclassified).toBe(2);
  });

  test("extract run accepts a single positional URL and rejects duplicate URLs", () => {
    const pos = runCli(["extract", "run", "https://acme.example", "--dry-run", "--json"]);
    expect(pos.exitCode).toBe(0);
    const posJson = JSON.parse(pos.stdout.toString("utf8")) as { dryRun: boolean; targetUrl: string };
    expect(posJson.dryRun).toBe(true);
    expect(posJson.targetUrl).toBe("https://acme.example/");

    const dup = runCli(["extract", "run", "https://acme.example", "https://other.example", "--dry-run", "--json"]);
    expect(dup.exitCode).toBe(2);

    const conflict = runCli([
      "extract",
      "run",
      "https://acme.example",
      "--url",
      "https://other.example",
      "--dry-run",
      "--json",
    ]);
    expect(conflict.exitCode).toBe(2);

    const reverseConflict = runCli([
      "extract",
      "run",
      "--url",
      "https://acme.example",
      "https://other.example",
      "--dry-run",
      "--json",
    ]);
    expect(reverseConflict.exitCode).toBe(2);
  });
});

describe("sheet build", () => {
  test("dry-run with timeline JSON prints ffmpeg command, frames, grid, and output path", () => {
    const dir = makeTempDir();
    const timelinePath = join(dir, "timeline.json");
    const videoPath = join(dir, "hook.mp4");
    writeFileSync(
      timelinePath,
      JSON.stringify({
        totalFrames: 90,
        shots: [
          { id: "s1", startFrame: 0, endFrame: 30 },
          { id: "s2", startFrame: 30, endFrame: 60 },
          { id: "name", startFrame: 60, endFrame: 90 },
        ],
      }),
    );

    const res = runCli([
      "sheet",
      "build",
      "--dry-run",
      "--timeline",
      timelinePath,
      "--video",
      videoPath,
      "--cols",
      "2",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      dryRun: boolean;
      cols: number;
      rows: number;
      frames: number[];
      ids: string[];
      command: string[];
      commandString: string;
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.cols).toBe(2);
    expect(payload.rows).toBe(2);
    expect(payload.frames).toEqual([15, 45, 89]);
    expect(payload.ids).toEqual(["s1", "s2", "name"]);
    expect(payload.command[0]).toBe("ffmpeg");
    expect(payload.commandString).toContain("select=");
    expect(payload.commandString).toContain("tile=2x2");
  });

  test("dry-run parses hook template src/timeline.ts without eval", () => {
    const res = runCli(["sheet", "build", "--dry-run", "--timeline", HOOK_TIMELINE_TS, "--json"]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout.toString("utf8")) as { frameCount: number; ids: string[] };
    expect(payload.frameCount).toBe(30);
    expect(payload.ids[0]).toBe("build");
    expect(payload.ids[payload.ids.length - 1]).toBe("name");
  });

  test("non-dry-run with missing video exits 2 with actionable hint", () => {
    const dir = makeTempDir();
    const timelinePath = join(dir, "timeline.json");
    writeFileSync(timelinePath, JSON.stringify({ shots: [{ id: "s1", startFrame: 0, endFrame: 30 }] }));
    const res = runCli(["sheet", "build", "--timeline", timelinePath, "--video", join(dir, "missing.mp4"), "--json"]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; hint: string };
    expect(err.code).toBe("io");
    expect(err.hint).toContain("render");
  });
});

describe("audio prepare", () => {
  test("audio --help and audio prepare --help print usage and examples", () => {
    const groupRes = runCli(["audio", "--help"]);
    expect(groupRes.exitCode).toBe(0);
    const groupOut = groupRes.stdout.toString("utf8");
    expect(groupOut).toContain("prepare");
    expect(groupOut).toContain("Examples:");

    const verbRes = runCli(["audio", "prepare", "--help"]);
    expect(verbRes.exitCode).toBe(0);
    const verbOut = verbRes.stdout.toString("utf8");
    expect(verbOut).toContain("--mode");
    expect(verbOut).toContain("--allow-lyria");
    expect(verbOut).toContain("Examples:");
  });

  test("buildAudioNormalizeArgs sets loudnorm, 48kHz stereo, and optional trim/pad fade-out", () => {
    const base = buildAudioNormalizeArgs({
      inputPath: "in.mp3",
      outputPath: "out.wav",
      targetLufs: -15,
    });
    expect(base).toContain("loudnorm=I=-15:TP=-1.5:LRA=11");
    expect(base).toContain("-ar");
    expect(base[base.indexOf("-ar") + 1]).toBe("48000");
    expect(base).toContain("-ac");
    expect(base[base.indexOf("-ac") + 1]).toBe("2");
    expect(base).not.toContain("-t");
    expect(base.join(" ")).not.toContain("afade=t=out");

    const timed = buildAudioNormalizeArgs({
      inputPath: "in.mp3",
      outputPath: "out.wav",
      targetLufs: -15,
      durationSec: 12,
    });
    expect(timed).toContain("-t");
    expect(timed[timed.indexOf("-t") + 1]).toBe("12");
    const af = timed[timed.indexOf("-af") + 1];
    expect(af).toContain("loudnorm=I=-15:TP=-1.5:LRA=11");
    expect(af).toContain("apad=whole_dur=12");
    expect(af).toContain("afade=t=out:st=11.5:d=0.5");
  });

  test("user-track --dry-run --json prints planned ffmpeg command and target paths without writing", () => {
    const dir = join(makeTempDir(), "should-not-exist");
    const track = join(tmpdir(), "sample-track.mp3");
    const res = runCli([
      "audio",
      "prepare",
      "--mode",
      "user-track",
      "--track",
      track,
      "--duration",
      "10.5",
      "--out",
      dir,
      "--dry-run",
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    expect(existsSync(dir)).toBe(false);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      dryRun: boolean;
      mode: string;
      soundPath: string;
      targetBrandSound: string;
      targetLufs: number;
      durationSec: number;
      command: string[];
      commandString: string;
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.mode).toBe("user-track");
    expect(payload.soundPath).toBe(join(resolve(dir), "public", "brand", "sound.wav"));
    expect(payload.targetBrandSound).toBe("sound.wav");
    expect(payload.targetLufs).toBe(-15);
    expect(payload.durationSec).toBe(10.5);
    expect(payload.command[0]).toBe("ffmpeg");
    expect(payload.commandString).toContain("loudnorm=I=-15:TP=-1.5:LRA=11");
    expect(payload.commandString).toContain("afade=t=out:st=10:d=0.5");
  });

  test("missing --track for user-track exits 2 with usage error", () => {
    const res = runCli(["audio", "prepare", "--mode", "user-track", "--json"]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; error: string; hint: string };
    expect(err.code).toBe("usage");
    expect(err.error).toContain("--track");
    expect(err.hint).toContain("--track");
  });

  test("lyria-music guard exits 2 with actionable Free Tier HTTP 429 quota 0 hint unless --allow-lyria", () => {
    const res = runCli(["audio", "prepare", "--mode", "lyria-music", "--prompt", "synth hook", "--json"]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; error: string; hint: string };
    expect(err.code).toBe("external");
    expect(err.hint).toContain("429");
    expect(err.hint).toContain("quota limit 0");
    expect(err.hint).toContain("--allow-lyria");
  });

  test("silent mode updates brand.json sound to null and preserves sound.wav unless --force", () => {
    const dir = makeTempDir();
    const soundPath = join(dir, "public", "brand", "sound.wav");
    const brandPath = join(dir, "src", "brand.json");
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "public", "brand"), { recursive: true });
    writeFileSync(soundPath, "wav-bytes");
    writeFileSync(brandPath, JSON.stringify({ accent: "#e7124d", sound: "sound.wav" }, null, 2));

    const res = runCli(["audio", "prepare", "--mode", "silent", "--out", dir, "--json"]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      ok: boolean;
      sound: null;
      soundRemoved: boolean;
      brandJsonUpdated: boolean;
    };
    expect(payload.ok).toBe(true);
    expect(payload.sound).toBeNull();
    expect(payload.soundRemoved).toBe(false);
    expect(payload.brandJsonUpdated).toBe(true);
    expect(JSON.parse(readFileSync(brandPath, "utf8")).sound).toBeNull();
    expect(existsSync(soundPath)).toBe(true);

    const forced = runCli(["audio", "prepare", "--mode", "silent", "--out", dir, "--force", "--json"]);
    expect(forced.exitCode).toBe(0);
    const forcedPayload = JSON.parse(forced.stdout.toString("utf8")) as {
      soundRemoved: boolean;
      brandJsonUpdated: boolean;
    };
    expect(forcedPayload.soundRemoved).toBe(true);
    expect(forcedPayload.brandJsonUpdated).toBe(false);
    expect(existsSync(soundPath)).toBe(false);
  });

  test("sfx mode missing --timeline exits 2 with actionable hint", () => {
    const res = runCli(["audio", "prepare", "--mode", "sfx", "--json"]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; error: string; hint: string };
    expect(err.code).toBe("usage");
    expect(err.error).toContain("--timeline");
    expect(err.hint).toContain("--timeline");
  });

  test("sfx --dry-run --json validates timeline.json and TS at30 timeline without writing", () => {
    const dir = makeTempDir();
    const outDir = join(dir, "should-not-exist");
    const jsonTimeline = join(dir, "timeline.json");
    writeFileSync(
      jsonTimeline,
      JSON.stringify({
        totalFrames: 300,
        fps: 60,
        shots: [
          { id: "s1", kind: "pinned-logo-flash", phase: "burst", startSec: 0, endSec: 0.1 },
          { id: "s2", kind: "screenshot", phase: "hero", startSec: 1.0, endSec: 3.0 },
          { id: "s3", kind: "cta", phase: "resolve", startSec: 4.0, endSec: 5.0 },
        ],
      }),
    );

    const jsonRes = runCli([
      "audio",
      "prepare",
      "--mode",
      "sfx",
      "--timeline",
      jsonTimeline,
      "--out",
      outDir,
      "--dry-run",
      "--json",
    ]);
    expect(jsonRes.exitCode).toBe(0);
    expect(existsSync(outDir)).toBe(false);
    const jsonPayload = JSON.parse(jsonRes.stdout.toString("utf8")) as {
      dryRun: boolean;
      mode: string;
      eventCount: number;
      durationSec: number;
      targetBrandSound: string;
    };
    expect(jsonPayload.dryRun).toBe(true);
    expect(jsonPayload.mode).toBe("sfx");
    expect(jsonPayload.eventCount).toBe(3);
    expect(jsonPayload.durationSec).toBe(5);
    expect(jsonPayload.targetBrandSound).toBe("sound.wav");

    const tsTimeline = join(dir, "timeline.ts");
    writeFileSync(
      tsTimeline,
      [
        "const at30 = { build: 0, phone: 20, name: 60 };",
        "export const FPS = 60;",
        "export const total = 90 * 2;",
        "export const cuts = Object.keys(at30).map((id) => ({ id, at: at30[id] * 2 }));",
      ].join("\n"),
    );
    const tsRes = runCli([
      "audio",
      "prepare",
      "--mode",
      "sfx",
      "--timeline",
      tsTimeline,
      "--out",
      outDir,
      "--dry-run",
      "--json",
    ]);
    expect(tsRes.exitCode).toBe(0);
    const tsPayload = JSON.parse(tsRes.stdout.toString("utf8")) as { eventCount: number; durationSec: number };
    expect(tsPayload.eventCount).toBe(3);
    expect(tsPayload.durationSec).toBe(3);
  });

  test("synthesizeSfxWav emits valid 48kHz stereo PCM WAV with peaks on events and true silence between them", () => {
    const events = [
      { id: "pop", kind: "pinned-logo-flash", phase: "burst", startSec: 0.0 },
      { id: "whoosh", kind: "screenshot", phase: "hero", startSec: 1.0 },
      { id: "tick", kind: "type-card", phase: "hero", startSec: 2.0 },
      { id: "cta", kind: "cta", phase: "resolve", startSec: 3.0 },
    ];
    const wav = synthesizeSfxWav(events, 4.0, 48000);
    const wavAgain = synthesizeSfxWav(events, 4.0, 48000);
    expect(wav.equals(wavAgain)).toBe(true);

    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.toString("ascii", 12, 16)).toBe("fmt ");
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString("ascii", 36, 40)).toBe("data");
    const dataBytes = 48000 * 4 * 4;
    expect(wav.readUInt32LE(40)).toBe(dataBytes);
    expect(wav.length).toBe(44 + dataBytes);

    const peakInWindow = (startSec: number, endSec: number): number => {
      const start = Math.floor(startSec * 48000);
      const end = Math.min(48000 * 4, Math.floor(endSec * 48000));
      let peak = 0;
      for (let i = start; i < end; i++) {
        const s = Math.abs(wav.readInt16LE(44 + i * 4));
        if (s > peak) peak = s;
      }
      return peak;
    };

    expect(peakInWindow(0.0, 0.04)).toBeGreaterThan(1000);
    expect(peakInWindow(1.0, 1.14)).toBeGreaterThan(1000);
    expect(peakInWindow(2.0, 2.025)).toBeGreaterThan(500);
    expect(peakInWindow(3.0, 3.45)).toBeGreaterThan(2000);

    expect(peakInWindow(0.2, 0.9)).toBe(0);
    expect(peakInWindow(1.3, 1.9)).toBe(0);
    expect(peakInWindow(2.2, 2.9)).toBe(0);
    expect(peakInWindow(3.6, 4.0)).toBe(0);
  });

  test("sfx mode writes public/brand/sound.wav, updates brand.json, and enforces --force", () => {
    const dir = makeTempDir();
    const timelinePath = join(dir, "timeline.json");
    const brandPath = join(dir, "src", "brand.json");
    const soundPath = join(dir, "public", "brand", "sound.wav");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(brandPath, JSON.stringify({ accent: "#e7124d", sound: null }, null, 2));
    writeFileSync(
      timelinePath,
      JSON.stringify({
        totalFrames: 120,
        fps: 60,
        shots: [
          { id: "s1", kind: "pinned-logo-flash", phase: "burst", startSec: 0, endSec: 0.1 },
          { id: "s2", kind: "cta", phase: "resolve", startSec: 1.0, endSec: 2.0 },
        ],
      }),
    );

    const res = runCli(["audio", "prepare", "--mode", "sfx", "--timeline", timelinePath, "--out", dir, "--json"]);
    expect(res.exitCode).toBe(0);
    expect(existsSync(soundPath)).toBe(true);
    const wav = readFileSync(soundPath);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.length).toBe(44 + 2 * 48000 * 4);
    expect(JSON.parse(readFileSync(brandPath, "utf8")).sound).toBe("sound.wav");

    const blocked = runCli(["audio", "prepare", "--mode", "sfx", "--timeline", timelinePath, "--out", dir, "--json"]);
    expect(blocked.exitCode).toBe(2);

    const forced = runCli([
      "audio",
      "prepare",
      "--mode",
      "sfx",
      "--timeline",
      timelinePath,
      "--out",
      dir,
      "--force",
      "--json",
    ]);
    expect(forced.exitCode).toBe(0);
  });

  test("tts --style forwards delivery style in dry-run and rejects --style on non-tts modes", () => {
    const dir = makeTempDir();
    const ok = runCli([
      "audio",
      "prepare",
      "--mode",
      "tts",
      "--text",
      "Ship faster.",
      "--voice",
      "Kore",
      "--style",
      "warm, crisp",
      "--out",
      dir,
      "--dry-run",
      "--json",
    ]);
    expect(ok.exitCode).toBe(0);
    const payload = JSON.parse(ok.stdout.toString("utf8")) as { commands: string[][] };
    expect(payload.commands[0]).toContain("--style");
    expect(payload.commands[0]).toContain("warm, crisp");

    const bad = runCli(["audio", "prepare", "--mode", "sfx", "--timeline", "t.json", "--style", "fast", "--out", dir]);
    expect(bad.exitCode).toBe(2);
  });
});

describe("shared template file parity", () => {
  const SHARED_FILES = ["scripts/cli.mjs", "src/lib/brand.ts", "src/lib/motion.ts", "src/components/ui.tsx"];

  test("hook and dynamic templates keep shared files byte-identical", () => {
    const templatesDir = resolve(import.meta.dir, "..", "templates");
    for (const rel of SHARED_FILES) {
      const hookContent = readFileSync(join(templatesDir, "hook", rel), "utf8");
      const dynamicContent = readFileSync(join(templatesDir, "dynamic", rel), "utf8");
      expect(dynamicContent, `${rel} diverged between templates/hook and templates/dynamic`).toBe(hookContent);
    }
  });
});
