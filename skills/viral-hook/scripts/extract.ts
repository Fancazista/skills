import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import {
  commandExists,
  formatError,
  isHelpFlag,
  parseBoundedInt,
  readInputText,
  readRequiredFlagValue,
  writeAtomic,
  type CliError,
} from "./cli-io";
import {
  buildMediaClassifyPrompt,
  dedupeAndMergeStrings,
  dedupeMediaItems,
  extractMediaKindFromUrlOrMime,
  isHtmlCandidateUrl,
  matchesPathFilters,
  MEDIA_CATEGORIES,
  normalizeSameDomainUrl,
  parseSitemapUrls,
  preserveExistingClassifications,
  probeImageDimensions,
  slugifyFileName,
  type DesignMdSource,
  type EcosystemStatus,
  type ExtractedString,
  type MediaCategory,
  type MediaItem,
  type MediaKind,
  type MediaSource,
  type PageExtract,
  type RawColorVote,
  type RawComponentSample,
  type RawMotionSample,
  type RawTypeSample,
  type SiteReport,
  type StringRole,
} from "./crawl";
import {
  buildSingleDesignMd,
  exportDesignMdFile,
  hexContrastRatio,
  isDesignMdCliAvailable,
  lintDesignMdFile,
  normalizeHexColor,
  rankColorVotes,
  type DesignMdExportFormat,
  type DesignMdLintResult,
} from "./design-md";

export const EXTRACT_RUN_HELP_TEXT = `Crawl a site or ingest a browser snapshot to produce DESIGN.md, media manifest, strings, and brand audit.

Usage:
  viral-hook extract run [url] [options]
  bun skills/viral-hook/scripts/extract.ts run [url] [options]

Options:
  --url <url>                   Seed URL (or pass as a single positional [url]; required unless --from-snapshot or --stdin)
  --max-pages <n>               Max HTML pages to crawl, 1..200 (default: 12)
  --depth <n>                   Max BFS link depth, 0..10 (default: 3)
  --out <dir>                   Output directory (default: .)
  --project <dir>               Remotion project dir for resolving playwright-core / @remotion/renderer (default: cwd)
  --include <regex>             Only crawl paths matching regex
  --exclude <regex>             Skip paths matching regex
  --import-design-md <src>      Local path or URL of an existing DESIGN.md (repeatable)
  --from-snapshot <path>        Ingest a SiteReport-like JSON captured via chrome-devtools-mcp or antigravity-browser
  --stdin                       Ingest snapshot JSON from stdin
  --export <formats>            Comma-separated: css-vars,css-tailwind,json-tailwind,tailwind,dtcg
  --max-media-mb <n>            Max total downloaded media size in MB, 1..200 (default: 25)
  --use-stitch                  Record Stitch MCP opt-in steps in BRAND-AUDIT.md and site-report.json
  --stitch-project <id>         Optional Stitch project ID to record
  --force                       Fresh overwrite of public/brand/ and media/files/ without preserving classifications
  --dry-run                     Print crawl plan, limits, outputs, and ecosystem status without writing files
  --json                        Emit structured JSON output and errors
  -h, --help                    Show this help text

Examples:
  viral-hook extract run --url https://example.com --max-pages 8 --out ./site
  viral-hook extract run --dry-run --url https://example.com --max-pages 5 --json
  cat snapshot.json | viral-hook extract run --stdin --out ./site --export css-vars,dtcg --json`;

export const EXTRACT_STATUS_HELP_TEXT = `Summarize an extracted site directory (pages, strings, media classification breakdown, DESIGN.md lint).

Usage:
  viral-hook extract status [options]
  bun skills/viral-hook/scripts/extract.ts status [options]

Options:
  --dir <dir>   Extracted output directory (default: .)
  --json        Emit structured JSON output and errors
  -h, --help    Show this help text

Examples:
  viral-hook extract status --dir ./site
  viral-hook extract status --dir ./site --json`;

export const VALID_EXPORT_FORMATS: readonly DesignMdExportFormat[] = [
  "css-vars",
  "css-tailwind",
  "json-tailwind",
  "tailwind",
  "dtcg",
];

const EXPORT_FORMAT_SET = new Set<string>(VALID_EXPORT_FORMATS);

const SOCIAL_HOST_RE =
  /(?:youtube\.com|youtu\.be|twitter\.com|x\.com|github\.com|gitlab\.com|discord\.(?:gg|com)|linkedin\.com|instagram\.com|tiktok\.com|twitch\.tv|reddit\.com|facebook\.com|t\.me)$/i;

const STRING_ROLE_SET = new Set<string>([
  "h1",
  "h2",
  "h3",
  "h4",
  "nav",
  "button",
  "link",
  "label",
  "body",
  "code",
  "meta",
  "alt",
  "placeholder",
]);

const MEDIA_KIND_SET = new Set<string>(["svg", "image", "video", "audio", "font", "document", "other"]);
const MEDIA_SOURCE_SET = new Set<string>([
  "inline-svg",
  "img",
  "picture",
  "css-bg",
  "video",
  "video-poster",
  "audio",
  "link",
  "icon",
  "font",
]);
const MEDIA_CAT_SET = new Set<string>(MEDIA_CATEGORIES);
const MEDIA_EXT_RE = /\.(?:pdf|mp4|webm|mov|m4v|mp3|wav|ogg|m4a|svg|png|jpe?g|webp|avif|gif|woff2?|ttf|otf)(?:[?#]|$)/i;
const BRAND_ICONS = ["Sparkles", "Zap", "Heart", "Bell", "Star", "Send", "Layers", "Clock", "Shield"];
const DESIGN_MD_PROBES = ["/DESIGN.md", "/design.md", "/.well-known/design.md"];
const DESK_VIEWPORT = { width: 1440, height: 900 };
const PHONE_VIEWPORT = { width: 402, height: 900 };
const HOMEPAGE_SCROLL_SLICES = 4;

const STITCH_NOTES =
  "No local stitch CLI is installed. Follow stitch::manage-design-system and stitch::generate-design: summarize DESIGN.md and get explicit user approval before uploading; upload DESIGN.md first (upload_design_md if under ~5KB base64, or upload-to-stitch upload_to_stitch.py for larger files) to obtain selectedScreenInstance (id, sourceScreen); then call create_design_system_from_design_md, generate screens with generate_screen_from_text without repeating hex/font/token rules, and decode base64 image from download_file (never fetch downloadUrl directly) into public/brand/stitch-*.png.";

type ExtractCliOptions = {
  url?: string;
  maxPages: number;
  depth: number;
  outDir: string;
  projectDir: string;
  include?: string;
  exclude?: string;
  importDesignMd: string[];
  fromSnapshot?: string;
  useStdin: boolean;
  exportFormats: DesignMdExportFormat[];
  maxMediaMb: number;
  useStitch: boolean;
  stitchProjectId?: string;
  force: boolean;
  dryRun: boolean;
  json: boolean;
};

export type LogoCandidateMeta = {
  file: string;
  from: string;
  kind: "flat" | "detailed" | "badge";
  width: number;
  height: number;
  ratio: number;
};

export type LogoMeta = {
  from: string;
  kind: "flat" | "detailed" | "badge";
  light: boolean;
  ratio: number;
  mode?: "wordmark" | "mark";
  phoneLogo?: { x: number; y: number } | null;
  candidates?: LogoCandidateMeta[];
  fontFaces?: Array<{ family: string; file: string; weight: string }>;
};

export type FinalizeOptions = {
  outDir: string;
  force?: boolean;
  exportFormats?: DesignMdExportFormat[];
  extraDesignMdSources?: DesignMdSource[];
  logoMeta?: LogoMeta;
  stitchRequested?: boolean;
  stitchProjectId?: string;
  durationMs?: number;
  warnings?: string[];
};

export type FinalizeResult = {
  report: SiteReport;
  designMdPath: string;
  lint: DesignMdLintResult;
  exportedFiles: string[];
  exportErrors: Array<{ format: DesignMdExportFormat; error: CliError }>;
  outputs: {
    siteReport: string;
    strings: string;
    mediaManifest: string;
    mediaClassifyPrompt: string;
    designMd: string;
    brandAudit: string;
    brandJson: string | null;
    siteJson: string | null;
  };
  warnings: string[];
  mediaTotal: number;
  mediaUnclassified: number;
  stringsCount: number;
  durationMs: number;
};

type PlaywrightResponseLike = {
  ok(): boolean;
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
  body(): Promise<Buffer>;
  request(): { resourceType(): string };
  url(): string;
};

type PlaywrightPageLike = {
  on(event: "response", listener: (res: PlaywrightResponseLike) => void): void;
  goto(url: string, options: { waitUntil: "load"; timeout: number }): Promise<PlaywrightResponseLike | null>;
  url(): string;
  waitForTimeout(ms: number): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  screenshot(options: {
    path?: string;
    clip?: { x: number; y: number; width: number; height: number };
    omitBackground?: boolean;
  }): Promise<Buffer>;
  evaluate<R, A = undefined>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R>;
  request: { get(url: string, options?: { timeout?: number }): Promise<PlaywrightResponseLike> };
  close(): Promise<void>;
};

type PlaywrightContextLike = {
  newPage(): Promise<PlaywrightPageLike>;
  close(): Promise<void>;
};

type PlaywrightBrowserLike = {
  newContext(options?: Record<string, unknown>): Promise<PlaywrightContextLike>;
  close(): Promise<void>;
};

type PlaywrightModuleLike = {
  chromium: { launch(options: { executablePath: string }): Promise<PlaywrightBrowserLike> };
};

type RemotionRendererModuleLike = {
  ensureBrowser(): Promise<{ path?: string | null; type: string }>;
};

type RawPageEvalResult = {
  blockedReason: string | null;
  title: string;
  description: string;
  siteName: string;
  dark: boolean;
  surfaceBg: string;
  inkColor: string;
  rawCssVars: Record<string, string>;
  colorVotes: RawColorVote[];
  typeSamples: RawTypeSample[];
  spacings: string[];
  radii: string[];
  motionSamples: RawMotionSample[];
  components: RawComponentSample[];
  strings: Array<{ text: string; role: StringRole; context?: string }>;
  links: string[];
  designMdLinks: string[];
  inlineSvgs: Array<{ markup: string; width: number; height: number; context?: string }>;
  mediaRefs: Array<{ url: string; source: MediaSource; kindHint?: MediaKind; alt?: string; context?: string }>;
  inlineStyles: string;
  icons: Array<{ src: string; rel: string; size: number }>;
  logo: {
    word: string;
    x: number;
    y: number;
    width: number;
    height: number;
    src?: string;
    svg?: string;
    isWordmark?: boolean;
  } | null;
};

type DrawnLogo = {
  url: string;
  w: number;
  h: number;
  filled: number;
  light: number;
  spread: number;
  chromaticShare: number;
  hasTransparency: boolean;
  ascii: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function emitExtractError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function stripWww(hostname: string): string {
  return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
}

function safeDomainFromUrl(targetUrl: string): string {
  try {
    return stripWww(new URL(targetUrl).hostname);
  } catch {
    return "site";
  }
}

export function exportFilenameForFormat(format: DesignMdExportFormat): string {
  switch (format) {
    case "css-vars":
      return "tokens.css";
    case "css-tailwind":
      return "tokens.tailwind.css";
    case "json-tailwind":
    case "tailwind":
      return "tokens.tailwind.json";
    case "dtcg":
      return "tokens.dtcg.json";
    default: {
      const exhaustive: never = format;
      throw new Error(`Unsupported export format: ${String(exhaustive)}`);
    }
  }
}

export function parseExportFormats(
  raw: string,
): { ok: true; value: DesignMdExportFormat[] } | { ok: false; error: CliError } {
  const tokens = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) {
    return {
      ok: false,
      error: {
        error: "Export format list is empty",
        code: "usage",
        hint: `Pass --export with one or more of: ${VALID_EXPORT_FORMATS.join(", ")}`,
      },
    };
  }
  const unique: DesignMdExportFormat[] = [];
  for (const token of tokens) {
    if (!EXPORT_FORMAT_SET.has(token)) {
      return {
        ok: false,
        error: {
          error: `Unsupported export format "${token}"`,
          code: "usage",
          hint: `Allowed formats: ${VALID_EXPORT_FORMATS.join(", ")}`,
        },
      };
    }
    const fmt = token as DesignMdExportFormat;
    if (!unique.includes(fmt)) unique.push(fmt);
  }
  return { ok: true, value: unique };
}

export function looksLikeDesignMd(contentType: string, body: string): boolean {
  const lowerType = contentType.toLowerCase();
  if (lowerType.includes("text/html") || lowerType.includes("application/xhtml")) {
    return false;
  }
  const trimmed = body.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.length === 0) return false;
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith("---") || trimmed.startsWith("#")) return true;
  return /^(?:##\s+|version:|name:|colors:|typography:|spacing:|rounded:|motion:|components:)/m.test(trimmed);
}

function isRemoteUrl(value: string): boolean {
  return value.startsWith("http://") || value.startsWith("https://");
}

export async function loadDesignMdSource(origin: string): Promise<DesignMdSource> {
  if (isRemoteUrl(origin)) {
    const res = await fetch(origin, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching DESIGN.md from ${origin}`);
    }
    const contentType = res.headers.get("content-type") ?? "";
    const content = await res.text();
    if (!looksLikeDesignMd(contentType, content)) {
      throw new Error(`URL ${origin} did not return Markdown/YAML DESIGN.md content (${contentType || "unknown"})`);
    }
    return {
      origin,
      kind: "remote",
      bytes: Buffer.byteLength(content, "utf8"),
      content,
    };
  }
  const abs = resolve(origin);
  const content = readFileSync(abs, "utf8");
  if (content.trim().length === 0) {
    throw new Error(`DESIGN.md file "${abs}" is empty`);
  }
  return {
    origin: abs,
    kind: "local",
    bytes: Buffer.byteLength(content, "utf8"),
    content,
  };
}

function parseExtractRunArgs(argv: string[]): { ok: true; value: ExtractCliOptions } | { ok: false; error: CliError } {
  const hint = "Run: viral-hook extract run --url https://example.com --out ./site";
  const opts: ExtractCliOptions = {
    maxPages: 12,
    depth: 3,
    outDir: ".",
    projectDir: process.cwd(),
    importDesignMd: [],
    useStdin: false,
    exportFormats: [],
    maxMediaMb: 25,
    useStitch: false,
    force: false,
    dryRun: false,
    json: argv.includes("--json"),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--url": {
        if (opts.url !== undefined) {
          return {
            ok: false,
            error: {
              error: "Pass only one URL (either positional or --url)",
              code: "usage",
              hint,
            },
          };
        }
        const val = readRequiredFlagValue(argv, i, "--url", hint, opts.json);
        if (!val.ok) return val;
        opts.url = val.value;
        i += 1;
        break;
      }
      case "--max-pages": {
        const val = readRequiredFlagValue(argv, i, "--max-pages", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--max-pages", val.value, 1, 200, "--max-pages 12", opts.json);
        if (!parsed.ok) return parsed;
        opts.maxPages = parsed.value;
        i += 1;
        break;
      }
      case "--depth": {
        const val = readRequiredFlagValue(argv, i, "--depth", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--depth", val.value, 0, 10, "--depth 3", opts.json);
        if (!parsed.ok) return parsed;
        opts.depth = parsed.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, opts.json);
        if (!val.ok) return val;
        opts.outDir = val.value;
        i += 1;
        break;
      }
      case "--project": {
        const val = readRequiredFlagValue(argv, i, "--project", hint, opts.json);
        if (!val.ok) return val;
        opts.projectDir = val.value;
        i += 1;
        break;
      }
      case "--include": {
        const val = readRequiredFlagValue(argv, i, "--include", hint, opts.json);
        if (!val.ok) return val;
        opts.include = val.value;
        i += 1;
        break;
      }
      case "--exclude": {
        const val = readRequiredFlagValue(argv, i, "--exclude", hint, opts.json);
        if (!val.ok) return val;
        opts.exclude = val.value;
        i += 1;
        break;
      }
      case "--import-design-md": {
        const val = readRequiredFlagValue(argv, i, "--import-design-md", hint, opts.json);
        if (!val.ok) return val;
        opts.importDesignMd.push(val.value);
        i += 1;
        break;
      }
      case "--from-snapshot": {
        const val = readRequiredFlagValue(argv, i, "--from-snapshot", hint, opts.json);
        if (!val.ok) return val;
        opts.fromSnapshot = val.value;
        i += 1;
        break;
      }
      case "--stdin":
        opts.useStdin = true;
        break;
      case "--export": {
        const val = readRequiredFlagValue(argv, i, "--export", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseExportFormats(val.value);
        if (!parsed.ok) return parsed;
        for (const fmt of parsed.value) {
          if (!opts.exportFormats.includes(fmt)) opts.exportFormats.push(fmt);
        }
        i += 1;
        break;
      }
      case "--max-media-mb": {
        const val = readRequiredFlagValue(argv, i, "--max-media-mb", hint, opts.json);
        if (!val.ok) return val;
        const parsed = parseBoundedInt("--max-media-mb", val.value, 1, 200, "--max-media-mb 25", opts.json);
        if (!parsed.ok) return parsed;
        opts.maxMediaMb = parsed.value;
        i += 1;
        break;
      }
      case "--use-stitch":
        opts.useStitch = true;
        break;
      case "--stitch-project": {
        const val = readRequiredFlagValue(argv, i, "--stitch-project", hint, opts.json);
        if (!val.ok) return val;
        opts.stitchProjectId = val.value;
        i += 1;
        break;
      }
      case "--force":
        opts.force = true;
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--json":
        opts.json = true;
        break;
      default:
        if (!arg.startsWith("-") && opts.url === undefined) {
          opts.url = arg;
          break;
        }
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

function normalizeUrlOrThrow(raw: string): URL {
  const withScheme = raw.includes("://") ? raw : `https://${raw}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed;
}

function normalizeBrandKey(value: string): string {
  return value.toLowerCase().replaceAll(" ", "").replaceAll(".", "");
}

function compileOptionalRegex(pattern: string | undefined, flag: string): RegExp | undefined {
  if (!pattern) return undefined;
  try {
    return new RegExp(pattern);
  } catch (err) {
    throw new Error(`Invalid regex for ${flag}: ${errorMessage(err)}`, { cause: err });
  }
}

function probeEcosystem(stitchRequested: boolean, stitchProjectId?: string): EcosystemStatus {
  return {
    designmd: isDesignMdCliAvailable(),
    stitchRequested,
    ...(stitchProjectId ? { stitchProjectId } : {}),
    ...(stitchRequested ? { stitchNotes: STITCH_NOTES } : {}),
    geminiApi: commandExists("gemini-api"),
    raea: commandExists("raea"),
  };
}

function normalizeSnapshotPage(raw: unknown, idx: number, fallbackUrl: string): PageExtract {
  if (!isRecord(raw)) {
    throw new Error(`pages[${idx}] must be an object`);
  }
  const url = typeof raw.url === "string" && raw.url.trim().length > 0 ? raw.url.trim() : fallbackUrl;
  let path = typeof raw.path === "string" && raw.path.trim().length > 0 ? raw.path.trim() : "";
  if (!path) {
    try {
      const parsed = new URL(url);
      path = `${parsed.pathname}${parsed.search}` || "/";
    } catch {
      path = "/";
    }
  }
  const strings = Array.isArray(raw.strings)
    ? raw.strings
        .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.text === "string")
        .map((s) => ({
          text: String(s.text),
          role: (typeof s.role === "string" && STRING_ROLE_SET.has(s.role) ? s.role : "body") as StringRole,
          ...(typeof s.context === "string" ? { context: s.context } : {}),
        }))
    : [];

  return {
    url,
    path,
    status: typeof raw.status === "number" && Number.isFinite(raw.status) ? raw.status : 200,
    depth: typeof raw.depth === "number" && Number.isFinite(raw.depth) ? raw.depth : idx === 0 ? 0 : 1,
    title: typeof raw.title === "string" ? raw.title : "",
    description: typeof raw.description === "string" ? raw.description : "",
    siteName: typeof raw.siteName === "string" ? raw.siteName : "",
    dark: Boolean(raw.dark),
    screenshots: Array.isArray(raw.screenshots)
      ? raw.screenshots.filter((s): s is string => typeof s === "string")
      : [],
    links: Array.isArray(raw.links) ? raw.links.filter((s): s is string => typeof s === "string") : [],
    rawCssVars: isRecord(raw.rawCssVars)
      ? Object.fromEntries(
          Object.entries(raw.rawCssVars).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
        )
      : {},
    colorVotes: Array.isArray(raw.colorVotes)
      ? raw.colorVotes
          .filter((v): v is Record<string, unknown> => isRecord(v) && typeof v.hex === "string")
          .map((v) => ({
            hex: String(v.hex),
            score: typeof v.score === "number" && Number.isFinite(v.score) ? v.score : 1,
            ...(typeof v.roleHint === "string" ? { roleHint: v.roleHint } : {}),
          }))
      : [],
    surfaceBg: typeof raw.surfaceBg === "string" ? raw.surfaceBg : "",
    inkColor: typeof raw.inkColor === "string" ? raw.inkColor : "",
    typeSamples: Array.isArray(raw.typeSamples)
      ? raw.typeSamples
          .filter((t): t is Record<string, unknown> => isRecord(t) && typeof t.fontFamily === "string")
          .map((t) => ({
            role: typeof t.role === "string" ? t.role : "body-md",
            fontFamily: String(t.fontFamily),
            fontSize: typeof t.fontSize === "string" ? t.fontSize : "16px",
            fontWeight: typeof t.fontWeight === "number" && Number.isFinite(t.fontWeight) ? t.fontWeight : 400,
            lineHeight:
              typeof t.lineHeight === "string" || typeof t.lineHeight === "number" ? String(t.lineHeight) : "1.5",
            ...(typeof t.letterSpacing === "string" ? { letterSpacing: t.letterSpacing } : {}),
          }))
      : [],
    spacings: Array.isArray(raw.spacings) ? raw.spacings.filter((s): s is string => typeof s === "string") : [],
    radii: Array.isArray(raw.radii) ? raw.radii.filter((s): s is string => typeof s === "string") : [],
    motionSamples: Array.isArray(raw.motionSamples)
      ? raw.motionSamples
          .filter((m): m is Record<string, unknown> => isRecord(m))
          .map((m) => ({
            duration: typeof m.duration === "string" ? m.duration : "150ms",
            delay: typeof m.delay === "string" ? m.delay : "0ms",
            timingFunction: typeof m.timingFunction === "string" ? m.timingFunction : "ease-out",
            ...(typeof m.source === "string" ? { source: m.source } : {}),
          }))
      : [],
    components: Array.isArray(raw.components)
      ? raw.components
          .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.name === "string")
          .map((c) => ({
            name: String(c.name),
            ...(typeof c.backgroundColor === "string" ? { backgroundColor: c.backgroundColor } : {}),
            ...(typeof c.textColor === "string" ? { textColor: c.textColor } : {}),
            ...(typeof c.rounded === "string" ? { rounded: c.rounded } : {}),
            ...(typeof c.padding === "string" ? { padding: c.padding } : {}),
            ...(typeof c.height === "string" ? { height: c.height } : {}),
          }))
      : [],
    strings,
    mediaIds: Array.isArray(raw.mediaIds) ? raw.mediaIds.filter((s): s is string => typeof s === "string") : [],
    designMdUrls: Array.isArray(raw.designMdUrls)
      ? raw.designMdUrls.filter((s): s is string => typeof s === "string")
      : [],
    ...(typeof raw.error === "string" ? { error: raw.error } : {}),
  };
}

function normalizeSnapshotToSiteReport(raw: unknown, opts: ExtractCliOptions): SiteReport {
  if (!isRecord(raw)) {
    throw new Error("Snapshot input must be a JSON object");
  }
  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  if (rawPages.length === 0) {
    throw new Error("Snapshot JSON must include a non-empty pages array");
  }
  const firstPageUrl = isRecord(rawPages[0]) && typeof rawPages[0].url === "string" ? rawPages[0].url : undefined;
  const rawTargetUrl = (typeof raw.targetUrl === "string" && raw.targetUrl.trim()) || opts.url || firstPageUrl;
  if (!rawTargetUrl) {
    throw new Error("Snapshot JSON missing targetUrl (pass --url or set targetUrl in snapshot)");
  }
  const targetUrl = normalizeUrlOrThrow(rawTargetUrl).toString();
  const domain =
    typeof raw.domain === "string" && raw.domain.trim().length > 0
      ? stripWww(raw.domain.trim())
      : safeDomainFromUrl(targetUrl);

  const pages = rawPages.map((p, idx) => normalizeSnapshotPage(p, idx, targetUrl));
  const fallbackPath = pages[0]?.path || "/";

  const rawMedia = Array.isArray(raw.media) ? raw.media : [];
  const media: MediaItem[] = rawMedia.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new Error(`media[${idx}] must be an object`);
    }
    const id =
      typeof entry.id === "string" && entry.id.trim().length > 0
        ? entry.id.trim()
        : `med-${String(idx + 1).padStart(4, "0")}`;
    const localPath = typeof entry.localPath === "string" ? entry.localPath : "";
    const url = typeof entry.url === "string" ? entry.url : undefined;
    const sha256 =
      typeof entry.sha256 === "string" && entry.sha256.trim().length > 0
        ? entry.sha256.trim()
        : sha256Hex(`${localPath}|${url ?? ""}|${id}`);
    const mime = typeof entry.mime === "string" ? entry.mime : "application/octet-stream";
    const kind = (
      typeof entry.kind === "string" && MEDIA_KIND_SET.has(entry.kind)
        ? entry.kind
        : extractMediaKindFromUrlOrMime(url ?? localPath, mime)
    ) as MediaKind;
    const source = (
      typeof entry.source === "string" && MEDIA_SOURCE_SET.has(entry.source) ? entry.source : "img"
    ) as MediaSource;
    const classification = (
      typeof entry.classification === "string" && MEDIA_CAT_SET.has(entry.classification)
        ? entry.classification
        : "unclassified"
    ) as MediaCategory;
    const pagesArr =
      Array.isArray(entry.pages) && entry.pages.length > 0
        ? entry.pages.filter((p): p is string => typeof p === "string")
        : [fallbackPath];

    return {
      id,
      sha256,
      kind,
      source,
      ...(url ? { url } : {}),
      localPath,
      mime,
      bytes: typeof entry.bytes === "number" && Number.isFinite(entry.bytes) ? entry.bytes : 0,
      ...(typeof entry.width === "number" ? { width: entry.width } : {}),
      ...(typeof entry.height === "number" ? { height: entry.height } : {}),
      ...(typeof entry.ratio === "number" ? { ratio: entry.ratio } : {}),
      ...(typeof entry.alt === "string" ? { alt: entry.alt } : {}),
      ...(typeof entry.context === "string" ? { context: entry.context } : {}),
      pages: pagesArr,
      classification,
      ...(typeof entry.confidence === "number" ? { confidence: entry.confidence } : {}),
      ...(typeof entry.videoRole === "string" ? { videoRole: entry.videoRole } : {}),
      ...(typeof entry.notes === "string" ? { notes: entry.notes } : {}),
    };
  });

  const designMdSources: DesignMdSource[] = Array.isArray(raw.designMdSources)
    ? raw.designMdSources
        .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.content === "string")
        .map((s) => {
          const content = String(s.content);
          const kindRaw = s.kind;
          const kind: DesignMdSource["kind"] =
            kindRaw === "remote" || kindRaw === "local" || kindRaw === "stdin" || kindRaw === "synthesized"
              ? kindRaw
              : "remote";
          return {
            origin: typeof s.origin === "string" && s.origin.trim() ? s.origin.trim() : targetUrl,
            kind,
            bytes:
              typeof s.bytes === "number" && Number.isFinite(s.bytes) ? s.bytes : Buffer.byteLength(content, "utf8"),
            content,
          };
        })
    : [];

  const preStrings: ExtractedString[] = Array.isArray(raw.strings)
    ? raw.strings
        .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.text === "string")
        .map((s, idx) => ({
          id: typeof s.id === "string" && s.id.trim() ? s.id.trim() : `str-${String(idx + 1).padStart(4, "0")}`,
          text: String(s.text),
          role: (typeof s.role === "string" && STRING_ROLE_SET.has(s.role) ? s.role : "body") as StringRole,
          count: typeof s.count === "number" && Number.isFinite(s.count) ? s.count : 1,
          pages:
            Array.isArray(s.pages) && s.pages.length > 0
              ? s.pages.filter((p): p is string => typeof p === "string")
              : [fallbackPath],
          ...(typeof s.sampleContext === "string" ? { sampleContext: s.sampleContext } : {}),
        }))
    : [];

  const skippedUrls = Array.isArray(raw.skippedUrls)
    ? raw.skippedUrls
        .filter(
          (s): s is Record<string, unknown> => isRecord(s) && typeof s.url === "string" && typeof s.reason === "string",
        )
        .map((s) => ({ url: String(s.url), reason: String(s.reason) }))
    : [];

  const mergedStrings = dedupeAndMergeStrings(pages);
  const strings = mergedStrings.length > 0 ? mergedStrings : preStrings;

  return {
    version: 1,
    targetUrl,
    domain,
    crawledAt: typeof raw.crawledAt === "string" ? raw.crawledAt : new Date().toISOString(),
    maxPages: typeof raw.maxPages === "number" && Number.isFinite(raw.maxPages) ? raw.maxPages : opts.maxPages,
    maxDepth: typeof raw.maxDepth === "number" && Number.isFinite(raw.maxDepth) ? raw.maxDepth : opts.depth,
    pagesVisited:
      typeof raw.pagesVisited === "number" && Number.isFinite(raw.pagesVisited) ? raw.pagesVisited : pages.length,
    pagesSkipped:
      typeof raw.pagesSkipped === "number" && Number.isFinite(raw.pagesSkipped) ? raw.pagesSkipped : skippedUrls.length,
    pages,
    skippedUrls,
    strings,
    media,
    designMdSources,
    ecosystem: probeEcosystem(
      Boolean(opts.useStitch || (isRecord(raw.ecosystem) && raw.ecosystem.stitchRequested)),
      opts.stitchProjectId ??
        (isRecord(raw.ecosystem) && typeof raw.ecosystem.stitchProjectId === "string"
          ? raw.ecosystem.stitchProjectId
          : undefined),
    ),
  };
}

function readExistingManifestItems(manifestPath: string): { items: MediaItem[]; warning?: string } {
  if (!existsSync(manifestPath)) return { items: [] };
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    if (Array.isArray(parsed)) return { items: parsed as MediaItem[] };
    if (isRecord(parsed) && Array.isArray(parsed.items)) return { items: parsed.items as MediaItem[] };
    return { items: [], warning: `Ignored unrecognized existing manifest shape at ${manifestPath}` };
  } catch (err) {
    return { items: [], warning: `Could not read prior manifest at ${manifestPath}: ${errorMessage(err)}` };
  }
}

function buildBrandJsonPayload(
  report: SiteReport,
  primaryAccent: string,
  logoMeta?: LogoMeta,
): Record<string, unknown> {
  const first = report.pages[0];
  const domain = report.domain;
  const guess = domain.split(".").at(-2) ?? domain;
  const parts = [" | ", " - ", " – ", " — ", ": ", " · "]
    .reduce((list, sep) => list.flatMap((part) => part.split(sep)), [first?.siteName ?? "", first?.title ?? ""])
    .map((p) => p.trim())
    .filter(Boolean);
  const name =
    parts.find(
      (part) =>
        normalizeBrandKey(part) === normalizeBrandKey(guess) || normalizeBrandKey(part) === normalizeBrandKey(domain),
    ) ??
    parts.find((part) => part.length <= 16 && normalizeBrandKey(guess).includes(normalizeBrandKey(part))) ??
    (guess.length > 0 ? `${guess[0].toUpperCase()}${guess.slice(1)}` : "Brand");

  const NOISE_COPY_PAGE_RE = /\/(?:privacy|terms|legal|cookies?|auth|login|signin|signup|contact|settings)(?:\/|$)/i;
  const isProductCopy = (pages: string[]) => pages.some((p) => !NOISE_COPY_PAGE_RE.test(p));
  const preferredPoolSources = report.strings
    .filter((s) => ["nav", "h3", "h2", "button"].includes(s.role) && isProductCopy(s.pages))
    .toSorted((a, b) => Number(b.pages.includes("/")) - Number(a.pages.includes("/")));
  const poolSources = preferredPoolSources.length >= 6 ? preferredPoolSources : report.strings;
  const shortPool = Array.from(
    new Map(
      poolSources
        .filter((s) => ["nav", "h3", "h2", "button", "link"].includes(s.role))
        .map((s) => s.text.trim())
        .filter(
          (t) =>
            t.length > 0 &&
            t.length <= 18 &&
            !/^(?:account|data|acceptable use|cookies?|privacy|terms|sign in|sign up|log in)$/i.test(t) &&
            !/^star\s+\d+(?:\.\d+)?[km]?$/i.test(t) &&
            !/^\d+(?:\.\d+)?[km]?\s+stars?$/i.test(t) &&
            !/^\d+$/.test(t) &&
            normalizeBrandKey(t) !== normalizeBrandKey(name) &&
            normalizeBrandKey(t) !== normalizeBrandKey(domain),
        )
        .map((t) => [normalizeBrandKey(t), `${t[0].toUpperCase()}${t.slice(1)}`]),
    ).values(),
  );
  const pickWord = (idx: number) => shortPool[idx % Math.max(1, shortPool.length)] ?? name;

  const pageCountByText = new Map<string, number>();
  for (const s of report.strings) {
    const key = s.text.trim().toLowerCase();
    pageCountByText.set(key, Math.max(pageCountByText.get(key) ?? 0, s.pages.length));
  }
  const homeH1s = (first?.strings ?? [])
    .filter((s) => s.role === "h1")
    .map((s) => s.text.trim())
    .filter(Boolean);
  const isUniqueHeadline = (t: string) => (pageCountByText.get(t.toLowerCase()) ?? 1) < 5;
  const h1 =
    homeH1s.find((t) => t.length >= 8 && t.length <= 80 && isUniqueHeadline(t)) ??
    homeH1s.find((t) => isUniqueHeadline(t)) ??
    homeH1s.find((t) => t.length >= 8 && t.length <= 80) ??
    homeH1s[0] ??
    report.strings.find((s) => s.role === "h1" && s.text.length >= 8 && s.text.length <= 80 && s.pages.length < 5)
      ?.text ??
    report.strings.find((s) => s.role === "h1" && s.text.length <= 80)?.text;
  const h2 = report.strings.find((s) => s.role === "h2" && s.text.length <= 80)?.text;
  const headline = h1 ?? h2 ?? (first?.description.slice(0, 80) || name);
  const command = report.strings.find((s) => s.role === "code" && s.text.length <= 90)?.text ?? `$ open ${domain}`;
  const prompt = report.strings.find((s) => s.role === "button")?.text ?? `Try ${name}`;

  const displaySample = first?.typeSamples.find((t) => /h1|display|headline/i.test(t.role)) ?? first?.typeSamples[0];
  const bodySample = first?.typeSamples.find((t) => /body|p/i.test(t.role)) ?? displaySample;
  const displayFamily =
    displaySample?.fontFamily
      .split(",")[0]
      ?.trim()
      .replace(/^["']|["']$/g, "") || "Inter";
  const bodyFamily =
    bodySample?.fontFamily
      .split(",")[0]
      ?.trim()
      .replace(/^["']|["']$/g, "") || displayFamily;
  const displayWeight = displaySample?.fontWeight ?? 600;

  const shots = Array.from(new Set(report.pages.flatMap((p) => p.screenshots))).filter((s) => s !== "phone.png");
  const normalizedAccent = normalizeHexColor(primaryAccent) ?? "#111111";
  const letters = Array.from(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const keys = [letters[0] ?? "a", letters[1] ?? letters[0] ?? "b"];

  return {
    name,
    domain,
    accent: normalizedAccent.toLowerCase(),
    palette: null,
    dark: Boolean(first?.dark),
    logo: {
      from: logoMeta?.from ?? "snapshot",
      kind: logoMeta?.kind ?? "flat",
      light: logoMeta?.light ?? !first?.dark,
      ratio: logoMeta?.ratio ?? 1,
      ...(logoMeta?.mode ? { mode: logoMeta.mode } : {}),
    },
    phoneLogo: logoMeta?.phoneLogo ?? null,
    fonts: {
      display: displayFamily,
      body: bodyFamily,
      weight: displayWeight,
      faces: logoMeta?.fontFaces ?? [],
    },
    headline,
    shout: `Meet ${name}.`,
    footer: domain,
    intro: [pickWord(0), pickWord(1), pickWord(2)],
    prompt,
    chips: [pickWord(3), pickWord(4), pickWord(5)],
    keys,
    words: [pickWord(0), pickWord(1), pickWord(2), pickWord(3)],
    topics: Array.from({ length: 8 }, (_, i) => pickWord(i)),
    ends: name,
    command,
    rows: Array.from({ length: 4 }, (_, i) => ({
      title: pickWord(i),
      text: domain,
      icon: BRAND_ICONS[i],
    })),
    icons: [...BRAND_ICONS],
    shots,
    screen: shots[1] ?? shots[0] ?? "",
    closeup: shots[1] ?? shots[0] ?? "",
    sound: null,
  };
}

function buildBrandAuditMarkdown(params: {
  report: SiteReport;
  primaryAccent: string;
  lint: DesignMdLintResult;
  exportedFiles: string[];
  logoMeta?: LogoMeta;
  warnings: string[];
}): string {
  const { report, primaryAccent, lint, exportedFiles, logoMeta, warnings } = params;
  const first = report.pages[0];
  const surfaceHex = normalizeHexColor(first?.surfaceBg ?? "") ?? (first?.dark ? "#0F172A" : "#FFFFFF");
  const inkHex = normalizeHexColor(first?.inkColor ?? "") ?? (first?.dark ? "#F8FAFC" : "#111111");
  const rankedAccents = rankColorVotes(report).slice(0, 6);

  const unclassified = report.media.filter((m) => m.classification === "unclassified").length;
  const classified = report.media.length - unclassified;
  const byKind = new Map<string, number>();
  for (const item of report.media) {
    byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1);
  }
  const screenshots = Array.from(new Set(report.pages.flatMap((p) => p.screenshots)));
  const candidates = logoMeta?.candidates ?? [];
  const lintSummary = lint.available
    ? `${lint.ok ? "PASS" : "FAIL"} (${lint.errors} error(s), ${lint.warnings} warning(s), ${lint.infos} info)`
    : `UNAVAILABLE (${lint.hint ?? "designmd CLI not installed"})`;

  const lines: string[] = [
    `# Brand Audit for ${report.domain}`,
    "",
    "## Crawl Summary",
    "",
    `- Target URL: \`${report.targetUrl}\``,
    `- Pages visited: **${report.pagesVisited}** (max ${report.maxPages}, max depth ${report.maxDepth})`,
    `- Pages skipped: **${report.pagesSkipped}**`,
    `- Extracted strings: **${report.strings.length}**`,
    `- Media assets: **${report.media.length}** (${classified} classified, ${unclassified} unclassified)`,
    `- Screenshots: **${screenshots.length}**${screenshots.length > 0 ? ` (${screenshots.join(", ")})` : ""}`,
    `- DESIGN.md lint: **${lintSummary}**`,
    ...(exportedFiles.length > 0 ? [`- Exported token files: ${exportedFiles.map((f) => `\`${f}\``).join(", ")}`] : []),
    "",
    "## Logo Candidates",
    "",
  ];

  if (candidates.length > 0) {
    lines.push(
      `Chosen default: **${logoMeta?.from ?? candidates[0].from}** (\`${logoMeta?.kind ?? candidates[0].kind}\`).`,
      "",
      "| File | Source | Kind | Size | Ratio |",
      "| --- | --- | --- | --- | --- |",
      ...candidates.map(
        (c) => `| \`${c.file}\` | ${c.from} | \`${c.kind}\` | ${c.width}x${c.height} | ${c.ratio.toFixed(2)} |`,
      ),
    );
  } else {
    lines.push("No rasterized logo candidates recorded (snapshot mode or no logo detected).");
  }

  lines.push(
    "",
    "## WCAG Contrast",
    "",
    "| Pair | Background | Foreground | Contrast | WCAG |",
    "| --- | --- | --- | ---: | --- |",
    `| primary / #FFFFFF | \`${primaryAccent}\` | \`#FFFFFF\` | ${hexContrastRatio(primaryAccent, "#FFFFFF").toFixed(2)}:1 | ${hexContrastRatio(primaryAccent, "#FFFFFF") >= 4.5 ? "AA" : "Check"} |`,
    `| primary / #000000 | \`${primaryAccent}\` | \`#000000\` | ${hexContrastRatio(primaryAccent, "#000000").toFixed(2)}:1 | ${hexContrastRatio(primaryAccent, "#000000") >= 4.5 ? "AA" : "Check"} |`,
    `| surface / ink | \`${surfaceHex}\` | \`${inkHex}\` | ${hexContrastRatio(surfaceHex, inkHex).toFixed(2)}:1 | ${hexContrastRatio(surfaceHex, inkHex) >= 4.5 ? "AA" : "Check"} |`,
    ...rankedAccents.map(
      ({ hex, score }) =>
        `| accent (score ${Math.round(score)}) vs #FFFFFF | \`${hex}\` | \`#FFFFFF\` | ${hexContrastRatio(hex, "#FFFFFF").toFixed(2)}:1 | ${hexContrastRatio(hex, "#FFFFFF") >= 4.5 ? "AA" : "Check"} |`,
    ),
    "",
    "## Fonts",
    "",
    `- Display sample: \`${first?.typeSamples[0]?.fontFamily ?? "system-ui"}\``,
    `- Downloaded font faces: **${logoMeta?.fontFaces?.length ?? 0}**`,
    "",
    "## Media Breakdown",
    "",
    ...(byKind.size > 0
      ? Array.from(byKind.entries()).map(([k, count]) => `- \`${k}\`: ${count}`)
      : ["- No media assets recorded."]),
    "",
    "## Ecosystem Status",
    "",
    `- \`designmd\`: ${report.ecosystem.designmd ? "available" : "missing"}`,
    `- \`raea\`: ${report.ecosystem.raea ? "available" : "missing"}`,
    `- \`gemini-api\`: ${report.ecosystem.geminiApi ? "available" : "missing"}`,
    `- Stitch requested: ${report.ecosystem.stitchRequested ? "yes" : "no"}${report.ecosystem.stitchProjectId ? ` (project \`${report.ecosystem.stitchProjectId}\`)` : ""}`,
  );

  if (report.ecosystem.stitchRequested) {
    lines.push(
      "",
      "### Stitch MCP Steps",
      "",
      "No local `stitch` CLI is installed. Use the Stitch MCP server directly:",
      "1. Call `create_design_system_from_design_md` with `DESIGN.md`.",
      `2. ${report.ecosystem.stitchProjectId ? `Inspect project \`${report.ecosystem.stitchProjectId}\` with \`get_project\`.` : "Create or pick a project with `create_project` / `list_projects`."}`,
      "3. Call `generate_screen_from_text` to synthesize upgraded UI screens before rendering.",
    );
  }

  if (warnings.length > 0) {
    lines.push("", "## Warnings", "", ...warnings.map((w) => `- ${w}`));
  }

  return `${lines.join("\n")}\n`;
}

export function finalizeExtraction(report: SiteReport, opts: FinalizeOptions): FinalizeResult {
  const started = Date.now();
  const outAbs = resolve(opts.outDir);
  mkdirSync(outAbs, { recursive: true });
  const warnings: string[] = [...(opts.warnings ?? [])];

  const mergedFromPages = dedupeAndMergeStrings(report.pages);
  const strings = mergedFromPages.length > 0 ? mergedFromPages : report.strings;

  const manifestPath = join(outAbs, "media", "manifest.json");
  let dedupedMedia = dedupeMediaItems(report.media);
  if (!opts.force) {
    const prior = readExistingManifestItems(manifestPath);
    if (prior.warning) warnings.push(prior.warning);
    if (prior.items.length > 0) {
      dedupedMedia = preserveExistingClassifications(dedupedMedia, prior.items);
    }
  }

  const seenOrigins = new Set<string>();
  const combinedDesignSources: DesignMdSource[] = [];
  for (const src of [...report.designMdSources, ...(opts.extraDesignMdSources ?? [])]) {
    if (seenOrigins.has(src.origin)) continue;
    seenOrigins.add(src.origin);
    combinedDesignSources.push(src);
  }

  const stitchRequested = Boolean(opts.stitchRequested || report.ecosystem.stitchRequested);
  const stitchProjectId = opts.stitchProjectId ?? report.ecosystem.stitchProjectId;
  const ecosystem = probeEcosystem(stitchRequested, stitchProjectId);

  const normalizedReport: SiteReport = {
    ...report,
    strings,
    media: dedupedMedia,
    designMdSources: combinedDesignSources,
    ecosystem,
  };

  const built = buildSingleDesignMd(normalizedReport);
  warnings.push(...built.warnings);

  const designMdPath = join(outAbs, "DESIGN.md");
  writeAtomic(designMdPath, built.markdown);

  const lint = lintDesignMdFile(designMdPath);
  const exportedFiles: string[] = [];
  const exportErrors: Array<{ format: DesignMdExportFormat; error: CliError }> = [];
  for (const fmt of opts.exportFormats ?? []) {
    const exp = exportDesignMdFile(designMdPath, fmt);
    if (!exp.ok) {
      exportErrors.push({ format: fmt, error: exp.error });
      warnings.push(`Export ${fmt} failed: ${exp.error.error}`);
      continue;
    }
    const target = join(outAbs, exportFilenameForFormat(fmt));
    writeAtomic(target, exp.content);
    exportedFiles.push(target);
  }

  const stringsPath = join(outAbs, "strings.json");
  writeAtomic(
    stringsPath,
    `${JSON.stringify({ version: 1, domain: normalizedReport.domain, targetUrl: normalizedReport.targetUrl, count: strings.length, strings }, null, 2)}\n`,
  );

  const mediaUnclassified = dedupedMedia.filter((m) => m.classification === "unclassified").length;
  writeAtomic(
    manifestPath,
    `${JSON.stringify(
      {
        version: 1,
        domain: normalizedReport.domain,
        targetUrl: normalizedReport.targetUrl,
        total: dedupedMedia.length,
        unclassified: mediaUnclassified,
        items: dedupedMedia,
      },
      null,
      2,
    )}\n`,
  );

  const classifyPromptPath = join(outAbs, "media", "CLASSIFY.md");
  writeAtomic(classifyPromptPath, `${buildMediaClassifyPrompt(normalizedReport, manifestPath)}\n`);

  const siteReportPath = join(outAbs, "site-report.json");
  writeAtomic(siteReportPath, `${JSON.stringify(normalizedReport, null, 2)}\n`);

  const brandJsonPath = join(outAbs, "src", "brand.json");
  const siteJsonPath = join(outAbs, "public", "brand", "site.json");
  const brandPayload = buildBrandJsonPayload(normalizedReport, built.primaryAccent, opts.logoMeta);
  writeAtomic(brandJsonPath, `${JSON.stringify(brandPayload, null, 2)}\n`);

  const first = normalizedReport.pages[0];
  const rankedAccents = rankColorVotes(normalizedReport)
    .slice(0, 6)
    .map((v) => ({ hex: v.hex.toLowerCase(), score: Math.round(v.score) }));

  writeAtomic(
    siteJsonPath,
    `${JSON.stringify(
      {
        siteName: first?.siteName ?? "",
        title: first?.title ?? "",
        description: first?.description ?? "",
        accents: rankedAccents.map((a) => a.hex),
        rankedAccents,
        colours: first?.rawCssVars ?? {},
      },
      null,
      2,
    )}\n`,
  );

  const brandAuditPath = join(outAbs, "BRAND-AUDIT.md");
  writeAtomic(
    brandAuditPath,
    buildBrandAuditMarkdown({
      report: normalizedReport,
      primaryAccent: built.primaryAccent,
      lint,
      exportedFiles,
      logoMeta: opts.logoMeta,
      warnings,
    }),
  );

  return {
    report: normalizedReport,
    designMdPath,
    lint,
    exportedFiles,
    exportErrors,
    outputs: {
      siteReport: siteReportPath,
      strings: stringsPath,
      mediaManifest: manifestPath,
      mediaClassifyPrompt: classifyPromptPath,
      designMd: designMdPath,
      brandAudit: brandAuditPath,
      brandJson: brandJsonPath,
      siteJson: siteJsonPath,
    },
    warnings,
    mediaTotal: dedupedMedia.length,
    mediaUnclassified,
    stringsCount: strings.length,
    durationMs: opts.durationMs ?? Date.now() - started,
  };
}

// oxlint-disable unicorn/consistent-function-scoping -- serialized into Playwright page.evaluate()
async function evaluateDomPage(socialPatternSource: string): Promise<RawPageEvalResult> {
  const socialRe = new RegExp(socialPatternSource, "i");
  const cleanText = (s: string | null | undefined) => (s ?? "").split(/\s+/).join(" ").trim();
  const rectOf = (el: Element) => el.getBoundingClientRect();
  const isVisible = (el: Element) => {
    const r = rectOf(el);
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.opacity !== "0";
  };
  const isSocialLink = (el: Element) => {
    const a = el.closest("a[href]");
    if (!a) return false;
    try {
      const host = new URL((a as HTMLAnchorElement).href, location.href).hostname.replace(/^www\./, "");
      return socialRe.test(host);
    } catch {
      return false;
    }
  };

  const pageTitleLower = (document.title ?? "").toLowerCase();
  const bodySnippet = cleanText(document.body?.innerText ?? "")
    .slice(0, 600)
    .toLowerCase();
  const hasCaptchaWidget = Boolean(
    document.querySelector(
      ".g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*='recaptcha'], iframe[src*='hcaptcha']",
    ),
  );
  let blockedReason: string | null = null;
  if (
    /just a moment\.\.\.|attention required/.test(pageTitleLower) ||
    /verify you are human|checking your browser before accessing/.test(bodySnippet)
  ) {
    blockedReason = "Anti-bot challenge detected; capture manually or pass --from-snapshot.";
  } else if (hasCaptchaWidget && bodySnippet.length < 300) {
    blockedReason = "CAPTCHA gate detected; complete in a visible browser or pass --from-snapshot.";
  }

  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const toRgba = (css: string): [number, number, number, number] => {
    if (!pen) return [0, 0, 0, 0];
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "#0000";
    pen.fillStyle = css;
    pen.fillRect(0, 0, 1, 1);
    const d = pen.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  };
  const toHex = (r: number, g: number, b: number) =>
    `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;

  const CONTROL_SELECTOR =
    'button, [role="button"], [role="switch"], [aria-label*="theme" i], [aria-label*="toggle" i], [aria-label*="dark" i], [aria-label*="light" i], [aria-label*="menu" i], [data-slot="toggle"]';
  const isUiControl = (el: Element) => Boolean(el.closest(CONTROL_SELECTOR));
  const pickMark = (container: Element) => {
    const candidates = [...container.querySelectorAll("svg, img, canvas")].filter(
      (el) => isVisible(el) && !isSocialLink(el) && !isUiControl(el),
    );
    return candidates.find((el) => rectOf(el).width / rectOf(el).height <= 1.7) ?? candidates[0] ?? null;
  };

  const topHomeLinks = [...document.querySelectorAll("a[href]")].filter((a) => {
    try {
      const u = new URL((a as HTMLAnchorElement).href);
      return (
        u.origin === location.origin &&
        u.pathname.split("/").filter(Boolean).length <= 1 &&
        rectOf(a).top < 140 &&
        isVisible(a) &&
        !isSocialLink(a)
      );
    } catch {
      return false;
    }
  });
  const hostBase = location.hostname
    .replace(/^www\./, "")
    .split(".")
    .slice(0, -1)
    .join("")
    .toLowerCase();
  const isExplicitLogoLink = (el: Element) =>
    el.hasAttribute("data-nav-logo") ||
    el.hasAttribute("data-logo") ||
    /\blogo\b|\bbrand\b/i.test(
      `${el.getAttribute("class") ?? ""} ${el.getAttribute("id") ?? ""} ${el.getAttribute("aria-label") ?? ""}`,
    ) ||
    /\bhome\b/i.test(el.getAttribute("aria-label") ?? "");
  const matchesHostBrand = (el: Element) => {
    const txt = cleanText((el as HTMLElement).innerText)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    return hostBase.length >= 2 && txt.length >= 2 && (hostBase.includes(txt) || txt.includes(hostBase));
  };
  const topMarkLink =
    topHomeLinks
      .filter((a) => pickMark(a) !== null)
      .toSorted((a, b) => {
        const aExp = isExplicitLogoLink(a) ? 0 : 1;
        const bExp = isExplicitLogoLink(b) ? 0 : 1;
        if (aExp !== bExp) return aExp - bExp;
        return rectOf(a).left - rectOf(b).left;
      })[0] ?? null;
  const textHomeLink =
    topHomeLinks
      .filter((a) => {
        try {
          const u = new URL((a as HTMLAnchorElement).href);
          const text = cleanText((a as HTMLElement).innerText);
          return !u.hash && !u.search && text.length > 0 && text.length <= 28 && !pickMark(a);
        } catch {
          return false;
        }
      })
      .toSorted((a, b) => {
        const aExp = isExplicitLogoLink(a) ? 0 : 1;
        const bExp = isExplicitLogoLink(b) ? 0 : 1;
        if (aExp !== bExp) return aExp - bExp;
        const aMatch = matchesHostBrand(a) ? 0 : 1;
        const bMatch = matchesHostBrand(b) ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        const aRoot = new URL((a as HTMLAnchorElement).href).pathname === "/" ? 0 : 1;
        const bRoot = new URL((b as HTMLAnchorElement).href).pathname === "/" ? 0 : 1;
        if (aRoot !== bRoot) return aRoot - bRoot;
        const aInNav = a.closest("nav") ? 1 : 0;
        const bInNav = b.closest("nav") ? 1 : 0;
        if (aInNav !== bInNav) return aInNav - bInNav;
        return rectOf(a).left - rectOf(b).left;
      })[0] ?? null;
  const strongWordmark =
    textHomeLink && (isExplicitLogoLink(textHomeLink) || matchesHostBrand(textHomeLink)) ? textHomeLink : null;
  const holder =
    strongWordmark ??
    topMarkLink ??
    textHomeLink ??
    [...document.querySelectorAll("header, nav")].find((el) => isVisible(el) && pickMark(el)) ??
    null;
  const mark = holder ? pickMark(holder) : null;

  const files = new Map<string, Promise<Document | null>>();
  const loadSvgDoc = (url: URL): Promise<Document | null> | null => {
    const key = url.pathname + url.search;
    if (url.origin !== location.origin) return null;
    if (!files.has(key)) {
      files.set(
        key,
        fetch(url, { signal: AbortSignal.timeout(10_000) })
          .then((res) => (res.ok ? res.text() : null))
          .then((text) => (text ? new DOMParser().parseFromString(text, "image/svg+xml") : null))
          .catch(() => null),
      );
    }
    return files.get(key) ?? null;
  };

  const NS = "http://www.w3.org/2000/svg";
  let copies = 0;
  const unfoldUse = async (
    useEl: Element,
    homeDoc: Document = document,
    baseUri: string = document.baseURI,
    depth = 0,
  ): Promise<Element | null> => {
    const href = useEl.getAttribute("href") ?? useEl.getAttribute("xlink:href") ?? "";
    const url = new URL(href, baseUri);
    const fromDoc = href.startsWith("#") ? homeDoc : await loadSvgDoc(url);
    const target = fromDoc?.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (!target || depth > 4) return null;
    const group = document.createElementNS(NS, "g");
    const defs = group.appendChild(document.createElementNS(NS, "defs"));
    const x = useEl.getAttribute("x") ?? "0";
    const y = useEl.getAttribute("y") ?? "0";
    if (target.localName === "symbol" || target.localName === "svg") {
      const inner = group.appendChild(document.createElementNS(NS, "svg"));
      for (const attr of target.attributes) {
        if (attr.name !== "id" && attr.name !== "xmlns" && !attr.name.includes(":")) {
          inner.setAttribute(attr.name, attr.value);
        }
      }
      inner.setAttribute("x", x);
      inner.setAttribute("y", y);
      inner.setAttribute("width", useEl.getAttribute("width") ?? "100%");
      inner.setAttribute("height", useEl.getAttribute("height") ?? "100%");
      inner.append(...target.cloneNode(true).childNodes);
    } else {
      const inner = group.appendChild(document.createElementNS(NS, "g"));
      inner.setAttribute("transform", `translate(${x} ${y})`);
      inner.append(target.cloneNode(true));
    }
    const refRe = /url\((?:&quot;|["'])?#([^)"'&]+)|href="#([^"]+)"/g;
    const seenIds = new Set([target.id, ...[...target.querySelectorAll("[id]")].map((el) => el.id)]);
    for (let prevSize = -1; prevSize !== seenIds.size;) {
      prevSize = seenIds.size;
      for (const match of group.outerHTML.matchAll(refRe)) {
        const refId = match[1] ?? match[2];
        const def = seenIds.has(refId) ? null : (fromDoc?.getElementById(refId) ?? null);
        seenIds.add(refId);
        if (def) defs.append(def.cloneNode(true));
      }
    }
    for (const nested of group.querySelectorAll("use")) {
      const nestedHref = nested.getAttribute("href") ?? nested.getAttribute("xlink:href") ?? "#";
      if (nestedHref.startsWith("#")) continue;
      const expanded = await unfoldUse(nested, fromDoc ?? document, url.href, depth + 1);
      if (!expanded) continue;
      for (const attr of nested.attributes) {
        if (!["id", "href", "x", "y", "width", "height"].includes(attr.name) && !attr.name.includes(":")) {
          expanded.setAttribute(attr.name, attr.value);
        }
      }
      nested.replaceWith(expanded);
    }
    const prefix = `copy${++copies}-`;
    const localIds = new Set([...group.querySelectorAll("[id]")].map((el) => el.id));
    for (const el of group.querySelectorAll("*")) {
      for (const attr of el.attributes) {
        if (attr.name === "id") attr.value = prefix + attr.value;
        else if (attr.name === "href" || attr.name === "xlink:href") {
          if (attr.value.startsWith("#") && localIds.has(attr.value.slice(1))) {
            attr.value = `#${prefix}${attr.value.slice(1)}`;
          }
        } else if (attr.value.includes("url(")) {
          attr.value = attr.value.replace(/url\((["']?)#([^)"']+)\1\)/g, (all, _, id) =>
            localIds.has(id) ? `url(#${prefix}${id})` : all,
          );
        }
      }
    }
    return group;
  };

  const serializeSvg = async (svgEl: Element): Promise<string> => {
    const r = rectOf(svgEl);
    const copy = svgEl.cloneNode(true) as Element;
    const fromNodes = [svgEl, ...svgEl.querySelectorAll("*")];
    const toNodes = [copy, ...copy.querySelectorAll("*")];
    for (let i = 0; i < fromNodes.length; i++) {
      const computed = getComputedStyle(fromNodes[i]);
      const targetStyle = (toNodes[i] as HTMLElement).style;
      for (const prop of ["fill", "stroke", "stroke-width", "opacity", "color"]) {
        targetStyle.setProperty(prop, computed.getPropertyValue(prop));
      }
    }
    for (let i = 0; i < fromNodes.length; i++) {
      if (fromNodes[i].localName !== "use") continue;
      const expanded = await unfoldUse(fromNodes[i]);
      if (!expanded) continue;
      for (const attr of ["style", "transform"]) {
        const val = toNodes[i].getAttribute(attr);
        if (val) expanded.setAttribute(attr, val);
      }
      toNodes[i].replaceWith(expanded);
    }
    copy.removeAttribute("class");
    copy.setAttribute("xmlns", NS);
    if (!copy.getAttribute("viewBox") && r.width > 0 && r.height > 0) {
      copy.setAttribute("viewBox", `0 0 ${Math.round(r.width)} ${Math.round(r.height)}`);
    }
    copy.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    return copy.outerHTML;
  };

  for (const prevTarget of document.querySelectorAll("[data-vh-logo-target]")) {
    prevTarget.removeAttribute("data-vh-logo-target");
  }
  let logo: RawPageEvalResult["logo"] = null;
  if (mark && holder) {
    const r = rectOf(mark);
    logo = {
      word: cleanText((holder as HTMLElement).innerText),
      x: r.x + r.width / 2,
      y: r.y + r.height / 2,
      width: r.width,
      height: r.height,
    };
    if (mark.tagName === "IMG") {
      const img = mark as HTMLImageElement;
      logo.src = img.currentSrc || img.src;
    } else if (mark.tagName !== "CANVAS") {
      logo.svg = await serializeSvg(mark);
    }
  } else if (holder && textHomeLink && holder === textHomeLink) {
    holder.setAttribute("data-vh-logo-target", "1");
    const r = rectOf(holder);
    logo = {
      word: cleanText((holder as HTMLElement).innerText),
      x: r.x + r.width / 2,
      y: r.y + r.height / 2,
      width: r.width,
      height: r.height,
      isWordmark: true,
    };
  }

  const icons = [...document.querySelectorAll("link[rel~=icon], link[rel=apple-touch-icon]")]
    .map((l) => {
      const link = l as HTMLLinkElement;
      return {
        src: link.href,
        rel: link.rel,
        size:
          link.rel === "apple-touch-icon"
            ? 180
            : link.type === "image/svg+xml"
              ? 170
              : Number.parseInt(link.sizes?.value ?? "", 10) || 32,
      };
    })
    .toSorted((a, b) => b.size - a.size);

  const inlineSvgs: RawPageEvalResult["inlineSvgs"] = [];
  for (const svgEl of [...document.querySelectorAll("svg")].slice(0, 60)) {
    const r = rectOf(svgEl);
    if (r.width < 8 || r.height < 8) continue;
    const context = cleanText(
      svgEl.getAttribute("aria-label") || svgEl.closest("a, button, header, nav, section")?.tagName.toLowerCase() || "",
    );
    inlineSvgs.push({
      markup: await serializeSvg(svgEl),
      width: Math.round(r.width),
      height: Math.round(r.height),
      ...(context ? { context } : {}),
    });
  }

  const mediaRefs: RawPageEvalResult["mediaRefs"] = [];
  const pushRef = (
    url: string | null | undefined,
    source: MediaSource,
    kindHint?: MediaKind,
    alt?: string,
    context?: string,
  ) => {
    if (!url) return;
    const trimmed = url.trim();
    if (!trimmed || /^(data:|javascript:|mailto:|tel:|#)/i.test(trimmed)) return;
    try {
      const abs = new URL(trimmed, location.href).href;
      mediaRefs.push({
        url: abs,
        source,
        ...(kindHint ? { kindHint } : {}),
        ...(alt ? { alt } : {}),
        ...(context ? { context } : {}),
      });
    } catch {}
  };
  for (const img of document.querySelectorAll("img")) {
    pushRef(
      img.currentSrc || img.src,
      "img",
      "image",
      cleanText(img.alt) || undefined,
      img.closest("header, nav, main, footer")?.tagName.toLowerCase(),
    );
  }
  for (const source of document.querySelectorAll("picture source")) {
    const srcset = source.getAttribute("srcset") ?? "";
    const first = srcset.split(",")[0]?.trim().split(/\s+/)[0];
    pushRef(first, "picture", "image");
  }
  for (const el of [...document.querySelectorAll("*")].slice(0, 500)) {
    const bg = getComputedStyle(el).backgroundImage;
    if (!bg || bg === "none" || !bg.includes("url(")) continue;
    for (const m of bg.matchAll(/url\((["']?)([^)"']+)\1\)/g)) {
      pushRef(m[2], "css-bg", "image");
    }
  }
  for (const video of document.querySelectorAll("video")) {
    pushRef(video.currentSrc || video.src, "video", "video");
    pushRef(video.poster, "video-poster", "image");
    for (const s of video.querySelectorAll("source")) pushRef(s.src, "video", "video");
  }
  for (const audio of document.querySelectorAll("audio")) {
    pushRef(audio.currentSrc || audio.src, "audio", "audio");
    for (const s of audio.querySelectorAll("source")) pushRef(s.src, "audio", "audio");
  }
  for (const icon of icons) pushRef(icon.src, "icon", "image", icon.rel);

  const links: string[] = [];
  const designMdLinks: string[] = [];
  for (const a of document.querySelectorAll("a[href]")) {
    const href = (a as HTMLAnchorElement).href;
    if (!href) continue;
    links.push(href);
    if (/(?:^|\/)(?:design\.md|tokens\.json)(?:[?#]|$)/i.test(href)) {
      designMdLinks.push(href);
    }
    if (/\.(?:pdf|mp4|webm|mov|m4v|mp3|wav|ogg|m4a|svg|png|jpe?g|webp|avif|gif)(?:[?#]|$)/i.test(href)) {
      pushRef(href, "link", undefined, cleanText(a.textContent) || undefined);
    }
  }

  const votes = new Map<string, { score: number; rgb: [number, number, number]; roleHint?: string }>();
  const voteColor = (css: string, weight: number, roleHint?: string) => {
    const [r, g, b, a] = toRgba(css);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (a < 200 || spread < 60) return;
    const key = [r, g, b].map((v) => v >> 4).join(",");
    const prev = votes.get(key) ?? { score: 0, rgb: [r, g, b] };
    prev.score += weight * (spread / 255);
    if (roleHint === "logo" || (!prev.roleHint && roleHint)) prev.roleHint = roleHint;
    votes.set(key, prev);
  };
  if (textHomeLink) {
    for (const el of [textHomeLink, ...textHomeLink.querySelectorAll("*")]) {
      const r = rectOf(el);
      const s = getComputedStyle(el);
      if (r.width <= 0 || r.height <= 0 || s.visibility === "hidden" || s.opacity === "0") continue;
      voteColor(s.color, 12_000, "logo");
      voteColor(s.backgroundColor, 12_000, "logo");
      voteColor(s.fill, 12_000, "logo");
    }
  }
  for (const el of document.querySelectorAll("a, button, [role=button]")) {
    if (!isVisible(el) || isSocialLink(el)) continue;
    const s = getComputedStyle(el);
    const r = rectOf(el);
    const area = Math.min(20_000, r.width * r.height);
    voteColor(s.backgroundColor, area * 3);
    voteColor(s.color, area * 0.15);
  }
  for (const el of document.querySelectorAll("h1, h1 *, h2 *")) {
    if (!isVisible(el)) continue;
    const s = getComputedStyle(el);
    voteColor(s.color, 4000);
  }
  const rootStyle = getComputedStyle(document.documentElement);
  for (const key of ["--primary", "--accent", "--brand", "--color-primary", "--color-accent", "--color-brand"]) {
    const val = rootStyle.getPropertyValue(key).trim();
    if (val && CSS.supports("color", val)) voteColor(val, 12_000);
  }
  const colorVotes: RawColorVote[] = [...votes.values()]
    .toSorted((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((v) => ({
      hex: toHex(v.rgb[0], v.rgb[1], v.rgb[2]),
      score: Math.round(v.score),
      ...(v.roleHint ? { roleHint: v.roleHint } : {}),
    }));

  const rawCssVars: Record<string, string> = {};
  for (const [prop] of document.documentElement.computedStyleMap()) {
    const val = prop.startsWith("--") ? rootStyle.getPropertyValue(prop).trim() : "";
    if (!val || /currentcolor/i.test(val) || !CSS.supports("color", val)) continue;
    const [r, g, b, a] = toRgba(val);
    if (a === 255) rawCssVars[prop] = toHex(r, g, b);
  }

  const [br, bg, bb, ba] = toRgba(getComputedStyle(document.body).backgroundColor);
  const [rr, rg, rb, ra] = toRgba(rootStyle.backgroundColor);
  const surfaceBg = ba > 128 ? toHex(br, bg, bb) : ra > 128 ? toHex(rr, rg, rb) : "#ffffff";
  const [ir, ig, ib] = toRgba(getComputedStyle(document.body).color);
  const inkColor = toHex(ir, ig, ib);
  const dark = (ba > 128 ? br + bg + bb : ra > 128 ? rr + rg + rb : 765) < 240;

  const sampleType = (selector: string, role: string, pickLargest = false): RawTypeSample | null => {
    const matches = [...document.querySelectorAll(selector)].filter((el) => isVisible(el));
    if (matches.length === 0) return null;
    const el = pickLargest
      ? matches.reduce((best, curr) =>
          (Number.parseFloat(getComputedStyle(curr).fontSize) || 0) >
          (Number.parseFloat(getComputedStyle(best).fontSize) || 0)
            ? curr
            : best,
        )
      : matches[0];
    const s = getComputedStyle(el);
    const fs = Number.parseFloat(s.fontSize) || 16;
    const lh =
      s.lineHeight === "normal"
        ? "1.5"
        : Number.isFinite(Number.parseFloat(s.lineHeight))
          ? (Number.parseFloat(s.lineHeight) / fs).toFixed(2)
          : "1.5";
    return {
      role,
      fontFamily: s.fontFamily.split(",")[0]?.trim().replaceAll('"', "").replaceAll("'", "") || "Inter",
      fontSize: `${Math.round(fs)}px`,
      fontWeight: Number(s.fontWeight) || 400,
      lineHeight: lh,
      ...(s.letterSpacing && s.letterSpacing !== "normal" ? { letterSpacing: s.letterSpacing } : {}),
    };
  };
  const typeSamples = [
    sampleType("h1", "headline-lg", true),
    sampleType("h2", "headline-md", true),
    sampleType("h3", "title-lg", true),
    sampleType("h4", "title-md", true),
    sampleType("p", "body-md"),
    sampleType("button", "label-lg"),
    sampleType("label", "label-md"),
    sampleType("code, pre", "code"),
  ].filter((t): t is RawTypeSample => t !== null);

  const spacingCounts = new Map<number, number>();
  const radiiCounts = new Map<number, number>();
  const motionSamples: RawMotionSample[] = [];
  const components: RawComponentSample[] = [];
  for (const el of [
    ...document.querySelectorAll("button, a, input, [class*=card i], [class*=chip i], section, main, article, footer"),
  ].slice(0, 250)) {
    if (!isVisible(el)) continue;
    const s = getComputedStyle(el);
    for (const val of [s.paddingTop, s.paddingLeft, s.gap]) {
      const px = Number.parseFloat(val);
      if (Number.isFinite(px) && px >= 1 && px <= 128) {
        const roundedPx = Math.round(px);
        spacingCounts.set(roundedPx, (spacingCounts.get(roundedPx) ?? 0) + 1);
      }
    }
    const rpx = Number.parseFloat(s.borderTopLeftRadius);
    if (Number.isFinite(rpx) && rpx >= 0) {
      const normPx = rpx >= 999 ? 9999 : Math.round(rpx);
      radiiCounts.set(normPx, (radiiCounts.get(normPx) ?? 0) + 1);
    }
    if (motionSamples.length < 6 && s.transitionDuration && s.transitionDuration !== "0s") {
      motionSamples.push({
        duration: s.transitionDuration.split(",")[0].trim(),
        delay: (s.transitionDelay || "0s").split(",")[0].trim(),
        timingFunction:
          /^(?:cubic-bezier\([^)]*\)|steps\([^)]*\)|linear|ease-in-out|ease-in|ease-out|ease)/.exec(
            (s.transitionTimingFunction || "ease-out").trim(),
          )?.[0] ?? "ease-out",
        source: el.tagName.toLowerCase(),
      });
    }
    if (components.length < 8 && (el.tagName === "BUTTON" || el.tagName === "INPUT")) {
      const [cr, cg, cb, ca] = toRgba(s.backgroundColor);
      const [tr, tg, tb] = toRgba(s.color);
      components.push({
        name: el.tagName.toLowerCase(),
        ...(ca > 128 ? { backgroundColor: toHex(cr, cg, cb) } : {}),
        textColor: toHex(tr, tg, tb),
        rounded: rpx >= 999 ? "9999px" : `${Math.round(rpx || 0)}px`,
        padding: `${Math.round(Number.parseFloat(s.paddingTop) || 0)}px`,
      });
    }
  }

  const allSpacingEntries = [...spacingCounts.entries()];
  const majorSpacingEntries = allSpacingEntries.filter(([px]) => px >= 4);
  const spacingBase = majorSpacingEntries.length >= 3 ? majorSpacingEntries : allSpacingEntries;
  const frequentSpacing = spacingBase.filter(([, count]) => count >= 2);
  const spacingPool = (
    spacingBase.length > 10
      ? frequentSpacing.length >= 6
        ? frequentSpacing
        : spacingBase.toSorted((a, b) => b[1] - a[1]).slice(0, 14)
      : spacingBase
  )
    .map(([px]) => px)
    .toSorted((a, b) => a - b);
  const spacings = (
    spacingPool.length > 10
      ? Array.from({ length: 10 }, (_, i) => spacingPool[Math.round((i * (spacingPool.length - 1)) / 9)])
      : spacingPool
  ).map((px) => `${px}px`);

  const hasZeroRadius = radiiCounts.has(0);
  const hasPillRadius = radiiCounts.has(9999);
  const midRadiiLimit = 8 - (hasZeroRadius ? 1 : 0) - (hasPillRadius ? 1 : 0);
  const selectedMidRadii = [...radiiCounts.entries()]
    .filter(([px]) => px > 0 && px <= 32)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, midRadiiLimit)
    .map(([px]) => px)
    .toSorted((a, b) => a - b);
  const radii = [...(hasZeroRadius ? [0] : []), ...selectedMidRadii, ...(hasPillRadius ? [9999] : [])].map(
    (px) => `${px}px`,
  );

  const strings: RawPageEvalResult["strings"] = [];
  const pushStr = (raw: string | null | undefined, role: StringRole, context?: string) => {
    const text = cleanText(raw);
    if (text.length === 0 || text.length > 240) return;
    strings.push({ text, role, ...(context ? { context } : {}) });
  };
  const roleMap: Array<[string, StringRole]> = [
    ["h1", "h1"],
    ["h2", "h2"],
    ["h3", "h3"],
    ["h4", "h4"],
    ["header a, nav a", "nav"],
    ["button, [role=button]", "button"],
    ["label", "label"],
    ["a", "link"],
    ["p, li", "body"],
    ["code, pre", "code"],
  ];
  for (const [selector, role] of roleMap) {
    for (const el of [...document.querySelectorAll(selector)].slice(0, 60)) {
      if (!isVisible(el)) continue;
      pushStr((el as HTMLElement).innerText ?? el.textContent, role, selector);
    }
  }
  for (const img of [...document.querySelectorAll("img[alt]")].slice(0, 40)) {
    pushStr(img.getAttribute("alt"), "alt", "img");
  }
  for (const input of [...document.querySelectorAll("input[placeholder], textarea[placeholder]")].slice(0, 20)) {
    pushStr(input.getAttribute("placeholder"), "placeholder", input.tagName.toLowerCase());
  }
  const getMeta = (name: string) =>
    cleanText(
      (document.querySelector(`meta[name="${name}"], meta[property="${name}"]`) as HTMLMetaElement | null)?.content,
    );
  const siteName = getMeta("og:site_name") || getMeta("application-name");
  const description = getMeta("description");
  if (siteName) pushStr(siteName, "meta", "og:site_name");
  if (description) pushStr(description, "meta", "description");

  return {
    blockedReason,
    title: cleanText(document.title),
    description,
    siteName,
    dark,
    surfaceBg,
    inkColor,
    rawCssVars,
    colorVotes,
    typeSamples,
    spacings,
    radii,
    motionSamples,
    components,
    strings,
    links,
    designMdLinks,
    inlineSvgs,
    mediaRefs,
    inlineStyles: [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n"),
    icons,
    logo,
  };
}
// oxlint-enable unicorn/consistent-function-scoping

function loadBrowserModules(
  projectDir: string,
):
  | { ok: true; playwright: PlaywrightModuleLike; renderer: RemotionRendererModuleLike }
  | { ok: false; error: CliError } {
  const absProject = resolve(projectDir);
  const req = createRequire(join(absProject, "package.json"));
  try {
    const playwright = req("playwright-core") as PlaywrightModuleLike;
    const renderer = req("@remotion/renderer") as RemotionRendererModuleLike;
    return { ok: true, playwright, renderer };
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Could not load playwright-core / @remotion/renderer from "${absProject}": ${errorMessage(err)}`,
        code: "external",
        hint: `Install dependencies in your template project (cd "${absProject}" && bun install) OR pass --from-snapshot <file> / --stdin captured via chrome-devtools-mcp or antigravity-browser.`,
      },
    };
  }
}

async function dismissOverlays(page: PlaywrightPageLike): Promise<void> {
  await page.keyboard.press("Escape").catch(() => undefined);
  await page
    .evaluate(() => {
      const nodes = document.querySelectorAll(
        "[id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i], [data-sonner-toast], [class*=toast i]",
      );
      for (const el of nodes) {
        if (!["HTML", "BODY", "MAIN"].includes(el.tagName)) el.remove();
      }
    })
    .catch(() => undefined);
}

function extForMedia(url: string, mime: string, kind: MediaKind): string {
  const fromMime = mime.toLowerCase();
  if (fromMime.includes("svg")) return ".svg";
  if (fromMime.includes("png")) return ".png";
  if (fromMime.includes("jpeg") || fromMime.includes("jpg")) return ".jpg";
  if (fromMime.includes("webp")) return ".webp";
  if (fromMime.includes("avif")) return ".avif";
  if (fromMime.includes("gif")) return ".gif";
  if (fromMime.includes("mp4")) return ".mp4";
  if (fromMime.includes("webm")) return ".webm";
  if (fromMime.includes("mpeg")) return ".mp3";
  if (fromMime.includes("wav")) return ".wav";
  if (fromMime.includes("woff2")) return ".woff2";
  if (fromMime.includes("woff")) return ".woff";
  if (fromMime.includes("pdf")) return ".pdf";
  try {
    const ext = extname(new URL(url).pathname).toLowerCase();
    if (/^\.[a-z0-9]{2,5}$/.test(ext)) return ext;
  } catch {}
  switch (kind) {
    case "svg":
      return ".svg";
    case "image":
      return ".png";
    case "video":
      return ".mp4";
    case "audio":
      return ".mp3";
    case "font":
      return ".woff2";
    case "document":
      return ".pdf";
    case "other":
      return ".bin";
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported media kind: ${String(exhaustive)}`);
    }
  }
}

function extractFontUrlsFromCss(css: string, baseUrl: string): Array<{ family: string; url: string; weight: string }> {
  const results: Array<{ family: string; url: string; weight: string }> = [];
  for (const part of css.split("@font-face").slice(1)) {
    const open = part.indexOf("{");
    const close = part.indexOf("}");
    if (open === -1 || close === -1 || close <= open) continue;
    const body = part.slice(open + 1, close);
    const rules = Object.fromEntries(
      body
        .split(";")
        .map((r) => r.trim())
        .filter((r) => r.includes(":"))
        .map((r) => {
          const idx = r.indexOf(":");
          return [r.slice(0, idx).trim().toLowerCase(), r.slice(idx + 1).trim()];
        }),
    );
    const family = (rules["font-family"] ?? "").replaceAll('"', "").replaceAll("'", "");
    const source = (rules.src ?? "")
      .split("url(")
      .slice(1)
      .map((s) => s.slice(0, s.indexOf(")")).replaceAll('"', "").replaceAll("'", "").trim())
      .find((s) => !s.startsWith("data:") && /\.(?:woff2?|otf|ttf)(?:[?#]|$)/i.test(s));
    if (!family || !source) continue;
    try {
      results.push({ family, url: new URL(source, baseUrl).href, weight: rules["font-weight"] ?? "400" });
    } catch {}
  }
  return results;
}

async function captureWordmarkTransparent(page: PlaywrightPageLike): Promise<Buffer | undefined> {
  const styleId = "__vh_wordmark_isolate__";
  const clip = await page.evaluate((id: string) => {
    const target = document.querySelector('[data-vh-logo-target="1"]');
    if (!target) return null;
    const r = target.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return null;
    const pad = 4;
    const x = Math.max(0, Math.floor(r.left - pad));
    const y = Math.max(0, Math.floor(r.top - pad));
    const right = Math.min(window.innerWidth, Math.ceil(r.right + pad));
    const bottom = Math.min(window.innerHeight, Math.ceil(r.bottom + pad));
    const width = right - x;
    const height = bottom - y;
    if (width <= 1 || height <= 1) return null;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = [
      "html, body { background: transparent !important; background-image: none !important; }",
      "body * { visibility: hidden !important; }",
      'body *:not([data-vh-logo-target="1"]):not([data-vh-logo-target="1"] *) { background: transparent !important; background-image: none !important; backdrop-filter: none !important; box-shadow: none !important; border-color: transparent !important; }',
      '[data-vh-logo-target="1"], [data-vh-logo-target="1"] * { visibility: visible !important; }',
    ].join("\n");
    document.head.append(style);
    return { x, y, width, height };
  }, styleId);
  if (!clip) return undefined;
  try {
    return await page.screenshot({ clip, omitBackground: true });
  } finally {
    await page
      .evaluate((id: string) => {
        document.getElementById(id)?.remove();
        document.querySelector('[data-vh-logo-target="1"]')?.removeAttribute("data-vh-logo-target");
      }, styleId)
      .catch(() => undefined);
  }
}

async function processLogoCandidates(params: {
  browser: PlaywrightBrowserLike;
  page: PlaywrightPageLike;
  siteUrl: URL;
  homeEval: RawPageEvalResult;
  phoneLogo: { x: number; y: number } | null;
  wordmarkPng?: Buffer;
  brandDir: string;
  warnings: string[];
}): Promise<{ logoMeta?: LogoMeta; trimmedWordmark?: { buf: Buffer; width: number; height: number } }> {
  const { browser, page, siteUrl, homeEval, phoneLogo, wordmarkPng, brandDir, warnings } = params;
  const candidatesDir = join(brandDir, "candidates");
  mkdirSync(candidatesDir, { recursive: true });

  const toDataUri = async (src: string): Promise<string> => {
    if (src.startsWith("data:")) return src;
    const res = await page.request.get(src, { timeout: 10_000 });
    if (!res.ok()) throw new Error(`${src} answered ${res.status()}`);
    const mime = (res.headers()["content-type"] ?? "image/png").split(";")[0];
    return `data:${mime};base64,${(await res.body()).toString("base64")}`;
  };

  const wide = Boolean(homeEval.logo && homeEval.logo.width / Math.max(1, homeEval.logo.height) > 1.7);
  const sources: Array<[string, () => Promise<string>]> = [];
  const hasNavbar = Boolean(homeEval.logo?.svg || homeEval.logo?.src);
  if (hasNavbar && !wide && homeEval.logo) {
    sources.push([
      "navbar",
      async () =>
        homeEval.logo?.svg
          ? `data:image/svg+xml;base64,${Buffer.from(homeEval.logo.svg).toString("base64")}`
          : toDataUri(homeEval.logo?.src ?? ""),
    ]);
  }
  for (const icon of homeEval.icons) {
    sources.push([icon.rel || "site icon", () => toDataUri(icon.src)]);
  }
  if (homeEval.logo?.isWordmark && wordmarkPng) {
    sources.push(["navbar wordmark", async () => `data:image/png;base64,${wordmarkPng.toString("base64")}`]);
  }
  if (hasNavbar && wide && homeEval.logo) {
    sources.push([
      "navbar word",
      async () =>
        homeEval.logo?.svg
          ? `data:image/svg+xml;base64,${Buffer.from(homeEval.logo.svg).toString("base64")}`
          : toDataUri(homeEval.logo?.src ?? ""),
    ]);
  }
  sources.push(["favicon.ico", () => toDataUri(new URL("/favicon.ico", siteUrl).href)]);

  const blankCtx = await browser.newContext({ viewport: { width: 1100, height: 1100 } });
  const blank = await blankCtx.newPage();
  const candidates: LogoCandidateMeta[] = [];
  let trimmedWordmark: { buf: Buffer; width: number; height: number } | undefined;
  let chosen: {
    from: string;
    kind: "flat" | "detailed" | "badge";
    light: boolean;
    ratio: number;
    ascii: string[];
  } | null = null;

  try {
    for (let idx = 0; idx < sources.length; idx++) {
      const [from, getUri] = sources[idx];
      try {
        const uri = await getUri();
        const drawn = await blank.evaluate(async (src: string): Promise<DrawnLogo> => {
          const img = new Image();
          await new Promise<void>((res, rej) => {
            img.addEventListener("load", () => res(), { once: true });
            img.addEventListener("error", () => rej(new Error("not a picture")), { once: true });
            img.src = src;
          });
          const ratio = (img.naturalWidth || 1) / (img.naturalHeight || 1);
          const canvas = Object.assign(
            document.createElement("canvas"),
            ratio > 1
              ? { width: 1024, height: Math.max(1, Math.round(1024 / ratio)) }
              : { width: Math.max(1, Math.round(1024 * ratio)), height: 1024 },
          );
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("canvas unavailable");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          let [x0, y0, x1, y1, ink, light, chromatic, transparent] = [canvas.width, canvas.height, 0, 0, 0, 0, 0, 0];
          const tones = new Map<number, number>();
          for (let y = 0; y < canvas.height; y++) {
            for (let x = 0; x < canvas.width; x++) {
              const p = (y * canvas.width + x) * 4;
              if (data[p + 3] < 128) {
                transparent += 1;
                continue;
              }
              x0 = Math.min(x0, x);
              x1 = Math.max(x1, x);
              y0 = Math.min(y0, y);
              y1 = Math.max(y1, y);
              const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
              ink += 1;
              if (Math.max(r, g, b) - Math.min(r, g, b) >= 60) chromatic += 1;
              light += (r * 0.3 + g * 0.59 + b * 0.11) / 255;
              const bucket = Math.floor((r * 0.3 + g * 0.59 + b * 0.11) / 52);
              tones.set(bucket, (tones.get(bucket) ?? 0) + 1);
            }
          }
          if (!ink) throw new Error("empty picture");
          const w = x1 - x0 + 1;
          const h = y1 - y0 + 1;
          const out = Object.assign(document.createElement("canvas"), { width: w, height: h });
          out.getContext("2d")?.drawImage(canvas, x0, y0, w, h, 0, 0, w, h);
          const cols = 84;
          const rows = Math.max(1, Math.round((cols * 0.6 * h) / w));
          const small = Object.assign(document.createElement("canvas"), { width: cols, height: rows });
          const sg = small.getContext("2d", { willReadFrequently: true });
          sg?.drawImage(out, 0, 0, cols, rows);
          const sd = sg?.getImageData(0, 0, cols, rows).data ?? new Uint8ClampedArray();
          const mainTones = [...tones].filter(([, count]) => count / ink > 0.06).map(([bucket]) => bucket);
          const spread = mainTones.length > 0 ? Math.max(...mainTones) - Math.min(...mainTones) : 0;
          const ramp = spread > 2 ? "@#%*+=-:." : null;
          const ascii = Array.from({ length: rows }, (_, y) =>
            Array.from({ length: cols }, (__, x) => {
              const p = (y * cols + x) * 4;
              if (sd[p + 3] < 90) return " ";
              if (!ramp) return "#";
              const bucket = Math.min(8, Math.floor(((sd[p] * 0.3 + sd[p + 1] * 0.59 + sd[p + 2] * 0.11) / 256) * 9));
              return ramp[bucket];
            }).join(""),
          );
          return {
            url: out.toDataURL(),
            w,
            h,
            filled: ink / (w * h),
            light: light / ink,
            spread,
            chromaticShare: chromatic / ink,
            hasTransparency: transparent > 0,
            ascii,
          };
        }, uri);

        if (from === "navbar wordmark" && !drawn.hasTransparency) {
          throw new Error("wordmark capture lacked transparency");
        }
        const buf = Buffer.from(drawn.url.split(",")[1], "base64");
        const kind: LogoCandidateMeta["kind"] =
          from === "navbar wordmark" && drawn.chromaticShare > 0.005
            ? "detailed"
            : drawn.filled > 0.93 && Math.abs(drawn.w / drawn.h - 1) < 0.1
              ? "badge"
              : drawn.spread <= 2
                ? "flat"
                : "detailed";
        const fileName = `candidate-${idx}.png`;
        writeFileSync(join(candidatesDir, fileName), buf);
        candidates.push({ file: fileName, from, kind, width: drawn.w, height: drawn.h, ratio: drawn.w / drawn.h });
        if (from === "navbar wordmark") {
          trimmedWordmark = { buf, width: drawn.w, height: drawn.h };
        }
        if (!chosen) {
          writeFileSync(join(brandDir, "logo.png"), buf);
          chosen = { from, kind, light: drawn.light > 0.85, ratio: drawn.w / drawn.h, ascii: drawn.ascii };
        }
      } catch (err) {
        warnings.push(`Skipped logo candidate (${from}): ${errorMessage(err).split("\n")[0]}`);
      }
    }
  } finally {
    await blankCtx.close();
  }

  writeAtomic(join(candidatesDir, "candidates.json"), `${JSON.stringify(candidates, null, 2)}\n`);
  if (!chosen) {
    warnings.push(`Found no logo candidate on ${siteUrl.href}; supply public/brand/logo.png manually.`);
    return {};
  }
  writeAtomic(join(brandDir, "ascii.json"), JSON.stringify(chosen.ascii));
  return {
    logoMeta: {
      from: chosen.from,
      kind: chosen.kind,
      light: chosen.light,
      ratio: chosen.ratio,
      mode: chosen.from === "navbar wordmark" ? "wordmark" : "mark",
      phoneLogo,
      candidates,
    },
    trimmedWordmark,
  };
}

async function crawlSiteWithPlaywright(
  opts: ExtractCliOptions,
  seedUrl: URL,
  includeRe: RegExp | undefined,
  excludeRe: RegExp | undefined,
): Promise<{ ok: true; report: SiteReport; logoMeta?: LogoMeta; warnings: string[] } | { ok: false; error: CliError }> {
  const mods = loadBrowserModules(opts.projectDir);
  if (!mods.ok) return mods;

  const browserStatus = await mods.renderer.ensureBrowser();
  if (!browserStatus.path) {
    return {
      ok: false,
      error: {
        error: `Remotion has no browser binary available (${browserStatus.type})`,
        code: "external",
        hint: `Run browser setup in "${resolve(opts.projectDir)}" or pass --from-snapshot / --stdin.`,
      },
    };
  }

  const outAbs = resolve(opts.outDir);
  const brandDir = join(outAbs, "public", "brand");
  const mediaFilesDir = join(outAbs, "media", "files");
  if (opts.force) {
    rmSync(brandDir, { recursive: true, force: true });
    rmSync(mediaFilesDir, { recursive: true, force: true });
  }
  mkdirSync(brandDir, { recursive: true });
  mkdirSync(mediaFilesDir, { recursive: true });

  const browser = await mods.playwright.chromium.launch({ executablePath: browserStatus.path });
  const warnings: string[] = [];
  const designMdSources: DesignMdSource[] = [];
  const seenDesignMdUrls = new Set<string>();
  const pages: PageExtract[] = [];
  const skippedUrls: Array<{ url: string; reason: string }> = [];
  const mediaByHash = new Map<string, MediaItem>();
  const urlToHash = new Map<string, string>();
  const stylesheets = new Map<string, string>();
  const fontFaces: Array<{ family: string; file: string; weight: string }> = [];
  let mediaBytesUsed = 0;
  const maxMediaBytes = opts.maxMediaMb * 1024 * 1024;
  let nextMediaSeq = 1;

  const origin = seedUrl.origin;
  const deskCtx = await browser.newContext({
    viewport: DESK_VIEWPORT,
    deviceScaleFactor: 2,
    isMobile: false,
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const deskPage = await deskCtx.newPage();
  deskPage.on("response", (res) => {
    if (res.request().resourceType() === "stylesheet" && res.ok()) {
      void res
        .text()
        .then((css) => stylesheets.set(res.url(), css))
        .catch(() => undefined);
    }
  });

  const recordDesignMdUrl = async (rawUrl: string): Promise<void> => {
    if (seenDesignMdUrls.has(rawUrl)) return;
    seenDesignMdUrls.add(rawUrl);
    try {
      const res = await deskPage.request.get(rawUrl, { timeout: 10_000 });
      if (!res.ok()) return;
      const contentType = res.headers()["content-type"] ?? "";
      const content = await res.text();
      if (!looksLikeDesignMd(contentType, content)) return;
      designMdSources.push({
        origin: rawUrl,
        kind: "remote",
        bytes: Buffer.byteLength(content, "utf8"),
        content,
      });
    } catch {}
  };

  const registerMediaBytes = (params: {
    buf: Buffer;
    kind: MediaKind;
    source: MediaSource;
    mime: string;
    pagePath: string;
    url?: string;
    width?: number;
    height?: number;
    alt?: string;
    context?: string;
  }): string => {
    const sha256 = sha256Hex(params.buf);
    const existing = mediaByHash.get(sha256);
    if (existing) {
      if (!existing.pages.includes(params.pagePath)) existing.pages.push(params.pagePath);
      if (params.url) urlToHash.set(params.url, sha256);
      return existing.id;
    }
    const ext = extForMedia(params.url ?? "", params.mime, params.kind);
    const fileName = `${params.kind}-${sha256.slice(0, 12)}${ext}`;
    const relPath = `media/files/${fileName}`;
    writeFileSync(join(mediaFilesDir, fileName), params.buf);
    let { width, height } = params;
    if (width === undefined || height === undefined) {
      const probed = probeImageDimensions(params.buf, params.mime);
      width = width ?? probed.width;
      height = height ?? probed.height;
    }
    const id = `med-${String(nextMediaSeq++).padStart(4, "0")}`;
    mediaByHash.set(sha256, {
      id,
      sha256,
      kind: params.kind,
      source: params.source,
      ...(params.url ? { url: params.url } : {}),
      localPath: relPath,
      mime: params.mime,
      bytes: params.buf.byteLength,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(width && height ? { ratio: Number((width / height).toFixed(3)) } : {}),
      ...(params.alt ? { alt: params.alt } : {}),
      ...(params.context ? { context: params.context } : {}),
      pages: [params.pagePath],
      classification: "unclassified",
    });
    if (params.url) urlToHash.set(params.url, sha256);
    return id;
  };

  let logoMeta: LogoMeta | undefined;
  let phoneLogo: { x: number; y: number } | null = null;
  let wordmarkPng: Buffer | undefined;
  let homeEval: RawPageEvalResult | null = null;

  try {
    const seedNorm = normalizeSameDomainUrl(seedUrl.href, seedUrl, origin);
    if (!seedNorm) {
      return {
        ok: false,
        error: { error: `Invalid seed URL "${seedUrl.href}"`, code: "usage", hint: "Pass an http:// or https:// URL." },
      };
    }

    const queue: Array<{ url: string; path: string; depth: number }> = [{ ...seedNorm, depth: 0 }];
    const queued = new Set<string>([seedNorm.url]);
    const visitedFinalKeys = new Set<string>();
    const redirectParams = new Set(["callbackurl", "redirect", "redirectto", "returnto", "next"]);
    const canonicalCrawlKey = (rawUrl: string): string => {
      const norm = normalizeSameDomainUrl(rawUrl, seedUrl, origin);
      if (!norm) return rawUrl;
      try {
        const parsed = new URL(norm.url);
        for (const key of Array.from(parsed.searchParams.keys())) {
          if (redirectParams.has(key.toLowerCase())) parsed.searchParams.delete(key);
        }
        parsed.searchParams.sort();
        return parsed.toString();
      } catch {
        return norm.url;
      }
    };

    try {
      const sitemapRes = await deskPage.request.get(new URL("/sitemap.xml", origin).href, { timeout: 10_000 });
      if (sitemapRes.ok()) {
        const xml = await sitemapRes.text();
        for (const sUrl of parseSitemapUrls(xml, origin)) {
          if (queued.size >= opts.maxPages * 2) break;
          const norm = normalizeSameDomainUrl(sUrl, seedUrl, origin);
          if (!norm || queued.has(norm.url)) continue;
          if (!matchesPathFilters(norm.path, includeRe, excludeRe)) {
            skippedUrls.push({ url: norm.url, reason: "filtered" });
            continue;
          }
          if (opts.depth < 1) {
            skippedUrls.push({ url: norm.url, reason: "max-depth" });
            continue;
          }
          queued.add(norm.url);
          queue.push({ ...norm, depth: 1 });
        }
      }
    } catch {}

    for (const probe of DESIGN_MD_PROBES) {
      await recordDesignMdUrl(new URL(probe, origin).href);
    }

    for (let cursor = 0; cursor < queue.length; cursor++) {
      const item = queue[cursor];
      if (pages.length >= opts.maxPages) {
        skippedUrls.push({ url: item.url, reason: "max-pages" });
        continue;
      }
      if (item.depth > opts.depth) {
        skippedUrls.push({ url: item.url, reason: "max-depth" });
        continue;
      }
      if (!matchesPathFilters(item.path, includeRe, excludeRe)) {
        skippedUrls.push({ url: item.url, reason: "filtered" });
        continue;
      }

      let status = 0;
      try {
        const res = await deskPage.goto(item.url, { waitUntil: "load", timeout: 45_000 });
        status = res?.status() ?? 0;
        const contentType = res?.headers()["content-type"] ?? "";
        if (contentType && !contentType.toLowerCase().includes("html")) {
          skippedUrls.push({ url: item.url, reason: "non-html" });
          continue;
        }
        if (!res || !res.ok()) {
          skippedUrls.push({ url: item.url, reason: "error" });
          warnings.push(`Skipped ${item.url}: HTTP ${status}`);
          continue;
        }
      } catch (err) {
        skippedUrls.push({ url: item.url, reason: "error" });
        warnings.push(`Failed loading ${item.url}: ${errorMessage(err)}`);
        continue;
      }

      const finalKey = canonicalCrawlKey(deskPage.url() || item.url);
      if (pages.length > 0 && visitedFinalKeys.has(finalKey)) {
        skippedUrls.push({ url: item.url, reason: "redirect-duplicate" });
        continue;
      }
      visitedFinalKeys.add(finalKey);

      await deskPage.waitForTimeout(pages.length === 0 ? 1200 : 500);
      await dismissOverlays(deskPage);
      await deskPage.waitForTimeout(250);

      const evaluated = await deskPage.evaluate(evaluateDomPage, SOCIAL_HOST_RE.source);
      if (evaluated.blockedReason) {
        warnings.push(`${item.url}: ${evaluated.blockedReason}`);
        pages.push({
          url: item.url,
          path: item.path,
          status,
          depth: item.depth,
          title: evaluated.title,
          description: evaluated.description,
          siteName: evaluated.siteName,
          dark: evaluated.dark,
          screenshots: [],
          links: [],
          rawCssVars: {},
          colorVotes: [],
          surfaceBg: evaluated.surfaceBg,
          inkColor: evaluated.inkColor,
          typeSamples: [],
          spacings: [],
          radii: [],
          motionSamples: [],
          components: [],
          strings: [],
          mediaIds: [],
          designMdUrls: [],
          error: evaluated.blockedReason,
        });
        continue;
      }

      const screenshots: string[] = [];
      if (pages.length === 0) {
        homeEval = evaluated;
        const scrollHeight = await deskPage.evaluate(() => document.documentElement.scrollHeight);
        for (let s = 0; s < HOMEPAGE_SCROLL_SLICES; s++) {
          const y = s * DESK_VIEWPORT.height;
          if (s > 0 && y > scrollHeight - DESK_VIEWPORT.height / 2) break;
          await deskPage.evaluate((to: number) => window.scrollTo({ top: to, behavior: "instant" }), y);
          await deskPage.waitForTimeout(500);
          await dismissOverlays(deskPage);
          const name = `page-${s}.png`;
          await deskPage.screenshot({ path: join(brandDir, name) });
          screenshots.push(name);
        }
        await deskPage.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        if (evaluated.logo?.isWordmark) {
          try {
            wordmarkPng = await captureWordmarkTransparent(deskPage);
          } catch (err) {
            warnings.push(`Wordmark capture failed: ${errorMessage(err)}`);
          }
        }

        const phoneCtx = await browser.newContext({
          viewport: PHONE_VIEWPORT,
          deviceScaleFactor: 3,
          isMobile: true,
          colorScheme: "light",
          reducedMotion: "reduce",
        });
        try {
          const phonePage = await phoneCtx.newPage();
          const pRes = await phonePage.goto(item.url, { waitUntil: "load", timeout: 45_000 });
          if (pRes?.ok()) {
            await phonePage.waitForTimeout(1000);
            await dismissOverlays(phonePage);
            await phonePage.screenshot({ path: join(brandDir, "phone.png") });
            const pEval = await phonePage.evaluate(evaluateDomPage, SOCIAL_HOST_RE.source);
            phoneLogo = pEval.logo ? { x: pEval.logo.x, y: pEval.logo.y } : null;
          }
        } catch (err) {
          warnings.push(`Phone screenshot failed: ${errorMessage(err)}`);
        } finally {
          await phoneCtx.close();
        }
      } else {
        const slug = slugifyFileName(item.path, `page-${pages.length}`);
        const name = `page-${slug}.png`;
        await deskPage.screenshot({ path: join(brandDir, name) });
        screenshots.push(name);
      }

      const pageMediaIds: string[] = [];
      for (const svg of evaluated.inlineSvgs) {
        const buf = Buffer.from(svg.markup, "utf8");
        pageMediaIds.push(
          registerMediaBytes({
            buf,
            kind: "svg",
            source: "inline-svg",
            mime: "image/svg+xml",
            pagePath: item.path,
            width: svg.width,
            height: svg.height,
            context: svg.context,
          }),
        );
      }

      for (const ref of evaluated.mediaRefs) {
        const existingHash = urlToHash.get(ref.url);
        if (existingHash) {
          const existing = mediaByHash.get(existingHash);
          if (existing) {
            if (!existing.pages.includes(item.path)) existing.pages.push(item.path);
            pageMediaIds.push(existing.id);
            continue;
          }
        }
        if (mediaBytesUsed >= maxMediaBytes) {
          warnings.push(`Media budget reached (${opts.maxMediaMb} MB); skipped remaining external assets.`);
          break;
        }
        try {
          const res = await deskPage.request.get(ref.url, { timeout: 10_000 });
          if (!res.ok()) continue;
          const mime = (res.headers()["content-type"] ?? "").split(";")[0].trim() || "application/octet-stream";
          const contentLen = Number(res.headers()["content-length"] ?? "0");
          if (contentLen > 0 && mediaBytesUsed + contentLen > maxMediaBytes) {
            warnings.push(`Skipped ${ref.url}: exceeds --max-media-mb (${opts.maxMediaMb} MB).`);
            continue;
          }
          const buf = await res.body();
          if (mediaBytesUsed + buf.byteLength > maxMediaBytes) {
            warnings.push(`Skipped ${ref.url}: exceeds --max-media-mb (${opts.maxMediaMb} MB).`);
            continue;
          }
          mediaBytesUsed += buf.byteLength;
          const kind = ref.kindHint ?? extractMediaKindFromUrlOrMime(ref.url, mime);
          pageMediaIds.push(
            registerMediaBytes({
              buf,
              kind,
              source: ref.source,
              mime,
              pagePath: item.path,
              url: ref.url,
              alt: ref.alt,
              context: ref.context,
            }),
          );
        } catch {}
      }

      for (const dmUrl of evaluated.designMdLinks) {
        await recordDesignMdUrl(dmUrl);
      }

      const fontCssAll = [...stylesheets.entries()].map(([url, css]) => ({ base: url, css }));
      fontCssAll.push({ base: item.url, css: evaluated.inlineStyles });
      for (const { base, css } of fontCssAll) {
        for (const font of extractFontUrlsFromCss(css, base)) {
          if (fontFaces.some((f) => f.family === font.family && f.weight === font.weight)) continue;
          if (mediaBytesUsed >= maxMediaBytes) break;
          try {
            const res = await deskPage.request.get(font.url, { timeout: 10_000 });
            if (!res.ok()) continue;
            const buf = await res.body();
            if (mediaBytesUsed + buf.byteLength > maxMediaBytes) continue;
            mediaBytesUsed += buf.byteLength;
            const mime = (res.headers()["content-type"] ?? "font/woff2").split(";")[0];
            const ext = extForMedia(font.url, mime, "font");
            const fileName = `font-${fontFaces.length}${ext}`;
            writeFileSync(join(brandDir, fileName), buf);
            fontFaces.push({ family: font.family, file: fileName, weight: font.weight });
            pageMediaIds.push(
              registerMediaBytes({
                buf,
                kind: "font",
                source: "font",
                mime,
                pagePath: item.path,
                url: font.url,
                context: font.family,
              }),
            );
          } catch {}
        }
      }

      const normalizedLinks: string[] = [];
      for (const rawLink of evaluated.links) {
        const norm = normalizeSameDomainUrl(rawLink, new URL(item.url), origin);
        if (!norm) {
          if (isRemoteUrl(rawLink) && !rawLink.startsWith(origin)) {
            skippedUrls.push({ url: rawLink, reason: "off-domain" });
          }
          continue;
        }
        normalizedLinks.push(norm.url);
        if (queued.has(norm.url)) continue;
        if (!isHtmlCandidateUrl(norm.url) || MEDIA_EXT_RE.test(norm.url)) {
          skippedUrls.push({ url: norm.url, reason: "non-html" });
          continue;
        }
        if (item.depth + 1 > opts.depth) {
          skippedUrls.push({ url: norm.url, reason: "max-depth" });
          continue;
        }
        if (!matchesPathFilters(norm.path, includeRe, excludeRe)) {
          skippedUrls.push({ url: norm.url, reason: "filtered" });
          continue;
        }
        if (queued.size >= opts.maxPages * 3) {
          skippedUrls.push({ url: norm.url, reason: "max-pages" });
          continue;
        }
        queued.add(norm.url);
        queue.push({ ...norm, depth: item.depth + 1 });
      }

      pages.push({
        url: item.url,
        path: item.path,
        status,
        depth: item.depth,
        title: evaluated.title,
        description: evaluated.description,
        siteName: evaluated.siteName,
        dark: evaluated.dark,
        screenshots,
        links: Array.from(new Set(normalizedLinks)),
        rawCssVars: evaluated.rawCssVars,
        colorVotes: evaluated.colorVotes,
        surfaceBg: evaluated.surfaceBg,
        inkColor: evaluated.inkColor,
        typeSamples: evaluated.typeSamples,
        spacings: evaluated.spacings,
        radii: evaluated.radii,
        motionSamples: evaluated.motionSamples,
        components: evaluated.components,
        strings: evaluated.strings,
        mediaIds: Array.from(new Set(pageMediaIds)),
        designMdUrls: evaluated.designMdLinks,
      });
    }

    if (homeEval) {
      const logoResult = await processLogoCandidates({
        browser,
        page: deskPage,
        siteUrl: seedUrl,
        homeEval,
        phoneLogo,
        wordmarkPng,
        brandDir,
        warnings,
      });
      logoMeta = logoResult.logoMeta;
      if (logoMeta) {
        logoMeta.fontFaces = fontFaces;
      }
      if (logoResult.trimmedWordmark && pages[0]) {
        const id = registerMediaBytes({
          buf: logoResult.trimmedWordmark.buf,
          kind: "image",
          source: "img",
          mime: "image/png",
          pagePath: pages[0].path,
          width: logoResult.trimmedWordmark.width,
          height: logoResult.trimmedWordmark.height,
          context: "navbar wordmark",
        });
        if (!pages[0].mediaIds.includes(id)) pages[0].mediaIds.push(id);
      }
    }
  } finally {
    await deskCtx.close();
    await browser.close();
  }

  const report: SiteReport = {
    version: 1,
    targetUrl: seedUrl.href,
    domain: stripWww(seedUrl.hostname),
    crawledAt: new Date().toISOString(),
    maxPages: opts.maxPages,
    maxDepth: opts.depth,
    pagesVisited: pages.length,
    pagesSkipped: skippedUrls.length,
    pages,
    skippedUrls,
    strings: dedupeAndMergeStrings(pages),
    media: Array.from(mediaByHash.values()),
    designMdSources,
    ecosystem: probeEcosystem(opts.useStitch, opts.stitchProjectId),
  };

  return { ok: true, report, logoMeta, warnings };
}

export async function runExtractCli(argv: string[]): Promise<number> {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(EXTRACT_RUN_HELP_TEXT);
    return 0;
  }

  const parsed = parseExtractRunArgs(argv);
  if (!parsed.ok) {
    return emitExtractError(parsed.error, jsonFlag);
  }
  const opts = parsed.value;
  const started = Date.now();

  const isSnapshotMode = Boolean(opts.fromSnapshot || opts.useStdin);
  if (!isSnapshotMode && !opts.url) {
    return emitExtractError(
      {
        error: "No --url, --from-snapshot, or --stdin specified",
        code: "usage",
        hint: "Run: viral-hook extract run --url https://example.com --out ./site (or pass --from-snapshot <file> / --stdin)",
      },
      opts.json,
    );
  }

  let seedUrl: URL | undefined;
  if (opts.url) {
    try {
      seedUrl = normalizeUrlOrThrow(opts.url);
    } catch (err) {
      return emitExtractError(
        {
          error: `Invalid --url "${opts.url}": ${errorMessage(err)}`,
          code: "usage",
          hint: "Pass an http:// or https:// URL (e.g. --url https://example.com).",
        },
        opts.json,
      );
    }
  }

  let includeRe: RegExp | undefined;
  let excludeRe: RegExp | undefined;
  try {
    includeRe = compileOptionalRegex(opts.include, "--include");
    excludeRe = compileOptionalRegex(opts.exclude, "--exclude");
  } catch (err) {
    return emitExtractError(
      { error: errorMessage(err), code: "usage", hint: "Pass a valid JavaScript regular expression." },
      opts.json,
    );
  }

  const outAbs = resolve(opts.outDir);
  if (opts.dryRun) {
    const ecosystem = probeEcosystem(opts.useStitch, opts.stitchProjectId);
    const plannedOutputs = [
      join(outAbs, "site-report.json"),
      join(outAbs, "strings.json"),
      join(outAbs, "media", "manifest.json"),
      join(outAbs, "media", "CLASSIFY.md"),
      join(outAbs, "DESIGN.md"),
      join(outAbs, "BRAND-AUDIT.md"),
      join(outAbs, "src", "brand.json"),
      join(outAbs, "public", "brand", "site.json"),
      ...opts.exportFormats.map((f) => join(outAbs, exportFilenameForFormat(f))),
    ];
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            mode: isSnapshotMode ? "snapshot" : "playwright",
            targetUrl: seedUrl?.href ?? null,
            outDir: outAbs,
            projectDir: resolve(opts.projectDir),
            limits: {
              maxPages: opts.maxPages,
              maxDepth: opts.depth,
              maxMediaMb: opts.maxMediaMb,
              include: opts.include ?? null,
              exclude: opts.exclude ?? null,
            },
            importDesignMd: opts.importDesignMd,
            exportFormats: opts.exportFormats,
            force: opts.force,
            outputs: plannedOutputs,
            ecosystem,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: ${isSnapshotMode ? "snapshot ingest" : `crawl ${seedUrl?.href}`}`);
      console.log(`limits: maxPages=${opts.maxPages}, depth=${opts.depth}, maxMediaMb=${opts.maxMediaMb}`);
      console.log(`out: ${outAbs}`);
      console.log(
        `ecosystem: designmd=${ecosystem.designmd ? "ok" : "missing"}, raea=${ecosystem.raea ? "ok" : "missing"}, gemini-api=${ecosystem.geminiApi ? "ok" : "missing"}, stitchRequested=${ecosystem.stitchRequested}`,
      );
      console.log(`outputs: ${plannedOutputs.join(", ")}`);
    }
    return 0;
  }

  const extraDesignMdSources: DesignMdSource[] = [];
  for (const src of opts.importDesignMd) {
    try {
      extraDesignMdSources.push(await loadDesignMdSource(src));
    } catch (err) {
      return emitExtractError(
        {
          error: `Failed loading --import-design-md "${src}": ${errorMessage(err)}`,
          code: "io",
          hint: "Pass a readable local DESIGN.md file or an HTTP 200 Markdown/YAML URL.",
        },
        opts.json,
      );
    }
  }

  let report: SiteReport;
  let logoMeta: LogoMeta | undefined;
  let warnings: string[] = [];

  if (isSnapshotMode) {
    const input = readInputText(
      opts.fromSnapshot,
      opts.useStdin,
      "Run: cat snapshot.json | viral-hook extract run --stdin --out ./site",
    );
    if (!input.ok) {
      return emitExtractError(input.error, opts.json);
    }
    try {
      report = normalizeSnapshotToSiteReport(JSON.parse(input.text), opts);
    } catch (err) {
      return emitExtractError(
        {
          error: `Invalid snapshot JSON: ${errorMessage(err)}`,
          code: "parse",
          hint: "Pass a SiteReport JSON or { targetUrl, pages: [...], media?: [...], designMdSources?: [...] }.",
        },
        opts.json,
      );
    }
  } else {
    const crawled = await crawlSiteWithPlaywright(opts, seedUrl!, includeRe, excludeRe);
    if (!crawled.ok) {
      return emitExtractError(crawled.error, opts.json);
    }
    report = crawled.report;
    logoMeta = crawled.logoMeta;
    warnings = crawled.warnings;
  }

  const finalized = finalizeExtraction(report, {
    outDir: outAbs,
    force: opts.force,
    exportFormats: opts.exportFormats,
    extraDesignMdSources,
    logoMeta,
    stitchRequested: opts.useStitch,
    stitchProjectId: opts.stitchProjectId,
    durationMs: Date.now() - started,
    warnings,
  });

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: finalized.exportErrors.length === 0,
          domain: finalized.report.domain,
          targetUrl: finalized.report.targetUrl,
          pagesVisited: finalized.report.pagesVisited,
          pagesSkipped: finalized.report.pagesSkipped,
          stringsCount: finalized.stringsCount,
          mediaTotal: finalized.mediaTotal,
          mediaUnclassified: finalized.mediaUnclassified,
          designMdLint: {
            available: finalized.lint.available,
            ok: finalized.lint.ok,
            errors: finalized.lint.errors,
            warnings: finalized.lint.warnings,
            infos: finalized.lint.infos,
          },
          exportedFiles: finalized.exportedFiles,
          exportErrors: finalized.exportErrors,
          outputs: finalized.outputs,
          ecosystem: finalized.report.ecosystem,
          warnings: finalized.warnings,
          durationMs: finalized.durationMs,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `${finalized.report.domain}: ${finalized.report.pagesVisited} page(s) visited, ${finalized.report.pagesSkipped} skipped, ${finalized.stringsCount} strings, ${finalized.mediaTotal} media (${finalized.mediaUnclassified} unclassified)`,
    );
    console.log(
      `DESIGN.md lint: ${finalized.lint.available ? `${finalized.lint.errors} error(s), ${finalized.lint.warnings} warning(s)` : "unavailable"}`,
    );
    console.log(
      `outputs: ${finalized.outputs.designMd}, ${finalized.outputs.siteReport}, ${finalized.outputs.mediaManifest}`,
    );
    if (finalized.exportedFiles.length > 0) console.log(`exports: ${finalized.exportedFiles.join(", ")}`);
    console.log(`duration: ${finalized.durationMs}ms`);
    for (const w of finalized.warnings) console.log(`warning: ${w}`);
  }

  return finalized.exportErrors.length > 0 ? 2 : 0;
}

export function runExtractStatusCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(EXTRACT_STATUS_HELP_TEXT);
    return 0;
  }

  let dir = ".";
  let json = jsonFlag;
  const hint = "Run: viral-hook extract status --dir ./site --json";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dir": {
        const val = readRequiredFlagValue(argv, i, "--dir", hint, json);
        if (!val.ok) return emitExtractError(val.error, json);
        dir = val.value;
        i += 1;
        break;
      }
      case "--json":
        json = true;
        break;
      default:
        return emitExtractError(
          { error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` },
          json,
        );
    }
  }

  const absDir = resolve(dir);
  const reportPath = join(absDir, "site-report.json");
  const manifestPath = join(absDir, "media", "manifest.json");
  const stringsPath = join(absDir, "strings.json");
  const designMdPath = join(absDir, "DESIGN.md");

  if (!existsSync(reportPath) && !existsSync(manifestPath) && !existsSync(designMdPath)) {
    return emitExtractError(
      {
        error: `No extraction artifacts found in "${absDir}"`,
        code: "io",
        hint: `Run: viral-hook extract run --url https://example.com --out "${absDir}"`,
      },
      json,
    );
  }

  let domain: string | null = null;
  let targetUrl: string | null = null;
  let pagesVisited = 0;
  let pagesSkipped = 0;
  if (existsSync(reportPath)) {
    try {
      const report = JSON.parse(readFileSync(reportPath, "utf8")) as Partial<SiteReport>;
      domain = report.domain ?? null;
      targetUrl = report.targetUrl ?? null;
      pagesVisited = report.pagesVisited ?? report.pages?.length ?? 0;
      pagesSkipped = report.pagesSkipped ?? report.skippedUrls?.length ?? 0;
    } catch (err) {
      return emitExtractError(
        { error: `Failed parsing "${reportPath}": ${errorMessage(err)}`, code: "parse", hint },
        json,
      );
    }
  }

  let stringsCount = 0;
  if (existsSync(stringsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(stringsPath, "utf8")) as { count?: number; strings?: unknown[] };
      stringsCount = typeof parsed.count === "number" ? parsed.count : (parsed.strings?.length ?? 0);
    } catch {
      stringsCount = 0;
    }
  }

  const items = readExistingManifestItems(manifestPath).items;
  const byKind: Record<string, number> = {};
  const byCategory: Record<string, number> = {};
  let unclassified = 0;
  for (const item of items) {
    byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
    byCategory[item.classification] = (byCategory[item.classification] ?? 0) + 1;
    if (item.classification === "unclassified") unclassified += 1;
  }

  const designExists = existsSync(designMdPath);
  const lint = designExists ? lintDesignMdFile(designMdPath) : null;

  const summary = {
    dir: absDir,
    domain,
    targetUrl,
    pagesVisited,
    pagesSkipped,
    stringsCount,
    media: {
      total: items.length,
      classified: items.length - unclassified,
      unclassified,
      byKind,
      byCategory,
    },
    designMd: {
      exists: designExists,
      path: designMdPath,
      lint: lint
        ? {
            available: lint.available,
            ok: lint.ok,
            errors: lint.errors,
            warnings: lint.warnings,
            infos: lint.infos,
          }
        : null,
    },
  };

  if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`dir: ${absDir}`);
    if (domain) console.log(`domain: ${domain} (${targetUrl ?? ""})`);
    console.log(`pages: ${pagesVisited} visited, ${pagesSkipped} skipped`);
    console.log(`strings: ${stringsCount}`);
    console.log(
      `media: ${items.length} total (${items.length - unclassified} classified, ${unclassified} unclassified)`,
    );
    console.log(
      `DESIGN.md: ${designExists ? (lint?.available ? `${lint.errors} error(s), ${lint.warnings} warning(s)` : "exists (lint unavailable)") : "missing"}`,
    );
  }
  return 0;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "status") {
    process.exit(runExtractStatusCli(args.slice(1)));
  } else if (args[0] === "run") {
    process.exit(await runExtractCli(args.slice(1)));
  } else {
    process.exit(await runExtractCli(args));
  }
}
