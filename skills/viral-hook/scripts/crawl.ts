import { dirname } from "node:path";

export type StringRole =
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "nav"
  | "button"
  | "link"
  | "label"
  | "body"
  | "code"
  | "meta"
  | "alt"
  | "placeholder";

export type ExtractedString = {
  id: string;
  text: string;
  role: StringRole;
  count: number;
  pages: string[];
  sampleContext?: string;
};

export type MediaKind = "svg" | "image" | "video" | "audio" | "font" | "document" | "other";

export type MediaSource =
  | "inline-svg"
  | "img"
  | "picture"
  | "css-bg"
  | "video"
  | "video-poster"
  | "audio"
  | "link"
  | "icon"
  | "font";

export const MEDIA_CATEGORIES = [
  "unclassified",
  "logo-mark",
  "logo-wordmark",
  "icon-ui",
  "illustration",
  "hero-photo",
  "product-screenshot",
  "avatar",
  "background",
  "video-clip",
  "audio-track",
  "document",
  "font",
  "decorative",
  "social-badge",
  "other",
] as const;

export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

export const MEDIA_CATEGORY_SET = new Set<MediaCategory>(MEDIA_CATEGORIES);

export type MediaItem = {
  id: string;
  sha256: string;
  kind: MediaKind;
  source: MediaSource;
  url?: string;
  localPath: string;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  ratio?: number;
  alt?: string;
  context?: string;
  pages: string[];
  classification: MediaCategory;
  confidence?: number;
  videoRole?: string;
  notes?: string;
};

export type RawColorVote = {
  hex: string;
  score: number;
  roleHint?: string;
};

export type RawTypeSample = {
  role: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: number;
  lineHeight: string;
  letterSpacing?: string;
};

export type RawComponentSample = {
  name: string;
  backgroundColor?: string;
  textColor?: string;
  rounded?: string;
  padding?: string;
  height?: string;
};

export type RawMotionSample = {
  duration: string;
  delay: string;
  timingFunction: string;
  source?: string;
};

export type PageExtract = {
  url: string;
  path: string;
  status: number;
  depth: number;
  title: string;
  description: string;
  siteName: string;
  dark: boolean;
  screenshots: string[];
  links: string[];
  rawCssVars: Record<string, string>;
  colorVotes: RawColorVote[];
  surfaceBg: string;
  inkColor: string;
  typeSamples: RawTypeSample[];
  spacings: string[];
  radii: string[];
  motionSamples: RawMotionSample[];
  components: RawComponentSample[];
  strings: Array<{ text: string; role: StringRole; context?: string }>;
  mediaIds: string[];
  designMdUrls: string[];
  error?: string;
};

export type DesignMdSource = {
  origin: string;
  kind: "remote" | "local" | "stdin" | "synthesized";
  bytes: number;
  content: string;
};

export type EcosystemStatus = {
  designmd: boolean;
  stitchRequested: boolean;
  stitchProjectId?: string;
  stitchNotes?: string;
  geminiApi: boolean;
  raea: boolean;
};

export type SiteReport = {
  version: 1;
  targetUrl: string;
  domain: string;
  crawledAt: string;
  maxPages: number;
  maxDepth: number;
  pagesVisited: number;
  pagesSkipped: number;
  pages: PageExtract[];
  skippedUrls: Array<{ url: string; reason: string }>;
  strings: ExtractedString[];
  media: MediaItem[];
  designMdSources: DesignMdSource[];
  ecosystem: EcosystemStatus;
};

export type MediaClassificationPatch = {
  id: string;
  classification: MediaCategory;
  confidence?: number;
  videoRole?: string;
  notes?: string;
};

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "ref"]);

const NON_HTML_EXTENSIONS = new Set([
  ".pdf",
  ".zip",
  ".gz",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".gif",
  ".svg",
  ".mp4",
  ".webm",
  ".mov",
  ".mp3",
  ".wav",
  ".ogg",
  ".woff2",
  ".woff",
  ".ttf",
  ".otf",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".xml",
  ".ico",
  ".txt",
]);

const EXTENSION_MEDIA_KIND: Record<string, MediaKind> = {
  ".svg": "svg",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".avif": "image",
  ".gif": "image",
  ".ico": "image",
  ".bmp": "image",
  ".tiff": "image",
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
  ".m4v": "video",
  ".ogv": "video",
  ".mp3": "audio",
  ".wav": "audio",
  ".ogg": "audio",
  ".m4a": "audio",
  ".aac": "audio",
  ".flac": "audio",
  ".woff2": "font",
  ".woff": "font",
  ".ttf": "font",
  ".otf": "font",
  ".eot": "font",
  ".pdf": "document",
  ".doc": "document",
  ".docx": "document",
  ".xls": "document",
  ".xlsx": "document",
  ".ppt": "document",
  ".pptx": "document",
  ".csv": "document",
  ".txt": "document",
};

const STRING_ROLE_PRIORITY: Record<StringRole, number> = {
  h1: 0,
  h2: 1,
  h3: 2,
  h4: 3,
  nav: 4,
  button: 5,
  label: 6,
  link: 7,
  meta: 8,
  alt: 9,
  placeholder: 10,
  code: 11,
  body: 12,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getPathname(url: string): string {
  try {
    return new URL(url, "https://example.invalid").pathname;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? "";
  }
}

function getLowerExtension(url: string): string {
  const pathname = getPathname(url).toLowerCase();
  const slash = pathname.lastIndexOf("/");
  const base = slash >= 0 ? pathname.slice(slash + 1) : pathname;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function testRegexPure(re: RegExp, value: string): boolean {
  if (!re.global && !re.sticky) {
    return re.test(value);
  }
  return new RegExp(re.source, re.flags.replace(/[gy]/g, "")).test(value);
}

export function normalizeSameDomainUrl(raw: string, base: URL, origin: string): { url: string; path: string } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) return null;
  if (/^(mailto|tel|javascript|data):/i.test(trimmed)) return null;

  let targetOrigin: string;
  let parsed: URL;
  try {
    targetOrigin = new URL(origin).origin;
    parsed = new URL(trimmed, base);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.origin !== targetOrigin) return null;

  parsed.hash = "";
  for (const key of Array.from(parsed.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();

  if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  }

  return {
    url: parsed.toString(),
    path: `${parsed.pathname}${parsed.search}`,
  };
}

export function isHtmlCandidateUrl(url: string): boolean {
  const ext = getLowerExtension(url);
  return ext.length === 0 || !NON_HTML_EXTENSIONS.has(ext);
}

export function matchesPathFilters(path: string, include?: RegExp, exclude?: RegExp): boolean {
  if (include && !testRegexPure(include, path)) return false;
  if (exclude && testRegexPure(exclude, path)) return false;
  return true;
}

export function extractMediaKindFromUrlOrMime(url: string, mime?: string): MediaKind {
  if (mime) {
    const lower = mime.toLowerCase();
    if (lower.includes("svg")) return "svg";
    if (lower.startsWith("image/")) return "image";
    if (lower.startsWith("video/")) return "video";
    if (lower.startsWith("audio/")) return "audio";
    if (lower.startsWith("font/") || /woff|truetype|opentype/.test(lower)) return "font";
    if (lower === "application/pdf" || lower.startsWith("text/") || /msword|officedocument/.test(lower)) {
      return "document";
    }
  }
  return EXTENSION_MEDIA_KIND[getLowerExtension(url)] ?? "other";
}

export function parseSitemapUrls(xml: string, origin: string): string[] {
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return [];
  }
  const found = new Set<string>();
  const locRe = /<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))\s*<\/loc>/gi;
  let match: RegExpExecArray | null = locRe.exec(xml);
  while (match !== null) {
    const raw = decodeXmlEntities((match[1] ?? match[2] ?? "").trim());
    const norm = normalizeSameDomainUrl(raw, base, base.origin);
    if (norm && isHtmlCandidateUrl(norm.url)) {
      found.add(norm.url);
    }
    match = locRe.exec(xml);
  }
  return Array.from(found).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function slugifyFileName(input: string, fallback: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : fallback;
}

export function dedupeAndMergeStrings(pages: PageExtract[]): ExtractedString[] {
  const map = new Map<
    string,
    { text: string; role: StringRole; count: number; pages: Set<string>; context?: string }
  >();

  for (const page of pages) {
    for (const entry of page.strings) {
      const text = entry.text.replace(/\s+/g, " ").trim();
      if (text.length === 0) continue;
      const existing = map.get(text);
      if (!existing) {
        map.set(text, {
          text,
          role: entry.role,
          count: 1,
          pages: new Set([page.path]),
          context: entry.context,
        });
        continue;
      }
      existing.count += 1;
      existing.pages.add(page.path);
      if (STRING_ROLE_PRIORITY[entry.role] < STRING_ROLE_PRIORITY[existing.role]) {
        existing.role = entry.role;
        if (entry.context) existing.context = entry.context;
      } else if (!existing.context && entry.context) {
        existing.context = entry.context;
      }
    }
  }

  return Array.from(map.values())
    .toSorted((a, b) => {
      const byRole = STRING_ROLE_PRIORITY[a.role] - STRING_ROLE_PRIORITY[b.role];
      if (byRole !== 0) return byRole;
      if (b.count !== a.count) return b.count - a.count;
      return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
    })
    .map((entry, idx) => ({
      id: `str-${String(idx + 1).padStart(4, "0")}`,
      text: entry.text,
      role: entry.role,
      count: entry.count,
      pages: Array.from(entry.pages).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      ...(entry.context ? { sampleContext: entry.context } : {}),
    }));
}

function mergeClassificationFields(
  a: MediaItem,
  b: MediaItem,
): Pick<MediaItem, "classification" | "confidence" | "videoRole" | "notes"> {
  const aClassified = a.classification !== "unclassified";
  const bClassified = b.classification !== "unclassified";
  if (bClassified && (!aClassified || (b.confidence ?? 0) > (a.confidence ?? 0))) {
    return {
      classification: b.classification,
      confidence: b.confidence ?? a.confidence,
      videoRole: b.videoRole ?? a.videoRole,
      notes: b.notes ?? a.notes,
    };
  }
  return {
    classification: a.classification,
    confidence: a.confidence ?? b.confidence,
    videoRole: a.videoRole ?? b.videoRole,
    notes: a.notes ?? b.notes,
  };
}

export function dedupeMediaItems(items: MediaItem[]): MediaItem[] {
  const byHash = new Map<string, MediaItem>();

  for (const item of items) {
    const existing = byHash.get(item.sha256);
    if (!existing) {
      byHash.set(item.sha256, {
        ...item,
        pages: Array.from(new Set(item.pages)).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      });
      continue;
    }
    const mergedPages = Array.from(new Set([...existing.pages, ...item.pages])).toSorted((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const cls = mergeClassificationFields(existing, item);
    byHash.set(item.sha256, {
      ...existing,
      url: existing.url ?? item.url,
      localPath: existing.localPath || item.localPath,
      width: existing.width ?? item.width,
      height: existing.height ?? item.height,
      ratio: existing.ratio ?? item.ratio,
      alt: existing.alt ?? item.alt,
      context: existing.context ?? item.context,
      pages: mergedPages,
      classification: cls.classification,
      ...(cls.confidence !== undefined ? { confidence: cls.confidence } : {}),
      ...(cls.videoRole !== undefined ? { videoRole: cls.videoRole } : {}),
      ...(cls.notes !== undefined ? { notes: cls.notes } : {}),
    });
  }

  return Array.from(byHash.values());
}

function validDims(width: number, height: number): { width?: number; height?: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {};
  }
  return { width: Math.round(width), height: Math.round(height) };
}

function parseSvgLength(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw);
  if (!match) return undefined;
  const value = Math.round(Number(match[1]));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function readSvgAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

function probeJpegDimensions(buf: Buffer): { width?: number; height?: number } {
  let offset = 2;
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) return {};
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) return {};
    const marker = buf[offset++];
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return {};
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buf.length) return {};
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return {};
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) return {};
      return validDims(buf.readUInt16BE(offset + 5), buf.readUInt16BE(offset + 3));
    }
    offset += segLen;
  }
  return {};
}

function probeSvgDimensions(buf: Buffer): { width?: number; height?: number } {
  const text = buf.toString("utf8").replace(/^\uFEFF/, "");
  const openTag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!openTag) return {};
  const width = parseSvgLength(readSvgAttr(openTag, "width"));
  const height = parseSvgLength(readSvgAttr(openTag, "height"));
  if (width !== undefined && height !== undefined) {
    return { width, height };
  }
  const viewBox = readSvgAttr(openTag, "viewBox");
  if (!viewBox) return {};
  const parts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return {};
  return validDims(parts[2], parts[3]);
}

function probePngDimensions(buf: Buffer): { width?: number; height?: number } {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a ||
    buf.toString("ascii", 12, 16) !== "IHDR"
  ) {
    return {};
  }
  return validDims(buf.readUInt32BE(16), buf.readUInt32BE(20));
}

function probeGifDimensions(buf: Buffer): { width?: number; height?: number } {
  if (buf.length < 10) return {};
  const sig = buf.toString("ascii", 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return {};
  return validDims(buf.readUInt16LE(6), buf.readUInt16LE(8));
}

function probeWebpDimensions(buf: Buffer): { width?: number; height?: number } {
  if (buf.length < 16 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") {
    return {};
  }
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8X" && buf.length >= 30) {
    return validDims(1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3));
  }
  if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    return validDims(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
  }
  if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    return validDims(buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff);
  }
  return {};
}

function probeIcoDimensions(buf: Buffer): { width?: number; height?: number } {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return {};
  const count = buf.readUInt16LE(4);
  let bestW = 0;
  let bestH = 0;
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    if (entry + 16 > buf.length) break;
    const w = buf[entry] === 0 ? 256 : buf[entry];
    const h = buf[entry + 1] === 0 ? 256 : buf[entry + 1];
    if (w * h > bestW * bestH || (w * h === bestW * bestH && Math.max(w, h) > Math.max(bestW, bestH))) {
      bestW = w;
      bestH = h;
    }
  }
  return validDims(bestW, bestH);
}

export function probeImageDimensions(buf: Buffer, mime: string): { width?: number; height?: number } {
  if (buf.length === 0) return {};

  const png = probePngDimensions(buf);
  if (png.width) return png;

  const gif = probeGifDimensions(buf);
  if (gif.width) return gif;

  const webp = probeWebpDimensions(buf);
  if (webp.width) return webp;

  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    return probeJpegDimensions(buf);
  }

  const ico = probeIcoDimensions(buf);
  if (ico.width) return ico;

  const lowerMime = mime.toLowerCase();
  if (lowerMime.includes("svg")) {
    return probeSvgDimensions(buf);
  }
  const head = buf
    .subarray(0, 128)
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  if (head.startsWith("<svg") || head.startsWith("<?xml")) {
    return probeSvgDimensions(buf);
  }

  return {};
}

export function parseMediaClassifications(raw: unknown): MediaClassificationPatch[] {
  let list: unknown;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (isRecord(raw) && Array.isArray(raw.items)) {
    list = raw.items;
  } else {
    throw new Error("Expected a JSON array or an object with an items array");
  }

  return (list as unknown[]).map((entry, idx) => {
    const prefix = `items[${idx}]`;
    if (!isRecord(entry)) {
      throw new Error(`${prefix} must be an object`);
    }
    if (typeof entry.id !== "string" || entry.id.trim().length === 0) {
      throw new Error(`${prefix}.id must be a non-empty string`);
    }
    if (typeof entry.classification !== "string" || !MEDIA_CATEGORY_SET.has(entry.classification as MediaCategory)) {
      throw new Error(`${prefix}.classification must be one of: ${MEDIA_CATEGORIES.join(", ")}`);
    }
    if (entry.confidence !== undefined) {
      if (
        typeof entry.confidence !== "number" ||
        !Number.isFinite(entry.confidence) ||
        entry.confidence < 0 ||
        entry.confidence > 1
      ) {
        throw new Error(`${prefix}.confidence must be a finite number between 0 and 1`);
      }
    }
    if (entry.videoRole !== undefined && typeof entry.videoRole !== "string") {
      throw new Error(`${prefix}.videoRole must be a string`);
    }
    if (entry.notes !== undefined && typeof entry.notes !== "string") {
      throw new Error(`${prefix}.notes must be a string`);
    }
    const patch: MediaClassificationPatch = {
      id: entry.id.trim(),
      classification: entry.classification as MediaCategory,
    };
    if (entry.confidence !== undefined) patch.confidence = entry.confidence;
    if (entry.videoRole !== undefined) patch.videoRole = entry.videoRole.trim();
    if (entry.notes !== undefined) patch.notes = entry.notes.trim();
    return patch;
  });
}

export function applyMediaClassifications(
  media: MediaItem[],
  patches: MediaClassificationPatch[],
): { updated: MediaItem[]; matched: number; unknownIds: string[] } {
  const validIds = new Set(media.map((m) => m.id));
  const patchById = new Map<string, MediaClassificationPatch>();
  const unknownSet = new Set<string>();

  for (const patch of patches) {
    if (!validIds.has(patch.id)) {
      unknownSet.add(patch.id);
      continue;
    }
    patchById.set(patch.id, patch);
  }

  const updated = media.map((item) => {
    const patch = patchById.get(item.id);
    if (!patch) {
      return { ...item, pages: [...item.pages] };
    }
    return {
      ...item,
      pages: [...item.pages],
      classification: patch.classification,
      ...(patch.confidence !== undefined ? { confidence: patch.confidence } : {}),
      ...(patch.videoRole !== undefined ? { videoRole: patch.videoRole } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    };
  });

  return {
    updated,
    matched: patchById.size,
    unknownIds: Array.from(unknownSet),
  };
}

export function preserveExistingClassifications(incoming: MediaItem[], existing: MediaItem[]): MediaItem[] {
  const classifiedByHash = new Map<string, MediaItem>();
  for (const item of existing) {
    if (item.classification !== "unclassified") {
      classifiedByHash.set(item.sha256, item);
    }
  }

  return incoming.map((item) => {
    if (item.classification !== "unclassified") {
      return { ...item, pages: [...item.pages] };
    }
    const prior = classifiedByHash.get(item.sha256);
    if (!prior) {
      return { ...item, pages: [...item.pages] };
    }
    return {
      ...item,
      pages: [...item.pages],
      classification: prior.classification,
      ...(prior.confidence !== undefined ? { confidence: prior.confidence } : {}),
      ...(prior.videoRole !== undefined ? { videoRole: prior.videoRole } : {}),
      ...(prior.notes !== undefined ? { notes: prior.notes } : {}),
    };
  });
}

export function buildMediaClassifyPrompt(report: SiteReport, manifestPath: string): string {
  const unclassified = report.media.filter((item) => item.classification === "unclassified");
  const outDir = dirname(dirname(manifestPath)).replace(/\\/g, "/") || ".";
  const maxListed = 100;
  const rows = unclassified.slice(0, maxListed).map((item) => {
    const dims = item.width && item.height ? `${item.width}x${item.height}` : "unknown";
    const meta = [item.alt ? `alt="${item.alt}"` : "", item.context ? `ctx="${item.context}"` : ""]
      .filter(Boolean)
      .join(" ");
    return `- ${item.id} | ${item.kind} (${item.source}) | ${dims} | ${item.localPath}${meta ? ` | ${meta}` : ""}`;
  });
  const remainder =
    unclassified.length > maxListed ? `\n- ...and ${unclassified.length - maxListed} more in ${manifestPath}` : "";

  return [
    `Classify ${unclassified.length} unclassified media asset(s) for ${report.domain} (out of ${report.media.length} total).`,
    `Manifest: ${manifestPath}`,
    `Allowed categories: ${MEDIA_CATEGORIES.join(", ")}`,
    `Inspect each file visually when possible (SVGs/images/posters/videos), assign one category, optional confidence (0..1), optional videoRole, and concise notes.`,
    `Unclassified items:`,
    ...rows,
    ...(remainder ? [remainder] : []),
    `Output JSON matching: { "items": [{ "id": "med-0001", "classification": "logo-mark", "confidence": 0.95, "videoRole": "corner-pin", "notes": "short reason" }] }`,
    `Apply with: bun skills/viral-hook/scripts/viral-hook.ts media apply --dir ${outDir} --stdin`,
  ].join("\n");
}
