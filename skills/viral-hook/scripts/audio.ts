import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  commandExists,
  formatError,
  isHelpFlag,
  readInputText,
  readRequiredFlagValue,
  runCli,
  writeAtomic,
  type CliError,
} from "./cli-io";
import type { AudioMode } from "./plan";

const AUDIO_MODES = new Set<AudioMode>(["silent", "user-track", "tts", "lyria-music", "sfx"]);
const MIN_TARGET_LUFS = -30;
const MAX_TARGET_LUFS = -5;
const DEFAULT_TARGET_LUFS = -15;
const DEFAULT_FADE_OUT_SEC = 0.5;
const SFX_SAMPLE_RATE = 48000;
const WHOOSH_KINDS = new Set([
  "screenshot",
  "media-showcase",
  "logo-strip",
  "steps-timeline",
  "stitch-screen",
  "nano-banana",
  "flow-clip",
]);
const VISUAL_CUT_IDS = new Set([
  "phone",
  "closeup",
  "laptop",
  "screen",
  "screenshot",
  "cards",
  "strips",
  "showcase",
  "orbit",
  "dock",
]);
const LYRIA_WAV_BODY = JSON.stringify({ response_format: { type: "audio", mime_type: "audio/wav" } });

const FFMPEG_INSTALL_HINT = "Install ffmpeg (e.g. `winget install Gyan.FFmpeg` or `brew install ffmpeg`) and retry.";
const GEMINI_API_INSTALL_HINT =
  "Install gemini-api (https://aistudio.google.com/docs/cli.md) and ensure it is on PATH.";
const LYRIA_FREE_TIER_HINT =
  "Lyria (`gemini-api music`) returns HTTP 429 with quota limit 0 on the Gemini Free Tier. Confirm a Paid Tier and rerun with --allow-lyria, or use --mode silent, --mode sfx --timeline <path>, --mode user-track --track <path>, or --mode tts.";

export const AUDIO_PREPARE_HELP_TEXT = `Prepare a Remotion-ready soundtrack at <out>/public/brand/sound.wav and update <out>/src/brand.json.

Usage:
  viral-hook audio prepare --mode <mode> [options]

Options:
  --mode <mode>        Required: silent | sfx | user-track | tts | lyria-music
  --timeline <path>    Compiled timeline.json or src/timeline.ts (required for --mode sfx)
  --track <path>       Input audio file (required for --mode user-track)
  --text <string>      Verbatim speech text (for --mode tts; put delivery cues in --style)
  --text-file <path>   File containing verbatim speech text (for --mode tts)
  --stdin              Read verbatim speech text from stdin (for --mode tts)
  --voice <name>       Optional voice name or custom voice_<id> (for --mode tts)
  --style <dir>        Optional delivery style / acting direction (for --mode tts; e.g. "warm, energetic")
  --prompt <string>    Music prompt (for --mode lyria-music)
  --allow-lyria        Opt in to Lyria music generation (requires Paid Tier)
  --duration <sec>     Optional positive duration in seconds (pads/trims + short fade-out)
  --target-lufs <num>  Loudness target between -30 and -5 LUFS (default: -15)
  --out <dir>          Project output directory (default: .)
  --force              Overwrite existing public/brand/sound.wav (or remove it in silent mode)
  --dry-run            Print planned command(s) and paths without executing or writing
  --json               Emit structured JSON output and errors
  -h, --help           Show this help text

Exit codes:
  0  Prepared or dry-run succeeded
  2  Usage error, missing input/binary, existing output without --force, or Lyria guard

Examples:
  viral-hook audio prepare --mode silent --out ./site --json
  viral-hook audio prepare --mode sfx --timeline timeline.json --out ./site
  viral-hook audio prepare --mode user-track --track ./music.mp3 --duration 15 --out ./site
  viral-hook audio prepare --mode user-track --track ./music.mp3 --dry-run --json
  viral-hook audio prepare --mode tts --text "Ship faster." --voice Kore --out ./site
  viral-hook audio prepare --mode lyria-music --prompt "punchy synth hook" --allow-lyria --out ./site`;

export type SfxEvent = {
  id?: string;
  kind: string;
  phase?: string;
  startSec: number;
  endSec?: number;
};

export type AudioPrepareOptions = {
  mode: AudioMode;
  timeline?: string;
  track?: string;
  text?: string;
  textFile?: string;
  useStdin: boolean;
  voice?: string;
  style?: string;
  prompt?: string;
  allowLyria: boolean;
  durationSec?: number;
  targetLufs: number;
  outDir: string;
  force: boolean;
  dryRun: boolean;
  json: boolean;
};

export type AudioNormalizeParams = {
  inputPath: string;
  outputPath: string;
  targetLufs: number;
  durationSec?: number;
  fadeOutSec?: number;
};

function emitAudioError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

function formatFfmpegNumber(value: number): string {
  return Number(value.toFixed(3)).toString();
}

function formatShellCommand(cmd: string[]): string {
  return cmd.map((part) => (/\s|['"]/.test(part) ? JSON.stringify(part) : part)).join(" ");
}

function parseBoundedNumber(
  flag: string,
  raw: string,
  min: number,
  max: number,
  example: string,
  exclusiveMin = false,
): { ok: true; value: number } | { ok: false; error: CliError } {
  const rangeText = exclusiveMin ? `> ${min} and <= ${max}` : `between ${min} and ${max}`;
  const hint = `Pass ${flag} as a number ${rangeText} (e.g. ${example}).`;
  const trimmed = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { ok: false, error: { error: `${flag} must be a number, got "${trimmed}"`, code: "usage", hint } };
  }
  const value = Number(trimmed);
  const belowMin = exclusiveMin ? value <= min : value < min;
  if (!Number.isFinite(value) || belowMin || value > max) {
    return { ok: false, error: { error: `${flag} must be ${rangeText}, got ${trimmed}`, code: "usage", hint } };
  }
  return { ok: true, value };
}

function parsePositiveDuration(raw: string): { ok: true; value: number } | { ok: false; error: CliError } {
  const hint = "Pass --duration as a finite number > 0 in seconds (e.g. --duration 15).";
  const trimmed = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { ok: false, error: { error: `--duration must be a number, got "${trimmed}"`, code: "usage", hint } };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, error: { error: `--duration must be > 0, got ${trimmed}`, code: "usage", hint } };
  }
  return { ok: true, value };
}

function isAudioMode(value: string): value is AudioMode {
  return AUDIO_MODES.has(value as AudioMode);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dbToLinear(db: number): number {
  return 10 ** (db / 20);
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mixSample(left: Float32Array, right: Float32Array, idx: number, value: number): void {
  if (idx < 0 || idx >= left.length) return;
  left[idx] += value;
  right[idx] += value;
}

function renderPop(left: Float32Array, right: Float32Array, startIdx: number, sampleRate: number): void {
  const len = Math.max(1, Math.round(0.035 * sampleRate));
  const amp = dbToLinear(-12);
  const attackSamples = Math.max(1, Math.round(0.002 * sampleRate));
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const freq = 880 * (220 / 880) ** u;
    phase += (2 * Math.PI * freq) / sampleRate;
    const attack = Math.min(1, i / attackSamples);
    const env = attack * Math.exp(-6 * u);
    mixSample(left, right, startIdx + i, Math.sin(phase) * env * amp);
  }
}

function renderWhoosh(
  left: Float32Array,
  right: Float32Array,
  startIdx: number,
  sampleRate: number,
  seed: number,
): void {
  const len = Math.max(2, Math.round(0.14 * sampleRate));
  const amp = dbToLinear(-18);
  const rand = mulberry32(seed);
  const buf = new Float32Array(len);
  const alpha = 0.08;
  let lp = 0;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const white = rand() * 2 - 1;
    lp += alpha * (white - lp);
    const env = Math.sin((Math.PI * i) / (len - 1));
    const sample = lp * env;
    buf[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }
  const scale = peak > 0 ? amp / peak : 0;
  for (let i = 0; i < len; i++) {
    mixSample(left, right, startIdx + i, buf[i] * scale);
  }
}

function renderTick(left: Float32Array, right: Float32Array, startIdx: number, sampleRate: number): void {
  const len = Math.max(1, Math.round(0.022 * sampleRate));
  const amp = dbToLinear(-20);
  const attackSamples = Math.max(1, Math.round(0.001 * sampleRate));
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const attack = Math.min(1, i / attackSamples);
    const env = attack * Math.exp(-10 * u);
    const sample = Math.sin((2 * Math.PI * 1200 * i) / sampleRate) * env * amp;
    mixSample(left, right, startIdx + i, sample);
  }
}

function renderCtaChord(left: Float32Array, right: Float32Array, startIdx: number, sampleRate: number): void {
  const len = Math.max(2, Math.round(0.45 * sampleRate));
  const amp = dbToLinear(-10);
  const attackSamples = Math.max(1, Math.round(0.08 * sampleRate));
  const releaseDenom = Math.max(1, len - 1 - attackSamples);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const env =
      i < attackSamples
        ? 0.5 * (1 - Math.cos((Math.PI * i) / attackSamples))
        : Math.cos((Math.PI * 0.5 * (i - attackSamples)) / releaseDenom) ** 1.5;
    const chord = 0.5 * Math.sin(2 * Math.PI * 523.25 * t) + 0.5 * Math.sin(2 * Math.PI * 783.99 * t);
    mixSample(left, right, startIdx + i, chord * env * amp);
  }
}

export function synthesizeSfxWav(events: SfxEvent[], durationSec: number, sampleRate = SFX_SAMPLE_RATE): Buffer {
  const totalSamples = Math.max(1, Math.round(Math.max(0, durationSec) * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  events.forEach((event, idx) => {
    if (!Number.isFinite(event.startSec) || event.startSec < 0) return;
    const startIdx = Math.round(event.startSec * sampleRate);
    if (startIdx >= totalSamples) return;
    if (event.kind === "cta") {
      renderCtaChord(left, right, startIdx, sampleRate);
    } else if (event.phase === "burst" || event.kind === "pinned-logo-flash") {
      renderPop(left, right, startIdx, sampleRate);
    } else if (WHOOSH_KINDS.has(event.kind)) {
      renderWhoosh(left, right, startIdx, sampleRate, (idx + 1) * 2654435761 + Math.round(event.startSec * 1000));
    } else {
      renderTick(left, right, startIdx, sampleRate);
    }
  });

  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = totalSamples * blockAlign;
  const wav = Buffer.alloc(44 + dataSize);

  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(numChannels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(bitsPerSample, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < totalSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    const offset = 44 + i * blockAlign;
    wav.writeInt16LE(l === 0 ? 0 : Math.round(l * 32767), offset);
    wav.writeInt16LE(r === 0 ? 0 : Math.round(r * 32767), offset + 2);
  }
  return wav;
}

function evalSimpleProduct(expr: string): number | null {
  const cleaned = expr.trim();
  if (/^\d+$/.test(cleaned)) return Number(cleaned);
  const mult = /^(\d+)\s*\*\s*(\d+)$/.exec(cleaned);
  if (mult) return Number(mult[1]) * Number(mult[2]);
  return null;
}

function inferTsCutEvent(id: string, startSec: number, endSec: number): SfxEvent {
  if (id === "name" || id === "cta") {
    return { id, kind: "cta", phase: "resolve", startSec, endSec };
  }
  if (VISUAL_CUT_IDS.has(id)) {
    return { id, kind: "screenshot", phase: "hero", startSec, endSec };
  }
  if (endSec - startSec < 0.16) {
    return { id, kind: "pinned-logo-flash", phase: "burst", startSec, endSec };
  }
  return { id, kind: "type-card", phase: "hero", startSec, endSec };
}

function parseJsonSfxTimeline(text: string): { events: SfxEvent[]; durationSec: number } {
  const raw = JSON.parse(text) as unknown;
  if (!isRecord(raw) || !Array.isArray(raw.shots) || raw.shots.length === 0) {
    throw new Error("timeline JSON must contain a non-empty shots array");
  }
  const fps = typeof raw.fps === "number" && Number.isFinite(raw.fps) && raw.fps > 0 ? raw.fps : 60;
  let maxEndSec = 0;
  const events: SfxEvent[] = raw.shots.map((shot, idx) => {
    if (!isRecord(shot)) {
      throw new Error(`shots[${idx}] must be an object`);
    }
    const startSec =
      typeof shot.startSec === "number" && Number.isFinite(shot.startSec)
        ? shot.startSec
        : typeof shot.startFrame === "number" && Number.isFinite(shot.startFrame)
          ? shot.startFrame / fps
          : Number.NaN;
    const endSec =
      typeof shot.endSec === "number" && Number.isFinite(shot.endSec)
        ? shot.endSec
        : typeof shot.endFrame === "number" && Number.isFinite(shot.endFrame)
          ? shot.endFrame / fps
          : startSec;
    if (!Number.isFinite(startSec) || startSec < 0) {
      throw new Error(`shots[${idx}] requires non-negative startSec or startFrame`);
    }
    if (Number.isFinite(endSec) && endSec > maxEndSec) maxEndSec = endSec;
    return {
      id: typeof shot.id === "string" && shot.id.trim().length > 0 ? shot.id.trim() : undefined,
      kind: typeof shot.kind === "string" && shot.kind.trim().length > 0 ? shot.kind.trim() : "type-card",
      phase: typeof shot.phase === "string" ? shot.phase : undefined,
      startSec,
      endSec: Number.isFinite(endSec) ? endSec : undefined,
    };
  });
  const totalFrames = typeof raw.totalFrames === "number" && Number.isFinite(raw.totalFrames) ? raw.totalFrames : null;
  const durationSec =
    totalFrames !== null && totalFrames > 0
      ? totalFrames / fps
      : typeof raw.durationSeconds === "number" && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
        ? raw.durationSeconds
        : Math.max(0.5, maxEndSec);
  return { events, durationSec };
}

function parseTsSfxTimeline(text: string): { events: SfxEvent[]; durationSec: number } {
  const fpsMatch = /export\s+const\s+FPS\s*=\s*(\d+)/.exec(text);
  const fps = fpsMatch && Number(fpsMatch[1]) > 0 ? Number(fpsMatch[1]) : 60;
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
    const factor = scaleMatch ? Number(scaleMatch[1]) : Math.max(1, Math.round(fps / 30));
    const totalMatch = /export\s+const\s+total\s*=\s*([^;\n]+)/.exec(text);
    const parsedTotal = totalMatch ? evalSimpleProduct(totalMatch[1]) : null;
    const lastStart = entries[entries.length - 1].value * factor;
    const total = parsedTotal !== null && parsedTotal > lastStart ? parsedTotal : lastStart + factor;
    const events = entries.map((entry, idx) => {
      const startFrame = entry.value * factor;
      const endFrame = idx + 1 < entries.length ? entries[idx + 1].value * factor : total;
      return inferTsCutEvent(entry.id, startFrame / fps, Math.max(startFrame + 1, endFrame) / fps);
    });
    return { events, durationSec: total / fps };
  }

  const events: SfxEvent[] = [];
  let maxEndFrame = 0;
  const cutRe = /\{\s*id\s*:\s*["']([^"']+)["']\s*,\s*at\s*:\s*(\d+)\s*,\s*end\s*:\s*(\d+)\s*\}/g;
  let m: RegExpExecArray | null = cutRe.exec(text);
  while (m !== null) {
    const startFrame = Number(m[2]);
    const endFrame = Number(m[3]);
    if (endFrame > startFrame) {
      events.push(inferTsCutEvent(m[1], startFrame / fps, endFrame / fps));
      if (endFrame > maxEndFrame) maxEndFrame = endFrame;
    }
    m = cutRe.exec(text);
  }
  if (events.length === 0) {
    throw new Error("Could not parse cuts from TypeScript timeline file");
  }
  return { events, durationSec: maxEndFrame / fps };
}

function loadSfxTimeline(
  timelinePath: string,
): { ok: true; events: SfxEvent[]; durationSec: number } | { ok: false; error: CliError } {
  const abs = resolve(timelinePath);
  if (!existsSync(abs)) {
    return {
      ok: false,
      error: {
        error: `Timeline file not found: "${abs}"`,
        code: "io",
        hint: "Pass an existing timeline.json or src/timeline.ts with --timeline <path>.",
      },
    };
  }
  try {
    const text = readFileSync(abs, "utf8");
    const trimmed = text.trimStart();
    const parsed =
      abs.endsWith(".json") || trimmed.startsWith("{") ? parseJsonSfxTimeline(text) : parseTsSfxTimeline(text);
    return { ok: true, ...parsed };
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Failed to parse timeline "${abs}": ${err instanceof Error ? err.message : String(err)}`,
        code: "parse",
        hint: "Use a timeline.json compiled by `viral-hook plan compile` or a src/timeline.ts defining `at30`.",
      },
    };
  }
}

function writeBufferAtomic(filePath: string, data: Buffer): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, abs);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function buildAudioNormalizeArgs(params: AudioNormalizeParams): string[] {
  const lufs = formatFfmpegNumber(params.targetLufs);
  const filters = [`loudnorm=I=${lufs}:TP=-1.5:LRA=11`];
  const args = ["-v", "error", "-y", "-i", params.inputPath];

  if (params.durationSec !== undefined) {
    const dur = params.durationSec;
    const fade = Math.min(params.fadeOutSec ?? DEFAULT_FADE_OUT_SEC, dur / 2);
    const fadeStart = Math.max(0, dur - fade);
    filters.push(
      `apad=whole_dur=${formatFfmpegNumber(dur)}`,
      `afade=t=out:st=${formatFfmpegNumber(fadeStart)}:d=${formatFfmpegNumber(fade)}`,
    );
    args.push("-t", formatFfmpegNumber(dur));
  }

  args.push("-af", filters.join(","), "-ar", "48000", "-ac", "2", params.outputPath);
  return args;
}

export function parseAudioPrepareArgs(
  argv: string[],
): { ok: true; value: AudioPrepareOptions } | { ok: false; error: CliError } {
  const hint = "Run: viral-hook audio prepare --mode user-track --track ./music.mp3 --out ./site";
  const json = argv.includes("--json");
  let modeRaw: string | undefined;
  let timeline: string | undefined;
  let track: string | undefined;
  let text: string | undefined;
  let textFile: string | undefined;
  let useStdin = false;
  let voice: string | undefined;
  let style: string | undefined;
  let prompt: string | undefined;
  let allowLyria = false;
  let durationSec: number | undefined;
  let targetLufs = DEFAULT_TARGET_LUFS;
  let outDir = ".";
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--mode": {
        const val = readRequiredFlagValue(argv, i, "--mode", hint, json);
        if (!val.ok) return val;
        modeRaw = val.value;
        i += 1;
        break;
      }
      case "--timeline": {
        const val = readRequiredFlagValue(argv, i, "--timeline", hint, json);
        if (!val.ok) return val;
        timeline = val.value;
        i += 1;
        break;
      }
      case "--track": {
        const val = readRequiredFlagValue(argv, i, "--track", hint, json);
        if (!val.ok) return val;
        track = val.value;
        i += 1;
        break;
      }
      case "--text": {
        const val = readRequiredFlagValue(argv, i, "--text", hint, json);
        if (!val.ok) return val;
        text = val.value;
        i += 1;
        break;
      }
      case "--text-file": {
        const val = readRequiredFlagValue(argv, i, "--text-file", hint, json);
        if (!val.ok) return val;
        textFile = val.value;
        i += 1;
        break;
      }
      case "--stdin":
        useStdin = true;
        break;
      case "--voice": {
        const val = readRequiredFlagValue(argv, i, "--voice", hint, json);
        if (!val.ok) return val;
        voice = val.value;
        i += 1;
        break;
      }
      case "--style": {
        const val = readRequiredFlagValue(argv, i, "--style", hint, json);
        if (!val.ok) return val;
        style = val.value;
        i += 1;
        break;
      }
      case "--prompt": {
        const val = readRequiredFlagValue(argv, i, "--prompt", hint, json);
        if (!val.ok) return val;
        prompt = val.value;
        i += 1;
        break;
      }
      case "--allow-lyria":
        allowLyria = true;
        break;
      case "--duration": {
        const val = readRequiredFlagValue(argv, i, "--duration", hint, json);
        if (!val.ok) return val;
        const parsed = parsePositiveDuration(val.value);
        if (!parsed.ok) return parsed;
        durationSec = parsed.value;
        i += 1;
        break;
      }
      case "--target-lufs": {
        const val = readRequiredFlagValue(argv, i, "--target-lufs", hint, json);
        if (!val.ok) return val;
        const parsed = parseBoundedNumber(
          "--target-lufs",
          val.value,
          MIN_TARGET_LUFS,
          MAX_TARGET_LUFS,
          "--target-lufs -15",
        );
        if (!parsed.ok) return parsed;
        targetLufs = parsed.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, json);
        if (!val.ok) return val;
        outDir = val.value;
        i += 1;
        break;
      }
      case "--force":
        force = true;
        break;
      case "--dry-run":
        break;
      case "--json":
        break;
      default:
        return {
          ok: false,
          error: { error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` },
        };
    }
  }

  if (!modeRaw) {
    return {
      ok: false,
      error: {
        error: "Missing required flag --mode",
        code: "usage",
        hint: "Pass --mode silent | sfx | user-track | tts | lyria-music.",
      },
    };
  }
  if (!isAudioMode(modeRaw)) {
    return {
      ok: false,
      error: {
        error: `Invalid --mode "${modeRaw}"`,
        code: "usage",
        hint: "Allowed modes: silent, sfx, user-track, tts, lyria-music.",
      },
    };
  }

  switch (modeRaw) {
    case "silent":
      break;
    case "sfx":
      if (!timeline) {
        return {
          ok: false,
          error: {
            error: "--timeline is required for --mode sfx",
            code: "usage",
            hint: "Run: viral-hook audio prepare --mode sfx --timeline timeline.json --out ./site",
          },
        };
      }
      break;
    case "user-track":
      if (!track) {
        return {
          ok: false,
          error: {
            error: "--track is required for --mode user-track",
            code: "usage",
            hint: "Run: viral-hook audio prepare --mode user-track --track ./music.mp3 --out ./site",
          },
        };
      }
      break;
    case "tts": {
      const sourceCount = (text !== undefined ? 1 : 0) + (textFile !== undefined ? 1 : 0) + (useStdin ? 1 : 0);
      if (sourceCount !== 1) {
        return {
          ok: false,
          error: {
            error:
              sourceCount === 0
                ? "--mode tts requires one of --text, --text-file, or --stdin"
                : "Pass only one of --text, --text-file, or --stdin for --mode tts",
            code: "usage",
            hint: 'Run: viral-hook audio prepare --mode tts --text "Ship faster." --voice Kore --out ./site',
          },
        };
      }
      break;
    }
    case "lyria-music":
      if (!allowLyria) {
        return {
          ok: false,
          error: {
            error: "Lyria music generation is blocked without --allow-lyria (Free Tier returns HTTP 429 quota limit 0)",
            code: "external",
            hint: LYRIA_FREE_TIER_HINT,
          },
        };
      }
      if (!prompt) {
        return {
          ok: false,
          error: {
            error: "--prompt is required for --mode lyria-music",
            code: "usage",
            hint: 'Run: viral-hook audio prepare --mode lyria-music --prompt "punchy synth hook" --allow-lyria --out ./site',
          },
        };
      }
      break;
    default: {
      const exhaustive: never = modeRaw;
      return { ok: false, error: { error: `Unknown mode "${String(exhaustive)}"`, code: "usage", hint } };
    }
  }

  if (style !== undefined && modeRaw !== "tts") {
    return {
      ok: false,
      error: {
        error: "--style is only supported with --mode tts",
        code: "usage",
        hint: 'Run: viral-hook audio prepare --mode tts --text "Ship faster." --style "warm, upbeat" --out ./site',
      },
    };
  }

  return {
    ok: true,
    value: {
      mode: modeRaw,
      timeline,
      track,
      text,
      textFile,
      useStdin,
      voice,
      style,
      prompt,
      allowLyria,
      durationSec,
      targetLufs,
      outDir,
      force,
      dryRun: argv.includes("--dry-run"),
      json,
    },
  };
}

function updateBrandSound(
  brandJsonPath: string,
  sound: string | null,
): { ok: true; exists: boolean; updated: boolean } | { ok: false; error: CliError } {
  if (!existsSync(brandJsonPath)) {
    return { ok: true, exists: false, updated: false };
  }
  try {
    const parsed = JSON.parse(readFileSync(brandJsonPath, "utf8")) as unknown;
    if (!isRecord(parsed)) {
      return {
        ok: false,
        error: {
          error: `Invalid brand.json format in "${brandJsonPath}"`,
          code: "parse",
          hint: "Expected a JSON object in src/brand.json.",
        },
      };
    }
    if (parsed.sound === sound) {
      return { ok: true, exists: true, updated: false };
    }
    writeAtomic(brandJsonPath, `${JSON.stringify({ ...parsed, sound }, null, 2)}\n`);
    return { ok: true, exists: true, updated: true };
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Failed updating "${brandJsonPath}": ${err instanceof Error ? err.message : String(err)}`,
        code: "io",
        hint: "Check src/brand.json contents and file permissions.",
      },
    };
  }
}

function resolveProducedAudioPath(expectedPath: string, stdout: string): string {
  if (existsSync(expectedPath)) return expectedPath;
  const lastLine = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .pop();
  if (lastLine && existsSync(lastLine)) return lastLine;
  return expectedPath;
}

function normalizeAudioAtomic(
  ffmpegArgs: string[],
  finalPath: string,
  json: boolean,
): { ok: true } | { ok: false; exitCode: number } {
  const dir = dirname(finalPath);
  mkdirSync(dir, { recursive: true });
  const tmpWav = `${finalPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}.wav`;
  const argsWithTmp = [...ffmpegArgs.slice(0, -1), tmpWav];
  const command = ["ffmpeg", ...argsWithTmp];
  try {
    const res = runCli(command);
    if (res.missingBinary) {
      emitAudioError({ error: "ffmpeg binary not found on PATH", code: "external", hint: FFMPEG_INSTALL_HINT }, json);
      return { ok: false, exitCode: 2 };
    }
    if (res.status !== 0) {
      emitAudioError(
        {
          error: res.stderr.trim() || `ffmpeg exited with status ${res.status}`,
          code: "external",
          hint: `Inspect the command and input audio: ${formatShellCommand(command)}`,
        },
        json,
      );
      return { ok: false, exitCode: 2 };
    }
    renameSync(tmpWav, finalPath);
    return { ok: true };
  } catch (err) {
    emitAudioError(
      {
        error: `Failed writing "${finalPath}": ${err instanceof Error ? err.message : String(err)}`,
        code: "io",
        hint: "Check disk space and directory permissions.",
      },
      json,
    );
    return { ok: false, exitCode: 2 };
  } finally {
    rmSync(tmpWav, { force: true });
  }
}

export function runAudioPrepareCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(AUDIO_PREPARE_HELP_TEXT);
    return 0;
  }

  const parsed = parseAudioPrepareArgs(argv);
  if (!parsed.ok) {
    return emitAudioError(parsed.error, jsonFlag);
  }
  const opts = parsed.value;
  const outAbs = resolve(opts.outDir);
  const soundPath = join(outAbs, "public", "brand", "sound.wav");
  const brandJsonPath = join(outAbs, "src", "brand.json");
  const ffmpegAvailable = commandExists("ffmpeg");
  const geminiApiAvailable = commandExists("gemini-api");

  if (opts.mode === "silent") {
    const soundExists = existsSync(soundPath);
    const brandExists = existsSync(brandJsonPath);
    if (opts.dryRun) {
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              dryRun: true,
              mode: opts.mode,
              soundPath,
              soundExists,
              wouldRemoveSound: soundExists && opts.force,
              brandJsonPath,
              brandJsonExists: brandExists,
              targetBrandSound: null,
              commands: [],
            },
            null,
            2,
          ),
        );
      } else {
        console.log(`dry-run: mode=silent sound=null (${brandExists ? brandJsonPath : "no brand.json"})`);
        if (soundExists) {
          console.log(opts.force ? `would remove: ${soundPath}` : `would keep: ${soundPath} (pass --force to remove)`);
        }
      }
      return 0;
    }

    let soundRemoved = false;
    if (soundExists && opts.force) {
      try {
        rmSync(soundPath, { force: true });
        soundRemoved = true;
      } catch (err) {
        return emitAudioError(
          {
            error: `Failed removing "${soundPath}": ${err instanceof Error ? err.message : String(err)}`,
            code: "io",
            hint: "Check file permissions and retry.",
          },
          opts.json,
        );
      }
    }

    const brandRes = updateBrandSound(brandJsonPath, null);
    if (!brandRes.ok) return emitAudioError(brandRes.error, opts.json);

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: opts.mode,
            soundPath,
            soundRemoved,
            brandJsonPath,
            brandJsonExists: brandRes.exists,
            brandJsonUpdated: brandRes.updated,
            sound: null,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `silent mode set (brand.json ${brandRes.exists ? (brandRes.updated ? "updated" : "unchanged") : "absent"}${soundRemoved ? `, removed ${soundPath}` : ""})`,
      );
    }
    return 0;
  }

  if (opts.mode === "sfx") {
    const timelinePath = resolve(opts.timeline!);
    const loaded = loadSfxTimeline(timelinePath);
    if (!loaded.ok) return emitAudioError(loaded.error, opts.json);
    const durationSec = opts.durationSec ?? loaded.durationSec;

    if (opts.dryRun) {
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              dryRun: true,
              mode: opts.mode,
              timelinePath,
              eventCount: loaded.events.length,
              durationSec,
              sampleRate: SFX_SAMPLE_RATE,
              soundPath,
              soundExists: existsSync(soundPath),
              brandJsonPath,
              brandJsonExists: existsSync(brandJsonPath),
              targetBrandSound: "sound.wav",
              commands: [],
            },
            null,
            2,
          ),
        );
      } else {
        console.log(
          `dry-run: ${soundPath} (mode=sfx, events=${loaded.events.length}, duration=${durationSec.toFixed(2)}s, ${SFX_SAMPLE_RATE}Hz stereo)`,
        );
      }
      return 0;
    }

    if (existsSync(soundPath) && !opts.force) {
      return emitAudioError(
        {
          error: `Output file already exists: "${soundPath}"`,
          code: "io",
          hint: "Pass --force to overwrite the existing public/brand/sound.wav.",
        },
        opts.json,
      );
    }

    try {
      const wav = synthesizeSfxWav(loaded.events, durationSec, SFX_SAMPLE_RATE);
      writeBufferAtomic(soundPath, wav);
    } catch (err) {
      return emitAudioError(
        {
          error: `Failed writing "${soundPath}": ${err instanceof Error ? err.message : String(err)}`,
          code: "io",
          hint: "Check disk space and directory permissions.",
        },
        opts.json,
      );
    }

    const brandRes = updateBrandSound(brandJsonPath, "sound.wav");
    if (!brandRes.ok) return emitAudioError(brandRes.error, opts.json);

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: opts.mode,
            timelinePath,
            eventCount: loaded.events.length,
            durationSec,
            sampleRate: SFX_SAMPLE_RATE,
            soundPath,
            brandJsonPath,
            brandJsonExists: brandRes.exists,
            brandJsonUpdated: brandRes.updated,
            sound: "sound.wav",
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `wrote ${soundPath} (mode=sfx, events=${loaded.events.length}, duration=${durationSec.toFixed(2)}s${brandRes.updated ? ", updated brand.json" : ""})`,
      );
    }
    return 0;
  }

  const plannedRawPath = join(outAbs, "public", "brand", "sound.raw.wav");
  let preCommand: string[] | null = null;
  let ffmpegInput = plannedRawPath;

  if (opts.mode === "user-track") {
    ffmpegInput = resolve(opts.track!);
  } else if (opts.mode === "tts") {
    const voiceArgs = [...(opts.voice ? ["--voice", opts.voice] : []), ...(opts.style ? ["--style", opts.style] : [])];
    if (opts.text !== undefined) {
      preCommand = ["gemini-api", "tts", opts.text, ...voiceArgs, "--out", plannedRawPath];
    } else if (opts.textFile !== undefined) {
      preCommand = ["gemini-api", "tts", "-f", resolve(opts.textFile), ...voiceArgs, "--out", plannedRawPath];
    } else {
      preCommand = ["gemini-api", "tts", "--stdin", ...voiceArgs, "--out", plannedRawPath];
    }
  } else {
    preCommand = ["gemini-api", "music", opts.prompt!, "--body", LYRIA_WAV_BODY, "--out", plannedRawPath];
  }

  const plannedFfmpegArgs = buildAudioNormalizeArgs({
    inputPath: ffmpegInput,
    outputPath: soundPath,
    targetLufs: opts.targetLufs,
    durationSec: opts.durationSec,
  });
  const plannedFfmpegCommand = ["ffmpeg", ...plannedFfmpegArgs];
  const plannedCommands = preCommand ? [preCommand, plannedFfmpegCommand] : [plannedFfmpegCommand];

  if (opts.dryRun) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            mode: opts.mode,
            soundPath,
            soundExists: existsSync(soundPath),
            brandJsonPath,
            brandJsonExists: existsSync(brandJsonPath),
            targetBrandSound: "sound.wav",
            targetLufs: opts.targetLufs,
            durationSec: opts.durationSec ?? null,
            ffmpegAvailable,
            geminiApiAvailable: opts.mode === "user-track" ? undefined : geminiApiAvailable,
            command: plannedFfmpegCommand,
            commandString: formatShellCommand(plannedFfmpegCommand),
            commands: plannedCommands,
            commandStrings: plannedCommands.map(formatShellCommand),
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: ${soundPath} (mode=${opts.mode}, target=${opts.targetLufs} LUFS)`);
      for (const cmd of plannedCommands) {
        console.log(`command: ${formatShellCommand(cmd)}`);
      }
    }
    return 0;
  }

  if (existsSync(soundPath) && !opts.force) {
    return emitAudioError(
      {
        error: `Output file already exists: "${soundPath}"`,
        code: "io",
        hint: "Pass --force to overwrite the existing public/brand/sound.wav.",
      },
      opts.json,
    );
  }

  if (opts.mode === "user-track" && !existsSync(ffmpegInput)) {
    return emitAudioError(
      {
        error: `Track file not found: "${ffmpegInput}"`,
        code: "io",
        hint: "Pass an existing audio file with --track <path>.",
      },
      opts.json,
    );
  }

  if (opts.mode !== "user-track" && !geminiApiAvailable) {
    return emitAudioError(
      { error: "gemini-api binary not found on PATH", code: "external", hint: GEMINI_API_INSTALL_HINT },
      opts.json,
    );
  }

  if (!ffmpegAvailable) {
    return emitAudioError(
      { error: "ffmpeg binary not found on PATH", code: "external", hint: FFMPEG_INSTALL_HINT },
      opts.json,
    );
  }

  let scratchDir: string | undefined;
  try {
    let normalizeInput = ffmpegInput;
    if (opts.mode !== "user-track") {
      scratchDir = mkdtempSync(join(tmpdir(), "viral-hook-audio-"));
      const rawWavPath = join(scratchDir, "raw.wav");
      let genCmd: string[];
      if (opts.mode === "tts") {
        const voiceArgs = [
          ...(opts.voice ? ["--voice", opts.voice] : []),
          ...(opts.style ? ["--style", opts.style] : []),
        ];
        if (opts.text !== undefined) {
          genCmd = ["gemini-api", "tts", opts.text, ...voiceArgs, "--out", rawWavPath];
        } else if (opts.textFile !== undefined) {
          const textFileAbs = resolve(opts.textFile);
          if (!existsSync(textFileAbs)) {
            return emitAudioError(
              {
                error: `TTS text file not found: "${textFileAbs}"`,
                code: "io",
                hint: "Pass an existing text file with --text-file <path>.",
              },
              opts.json,
            );
          }
          genCmd = ["gemini-api", "tts", "-f", textFileAbs, ...voiceArgs, "--out", rawWavPath];
        } else {
          const stdinRes = readInputText(undefined, true, "Pipe verbatim text into --stdin for --mode tts.");
          if (!stdinRes.ok) return emitAudioError(stdinRes.error, opts.json);
          if (stdinRes.text.trim().length === 0) {
            return emitAudioError(
              {
                error: "Empty stdin for --mode tts",
                code: "usage",
                hint: "Pipe non-empty text into stdin or pass --text <string>.",
              },
              opts.json,
            );
          }
          const stdinFile = join(scratchDir, "tts-input.txt");
          writeFileSync(stdinFile, stdinRes.text, "utf8");
          genCmd = ["gemini-api", "tts", "-f", stdinFile, ...voiceArgs, "--out", rawWavPath];
        }
      } else {
        genCmd = ["gemini-api", "music", opts.prompt!, "--body", LYRIA_WAV_BODY, "--out", rawWavPath];
      }

      const genRes = runCli(genCmd);
      if (genRes.missingBinary) {
        return emitAudioError(
          { error: "gemini-api binary not found on PATH", code: "external", hint: GEMINI_API_INSTALL_HINT },
          opts.json,
        );
      }
      if (genRes.status !== 0) {
        const stderr = genRes.stderr.trim();
        const isQuota429 = opts.mode === "lyria-music" && /429|quota/i.test(`${stderr}\n${genRes.stdout}`);
        return emitAudioError(
          {
            error: stderr || `gemini-api exited with status ${genRes.status}`,
            code: "external",
            hint: isQuota429
              ? LYRIA_FREE_TIER_HINT
              : `Inspect gemini-api auth (\`gemini-api whoami\`) and command: ${formatShellCommand(genCmd)}`,
          },
          opts.json,
        );
      }
      normalizeInput = resolveProducedAudioPath(rawWavPath, genRes.stdout);
      if (!existsSync(normalizeInput)) {
        return emitAudioError(
          {
            error: `gemini-api did not produce expected audio file "${normalizeInput}"`,
            code: "external",
            hint: "Check gemini-api output and retry.",
          },
          opts.json,
        );
      }
    }

    const normArgs = buildAudioNormalizeArgs({
      inputPath: normalizeInput,
      outputPath: soundPath,
      targetLufs: opts.targetLufs,
      durationSec: opts.durationSec,
    });
    const normRes = normalizeAudioAtomic(normArgs, soundPath, opts.json);
    if (!normRes.ok) return normRes.exitCode;
  } finally {
    if (scratchDir) rmSync(scratchDir, { recursive: true, force: true });
  }

  const brandRes = updateBrandSound(brandJsonPath, "sound.wav");
  if (!brandRes.ok) return emitAudioError(brandRes.error, opts.json);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: opts.mode,
          soundPath,
          brandJsonPath,
          brandJsonExists: brandRes.exists,
          brandJsonUpdated: brandRes.updated,
          sound: "sound.wav",
          targetLufs: opts.targetLufs,
          durationSec: opts.durationSec ?? null,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `wrote ${soundPath} (mode=${opts.mode}, target=${opts.targetLufs} LUFS${brandRes.updated ? ", updated brand.json" : ""})`,
    );
  }
  return 0;
}

if (import.meta.main) {
  process.exit(runAudioPrepareCli(process.argv.slice(2)));
}
