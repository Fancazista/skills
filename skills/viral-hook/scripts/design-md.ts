import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type CliError, commandExists, runCli } from "./cli-io";
import type { DesignMdSource, SiteReport } from "./crawl";

export type DesignMdExportFormat = "css-vars" | "css-tailwind" | "json-tailwind" | "tailwind" | "dtcg";

export type DesignMdLintResult = {
  available: boolean;
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  findings: Array<{ severity: string; rule?: string; path?: string; message: string }>;
  raw?: string;
  hint?: string;
};

type TokenGroupKey = "colors" | "typography" | "spacing" | "rounded" | "motion" | "components";

const META_KEYS = new Set(["version", "name", "description", "omitted"]);
const TOKEN_KEYS: readonly TokenGroupKey[] = ["colors", "typography", "spacing", "rounded", "motion", "components"];
const TOKEN_KEY_SET = new Set<string>(TOKEN_KEYS);

const SPACING_LABELS = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl"];
const ROUNDED_SCALE_LABELS = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl"];
const LOW_SIGNAL_PATH_RE = /^\/(?:dashboard|settings|auth|login|privacy|terms)(?:\/|$)/i;
const BUTTON_TYPO_PRIORITY = ["label-lg", "label-md", "body-md", "body-lg"];
const MONO_FONT_RE =
  /mono|courier|consolas|menlo|fira code|jetbrains|source code|ibm plex mono|space mono|roboto mono|inconsolata|hack\b/i;

type NormalizedTypeSample = {
  role: string;
  fontFamily: string;
  px: number;
  fontWeight: number;
  lineHeight: number | string;
  letterSpacing?: string;
  isHome: boolean;
};

function pageColorVoteMultiplier(page: { path: string; depth: number }): number {
  if (page.depth === 0) return 4;
  const pathname = page.path.split(/[?#]/, 1)[0] ?? "/";
  if (LOW_SIGNAL_PATH_RE.test(pathname)) return 0.25;
  return 1;
}

export function rankColorVotes(report: SiteReport): Array<{ hex: string; score: number }> {
  const voteTotals = new Map<string, number>();
  for (const page of report.pages) {
    const pageWeight = pageColorVoteMultiplier(page);
    for (const vote of page.colorVotes) {
      const hex = normalizeHexColor(vote.hex);
      if (!hex) continue;
      const roleWeight = vote.roleHint === "logo" ? 2.5 : 1;
      voteTotals.set(hex, (voteTotals.get(hex) ?? 0) + vote.score * pageWeight * roleWeight);
    }
  }
  return Array.from(voteTotals.entries())
    .toSorted((a, b) => b[1] - a[1])
    .map(([hex, score]) => ({ hex, score }));
}

function isCodeTypeSample(sample: NormalizedTypeSample): boolean {
  return /^(?:code|pre|mono)/i.test(sample.role) || MONO_FONT_RE.test(sample.fontFamily);
}

function toTypeEntry(sample: NormalizedTypeSample): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    fontFamily: sample.fontFamily,
    fontSize: `${sample.px}px`,
    fontWeight: sample.fontWeight,
    lineHeight: sample.lineHeight,
  };
  if (sample.letterSpacing) entry.letterSpacing = sample.letterSpacing;
  return entry;
}

function dedupeTypeSamples(samples: NormalizedTypeSample[]): Array<{ sample: NormalizedTypeSample; count: number }> {
  const map = new Map<string, { sample: NormalizedTypeSample; count: number }>();
  for (const sample of samples) {
    const key = `${sample.fontFamily.toLowerCase()}|${sample.px}|${sample.fontWeight}`;
    const existing = map.get(key);
    if (existing) existing.count += 1;
    else map.set(key, { sample, count: 1 });
  }
  return Array.from(map.values());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function byteToHex(n: number): string {
  return clampByte(n).toString(16).padStart(2, "0").toUpperCase();
}

export function normalizeHexColor(raw: string): string | null {
  const s = raw.trim();
  const shortHex = /^#([0-9a-f]{3})$/i.exec(s);
  if (shortHex) {
    const [r, g, b] = shortHex[1].toUpperCase().split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const fullHex = /^#([0-9a-f]{6})$/i.exec(s);
  if (fullHex) {
    return `#${fullHex[1].toUpperCase()}`;
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (!rgbMatch) return null;
  if (rgbMatch[4] !== undefined) {
    const alphaRaw = rgbMatch[4];
    const alpha = alphaRaw.endsWith("%") ? Number(alphaRaw.slice(0, -1)) / 100 : Number(alphaRaw);
    if (!Number.isFinite(alpha) || alpha <= 0.5) return null;
  }
  const r = Number(rgbMatch[1]);
  const g = Number(rgbMatch[2]);
  const b = Number(rgbMatch[3]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
}

function relativeLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const linear = [r, g, b].map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function hexContrastRatio(a: string, b: string): number {
  const normA = normalizeHexColor(a);
  const normB = normalizeHexColor(b);
  if (!normA || !normB) return 1;
  const la = relativeLuminance(normA);
  const lb = relativeLuminance(normB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function normalizeDurationMs(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  const ms = /^(\d+(?:\.\d+)?)ms$/.exec(s);
  if (ms) {
    const val = Math.round(Number(ms[1]));
    return Number.isFinite(val) && val >= 0 ? `${val}ms` : null;
  }
  const sec = /^(\d+(?:\.\d+)?)s$/.exec(s);
  if (sec) {
    const val = Math.round(Number(sec[1]) * 1000);
    return Number.isFinite(val) && val >= 0 ? `${val}ms` : null;
  }
  return null;
}

const TIMING_FN_RE =
  /^(?:linear|ease|ease-in|ease-out|ease-in-out|steps\([^)]+\)|cubic-bezier\(\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*,\s*-?\d*\.?\d+\s*\))$/i;

function normalizeTimingFunction(raw: string): string {
  const s = raw.trim();
  return TIMING_FN_RE.test(s) ? s : "ease-out";
}

function normalizeDimension(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (s === "0") return "0px";
  if (/^\d+(?:\.\d+)?(px|em|rem)$/.test(s)) return s;
  if (s === "50%" || s === "9999px" || s === "100vw") return "9999px";
  return null;
}

function dimensionToPx(dim: string): number {
  const match = /^(\d+(?:\.\d+)?)(px|em|rem)$/.exec(dim);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const val = Number(match[1]);
  return match[2] === "px" ? val : val * 16;
}

function primaryFontFamily(raw: string): string {
  const first = raw.split(",")[0]?.trim() ?? "";
  return first.replace(/^["']|["']$/g, "") || "Inter";
}

function deepMergeRecord(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [key, val] of Object.entries(source)) {
    const existing = out[key];
    if (isRecord(existing) && isRecord(val)) {
      out[key] = deepMergeRecord(existing, val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function ingestYamlBlock(
  yamlText: string,
  meta: Record<string, unknown>,
  tokens: Record<string, Record<string, unknown>>,
  seenTopKeys: Set<string>,
  warnings: string[],
): void {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(yamlText);
  } catch (err) {
    warnings.push(`Failed to parse YAML block: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (parsed === null || parsed === undefined) return;
  if (!isRecord(parsed)) {
    warnings.push("Ignored non-object YAML block in DESIGN.md");
    return;
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (seenTopKeys.has(key)) {
      warnings.push(`Duplicate top-level YAML key "${key}"`);
    }
    seenTopKeys.add(key);

    if (META_KEYS.has(key)) {
      meta[key] = value;
      continue;
    }
    if (TOKEN_KEY_SET.has(key)) {
      if (!isRecord(value)) {
        warnings.push(`Expected object for token group "${key}"`);
        continue;
      }
      tokens[key] = tokens[key] ? deepMergeRecord(tokens[key], value) : { ...value };
      continue;
    }
    warnings.push(`Ignored unknown top-level YAML key "${key}"`);
  }
}

export function parseDesignMdTokens(markdown: string): {
  meta: Record<string, unknown>;
  tokens: Record<string, Record<string, unknown>>;
  warnings: string[];
} {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const meta: Record<string, unknown> = {};
  const tokens: Record<string, Record<string, unknown>> = {};
  const warnings: string[] = [];
  const seenTopKeys = new Set<string>();

  let body = normalized;
  if (normalized.startsWith("---\n")) {
    const endIdx = normalized.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const fmText = normalized.slice(4, endIdx);
      const afterEnd = normalized.indexOf("\n", endIdx + 4);
      body = afterEnd === -1 ? "" : normalized.slice(afterEnd + 1);
      ingestYamlBlock(fmText, meta, tokens, seenTopKeys, warnings);
    }
  }

  const fenceRe = /^```ya?ml[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  let match: RegExpExecArray | null = fenceRe.exec(body);
  while (match !== null) {
    ingestYamlBlock(match[1], meta, tokens, seenTopKeys, warnings);
    match = fenceRe.exec(body);
  }

  return { meta, tokens, warnings };
}

function isChromatic(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return Math.max(r, g, b) - Math.min(r, g, b) >= 24;
}

function pickContrastingColor(
  bgHex: string,
  candidates: Array<{ ref: string; hex: string }>,
): { ref: string; hex: string } | null {
  let best: { ref: string; hex: string; ratio: number } | null = null;
  for (const cand of candidates) {
    const ratio = hexContrastRatio(bgHex, cand.hex);
    if (ratio >= 4.5 && (!best || ratio > best.ratio)) {
      best = { ref: cand.ref, hex: cand.hex, ratio };
    }
  }
  return best ? { ref: best.ref, hex: best.hex } : null;
}

function flattenHexColors(
  obj: Record<string, unknown>,
  prefix = "colors",
): Array<{ ref: string; key: string; hex: string }> {
  const out: Array<{ ref: string; key: string; hex: string }> = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = `${prefix}.${k}`;
    if (typeof v === "string") {
      const hex = normalizeHexColor(v);
      if (hex) out.push({ ref: `{${path}}`, key: path.slice("colors.".length), hex });
    } else if (isRecord(v)) {
      out.push(...flattenHexColors(v, path));
    }
  }
  return out;
}

function hasTokenPath(tokens: Record<string, Record<string, unknown>>, dotPath: string): boolean {
  const parts = dotPath.split(".");
  let cursor: unknown = tokens;
  for (const part of parts) {
    if (!isRecord(cursor) || !(part in cursor)) return false;
    cursor = cursor[part];
  }
  return cursor !== undefined;
}

function firstLeafPath(obj: Record<string, unknown>, prefix: string, isLeaf: (val: unknown) => boolean): string | null {
  for (const [k, v] of Object.entries(obj)) {
    const path = `${prefix}.${k}`;
    if (isLeaf(v)) return path;
    if (isRecord(v)) {
      const nested = firstLeafPath(v, path, isLeaf);
      if (nested) return nested;
    }
  }
  return null;
}

function countLeaves(obj: Record<string, unknown> | undefined, isLeaf: (val: unknown) => boolean): number {
  if (!obj) return 0;
  let total = 0;
  for (const v of Object.values(obj)) {
    if (isLeaf(v)) total += 1;
    else if (isRecord(v)) total += countLeaves(v, isLeaf);
  }
  return total;
}

function isObjectLeaf(val: unknown): boolean {
  return isRecord(val) && Object.values(val).every((inner) => !isRecord(inner));
}

function isPrimitiveLeaf(val: unknown): boolean {
  return typeof val === "string" || typeof val === "number";
}

function sanitizeYamlKey(key: string): string {
  return /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
}

function formatYamlValue(val: unknown): string {
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  return JSON.stringify(String(val));
}

function serializeYamlMap(obj: Record<string, unknown>, indent = 0): string {
  const pad = " ".repeat(indent);
  const lines: string[] = [];
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    const safeKey = sanitizeYamlKey(key);
    if (isRecord(val)) {
      const inner = serializeYamlMap(val, indent + 2);
      if (inner.length > 0) {
        lines.push(`${pad}${safeKey}:`);
        lines.push(inner);
      }
    } else {
      lines.push(`${pad}${safeKey}: ${formatYamlValue(val)}`);
    }
  }
  return lines.join("\n");
}

function yamlBlock(topKey: TokenGroupKey, data: Record<string, unknown>): string {
  return `\`\`\`yaml\n${serializeYamlMap({ [topKey]: data })}\n\`\`\``;
}

function sanitizeComponentRefs(
  components: Record<string, unknown>,
  tokens: Record<string, Record<string, unknown>>,
  warnings: string[],
): Record<string, Record<string, unknown>> {
  const clean: Record<string, Record<string, unknown>> = {};
  const refRe = /\{([^}]+)\}/g;

  for (const [compName, compVal] of Object.entries(components)) {
    if (!isRecord(compVal)) continue;
    const nextComp: Record<string, unknown> = {};
    for (const [prop, val] of Object.entries(compVal)) {
      if (typeof val === "string") {
        let broken = false;
        refRe.lastIndex = 0;
        let m: RegExpExecArray | null = refRe.exec(val);
        while (m !== null) {
          if (!hasTokenPath(tokens, m[1])) {
            warnings.push(`Dropped broken token reference "{${m[1]}}" from components.${compName}.${prop}`);
            broken = true;
          }
          m = refRe.exec(val);
        }
        if (broken) continue;
      }
      nextComp[prop] = val;
    }
    if (Object.keys(nextComp).length > 0) {
      clean[compName] = nextComp;
    }
  }
  return clean;
}

function extractHeuristicTokens(report: SiteReport): {
  colors: Record<string, string>;
  typography: Record<string, Record<string, unknown>>;
  spacing: Record<string, string>;
  rounded: Record<string, string>;
  motion: Record<string, Record<string, string>>;
  primaryAccent: string;
} {
  const ranked = rankColorVotes(report);
  const firstPage = report.pages[0];
  const surface = normalizeHexColor(firstPage?.surfaceBg ?? "") ?? (firstPage?.dark ? "#0F172A" : "#FFFFFF");
  const ink =
    normalizeHexColor(firstPage?.inkColor ?? "") ??
    (hexContrastRatio(surface, "#0F172A") >= 4.5 ? "#0F172A" : "#F8FAFC");
  const chromatic = ranked.find(({ hex }) => isChromatic(hex))?.hex;
  const primary = chromatic ?? ink;
  const onPrimary =
    hexContrastRatio(primary, "#FFFFFF") >= hexContrastRatio(primary, "#111111") ? "#FFFFFF" : "#111111";

  const colors: Record<string, string> = {
    primary,
    "on-primary": onPrimary,
    surface,
    "on-surface":
      hexContrastRatio(surface, ink) >= 4.5 ? ink : hexContrastRatio(surface, "#111111") >= 4.5 ? "#111111" : "#FFFFFF",
  };
  const secondary = ranked.find(({ hex }) => hex !== primary && hex !== surface && hex !== colors["on-surface"])?.hex;
  if (secondary) {
    colors.secondary = secondary;
  }

  const normalizedSamples: NormalizedTypeSample[] = report.pages.flatMap((p, pageIdx) =>
    p.typeSamples.map((sample) => {
      const fontSize = normalizeDimension(sample.fontSize) ?? "16px";
      const px = Math.round(dimensionToPx(fontSize));
      const numericLh = Number(sample.lineHeight);
      const lineHeight =
        sample.lineHeight === "normal"
          ? 1.5
          : Number.isFinite(numericLh) && numericLh > 0
            ? Number(numericLh.toFixed(2))
            : (normalizeDimension(sample.lineHeight) ?? 1.5);
      const ls = sample.letterSpacing ? normalizeDimension(sample.letterSpacing) : null;
      return {
        role: sample.role.toLowerCase(),
        fontFamily: primaryFontFamily(sample.fontFamily),
        px: Number.isFinite(px) && px > 0 ? px : 16,
        fontWeight: Number.isFinite(sample.fontWeight) && sample.fontWeight > 0 ? Math.round(sample.fontWeight) : 400,
        lineHeight,
        ...(ls ? { letterSpacing: ls } : {}),
        isHome: pageIdx === 0,
      };
    }),
  );

  const headingCandidates: NormalizedTypeSample[] = [];
  const bodyCandidates: NormalizedTypeSample[] = [];
  const captionCandidates: NormalizedTypeSample[] = [];
  const labelCandidates: NormalizedTypeSample[] = [];
  const codeCandidates: NormalizedTypeSample[] = [];

  for (const sample of normalizedSamples) {
    if (isCodeTypeSample(sample)) {
      codeCandidates.push(sample);
    } else if (/^(?:h[1-4]|headline|display|title)/i.test(sample.role) || sample.px >= 24) {
      headingCandidates.push(sample);
    } else if (/^(?:label|button|nav)/i.test(sample.role)) {
      labelCandidates.push(sample);
    } else if (/^(?:p|body|li)/i.test(sample.role)) {
      if (sample.px < 13) captionCandidates.push(sample);
      else bodyCandidates.push(sample);
    } else if (sample.px >= 13 && sample.px <= 19) {
      bodyCandidates.push(sample);
    } else if (sample.px < 13) {
      captionCandidates.push(sample);
    } else if (sample.px <= 14) {
      labelCandidates.push(sample);
    }
  }

  const typography: Record<string, Record<string, unknown>> = {};
  const headingsSorted = dedupeTypeSamples(headingCandidates)
    .map((entry) => entry.sample)
    .toSorted((a, b) => b.px - a.px || b.fontWeight - a.fontWeight);
  if (headingsSorted.length > 0) {
    const headingLabels =
      headingsSorted[0].px >= 40
        ? ["headline-display", "headline-lg", "headline-md", "headline-sm"]
        : ["headline-lg", "headline-md", "headline-sm"];
    headingsSorted.slice(0, headingLabels.length).forEach((sample, idx) => {
      typography[headingLabels[idx]] = toTypeEntry(sample);
    });
  }

  const homeBody = bodyCandidates.filter((s) => s.isHome && s.px >= 13 && s.px <= 19);
  const bodyDeduped = dedupeTypeSamples(homeBody.length > 0 ? homeBody : bodyCandidates).toSorted(
    (a, b) => b.count - a.count || a.sample.px - b.sample.px,
  );
  if (bodyDeduped.length > 0) {
    const dominantBody = bodyDeduped[0].sample;
    const largerBody = dedupeTypeSamples(
      bodyCandidates.filter((s) => s.px > dominantBody.px && s.px >= 16 && s.px <= 20),
    )
      .map((entry) => entry.sample)
      .toSorted((a, b) => Number(b.isHome) - Number(a.isHome) || b.px - a.px)[0];
    if (largerBody) typography["body-lg"] = toTypeEntry(largerBody);
    typography["body-md"] = toTypeEntry(dominantBody);
  }

  const captionDeduped = dedupeTypeSamples(captionCandidates).toSorted(
    (a, b) => b.count - a.count || b.sample.px - a.sample.px,
  );
  if (captionDeduped.length > 0) {
    typography["caption-sm"] = toTypeEntry(captionDeduped[0].sample);
  }

  const labelsSorted = dedupeTypeSamples(labelCandidates)
    .map((entry) => entry.sample)
    .toSorted((a, b) => b.px - a.px || b.fontWeight - a.fontWeight);
  if (labelsSorted.length >= 2) {
    typography["label-lg"] = toTypeEntry(labelsSorted[0]);
    typography["label-md"] = toTypeEntry(labelsSorted[1]);
  } else if (labelsSorted.length === 1) {
    typography[labelsSorted[0].px >= 13 ? "label-lg" : "label-md"] = toTypeEntry(labelsSorted[0]);
  }

  const codeDeduped = dedupeTypeSamples(codeCandidates).toSorted((a, b) => b.count - a.count);
  if (codeDeduped.length > 0) {
    typography["code-md"] = toTypeEntry(codeDeduped[0].sample);
  }

  if (!typography["headline-lg"] && !typography["headline-display"]) {
    typography["headline-lg"] = {
      fontFamily: typography["body-md"]?.fontFamily ?? "Inter",
      fontSize: "48px",
      fontWeight: 700,
      lineHeight: 1.1,
    };
  }
  if (!typography["body-md"]) {
    typography["body-md"] = {
      fontFamily: typography["headline-lg"]?.fontFamily ?? typography["headline-display"]?.fontFamily ?? "Inter",
      fontSize: "16px",
      fontWeight: 400,
      lineHeight: 1.5,
    };
  }

  const allSpacings = Array.from(
    new Set(
      report.pages
        .flatMap((p) => p.spacings)
        .map((s) => normalizeDimension(s))
        .filter((s): s is string => s !== null && dimensionToPx(s) > 0),
    ),
  ).toSorted((a, b) => dimensionToPx(a) - dimensionToPx(b));
  const majorSpacings = allSpacings.filter((s) => dimensionToPx(s) >= 4);
  const filteredSpacings = majorSpacings.length >= 2 ? majorSpacings : allSpacings;
  const spacingSource =
    filteredSpacings.length === 0
      ? ["4px", "8px", "16px", "32px"]
      : filteredSpacings.length > SPACING_LABELS.length
        ? Array.from(
            { length: SPACING_LABELS.length },
            (_, i) => filteredSpacings[Math.round((i * (filteredSpacings.length - 1)) / (SPACING_LABELS.length - 1))],
          )
        : filteredSpacings;
  const spacing: Record<string, string> = {};
  spacingSource.forEach((val, idx) => {
    spacing[SPACING_LABELS[idx] ?? `space-${idx + 1}`] = val;
  });

  const rawRadii = Array.from(
    new Set(
      report.pages
        .flatMap((p) => p.radii)
        .map((r) => normalizeDimension(r))
        .filter((r): r is string => r !== null)
        .map((r) => (dimensionToPx(r) >= 999 ? "9999px" : r)),
    ),
  ).toSorted((a, b) => dimensionToPx(a) - dimensionToPx(b));
  const roundedSource = rawRadii.length > 0 ? rawRadii : ["4px", "8px", "9999px"];
  const rounded: Record<string, string> = {};
  let midIdx = 0;
  for (const val of roundedSource) {
    const px = dimensionToPx(val);
    if (px === 0) {
      rounded.none = "0px";
    } else if (px >= 999) {
      rounded.full = "9999px";
    } else {
      const label = ROUNDED_SCALE_LABELS[midIdx] ?? `r-${Math.round(px)}`;
      midIdx += 1;
      if (!rounded[label]) rounded[label] = val;
    }
  }
  if (Object.keys(rounded).length === 0) rounded.md = "8px";

  const motion: Record<string, Record<string, string>> = {};
  const firstMotion = report.pages.flatMap((p) => p.motionSamples)[0];
  if (firstMotion) {
    const duration = normalizeDurationMs(firstMotion.duration) ?? "150ms";
    const delay = normalizeDurationMs(firstMotion.delay) ?? "0ms";
    motion["state-change"] = {
      duration,
      delay,
      timingFunction: normalizeTimingFunction(firstMotion.timingFunction),
    };
  }
  if (!motion["state-change"]) {
    motion["state-change"] = {
      duration: "150ms",
      delay: "0ms",
      timingFunction: "ease-out",
    };
  }

  return { colors, typography, spacing, rounded, motion, primaryAccent: chromatic ?? primary };
}

export function buildSingleDesignMd(
  report: SiteReport,
  extraSources?: DesignMdSource[],
): {
  markdown: string;
  tokenCounts: {
    colors: number;
    typography: number;
    spacing: number;
    rounded: number;
    motion: number;
    components: number;
  };
  primaryAccent: string;
  warnings: string[];
} {
  const warnings: string[] = [];
  const heuristic = extractHeuristicTokens(report);

  const meta: Record<string, unknown> = {
    version: "alpha",
    name: report.pages[0]?.siteName || report.domain,
    description: report.pages[0]?.description || `Design system extracted from ${report.domain}.`,
  };
  const tokens: Record<string, Record<string, unknown>> = {
    colors: { ...heuristic.colors },
    typography: { ...heuristic.typography },
    spacing: { ...heuristic.spacing },
    rounded: { ...heuristic.rounded },
    motion: { ...heuristic.motion },
    components: {},
  };

  const orderedSources = [...report.designMdSources, ...(extraSources ?? [])].filter(
    (src) => src.kind !== "synthesized" && src.content.trim().length > 0,
  );
  for (const src of orderedSources) {
    const parsed = parseDesignMdTokens(src.content);
    warnings.push(...parsed.warnings.map((w) => `${src.origin}: ${w}`));
    for (const [k, v] of Object.entries(parsed.meta)) {
      if (v !== undefined && v !== "") meta[k] = v;
    }
    for (const key of TOKEN_KEYS) {
      if (parsed.tokens[key]) {
        tokens[key] = deepMergeRecord(tokens[key] ?? {}, parsed.tokens[key]);
      }
    }
  }

  const colorList = flattenHexColors(tokens.colors);
  const primaryHex =
    (typeof tokens.colors.primary === "string" ? normalizeHexColor(tokens.colors.primary) : null) ??
    heuristic.primaryAccent;
  const surfaceHex =
    (typeof tokens.colors.surface === "string" ? normalizeHexColor(tokens.colors.surface) : null) ??
    heuristic.colors.surface;

  const ensureContrastText = (bgHex: string, preferredKey: string): string => {
    const existing = colorList.find((c) => c.key === preferredKey);
    if (existing && hexContrastRatio(bgHex, existing.hex) >= 4.5) {
      return existing.ref;
    }
    const found = pickContrastingColor(bgHex, colorList);
    if (found) return found.ref;
    const fallbackHex =
      hexContrastRatio(bgHex, "#FFFFFF") >= hexContrastRatio(bgHex, "#111111") ? "#FFFFFF" : "#111111";
    const safeKey = `on-${preferredKey.replace(/^on-/, "")}-contrast`;
    tokens.colors[safeKey] = fallbackHex;
    colorList.push({ ref: `{colors.${safeKey}}`, key: safeKey, hex: fallbackHex });
    return `{colors.${safeKey}}`;
  };

  const preferredButtonTypo = BUTTON_TYPO_PRIORITY.find((key) => isObjectLeaf(tokens.typography[key]));
  const defaultBodyTypo = preferredButtonTypo
    ? `typography.${preferredButtonTypo}`
    : firstLeafPath(tokens.typography, "typography", isObjectLeaf);
  const defaultRound = firstLeafPath(tokens.rounded, "rounded", isPrimitiveLeaf);
  const defaultSpace = firstLeafPath(tokens.spacing, "spacing", isPrimitiveLeaf);

  if (Object.keys(tokens.components).length === 0) {
    tokens.components["button-primary"] = {
      backgroundColor: "{colors.primary}",
      textColor: ensureContrastText(primaryHex, "on-primary"),
      ...(defaultBodyTypo ? { typography: `{${defaultBodyTypo}}` } : {}),
      ...(defaultRound ? { rounded: `{${defaultRound}}` } : {}),
      ...(defaultSpace ? { padding: `{${defaultSpace}}` } : {}),
    };
    tokens.components["card-surface"] = {
      backgroundColor: "{colors.surface}",
      textColor: ensureContrastText(surfaceHex, "on-surface"),
      ...(defaultRound ? { rounded: `{${defaultRound}}` } : {}),
      ...(defaultSpace ? { padding: `{${defaultSpace}}` } : {}),
    };
  }

  tokens.components = sanitizeComponentRefs(tokens.components, tokens, warnings);

  if (Object.keys(tokens.components).length === 0) {
    tokens.components["button-primary"] = {
      backgroundColor: "{colors.primary}",
      textColor: ensureContrastText(primaryHex, "on-primary"),
      ...(defaultBodyTypo ? { typography: `{${defaultBodyTypo}}` } : {}),
      ...(defaultRound ? { rounded: `{${defaultRound}}` } : {}),
      ...(defaultSpace ? { padding: `{${defaultSpace}}` } : {}),
    };
  }

  const contrastRows = [
    [
      "primary / on-primary",
      primaryHex,
      typeof tokens.colors["on-primary"] === "string" ? tokens.colors["on-primary"] : "#FFFFFF",
    ],
    [
      "surface / on-surface",
      surfaceHex,
      typeof tokens.colors["on-surface"] === "string" ? tokens.colors["on-surface"] : "#0F172A",
    ],
  ]
    .map(([pair, a, b]) => {
      const hexA = normalizeHexColor(a) ?? "#111111";
      const hexB = normalizeHexColor(b) ?? "#FFFFFF";
      const ratio = hexContrastRatio(hexA, hexB);
      return `| ${pair} | \`${hexA}\` | \`${hexB}\` | ${ratio.toFixed(2)}:1 | ${ratio >= 4.5 ? "AA" : "Check"} |`;
    })
    .join("\n");

  const headings = report.strings
    .filter((s) => s.role === "h1" || s.role === "h2")
    .slice(0, 3)
    .map((s) => `"${s.text}"`);
  const ctas = report.strings
    .filter((s) => s.role === "button")
    .slice(0, 4)
    .map((s) => `"${s.text}"`);
  const navItems = report.strings
    .filter((s) => s.role === "nav")
    .slice(0, 5)
    .map((s) => `"${s.text}"`);

  const primaryAccent =
    colorList.find((c) => isChromatic(c.hex))?.hex ??
    (typeof tokens.colors.primary === "string"
      ? (normalizeHexColor(tokens.colors.primary) ?? heuristic.primaryAccent)
      : heuristic.primaryAccent);

  const frontMatter = `---\n${serializeYamlMap({
    version: String(meta.version ?? "alpha"),
    name: String(meta.name ?? report.domain),
    description: String(meta.description ?? `Design system for ${report.domain}.`),
  })}\n---`;

  const markdown = [
    frontMatter,
    "",
    "## Overview",
    "",
    `${String(meta.name ?? report.domain)} is grounded in ${report.pagesVisited} crawled page(s) from ${report.targetUrl}${orderedSources.length > 0 ? ` and ${orderedSources.length} imported DESIGN.md source(s)` : ""}.`,
    "",
    "## Colors",
    "",
    "Palette tokens combine dominant brand accents with high-contrast neutral surfaces.",
    "",
    "| Pair | Background | Foreground | Contrast | WCAG |",
    "| --- | --- | --- | --- | --- |",
    contrastRows,
    "",
    yamlBlock("colors", tokens.colors),
    "",
    "## Typography",
    "",
    "Scale pairs display headlines with readable body copy extracted from rendered pages.",
    "",
    yamlBlock("typography", tokens.typography),
    "",
    "## Layout",
    "",
    "Spacing tokens define consistent horizontal rhythm and internal container padding.",
    "",
    yamlBlock("spacing", tokens.spacing),
    "",
    "## Elevation & Depth",
    "",
    "Hierarchy relies on tonal contrast between surface and ink layers rather than heavy drop shadows.",
    "",
    "## Shapes",
    "",
    "Corner radii distinguish sharp structural containers from pill-shaped controls.",
    "",
    yamlBlock("rounded", tokens.rounded),
    "",
    "## Motion & Micro-interaction",
    "",
    "Transitions animate transform and opacity only and honor `prefers-reduced-motion`.",
    "",
    yamlBlock("motion", tokens.motion),
    "",
    "## Voice & Content Strategy",
    "",
    `- **Headlines observed:** ${headings.length > 0 ? headings.join(", ") : "Extract headings during crawl to ground copy."}`,
    `- **Action labels observed:** ${ctas.length > 0 ? ctas.join(", ") : "Use direct verb-led CTAs."}`,
    `- **Navigation terms observed:** ${navItems.length > 0 ? navItems.join(", ") : "Keep top-level labels concise."}`,
    "",
    "## Components",
    "",
    "Component styles reference normalized tokens directly so color contrast stays verified.",
    "",
    yamlBlock("components", tokens.components),
    "",
    "## Do's and Don'ts",
    "",
    "- Do preserve WCAG AA contrast (4.5:1 minimum) on primary action and card pairings.",
    "- Do reuse defined token references across UI components and Remotion templates.",
    "- Don't introduce rapid flashing under 0.15s per cut in launch videos without a flashing disclosure warning.",
    "- Don't mix conflicting corner radii within the same frame.",
    "",
  ].join("\n");

  const tokenCounts = {
    colors: countLeaves(tokens.colors, isPrimitiveLeaf),
    typography: countLeaves(tokens.typography, isObjectLeaf),
    spacing: countLeaves(tokens.spacing, isPrimitiveLeaf),
    rounded: countLeaves(tokens.rounded, isPrimitiveLeaf),
    motion: countLeaves(tokens.motion, isObjectLeaf),
    components: countLeaves(tokens.components, isObjectLeaf),
  };

  return { markdown, tokenCounts, primaryAccent, warnings };
}

export function isDesignMdCliAvailable(): boolean {
  return commandExists("designmd");
}

export function lintDesignMdFile(filePath: string): DesignMdLintResult {
  const res = runCli(["designmd", "lint", resolve(filePath), "--format", "json"]);
  if (res.missingBinary) {
    return {
      available: false,
      ok: false,
      errors: 0,
      warnings: 0,
      infos: 0,
      findings: [],
      hint: "Install the designmd CLI to lint DESIGN.md files.",
    };
  }
  try {
    const parsed = JSON.parse(res.stdout) as {
      findings?: Array<{ severity?: string; rule?: string; path?: string; message?: string }>;
      summary?: { errors?: number; warnings?: number; infos?: number };
    };
    const findings = (parsed.findings ?? []).map((f) => ({
      severity: String(f.severity ?? "info"),
      ...(f.rule !== undefined ? { rule: f.rule } : {}),
      ...(f.path !== undefined ? { path: f.path } : {}),
      message: String(f.message ?? ""),
    }));
    const errors = Number(parsed.summary?.errors ?? findings.filter((f) => f.severity === "error").length);
    const warnings = Number(parsed.summary?.warnings ?? findings.filter((f) => f.severity === "warning").length);
    const infos = Number(parsed.summary?.infos ?? findings.filter((f) => f.severity === "info").length);
    return {
      available: true,
      ok: errors === 0 && res.status === 0,
      errors,
      warnings,
      infos,
      findings,
    };
  } catch {
    return {
      available: true,
      ok: false,
      errors: 1,
      warnings: 0,
      infos: 0,
      findings: [
        {
          severity: "error",
          message: res.stderr.trim() || "Failed to parse designmd lint JSON output",
        },
      ],
      raw: res.stdout || res.stderr,
    };
  }
}

export function lintDesignMdContent(content: string): DesignMdLintResult {
  const tmpPath = join(tmpdir(), `designmd-${process.pid}-${randomBytes(4).toString("hex")}.md`);
  try {
    writeFileSync(tmpPath, content, "utf8");
    return lintDesignMdFile(tmpPath);
  } finally {
    rmSync(tmpPath, { force: true });
  }
}

export function exportDesignMdFile(
  filePath: string,
  format: DesignMdExportFormat,
  prefix?: string,
): { ok: true; content: string } | { ok: false; error: CliError } {
  const args = ["designmd", "export", resolve(filePath), "--format", format];
  if (prefix) {
    args.push("--prefix", prefix);
  }
  const res = runCli(args);
  if (res.missingBinary) {
    return {
      ok: false,
      error: {
        error: "designmd CLI is not installed",
        code: "external",
        hint: "Install designmd and ensure it is available on PATH.",
      },
    };
  }
  if (res.status !== 0) {
    return {
      ok: false,
      error: {
        error: res.stderr.trim() || `designmd export exited with status ${res.status}`,
        code: "external",
        hint: "Run designmd lint on the DESIGN.md file to inspect schema errors.",
      },
    };
  }
  return { ok: true, content: res.stdout };
}
