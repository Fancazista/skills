import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compileTimeline, type LaunchSpec, validateSpec } from "./plan";

const PLAN_SCRIPT = resolve(import.meta.dir, "plan.ts");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "viral-hook-plan-"));
  tempDirs.push(dir);
  return dir;
}

function runPlan(args: string[], stdinText?: string) {
  return Bun.spawnSync(["bun", PLAN_SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdinText !== undefined ? Buffer.from(stdinText, "utf8") : undefined,
  });
}

function baseSpec(overrides: Partial<LaunchSpec> = {}): LaunchSpec {
  return {
    target: { url: "https://example.com", capture: "playwright" },
    video: { durationSeconds: 15, fps: 60, width: 1920, height: 1080, pacing: "viral-decel" },
    brand: {
      designMdPath: "DESIGN.md",
      logoPath: "public/brand/logo.png",
      colors: ["#111111", "#ff3366"],
      fonts: ["Inter"],
    },
    audio: { mode: "silent", targetLufs: -15 },
    shots: [
      { id: "s1", kind: "pinned-logo-flash", subject: "Logo flash", phase: "burst", polarity: "ink", pinLogo: true },
      {
        id: "s2",
        kind: "type-card",
        subject: "Hook word",
        text: "FAST",
        phase: "burst",
        polarity: "paper",
        pinLogo: true,
      },
      {
        id: "s3",
        kind: "screenshot",
        subject: "Hero view",
        assetPath: "public/brand/hero.png",
        frame: "phone",
        phase: "hero",
        polarity: "ink",
      },
      {
        id: "s4",
        kind: "stitch-screen",
        subject: "Dashboard",
        prompt: "Analytics dashboard screen",
        frame: "laptop",
        phase: "hero",
        polarity: "paper",
      },
      {
        id: "s5",
        kind: "nano-banana",
        subject: "Product visual",
        prompt: "Floating 3D glass card",
        phase: "hero",
        polarity: "accent",
      },
      {
        id: "s6",
        kind: "flow-clip",
        subject: "Motion reveal",
        prompt: "Smooth camera push",
        backend: "gemini-api",
        phase: "hero",
        polarity: "ink",
      },
      {
        id: "s7",
        kind: "cta",
        subject: "Ending",
        text: "example.com",
        phase: "resolve",
        polarity: "ink",
        pinLogo: true,
      },
    ],
    ...overrides,
  };
}

describe("validateSpec", () => {
  test("defaults template to dynamic, accepts hook, and rejects default or unknown templates", () => {
    expect(validateSpec(baseSpec()).template).toBe("dynamic");
    expect(validateSpec(baseSpec({ template: "hook" })).template).toBe("hook");
    expect(() => validateSpec(baseSpec({ template: "default" as "dynamic" }))).toThrow(/template/i);
    expect(() => validateSpec(baseSpec({ template: "unknown" as "dynamic" }))).toThrow(/template/i);
  });

  test("validates new product-native shot kinds, focus bounds, subtext, and caption", () => {
    const spec = validateSpec(
      baseSpec({
        shots: [
          {
            id: "s1",
            kind: "type-card",
            subject: "Lead",
            text: "Ship faster",
            subtext: "Built for teams",
            phase: "hero",
          },
          {
            id: "s2",
            kind: "screenshot",
            subject: "UI",
            assetPath: "public/brand/ui.png",
            focus: { x: 0.5, y: 0.25, zoom: 1.8 },
            caption: "Live canvas",
            phase: "hero",
          },
          {
            id: "s3",
            kind: "stat-counter",
            subject: "Metric",
            value: 99.5,
            prefix: "~",
            suffix: "%",
            label: "Faster builds",
            subtext: "Measured locally",
            decimals: 1,
            phase: "hero",
          },
          {
            id: "s4",
            kind: "logo-strip",
            subject: "Proof",
            title: "Trusted by",
            assetPaths: ["public/brand/a.png", "public/brand/b.png"],
            phase: "hero",
          },
          {
            id: "s5",
            kind: "media-showcase",
            subject: "Gallery",
            assetPath: "public/brand/hero.png",
            title: "Real output",
            caption: "Zero mockups",
            phase: "hero",
          },
          {
            id: "s6",
            kind: "steps-timeline",
            subject: "Flow",
            title: "How it works",
            steps: [{ label: "Extract", detail: "Crawl brand" }, { label: "Render" }],
            phase: "hero",
          },
        ],
      }),
    );
    expect(spec.shots).toHaveLength(6);

    const badFocusCases = [
      { x: -0.1, y: 0.5, zoom: 1.5 },
      { x: 1.1, y: 0.5, zoom: 1.5 },
      { x: 0.5, y: 1.2, zoom: 1.5 },
      { x: 0.5, y: 0.5, zoom: 0.9 },
      { x: 0.5, y: 0.5, zoom: 4.1 },
    ];
    for (const focus of badFocusCases) {
      expect(() =>
        validateSpec(
          baseSpec({
            shots: [{ id: "s1", kind: "screenshot", subject: "UI", assetPath: "a.png", focus }],
          }),
        ),
      ).toThrow(/focus/i);
    }

    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "stat-counter", subject: "Bad", value: Number.NaN, label: "Uptime" }],
        }),
      ),
    ).toThrow(/value/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "stat-counter", subject: "Bad", value: 10, label: "Uptime", decimals: 5 }],
        }),
      ),
    ).toThrow(/decimals/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "logo-strip", subject: "Bad", assetPaths: [] }],
        }),
      ),
    ).toThrow(/assetPaths/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "logo-strip", subject: "Bad", assetPaths: ["  "] }],
        }),
      ),
    ).toThrow(/assetPaths/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "media-showcase", subject: "Bad", assetPath: "" }],
        }),
      ),
    ).toThrow(/assetPath/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "steps-timeline", subject: "Bad", steps: [] }],
        }),
      ),
    ).toThrow(/steps/i);
    expect(() =>
      validateSpec(
        baseSpec({
          shots: [{ id: "s1", kind: "steps-timeline", subject: "Bad", steps: [{ label: " " }] }],
        }),
      ),
    ).toThrow(/label/i);
  });

  test("accepts valid LaunchSpec with variable duration", () => {
    const raw = baseSpec({ video: { durationSeconds: 30, fps: 30, width: 1080, height: 1920, pacing: "steady" } });
    const spec = validateSpec(raw);
    expect(spec.video.durationSeconds).toBe(30);
    expect(spec.video.fps).toBe(30);
    expect(spec.shots).toHaveLength(7);
  });

  test("rejects non-positive duration", () => {
    const raw = baseSpec({ video: { durationSeconds: 0, fps: 60, width: 1920, height: 1080, pacing: "steady" } });
    expect(() => validateSpec(raw)).toThrow(/durationSeconds/i);
  });

  test("rejects invalid url", () => {
    const raw = baseSpec({ target: { url: "not-a-url", capture: "playwright" } });
    expect(() => validateSpec(raw)).toThrow(/url/i);
  });

  test("rejects empty shots list", () => {
    const raw = baseSpec({ shots: [] });
    expect(() => validateSpec(raw)).toThrow(/shots/i);
  });

  test("rejects duplicate shot ids", () => {
    const raw = baseSpec({
      shots: [
        { id: "dup", kind: "type-card", subject: "A", text: "One" },
        { id: "dup", kind: "cta", subject: "B", text: "Two" },
      ],
    });
    expect(() => validateSpec(raw)).toThrow(/duplicate/i);
  });

  test("rejects screenshot missing assetPath", () => {
    const raw = baseSpec({
      shots: [{ id: "s1", kind: "screenshot", subject: "Hero" } as never],
    });
    expect(() => validateSpec(raw)).toThrow(/assetPath/i);
  });

  test("rejects invalid polarity or phase", () => {
    const badPolarity = baseSpec({
      shots: [{ id: "s1", kind: "type-card", subject: "A", text: "Hi", polarity: "neon" as "ink" }],
    });
    expect(() => validateSpec(badPolarity)).toThrow(/polarity/i);

    const badPhase = baseSpec({
      shots: [{ id: "s1", kind: "type-card", subject: "A", text: "Hi", phase: "middle" as "hero" }],
    });
    expect(() => validateSpec(badPhase)).toThrow(/phase/i);
  });

  test("rejects flow-clip missing backend", () => {
    const raw = baseSpec({
      shots: [{ id: "s1", kind: "flow-clip", subject: "Clip", prompt: "Pan left" } as never],
    });
    expect(() => validateSpec(raw)).toThrow(/backend/i);
  });

  test("allows sfx, lyria-music, and user-track audio modes", () => {
    expect(validateSpec(baseSpec({ audio: { mode: "sfx", targetLufs: -15 } })).audio.mode).toBe("sfx");
    expect(
      validateSpec(baseSpec({ audio: { mode: "lyria-music", prompt: "synth wave hook", targetLufs: -15 } })).audio.mode,
    ).toBe("lyria-music");
    expect(
      validateSpec(baseSpec({ audio: { mode: "user-track", trackPath: "public/brand/song.mp3", targetLufs: -15 } }))
        .audio.mode,
    ).toBe("user-track");
  });

  test("rejects unsupported fps", () => {
    const raw = baseSpec({
      video: { durationSeconds: 7, fps: 24 as 30, width: 1920, height: 1080, pacing: "steady" },
    });
    expect(() => validateSpec(raw)).toThrow(/fps/i);
  });
});

describe("compileTimeline", () => {
  test("steady pacing splits exact totalFrames with zero gaps or overlaps", () => {
    const spec = baseSpec({
      video: { durationSeconds: 10, fps: 30, width: 1920, height: 1080, pacing: "steady" },
      shots: [
        { id: "s1", kind: "type-card", subject: "A", text: "One" },
        { id: "s2", kind: "type-card", subject: "B", text: "Two" },
        { id: "s3", kind: "cta", subject: "C", text: "Go" },
      ],
    });
    const tl = compileTimeline(spec);
    expect(tl.totalFrames).toBe(300);
    expect(tl.shots.reduce((sum, s) => sum + s.durationFrames, 0)).toBe(300);
    expect(tl.shots[0].startFrame).toBe(0);
    expect(tl.shots[2].endFrame).toBe(300);
    for (let i = 1; i < tl.shots.length; i++) {
      expect(tl.shots[i].startFrame).toBe(tl.shots[i - 1].endFrame);
      expect(tl.shots[i].startSec).toBeCloseTo(tl.shots[i - 1].endSec, 6);
    }
  });

  test("viral-decel keeps burst cuts fast even on 30s and 60s phased videos", () => {
    for (const durationSeconds of [15, 30, 60]) {
      const spec = baseSpec({
        video: { durationSeconds, fps: 60, width: 1920, height: 1080, pacing: "viral-decel" },
      });
      const tl = compileTimeline(spec);
      expect(tl.totalFrames).toBe(durationSeconds * 60);
      expect(tl.shots.reduce((sum, s) => sum + s.durationFrames, 0)).toBe(tl.totalFrames);

      const burstShots = tl.shots.filter((s) => s.phase === "burst");
      const heroShots = tl.shots.filter((s) => s.phase === "hero");
      expect(burstShots.length).toBeGreaterThan(0);
      for (const b of burstShots) {
        expect(b.durationFrames).toBeLessThanOrEqual(8);
      }
      const avgHero = heroShots.reduce((a, s) => a + s.durationFrames, 0) / heroShots.length;
      expect(avgHero).toBeGreaterThan(burstShots[burstShots.length - 1].durationFrames);
    }
  });

  test("viral-decel without explicit phases produces monotonically non-decreasing durations", () => {
    const spec = baseSpec({
      video: { durationSeconds: 7, fps: 60, width: 1920, height: 1080, pacing: "viral-decel" },
      shots: [
        { id: "s1", kind: "pinned-logo-flash", subject: "1" },
        { id: "s2", kind: "pinned-logo-flash", subject: "2" },
        { id: "s3", kind: "type-card", subject: "3", text: "A" },
        { id: "s4", kind: "type-card", subject: "4", text: "B" },
        { id: "s5", kind: "cta", subject: "5", text: "Go" },
      ],
    });
    const tl = compileTimeline(spec);
    for (let i = 1; i < tl.shots.length; i++) {
      expect(tl.shots[i].durationFrames).toBeGreaterThanOrEqual(tl.shots[i - 1].durationFrames);
    }
  });

  test("emits anti-slideshow warning when viral-decel has too few shots for duration", () => {
    const spec = baseSpec({
      video: { durationSeconds: 15, fps: 60, width: 1920, height: 1080, pacing: "viral-decel" },
      shots: [
        { id: "s1", kind: "pinned-logo-flash", subject: "Logo" },
        { id: "s2", kind: "type-card", subject: "Card", text: "Hello" },
        { id: "s3", kind: "cta", subject: "End", text: "Go" },
      ],
    });
    const tl = compileTimeline(spec);
    expect(tl.warnings.some((w) => /density|slideshow/i.test(w))).toBe(true);
  });

  test("emits anti-freeze warning when resolve CTA exceeds 2.5s", () => {
    const spec = baseSpec({
      video: { durationSeconds: 10, fps: 30, width: 1920, height: 1080, pacing: "steady" },
      shots: [
        { id: "s1", kind: "type-card", subject: "A", text: "One", phase: "burst", durationWeight: 1 },
        { id: "s2", kind: "cta", subject: "End", text: "Go", phase: "resolve", durationWeight: 9 },
      ],
    });
    const tl = compileTimeline(spec);
    expect(tl.warnings.some((w) => /freeze|resolve/i.test(w))).toBe(true);
  });

  test("beat-sync snaps cuts to provided beat timestamps", () => {
    const spec = baseSpec({
      video: { durationSeconds: 8, fps: 30, width: 1920, height: 1080, pacing: "beat-sync" },
      shots: [
        { id: "s1", kind: "pinned-logo-flash", subject: "Intro" },
        { id: "s2", kind: "type-card", subject: "Middle", text: "Fast" },
        { id: "s3", kind: "cta", subject: "Outro", text: "Now" },
      ],
    });
    const tl = compileTimeline(spec, [2.0, 5.0]);
    expect(tl.totalFrames).toBe(240);
    expect(tl.shots[0].endFrame).toBe(60);
    expect(tl.shots[1].startFrame).toBe(60);
    expect(tl.shots[1].endFrame).toBe(150);
    expect(tl.shots[2].startFrame).toBe(150);
    expect(tl.shots[2].endFrame).toBe(240);
  });

  test("emits rapid-flash warning when any shot is shorter than 0.15s", () => {
    const spec = baseSpec({
      video: { durationSeconds: 1, fps: 60, width: 1920, height: 1080, pacing: "viral-decel" },
      shots: Array.from({ length: 10 }, (_, i) => ({
        id: `s${i + 1}`,
        kind: "pinned-logo-flash" as const,
        subject: `Flash ${i + 1}`,
      })),
    });
    const tl = compileTimeline(spec);
    expect(tl.warnings.some((w) => /flash/i.test(w))).toBe(true);
  });

  test("respects durationWeight in steady pacing", () => {
    const spec = baseSpec({
      video: { durationSeconds: 10, fps: 30, width: 1920, height: 1080, pacing: "steady" },
      shots: [
        { id: "s1", kind: "type-card", subject: "Short", text: "A", durationWeight: 1 },
        { id: "s2", kind: "cta", subject: "Long", text: "B", durationWeight: 3 },
      ],
    });
    const tl = compileTimeline(spec);
    expect(tl.shots[0].durationFrames).toBe(75);
    expect(tl.shots[1].durationFrames).toBe(225);
  });

  test("emits reading-speed warnings for fast multi-word hero/resolve shots and stays quiet when readable", () => {
    const tooShort = compileTimeline(
      baseSpec({
        video: { durationSeconds: 3, fps: 30, width: 1920, height: 1080, pacing: "steady" },
        shots: [
          {
            id: "fast3",
            kind: "type-card",
            subject: "Fast",
            text: "Three short words",
            phase: "hero",
            durationWeight: 0.7,
          },
          {
            id: "fast6",
            kind: "stat-counter",
            subject: "Metric",
            value: 42,
            label: "Faster deployments every single day now",
            phase: "hero",
            durationWeight: 1.0,
          },
          {
            id: "ok2",
            kind: "type-card",
            subject: "Short",
            text: "Two words",
            phase: "hero",
            durationWeight: 0.5,
          },
          {
            id: "cta-ok",
            kind: "cta",
            subject: "CTA",
            text: "Try it free",
            phase: "resolve",
            durationWeight: 0.8,
          },
        ],
      }),
    );
    expect(tooShort.warnings.some((w) => /Reading speed warning: shot "fast3".*< 0\.9s/.test(w))).toBe(true);
    expect(tooShort.warnings.some((w) => /Reading speed warning: shot "fast6".*words\/s/.test(w))).toBe(true);
    expect(tooShort.warnings.some((w) => /Reading speed warning: shot "ok2"/.test(w))).toBe(false);
    expect(tooShort.warnings.some((w) => /Reading speed warning: shot "cta-ok".*< 0\.9s/.test(w))).toBe(true);
  });

  test("emits dwell warnings for short hero screenshots and media-showcases", () => {
    const tl = compileTimeline(
      baseSpec({
        video: { durationSeconds: 5, fps: 30, width: 1920, height: 1080, pacing: "steady" },
        shots: [
          {
            id: "ui-short",
            kind: "screenshot",
            subject: "Short UI",
            assetPath: "a.png",
            phase: "hero",
            durationWeight: 1.5,
          },
          {
            id: "media-short",
            kind: "media-showcase",
            subject: "Short media",
            assetPath: "b.png",
            phase: "hero",
            durationWeight: 1.5,
          },
          {
            id: "ui-ok",
            kind: "screenshot",
            subject: "Long UI",
            assetPath: "c.png",
            phase: "hero",
            durationWeight: 2.0,
          },
        ],
      }),
    );
    expect(tl.warnings.some((w) => /Dwell warning: shot "ui-short".*< 1\.8s/.test(w))).toBe(true);
    expect(tl.warnings.some((w) => /Dwell warning: shot "media-short".*< 1\.8s/.test(w))).toBe(true);
    expect(tl.warnings.some((w) => /Dwell warning: shot "ui-ok"/.test(w))).toBe(false);
  });

  test("emits logo warning only when cta shot sets pinLogo true", () => {
    const withPin = compileTimeline(
      baseSpec({
        video: { durationSeconds: 2, fps: 30, width: 1920, height: 1080, pacing: "steady" },
        shots: [{ id: "end", kind: "cta", subject: "CTA", text: "Go", pinLogo: true, phase: "resolve" }],
      }),
    );
    expect(withPin.warnings.some((w) => /Logo warning: CTA shot "end"/.test(w))).toBe(true);

    const withoutPin = compileTimeline(
      baseSpec({
        video: { durationSeconds: 2, fps: 30, width: 1920, height: 1080, pacing: "steady" },
        shots: [{ id: "end", kind: "cta", subject: "CTA", text: "Go", phase: "resolve" }],
      }),
    );
    expect(withoutPin.warnings.some((w) => /Logo warning/.test(w))).toBe(false);
  });

  test("preserves logo-strip.caption, stitch-screen.assetPath, and cta.subtext and counts cta.subtext words", () => {
    const tl = compileTimeline(
      validateSpec(
        baseSpec({
          video: { durationSeconds: 3, fps: 60, width: 1920, height: 1080, pacing: "steady" },
          shots: [
            {
              id: "logos",
              kind: "logo-strip",
              subject: "Proof",
              assetPaths: ["public/brand/a.png"],
              caption: "Trusted everywhere",
              phase: "hero",
            },
            {
              id: "stitch",
              kind: "stitch-screen",
              subject: "Dashboard",
              prompt: "Clean analytics view",
              assetPath: "public/brand/stitch.png",
              phase: "hero",
            },
            {
              id: "end",
              kind: "cta",
              subject: "Close",
              text: "Try it.",
              subtext: "Start shipping faster launch videos today",
              phase: "resolve",
            },
          ],
        }),
      ),
    );

    const logos = tl.shots.find((s) => s.id === "logos");
    const stitch = tl.shots.find((s) => s.id === "stitch");
    const end = tl.shots.find((s) => s.id === "end");
    expect(logos && logos.kind === "logo-strip" ? logos.caption : undefined).toBe("Trusted everywhere");
    expect(stitch && stitch.kind === "stitch-screen" ? stitch.assetPath : undefined).toBe("public/brand/stitch.png");
    expect(end && end.kind === "cta" ? end.subtext : undefined).toBe("Start shipping faster launch videos today");
    expect(tl.warnings.some((w) => /Reading speed warning: shot "end"/.test(w))).toBe(true);
  });
});

describe("schema parity with dynamic template", () => {
  const TYPE_ALIASES: Record<string, string> = {
    FocusPoint: "ShotFocus",
    TimelineStep: "StepItem",
  };

  function parseShotInputVariants(filePath: string): Record<string, Record<string, string>> {
    const src = readFileSync(filePath, "utf8");
    const blockMatch = /export type ShotInput =([\s\S]*?);\r?\n\r?\nexport type TimelineShot/.exec(src);
    if (!blockMatch) {
      throw new Error(`Could not locate ShotInput union in ${filePath}`);
    }
    const variants: Record<string, Record<string, string>> = {};
    for (const vm of blockMatch[1].matchAll(/\(ShotMeta & \{([^}]+)\}\)/g)) {
      const body = vm[1];
      const kindMatch = /kind:\s*"([^"]+)"/.exec(body);
      if (!kindMatch) continue;
      const fields: Record<string, string> = {};
      for (const fm of body.matchAll(/(\w+)(\??):\s*([^;\n,}]+)/g)) {
        const [, name, optional, rawType] = fm;
        if (name === "kind") continue;
        const trimmed = rawType.trim().replace(/\b(FocusPoint|TimelineStep)\b/g, (t) => TYPE_ALIASES[t] ?? t);
        fields[name] = `${optional}:${trimmed}`;
      }
      variants[kindMatch[1]] = fields;
    }
    return variants;
  }

  test("ShotInput variants and fields match templates/dynamic/src/lib/types.ts", () => {
    const planVariants = parseShotInputVariants(PLAN_SCRIPT);
    const dynamicTypesPath = resolve(import.meta.dir, "..", "templates", "dynamic", "src", "lib", "types.ts");
    const dynamicVariants = parseShotInputVariants(dynamicTypesPath);
    expect(planVariants).toEqual(dynamicVariants);
  });
});

describe("plan CLI", () => {
  test("--help prints options and examples", () => {
    const res = runPlan(["--help"]);
    const out = res.stdout.toString("utf8");
    expect(res.exitCode).toBe(0);
    expect(out).toContain("Examples:");
    expect(out).toContain("--stdin");
    expect(out).toContain("--dry-run");
  });

  test("missing --spec and --stdin fails fast with exit 2 and example invocation", () => {
    const res = runPlan(["--json"]);
    expect(res.exitCode).toBe(2);
    const err = JSON.parse(res.stderr.toString("utf8")) as { code: string; hint: string };
    expect(err.code).toBe("usage");
    expect(err.hint).toContain("--spec");
  });

  test("--stdin with --dry-run and --json validates without writing --out", () => {
    const dir = makeTempDir();
    const outPath = join(dir, "timeline.json");
    const res = runPlan(["--stdin", "--out", outPath, "--dry-run", "--json"], JSON.stringify(baseSpec()));
    expect(res.exitCode).toBe(0);
    expect(existsSync(outPath)).toBe(false);
    const payload = JSON.parse(res.stdout.toString("utf8")) as {
      dryRun: boolean;
      timeline: { totalFrames: number; shots: unknown[] };
    };
    expect(payload.dryRun).toBe(true);
    expect(payload.timeline.totalFrames).toBe(900);
    expect(payload.timeline.shots).toHaveLength(7);
  });

  test("--stdin with --out writes compiled timeline atomically", () => {
    const dir = makeTempDir();
    const outPath = join(dir, "nested", "timeline.json");
    const res = runPlan(["--stdin", "--out", outPath, "--json"], JSON.stringify(baseSpec()));
    expect(res.exitCode).toBe(0);
    expect(existsSync(outPath)).toBe(true);
    const summary = JSON.parse(res.stdout.toString("utf8")) as { ok: boolean; totalFrames: number; shotCount: number };
    expect(summary.ok).toBe(true);
    expect(summary.totalFrames).toBe(900);
    expect(summary.shotCount).toBe(7);
    const saved = JSON.parse(readFileSync(outPath, "utf8")) as { totalFrames: number };
    expect(saved.totalFrames).toBe(900);
  });
});
