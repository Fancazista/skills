import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatError, isHelpFlag, readInputText, readRequiredFlagValue, writeAtomic, type CliError } from "./cli-io";

export type CaptureBackend = "antigravity-browser" | "chrome-devtools-mcp" | "playwright";
export type PacingMode = "viral-decel" | "steady" | "beat-sync";
export type AudioMode = "silent" | "user-track" | "lyria-music" | "tts" | "sfx";
export type FlowBackend = "gemini-api" | "chrome-devtools-mcp";
export type Polarity = "paper" | "ink" | "accent";
export type ShotPhase = "burst" | "hero" | "resolve";
export type DeviceFrame = "phone" | "laptop" | "closeup" | "full";
export type TemplateMode = "hook" | "dynamic";

export type FocusPoint = {
  x: number;
  y: number;
  zoom: number;
};

export type TimelineStep = {
  label: string;
  detail?: string;
};

type ShotMeta = {
  id: string;
  subject: string;
  polarity?: Polarity;
  pinLogo?: boolean;
  phase?: ShotPhase;
  durationWeight?: number;
};

export type ShotInput =
  | (ShotMeta & { kind: "pinned-logo-flash" })
  | (ShotMeta & { kind: "screenshot"; assetPath: string; frame?: DeviceFrame; focus?: FocusPoint; caption?: string })
  | (ShotMeta & {
      kind: "stitch-screen";
      prompt: string;
      stitchProjectId?: string;
      frame?: DeviceFrame;
      assetPath?: string;
    })
  | (ShotMeta & { kind: "nano-banana"; prompt: string; assetPath?: string })
  | (ShotMeta & { kind: "flow-clip"; prompt: string; backend: FlowBackend; assetPath?: string })
  | (ShotMeta & { kind: "type-card"; text: string; subtext?: string })
  | (ShotMeta & { kind: "cta"; text: string; subtext?: string })
  | (ShotMeta & {
      kind: "stat-counter";
      value: number;
      prefix?: string;
      suffix?: string;
      label: string;
      subtext?: string;
      decimals?: number;
    })
  | (ShotMeta & { kind: "logo-strip"; title?: string; assetPaths: string[]; caption?: string })
  | (ShotMeta & { kind: "media-showcase"; assetPath: string; title?: string; caption?: string })
  | (ShotMeta & { kind: "steps-timeline"; title?: string; steps: TimelineStep[] });

export type LaunchSpec = {
  template?: TemplateMode;
  target: { url: string; capture: CaptureBackend };
  video: {
    durationSeconds: number;
    fps: 30 | 60;
    width: number;
    height: number;
    pacing: PacingMode;
  };
  brand: {
    designMdPath: string;
    logoPath: string;
    colors: string[];
    fonts: string[];
    stitchProjectId?: string;
  };
  audio: {
    mode: AudioMode;
    prompt?: string;
    trackPath?: string;
    targetLufs: number;
  };
  shots: ShotInput[];
};

export type TimelineShot = ShotInput & {
  index: number;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
};

export type CompiledTimeline = {
  template: TemplateMode;
  totalFrames: number;
  durationSeconds: number;
  fps: 30 | 60;
  width: number;
  height: number;
  shots: TimelineShot[];
  warnings: string[];
};

const CAPTURE_BACKENDS = new Set<CaptureBackend>(["antigravity-browser", "chrome-devtools-mcp", "playwright"]);
const PACING_MODES = new Set<PacingMode>(["viral-decel", "steady", "beat-sync"]);
const AUDIO_MODES = new Set<AudioMode>(["silent", "user-track", "lyria-music", "tts", "sfx"]);
const FLOW_BACKENDS = new Set<FlowBackend>(["gemini-api", "chrome-devtools-mcp"]);
const POLARITIES = new Set<Polarity>(["paper", "ink", "accent"]);
const SHOT_PHASES = new Set<ShotPhase>(["burst", "hero", "resolve"]);
const DEVICE_FRAMES = new Set<DeviceFrame>(["phone", "laptop", "closeup", "full"]);
const TEMPLATE_MODES = new Set<TemplateMode>(["hook", "dynamic"]);

const RAPID_FLASH_SECONDS = 0.15;
const MAX_RESOLVE_HOLD_SECONDS = 2.5;
const MIN_DECEL_SHOTS_LONG = 12;
const MIN_READ_SECONDS_MULTIWORD = 0.9;
const MAX_WORDS_PER_SECOND = 4.0;
const MIN_VISUAL_DWELL_SECONDS = 1.8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function assertOptionalNonEmptyString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  return assertNonEmptyString(value, field);
}

function assertFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${field} must be a finite number`);
  }
  return value;
}

function assertPositiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be a finite number > 0`);
  }
  return value;
}

function assertOptionalDecimals(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 4) {
    throw new Error(`${field} must be an integer between 0 and 4`);
  }
  return value;
}

function parseOptionalFocus(value: unknown, field: string): FocusPoint | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new Error(`${field} must be an object with x, y, and zoom`);
  }
  const x = assertFiniteNumber(value.x, `${field}.x`);
  const y = assertFiniteNumber(value.y, `${field}.y`);
  const zoom = assertFiniteNumber(value.zoom, `${field}.zoom`);
  if (x < 0 || x > 1) {
    throw new Error(`${field}.x must be between 0 and 1`);
  }
  if (y < 0 || y > 1) {
    throw new Error(`${field}.y must be between 0 and 1`);
  }
  if (zoom < 1 || zoom > 4) {
    throw new Error(`${field}.zoom must be between 1 and 4`);
  }
  return { x, y, zoom };
}

function assertNonEmptyStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${field} must be a non-empty array of non-empty strings`);
  }
  return value.map((item, idx) => assertNonEmptyString(item, `${field}[${idx}]`));
}

function parseTimelineSteps(value: unknown, field: string): TimelineStep[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${field} must be a non-empty array of steps`);
  }
  return value.map((item, idx) => {
    const stepPrefix = `${field}[${idx}]`;
    if (!isRecord(item)) {
      throw new Error(`${stepPrefix} must be an object`);
    }
    return {
      label: assertNonEmptyString(item.label, `${stepPrefix}.label`),
      detail: assertOptionalNonEmptyString(item.detail, `${stepPrefix}.detail`),
    };
  });
}

function assertOptionalWeight(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  return assertPositiveNumber(value, field);
}

function assertOptionalEnum<T extends string>(value: unknown, allowed: Set<T>, field: string): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !allowed.has(value as T)) {
    throw new Error(`${field} must be one of: ${Array.from(allowed).join(", ")}`);
  }
  return value as T;
}

function assertOptionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new Error(`${field} must be a boolean`);
  }
  return value;
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${field} must be an array of strings`);
  }
  return value;
}

function parseShot(raw: unknown, index: number): ShotInput {
  const prefix = `shots[${index}]`;
  if (!isRecord(raw)) {
    throw new Error(`${prefix} must be an object`);
  }
  const meta: ShotMeta = {
    id: assertNonEmptyString(raw.id, `${prefix}.id`),
    subject: assertNonEmptyString(raw.subject, `${prefix}.subject`),
    polarity: assertOptionalEnum(raw.polarity, POLARITIES, `${prefix}.polarity`),
    pinLogo: assertOptionalBoolean(raw.pinLogo, `${prefix}.pinLogo`),
    phase: assertOptionalEnum(raw.phase, SHOT_PHASES, `${prefix}.phase`),
    durationWeight: assertOptionalWeight(raw.durationWeight, `${prefix}.durationWeight`),
  };
  const kind = raw.kind as ShotInput["kind"];

  switch (kind) {
    case "pinned-logo-flash":
      return { ...meta, kind };
    case "screenshot":
      return {
        ...meta,
        kind,
        assetPath: assertNonEmptyString(raw.assetPath, `${prefix}.assetPath`),
        frame: assertOptionalEnum(raw.frame, DEVICE_FRAMES, `${prefix}.frame`),
        focus: parseOptionalFocus(raw.focus, `${prefix}.focus`),
        caption: assertOptionalNonEmptyString(raw.caption, `${prefix}.caption`),
      };
    case "stitch-screen":
      return {
        ...meta,
        kind,
        prompt: assertNonEmptyString(raw.prompt, `${prefix}.prompt`),
        stitchProjectId: assertOptionalNonEmptyString(raw.stitchProjectId, `${prefix}.stitchProjectId`),
        frame: assertOptionalEnum(raw.frame, DEVICE_FRAMES, `${prefix}.frame`),
        assetPath: assertOptionalNonEmptyString(raw.assetPath, `${prefix}.assetPath`),
      };
    case "nano-banana":
      return {
        ...meta,
        kind,
        prompt: assertNonEmptyString(raw.prompt, `${prefix}.prompt`),
        assetPath: assertOptionalNonEmptyString(raw.assetPath, `${prefix}.assetPath`),
      };
    case "flow-clip": {
      if (typeof raw.backend !== "string" || !FLOW_BACKENDS.has(raw.backend as FlowBackend)) {
        throw new Error(`${prefix}.backend must be "gemini-api" or "chrome-devtools-mcp"`);
      }
      return {
        ...meta,
        kind,
        prompt: assertNonEmptyString(raw.prompt, `${prefix}.prompt`),
        backend: raw.backend as FlowBackend,
        assetPath: assertOptionalNonEmptyString(raw.assetPath, `${prefix}.assetPath`),
      };
    }
    case "type-card":
      return {
        ...meta,
        kind,
        text: assertNonEmptyString(raw.text, `${prefix}.text`),
        subtext: assertOptionalNonEmptyString(raw.subtext, `${prefix}.subtext`),
      };
    case "cta":
      return {
        ...meta,
        kind,
        text: assertNonEmptyString(raw.text, `${prefix}.text`),
        subtext: assertOptionalNonEmptyString(raw.subtext, `${prefix}.subtext`),
      };
    case "stat-counter":
      return {
        ...meta,
        kind,
        value: assertFiniteNumber(raw.value, `${prefix}.value`),
        prefix: assertOptionalNonEmptyString(raw.prefix, `${prefix}.prefix`),
        suffix: assertOptionalNonEmptyString(raw.suffix, `${prefix}.suffix`),
        label: assertNonEmptyString(raw.label, `${prefix}.label`),
        subtext: assertOptionalNonEmptyString(raw.subtext, `${prefix}.subtext`),
        decimals: assertOptionalDecimals(raw.decimals, `${prefix}.decimals`),
      };
    case "logo-strip":
      return {
        ...meta,
        kind,
        title: assertOptionalNonEmptyString(raw.title, `${prefix}.title`),
        assetPaths: assertNonEmptyStringArray(raw.assetPaths, `${prefix}.assetPaths`),
        caption: assertOptionalNonEmptyString(raw.caption, `${prefix}.caption`),
      };
    case "media-showcase":
      return {
        ...meta,
        kind,
        assetPath: assertNonEmptyString(raw.assetPath, `${prefix}.assetPath`),
        title: assertOptionalNonEmptyString(raw.title, `${prefix}.title`),
        caption: assertOptionalNonEmptyString(raw.caption, `${prefix}.caption`),
      };
    case "steps-timeline":
      return {
        ...meta,
        kind,
        title: assertOptionalNonEmptyString(raw.title, `${prefix}.title`),
        steps: parseTimelineSteps(raw.steps, `${prefix}.steps`),
      };
    default: {
      const exhaustive: never = kind;
      throw new Error(`${prefix}.kind is unsupported: ${String(exhaustive)}`);
    }
  }
}

export function validateSpec(raw: unknown): LaunchSpec {
  if (!isRecord(raw)) {
    throw new Error("LaunchSpec must be a JSON object");
  }
  const template = assertOptionalEnum(raw.template, TEMPLATE_MODES, "template") ?? "dynamic";

  if (!isRecord(raw.target)) {
    throw new Error("target must be an object");
  }
  const url = assertNonEmptyString(raw.target.url, "target.url");
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    throw new Error("target.url must start with http:// or https://");
  }
  if (typeof raw.target.capture !== "string" || !CAPTURE_BACKENDS.has(raw.target.capture as CaptureBackend)) {
    throw new Error(`target.capture must be one of: ${Array.from(CAPTURE_BACKENDS).join(", ")}`);
  }

  if (!isRecord(raw.video)) {
    throw new Error("video must be an object");
  }
  const durationSeconds = assertPositiveNumber(raw.video.durationSeconds, "video.durationSeconds");
  if (raw.video.fps !== 30 && raw.video.fps !== 60) {
    throw new Error("video.fps must be 30 or 60");
  }
  const width = Math.round(assertPositiveNumber(raw.video.width, "video.width"));
  const height = Math.round(assertPositiveNumber(raw.video.height, "video.height"));
  if (typeof raw.video.pacing !== "string" || !PACING_MODES.has(raw.video.pacing as PacingMode)) {
    throw new Error(`video.pacing must be one of: ${Array.from(PACING_MODES).join(", ")}`);
  }

  if (!isRecord(raw.brand)) {
    throw new Error("brand must be an object");
  }
  const designMdPath = assertNonEmptyString(raw.brand.designMdPath, "brand.designMdPath");
  const logoPath = assertNonEmptyString(raw.brand.logoPath, "brand.logoPath");
  const colors = assertStringArray(raw.brand.colors, "brand.colors");
  const fonts = assertStringArray(raw.brand.fonts, "brand.fonts");
  const stitchProjectId =
    raw.brand.stitchProjectId === undefined
      ? undefined
      : assertNonEmptyString(raw.brand.stitchProjectId, "brand.stitchProjectId");

  if (!isRecord(raw.audio)) {
    throw new Error("audio must be an object");
  }
  if (typeof raw.audio.mode !== "string" || !AUDIO_MODES.has(raw.audio.mode as AudioMode)) {
    throw new Error(`audio.mode must be one of: ${Array.from(AUDIO_MODES).join(", ")}`);
  }
  const targetLufs = raw.audio.targetLufs === undefined ? -15 : Number(raw.audio.targetLufs);
  if (!Number.isFinite(targetLufs)) {
    throw new Error("audio.targetLufs must be a finite number");
  }

  if (!Array.isArray(raw.shots) || raw.shots.length === 0) {
    throw new Error("shots must be a non-empty array");
  }
  const shots = raw.shots.map((s, i) => parseShot(s, i));
  const seenIds = new Set<string>();
  for (const shot of shots) {
    if (seenIds.has(shot.id)) {
      throw new Error(`Duplicate shot id: ${shot.id}`);
    }
    seenIds.add(shot.id);
  }

  return {
    template,
    target: { url, capture: raw.target.capture as CaptureBackend },
    video: { durationSeconds, fps: raw.video.fps, width, height, pacing: raw.video.pacing as PacingMode },
    brand: { designMdPath, logoPath, colors, fonts, stitchProjectId },
    audio: {
      mode: raw.audio.mode as AudioMode,
      prompt: raw.audio.prompt === undefined ? undefined : assertNonEmptyString(raw.audio.prompt, "audio.prompt"),
      trackPath:
        raw.audio.trackPath === undefined ? undefined : assertNonEmptyString(raw.audio.trackPath, "audio.trackPath"),
      targetLufs,
    },
    shots,
  };
}

function allocateByWeights(totalFrames: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (w / sum) * totalFrames);
  const frames = raw.map((v) => Math.max(1, Math.floor(v)));
  let diff = totalFrames - frames.reduce((a, b) => a + b, 0);

  if (diff > 0) {
    const order = raw.map((v, i) => ({ i, rem: v - Math.floor(v) })).toSorted((a, b) => b.rem - a.rem || b.i - a.i);
    for (let k = 0; diff > 0; k = (k + 1) % order.length) {
      frames[order[k].i] += 1;
      diff -= 1;
    }
  } else if (diff < 0) {
    for (let i = frames.length - 1; diff < 0; i = i === 0 ? frames.length - 1 : i - 1) {
      if (frames[i] > 1) {
        frames[i] -= 1;
        diff += 1;
      }
    }
  }

  return frames;
}

function computePhasedViralDecel(spec: LaunchSpec, totalFrames: number): number[] {
  const fpsScale = spec.video.fps / 60;
  const burstIdx: number[] = [];
  const heroIdx: number[] = [];
  const resolveIdx: number[] = [];

  spec.shots.forEach((shot, i) => {
    if (shot.phase === "burst") burstIdx.push(i);
    else if (shot.phase === "resolve") resolveIdx.push(i);
    else heroIdx.push(i);
  });

  const frames = Array.from({ length: spec.shots.length }, () => 1);
  burstIdx.forEach((idx, k) => {
    const base = 4 + Math.min(3, k);
    frames[idx] = Math.max(2, Math.round(base * fpsScale));
  });

  const resolveCapFrames = Math.round(2.0 * spec.video.fps);
  const maxResolveBudget = Math.floor(totalFrames * 0.2);
  let resolveBudget = 0;
  if (resolveIdx.length > 0) {
    resolveBudget = Math.min(resolveIdx.length * resolveCapFrames, Math.max(resolveIdx.length, maxResolveBudget));
    const resolveCounts = allocateByWeights(
      resolveBudget,
      resolveIdx.map((i) => spec.shots[i].durationWeight ?? 1),
    );
    resolveIdx.forEach((idx, k) => {
      frames[idx] = resolveCounts[k];
    });
  }

  const burstSum = burstIdx.reduce((sum, idx) => sum + frames[idx], 0);
  const remaining = Math.max(heroIdx.length, totalFrames - burstSum - resolveBudget);
  if (heroIdx.length > 0) {
    const heroCounts = allocateByWeights(
      remaining,
      heroIdx.map((i) => spec.shots[i].durationWeight ?? 1),
    );
    heroIdx.forEach((idx, k) => {
      frames[idx] = heroCounts[k];
    });
  }

  const diff = totalFrames - frames.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    const sink = heroIdx.length > 0 ? heroIdx[heroIdx.length - 1] : frames.length - 1;
    frames[sink] = Math.max(1, frames[sink] + diff);
  }
  return frames;
}

function computeShotFrames(spec: LaunchSpec, totalFrames: number, beatTimesSec?: number[]): number[] {
  const count = spec.shots.length;
  if (totalFrames < count) {
    throw new Error(`durationSeconds is too short (${totalFrames} frames) for ${count} shots`);
  }

  switch (spec.video.pacing) {
    case "steady":
      return allocateByWeights(
        totalFrames,
        spec.shots.map((s) => s.durationWeight ?? 1),
      );
    case "viral-decel": {
      const hasPhases = spec.shots.some((s) => s.phase !== undefined);
      if (hasPhases) {
        return computePhasedViralDecel(spec, totalFrames);
      }
      const weights = spec.shots.map((_, i) => (1 + i * 0.55) * (1 + (i / Math.max(1, count - 1)) ** 1.4));
      const frames = allocateByWeights(totalFrames, weights);
      frames.sort((a, b) => a - b);
      return frames;
    }
    case "beat-sync": {
      if (!beatTimesSec || beatTimesSec.length === 0) {
        return allocateByWeights(
          totalFrames,
          spec.shots.map((s) => s.durationWeight ?? 1),
        );
      }
      const interior = beatTimesSec
        .map((t) => Math.round(t * spec.video.fps))
        .filter((f) => f > 0 && f < totalFrames)
        .toSorted((a, b) => a - b);
      if (interior.length < count - 1) {
        return allocateByWeights(
          totalFrames,
          spec.shots.map((s) => s.durationWeight ?? 1),
        );
      }
      const cuts: number[] = [0];
      for (let i = 0; i < count - 1; i++) {
        const pick = interior[Math.floor((i * interior.length) / (count - 1))];
        const prev = cuts[cuts.length - 1];
        cuts.push(Math.max(prev + 1, Math.min(totalFrames - (count - 1 - i), pick)));
      }
      cuts.push(totalFrames);
      return cuts.slice(1).map((end, i) => end - cuts[i]);
    }
    default: {
      const exhaustive: never = spec.video.pacing;
      throw new Error(`Unsupported pacing mode: ${String(exhaustive)}`);
    }
  }
}

function countShotWords(shot: ShotInput): number {
  let parts: Array<string | undefined>;
  switch (shot.kind) {
    case "type-card":
      parts = [shot.text, shot.subtext];
      break;
    case "cta":
      parts = [shot.text, shot.subtext];
      break;
    case "stat-counter":
      parts = [shot.label, shot.subtext];
      break;
    case "pinned-logo-flash":
    case "screenshot":
    case "stitch-screen":
    case "nano-banana":
    case "flow-clip":
    case "logo-strip":
    case "media-showcase":
    case "steps-timeline":
      return 0;
    default: {
      const exhaustive: never = shot;
      throw new Error(`Unsupported shot kind: ${String(exhaustive)}`);
    }
  }
  const combined = parts
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" ")
    .trim();
  return combined.length === 0 ? 0 : combined.split(/\s+/).length;
}

export function compileTimeline(spec: LaunchSpec, beatTimesSec?: number[]): CompiledTimeline {
  const totalFrames = Math.max(spec.shots.length, Math.round(spec.video.durationSeconds * spec.video.fps));
  const frameCounts = computeShotFrames(spec, totalFrames, beatTimesSec);
  const warnings: string[] = [];

  let cursor = 0;
  const shots: TimelineShot[] = spec.shots.map((shot, index) => {
    const durationFrames = frameCounts[index];
    const startFrame = cursor;
    const endFrame = cursor + durationFrames;
    cursor = endFrame;
    return {
      ...shot,
      index,
      startFrame,
      endFrame,
      durationFrames,
      startSec: startFrame / spec.video.fps,
      endSec: endFrame / spec.video.fps,
    };
  });

  const durationSeconds = totalFrames / spec.video.fps;
  const minShotSec = Math.min(...shots.map((s) => s.durationFrames / spec.video.fps));
  if (minShotSec < RAPID_FLASH_SECONDS) {
    warnings.push(
      `Rapid flash warning: shortest shot is ${minShotSec.toFixed(3)}s (< ${RAPID_FLASH_SECONDS}s). Disclose flashing before posting.`,
    );
  }

  if (spec.video.pacing === "viral-decel" && durationSeconds >= 10 && shots.length < MIN_DECEL_SHOTS_LONG) {
    warnings.push(
      `Low shot density (${shots.length} shots for ${durationSeconds.toFixed(1)}s): viral-decel feels like a slideshow. Aim for >= ${MIN_DECEL_SHOTS_LONG} shots with fast burst cuts.`,
    );
  }

  for (const shot of shots) {
    const sec = shot.durationFrames / spec.video.fps;
    if (shot.phase === "resolve" && sec > MAX_RESOLVE_HOLD_SECONDS) {
      warnings.push(
        `Freeze warning: resolve shot "${shot.id}" holds for ${sec.toFixed(2)}s (> ${MAX_RESOLVE_HOLD_SECONDS}s). Add motion or split the ending.`,
      );
    }
    if (shot.phase === "hero" || shot.phase === "resolve") {
      const words = countShotWords(shot);
      if (words >= 3 && sec < MIN_READ_SECONDS_MULTIWORD) {
        warnings.push(
          `Reading speed warning: shot "${shot.id}" has ${words} words in ${sec.toFixed(2)}s (< ${MIN_READ_SECONDS_MULTIWORD}s).`,
        );
      } else if (words >= 3 && words / sec > MAX_WORDS_PER_SECOND) {
        warnings.push(
          `Reading speed warning: shot "${shot.id}" runs at ${(words / sec).toFixed(1)} words/s (> ${MAX_WORDS_PER_SECOND.toFixed(1)} words/s).`,
        );
      }
    }
    if (
      shot.phase === "hero" &&
      (shot.kind === "screenshot" || shot.kind === "media-showcase") &&
      sec < MIN_VISUAL_DWELL_SECONDS
    ) {
      warnings.push(
        `Dwell warning: shot "${shot.id}" holds for ${sec.toFixed(2)}s (< ${MIN_VISUAL_DWELL_SECONDS}s). Give UI visuals more reading time.`,
      );
    }
    if (shot.kind === "cta" && shot.pinLogo === true) {
      warnings.push(
        `Logo warning: CTA shot "${shot.id}" sets pinLogo=true, which duplicates the centered CTA brand mark.`,
      );
    }
  }

  return {
    template: spec.template ?? "dynamic",
    totalFrames,
    durationSeconds,
    fps: spec.video.fps,
    width: spec.video.width,
    height: spec.video.height,
    shots,
    warnings,
  };
}

export const PLAN_HELP_TEXT = `Compile a LaunchSpec JSON into a frame-accurate timeline JSON.

Usage:
  viral-hook plan compile --spec <file> [options]
  bun skills/viral-hook/scripts/plan.ts --spec <file> [options]

Options:
  --spec <file>    Path to launch.spec.json
  --stdin          Read LaunchSpec JSON from stdin (instead of --spec)
  --beats <file>   Path to beat timestamps JSON array (seconds) for beat-sync pacing
  --out <file>     Write compiled timeline JSON atomically to file (default: stdout)
  --dry-run        Validate and print summary without writing --out
  --json           Emit structured JSON output and errors
  -h, --help       Show this help text

Examples:
  viral-hook plan compile --spec launch.spec.json --out timeline.json
  cat launch.spec.json | viral-hook plan compile --stdin --dry-run --json
  bun skills/viral-hook/scripts/plan.ts --spec launch.spec.json --beats beats.json --out timeline.json`;

type PlanCliOptions = {
  specPath?: string;
  useStdin: boolean;
  beatsPath?: string;
  outPath?: string;
  dryRun: boolean;
  json: boolean;
};

function emitPlanError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

function parsePlanArgs(argv: string[]): { ok: true; value: PlanCliOptions } | { ok: false; error: CliError } {
  const hint = "Run: viral-hook plan compile --spec launch.spec.json --out timeline.json";
  const opts: PlanCliOptions = {
    useStdin: false,
    dryRun: false,
    json: argv.includes("--json"),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--spec": {
        const val = readRequiredFlagValue(argv, i, "--spec", hint, opts.json);
        if (!val.ok) return val;
        opts.specPath = val.value;
        i += 1;
        break;
      }
      case "--stdin":
        opts.useStdin = true;
        break;
      case "--beats": {
        const val = readRequiredFlagValue(argv, i, "--beats", hint, opts.json);
        if (!val.ok) return val;
        opts.beatsPath = val.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, opts.json);
        if (!val.ok) return val;
        opts.outPath = val.value;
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

function parseBeatTimes(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "number" || !Number.isFinite(item) || item < 0)) {
    throw new Error("beats file must be a JSON array of non-negative finite numbers");
  }
  return raw as number[];
}

export function runPlanCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(PLAN_HELP_TEXT);
    return 0;
  }

  const parsedArgs = parsePlanArgs(argv);
  if (!parsedArgs.ok) {
    return emitPlanError(parsedArgs.error, jsonFlag);
  }
  const opts = parsedArgs.value;
  const exampleHint = "Run: viral-hook plan compile --spec launch.spec.json --out timeline.json";

  const input = readInputText(opts.specPath, opts.useStdin, exampleHint);
  if (!input.ok) {
    return emitPlanError(input.error, opts.json);
  }

  let spec: LaunchSpec;
  try {
    spec = validateSpec(JSON.parse(input.text));
  } catch (err) {
    return emitPlanError(
      {
        error: err instanceof Error ? err.message : String(err),
        code: "parse",
        hint: "Fix the LaunchSpec JSON and retry. See: viral-hook plan compile --help",
      },
      opts.json,
    );
  }

  let beats: number[] | undefined;
  if (opts.beatsPath) {
    try {
      beats = parseBeatTimes(JSON.parse(readFileSync(resolve(opts.beatsPath), "utf8")));
    } catch (err) {
      return emitPlanError(
        {
          error: `Failed to read beats "${opts.beatsPath}": ${err instanceof Error ? err.message : String(err)}`,
          code: "io",
          hint: "Pass --beats pointing to a JSON array of timestamps in seconds, e.g. [0.5, 1.0, 2.0].",
        },
        opts.json,
      );
    }
  }

  let timeline: CompiledTimeline;
  try {
    timeline = compileTimeline(spec, beats);
  } catch (err) {
    return emitPlanError(
      {
        error: err instanceof Error ? err.message : String(err),
        code: "parse",
        hint: "Increase video.durationSeconds or reduce shot count, then retry.",
      },
      opts.json,
    );
  }

  const outAbs = opts.outPath ? resolve(opts.outPath) : null;
  if (opts.dryRun) {
    if (opts.json) {
      console.log(JSON.stringify({ dryRun: true, outPath: outAbs, timeline }, null, 2));
    } else {
      console.log(
        `dry-run: ${timeline.shots.length} shots, ${timeline.totalFrames} frames (${timeline.durationSeconds.toFixed(2)}s @ ${timeline.fps}fps), out: ${outAbs ?? "stdout"}`,
      );
      for (const w of timeline.warnings) console.log(`warning: ${w}`);
    }
    return 0;
  }

  if (outAbs) {
    try {
      writeAtomic(outAbs, `${JSON.stringify(timeline, null, 2)}\n`);
    } catch (err) {
      return emitPlanError(
        {
          error: `Failed to write "${outAbs}": ${err instanceof Error ? err.message : String(err)}`,
          code: "io",
          hint: "Ensure the output directory is writable and retry.",
        },
        opts.json,
      );
    }
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            outPath: outAbs,
            totalFrames: timeline.totalFrames,
            durationSeconds: timeline.durationSeconds,
            fps: timeline.fps,
            shotCount: timeline.shots.length,
            warnings: timeline.warnings,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `wrote ${outAbs} (${timeline.shots.length} shots, ${timeline.totalFrames} frames, ${timeline.durationSeconds.toFixed(2)}s @ ${timeline.fps}fps)`,
      );
      for (const w of timeline.warnings) console.log(`warning: ${w}`);
    }
    return 0;
  }

  console.log(JSON.stringify(timeline, null, 2));
  return 0;
}

if (import.meta.main) {
  process.exit(runPlanCli(process.argv.slice(2)));
}
