import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  commandExists,
  formatError,
  isHelpFlag,
  parseBoundedInt,
  readRequiredFlagValue,
  runCli,
  type CliError,
} from "./cli-io";

export const SHEET_HELP_TEXT = `Build a contact sheet PNG from a rendered hook video and its timeline.

Usage:
  viral-hook sheet build [options]
  bun skills/viral-hook/scripts/sheet.ts [options]

Options:
  --video <file>      Input video path (default: out/hook.mp4)
  --timeline <file>   Timeline JSON or src/timeline.ts (auto-detects src/timeline.ts, timeline.json)
  --out <file>        Output contact sheet PNG (default: out/sheet.png)
  --cols <n>          Grid columns, 1..20 (default: 5)
  --rows <n>          Grid rows, 1..50 (default: ceil(frames / cols))
  --scale <n>         Thumbnail width in px, 64..3840 (default: 480)
  --dry-run           Print planned ffmpeg command, frame indices, and grid without running ffmpeg
  --json              Emit structured JSON output and errors
  -h, --help          Show this help text

Examples:
  viral-hook sheet build --video out/hook.mp4 --timeline timeline.json --out out/sheet.png
  viral-hook sheet build --dry-run --timeline timeline.json --video out/hook.mp4 --json
  bun skills/viral-hook/scripts/sheet.ts --cols 4 --scale 360`;

export type SheetOptions = {
  video: string;
  timeline?: string;
  out: string;
  cols: number;
  rows?: number;
  scale: number;
  dryRun: boolean;
  json: boolean;
};

export type SheetCut = {
  id: string;
  startFrame: number;
  endFrame: number;
};

type FfmpegArgsInput = {
  video: string;
  frames: number[];
  cols: number;
  rows: number;
  scale: number;
  out: string;
};

function emitSheetError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

export function parseSheetArgs(argv: string[]): { ok: true; value: SheetOptions } | { ok: false; error: CliError } {
  const hint = "Run: viral-hook sheet build --video out/hook.mp4 --timeline timeline.json --out out/sheet.png";
  const opts: SheetOptions = {
    video: "out/hook.mp4",
    out: "out/sheet.png",
    cols: 5,
    scale: 480,
    dryRun: false,
    json: argv.includes("--json"),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--video": {
        const val = readRequiredFlagValue(argv, i, "--video", hint, opts.json);
        if (!val.ok) return val;
        opts.video = val.value;
        i += 1;
        break;
      }
      case "--timeline": {
        const val = readRequiredFlagValue(argv, i, "--timeline", hint, opts.json);
        if (!val.ok) return val;
        opts.timeline = val.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, opts.json);
        if (!val.ok) return val;
        opts.out = val.value;
        i += 1;
        break;
      }
      case "--cols": {
        const val = readRequiredFlagValue(argv, i, "--cols", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--cols", val.value, 1, 20, "--cols 5", opts.json);
        if (!parsed.ok) return parsed;
        opts.cols = parsed.value;
        i += 1;
        break;
      }
      case "--rows": {
        const val = readRequiredFlagValue(argv, i, "--rows", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--rows", val.value, 1, 50, "--rows 6", opts.json);
        if (!parsed.ok) return parsed;
        opts.rows = parsed.value;
        i += 1;
        break;
      }
      case "--scale": {
        const val = readRequiredFlagValue(argv, i, "--scale", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--scale", val.value, 64, 3840, "--scale 480", opts.json);
        if (!parsed.ok) return parsed;
        opts.scale = parsed.value;
        i += 1;
        break;
      }
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--json":
        opts.json = true;
        break;
      default:
        return {
          ok: false,
          error: {
            error: `Unknown argument "${arg}"`,
            code: "usage",
            hint: `${hint} (or pass --help for options)`,
          },
        };
    }
  }

  return { ok: true, value: opts };
}

function evalSimpleProduct(expr: string): number | null {
  const cleaned = expr.trim();
  if (/^\d+$/.test(cleaned)) return Number(cleaned);
  const mult = /^(\d+)\s*\*\s*(\d+)$/.exec(cleaned);
  if (mult) return Number(mult[1]) * Number(mult[2]);
  return null;
}

function parseJsonTimeline(text: string): SheetCut[] {
  const raw = JSON.parse(text) as { shots?: unknown };
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.shots) || raw.shots.length === 0) {
    throw new Error("timeline JSON must contain a non-empty shots array");
  }
  return raw.shots.map((shot, idx) => {
    if (!shot || typeof shot !== "object") {
      throw new Error(`shots[${idx}] must be an object`);
    }
    const s = shot as Record<string, unknown>;
    if (typeof s.id !== "string" || s.id.trim().length === 0) {
      throw new Error(`shots[${idx}].id must be a non-empty string`);
    }
    if (
      typeof s.startFrame !== "number" ||
      typeof s.endFrame !== "number" ||
      !Number.isFinite(s.startFrame) ||
      !Number.isFinite(s.endFrame) ||
      s.endFrame <= s.startFrame
    ) {
      throw new Error(`shots[${idx}] requires finite startFrame < endFrame`);
    }
    return { id: s.id.trim(), startFrame: Math.round(s.startFrame), endFrame: Math.round(s.endFrame) };
  });
}

function parseTsTimeline(text: string): SheetCut[] {
  const at30Match = /const\s+at30\s*=\s*\{([\s\S]*?)\}\s*;/.exec(text);
  if (at30Match) {
    const entries: Array<{ id: string; value: number }> = [];
    const entryRe = /["']?([a-zA-Z0-9_-]+)["']?\s*:\s*(\d+)/g;
    let m: RegExpExecArray | null = entryRe.exec(at30Match[1]);
    while (m !== null) {
      entries.push({ id: m[1], value: Number(m[2]) });
      m = entryRe.exec(at30Match[1]);
    }
    if (entries.length === 0) {
      throw new Error("at30 block contained no cut timestamps");
    }

    const scaleMatch = /at30\[[^\]]+\]\s*\*\s*(\d+)/.exec(text);
    const fpsMatch = /export\s+const\s+FPS\s*=\s*(\d+)/.exec(text);
    const factor = scaleMatch
      ? Number(scaleMatch[1])
      : fpsMatch
        ? Math.max(1, Math.round(Number(fpsMatch[1]) / 30))
        : 2;

    const totalMatch = /export\s+const\s+total\s*=\s*([^;\n]+)/.exec(text);
    const parsedTotal = totalMatch ? evalSimpleProduct(totalMatch[1]) : null;
    const lastStart = entries[entries.length - 1].value * factor;
    const total = parsedTotal !== null && parsedTotal > lastStart ? parsedTotal : lastStart + factor;

    return entries.map((entry, idx) => {
      const startFrame = entry.value * factor;
      const endFrame = idx + 1 < entries.length ? entries[idx + 1].value * factor : total;
      return { id: entry.id, startFrame, endFrame: Math.max(startFrame + 1, endFrame) };
    });
  }

  const cuts: SheetCut[] = [];
  const cutRe = /\{\s*id\s*:\s*["']([^"']+)["']\s*,\s*at\s*:\s*(\d+)\s*,\s*end\s*:\s*(\d+)\s*\}/g;
  let m: RegExpExecArray | null = cutRe.exec(text);
  while (m !== null) {
    const startFrame = Number(m[2]);
    const endFrame = Number(m[3]);
    if (endFrame > startFrame) {
      cuts.push({ id: m[1], startFrame, endFrame });
    }
    m = cutRe.exec(text);
  }
  if (cuts.length === 0) {
    throw new Error("Could not parse cuts from TypeScript timeline file");
  }
  return cuts;
}

function resolveTimelinePath(explicit?: string): string | null {
  if (explicit) return resolve(explicit);
  for (const candidate of ["src/timeline.ts", "timeline.json"]) {
    const abs = resolve(candidate);
    if (existsSync(abs)) return abs;
  }
  return null;
}

function pickSampleFrame(cut: SheetCut): number {
  const raw = cut.id === "name" ? cut.endFrame - 1 : Math.floor((cut.startFrame + cut.endFrame) / 2);
  return Math.min(cut.endFrame - 1, Math.max(cut.startFrame, raw));
}

export function buildFfmpegArgs(input: FfmpegArgsInput): string[] {
  if (input.frames.length === 0) {
    throw new Error("Cannot build ffmpeg command with zero frames");
  }
  const selectFilter = input.frames.map((n) => `eq(n,${n})`).join("+");
  return [
    "-v",
    "error",
    "-y",
    "-i",
    input.video,
    "-vf",
    `select='${selectFilter}',scale=${input.scale}:-1,tile=${input.cols}x${input.rows}:padding=4`,
    "-fps_mode",
    "passthrough",
    "-frames:v",
    "1",
    input.out,
  ];
}

function formatShellCommand(cmd: string[]): string {
  return cmd.map((part) => (/\s|['"]/.test(part) ? JSON.stringify(part) : part)).join(" ");
}

export function runSheetCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(SHEET_HELP_TEXT);
    return 0;
  }

  const parsed = parseSheetArgs(argv);
  if (!parsed.ok) {
    return emitSheetError(parsed.error, jsonFlag);
  }
  const opts = parsed.value;

  const timelineAbs = resolveTimelinePath(opts.timeline);
  if (!timelineAbs || !existsSync(timelineAbs)) {
    return emitSheetError(
      {
        error: opts.timeline
          ? `Timeline file not found: "${opts.timeline}"`
          : "No timeline file found (checked src/timeline.ts and timeline.json)",
        code: "io",
        hint: "Pass --timeline <timeline.json|src/timeline.ts> or compile one with: viral-hook plan compile --spec launch.spec.json --out timeline.json",
      },
      opts.json,
    );
  }

  let cuts: SheetCut[];
  try {
    const content = readFileSync(timelineAbs, "utf8");
    const trimmed = content.trimStart();
    cuts =
      timelineAbs.endsWith(".json") || trimmed.startsWith("{") ? parseJsonTimeline(content) : parseTsTimeline(content);
  } catch (err) {
    return emitSheetError(
      {
        error: `Failed to parse timeline "${timelineAbs}": ${err instanceof Error ? err.message : String(err)}`,
        code: "parse",
        hint: "Use a timeline JSON produced by `viral-hook plan compile` or a src/timeline.ts defining `at30`.",
      },
      opts.json,
    );
  }

  const frames = cuts.map(pickSampleFrame);
  const ids = cuts.map((cut) => cut.id);
  const rows = opts.rows ?? Math.ceil(frames.length / opts.cols);
  const videoAbs = resolve(opts.video);
  const outAbs = resolve(opts.out);
  const ffArgs = buildFfmpegArgs({
    video: videoAbs,
    frames,
    cols: opts.cols,
    rows,
    scale: opts.scale,
    out: outAbs,
  });
  const command = ["ffmpeg", ...ffArgs];
  const videoExists = existsSync(videoAbs);
  const ffmpegAvailable = commandExists("ffmpeg");

  if (opts.dryRun) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            video: videoAbs,
            videoExists,
            timelinePath: timelineAbs,
            out: outAbs,
            cols: opts.cols,
            rows,
            scale: opts.scale,
            frameCount: frames.length,
            frames,
            ids,
            ffmpegAvailable,
            command,
            commandString: formatShellCommand(command),
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: ${outAbs}`);
      console.log(`grid: ${opts.cols}x${rows} (scale ${opts.scale}px, ${frames.length} frames)`);
      console.log(`frames: ${frames.join(", ")}`);
      console.log(`shots: ${ids.join(", ")}`);
      console.log(`video: ${videoAbs} (${videoExists ? "exists" : "missing"})`);
      console.log(`ffmpeg: ${ffmpegAvailable ? "available" : "missing"}`);
      console.log(`command: ${formatShellCommand(command)}`);
    }
    return 0;
  }

  if (!videoExists) {
    return emitSheetError(
      {
        error: `Video file not found: "${videoAbs}"`,
        code: "io",
        hint: "Render the video first (e.g. `bun run render`) or pass --video <path-to-mp4>.",
      },
      opts.json,
    );
  }
  if (!ffmpegAvailable) {
    return emitSheetError(
      {
        error: "ffmpeg binary not found on PATH",
        code: "external",
        hint: "Install ffmpeg (e.g. `winget install Gyan.FFmpeg` or `brew install ffmpeg`) and retry.",
      },
      opts.json,
    );
  }

  try {
    mkdirSync(dirname(outAbs), { recursive: true });
  } catch (err) {
    return emitSheetError(
      {
        error: `Failed to create output directory for "${outAbs}": ${err instanceof Error ? err.message : String(err)}`,
        code: "io",
        hint: "Check directory permissions and retry.",
      },
      opts.json,
    );
  }

  const res = runCli(command);
  if (res.missingBinary) {
    return emitSheetError(
      {
        error: "ffmpeg binary not found on PATH",
        code: "external",
        hint: "Install ffmpeg (e.g. `winget install Gyan.FFmpeg` or `brew install ffmpeg`) and retry.",
      },
      opts.json,
    );
  }
  if (res.status !== 0) {
    return emitSheetError(
      {
        error: res.stderr.trim() || `ffmpeg exited with status ${res.status}`,
        code: "external",
        hint: `Inspect the command and video file: ${formatShellCommand(command)}`,
      },
      opts.json,
    );
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          out: outAbs,
          video: videoAbs,
          timelinePath: timelineAbs,
          cols: opts.cols,
          rows,
          scale: opts.scale,
          frameCount: frames.length,
          frames,
          ids,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`${outAbs}: ${ids.join(", ")}`);
  }
  return 0;
}

if (import.meta.main) {
  process.exit(runSheetCli(process.argv.slice(2)));
}
