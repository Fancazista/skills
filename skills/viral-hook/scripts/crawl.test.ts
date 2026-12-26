import { describe, expect, test } from "bun:test";
import {
  MEDIA_CATEGORIES,
  applyMediaClassifications,
  buildMediaClassifyPrompt,
  dedupeAndMergeStrings,
  dedupeMediaItems,
  extractMediaKindFromUrlOrMime,
  isHtmlCandidateUrl,
  matchesPathFilters,
  normalizeSameDomainUrl,
  parseMediaClassifications,
  parseSitemapUrls,
  preserveExistingClassifications,
  probeImageDimensions,
  slugifyFileName,
  type MediaItem,
  type PageExtract,
  type SiteReport,
} from "./crawl";

function makePage(overrides: Partial<PageExtract> = {}): PageExtract {
  return {
    url: "https://example.com/",
    path: "/",
    status: 200,
    depth: 0,
    title: "Example",
    description: "Example description",
    siteName: "Example",
    dark: false,
    screenshots: [],
    links: [],
    rawCssVars: {},
    colorVotes: [],
    surfaceBg: "#ffffff",
    inkColor: "#111111",
    typeSamples: [],
    spacings: [],
    radii: [],
    motionSamples: [],
    components: [],
    strings: [],
    mediaIds: [],
    designMdUrls: [],
    ...overrides,
  };
}

function makeMedia(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: "med-0001",
    sha256: "abc123",
    kind: "image",
    source: "img",
    localPath: "media/hero.png",
    mime: "image/png",
    bytes: 1024,
    pages: ["/"],
    classification: "unclassified",
    ...overrides,
  };
}

describe("URL and filter helpers", () => {
  const base = new URL("https://example.com/docs/intro");
  const origin = "https://example.com";

  test("normalizeSameDomainUrl strips hash, tracking params, and trailing slash", () => {
    const out = normalizeSameDomainUrl("../pricing/?utm_source=x&plan=pro&fbclid=1&gclid=2&ref=nav#top", base, origin);
    expect(out).toEqual({
      url: "https://example.com/pricing?plan=pro",
      path: "/pricing?plan=pro",
    });
  });

  test("normalizeSameDomainUrl preserves root slash", () => {
    expect(normalizeSameDomainUrl("/", base, origin)).toEqual({
      url: "https://example.com/",
      path: "/",
    });
  });

  test("normalizeSameDomainUrl rejects off-origin and non-http schemes", () => {
    expect(normalizeSameDomainUrl("https://other.com/page", base, origin)).toBeNull();
    expect(normalizeSameDomainUrl("mailto:hi@example.com", base, origin)).toBeNull();
    expect(normalizeSameDomainUrl("tel:+15551234567", base, origin)).toBeNull();
    expect(normalizeSameDomainUrl("javascript:void(0)", base, origin)).toBeNull();
    expect(normalizeSameDomainUrl("data:image/png;base64,AAAA", base, origin)).toBeNull();
    expect(normalizeSameDomainUrl("#section", base, origin)).toBeNull();
  });

  test("isHtmlCandidateUrl rejects static and binary assets", () => {
    expect(isHtmlCandidateUrl("https://example.com/docs/getting-started")).toBe(true);
    expect(isHtmlCandidateUrl("https://example.com/")).toBe(true);
    expect(isHtmlCandidateUrl("https://example.com/assets/app.js")).toBe(false);
    expect(isHtmlCandidateUrl("https://example.com/assets/hero.webp?v=2")).toBe(false);
    expect(isHtmlCandidateUrl("https://example.com/files/deck.PDF")).toBe(false);
    expect(isHtmlCandidateUrl("https://example.com/feed.xml")).toBe(false);
  });

  test("matchesPathFilters enforces include and exclude without mutating global regexes", () => {
    const inc = /^\/docs\//g;
    const exc = /\/deprecated/g;
    expect(matchesPathFilters("/docs/api", inc, exc)).toBe(true);
    expect(matchesPathFilters("/docs/api", inc, exc)).toBe(true);
    expect(matchesPathFilters("/docs/deprecated/v1", inc, exc)).toBe(false);
    expect(matchesPathFilters("/blog/post", inc, exc)).toBe(false);
    expect(matchesPathFilters("/anything")).toBe(true);
  });

  test("extractMediaKindFromUrlOrMime prefers mime over extension", () => {
    expect(extractMediaKindFromUrlOrMime("https://example.com/asset?id=1", "image/svg+xml")).toBe("svg");
    expect(extractMediaKindFromUrlOrMime("https://example.com/hero.png")).toBe("image");
    expect(extractMediaKindFromUrlOrMime("https://example.com/demo.mp4")).toBe("video");
    expect(extractMediaKindFromUrlOrMime("https://example.com/theme.mp3")).toBe("audio");
    expect(extractMediaKindFromUrlOrMime("https://example.com/inter.woff2")).toBe("font");
    expect(extractMediaKindFromUrlOrMime("https://example.com/spec.pdf")).toBe("document");
    expect(extractMediaKindFromUrlOrMime("https://example.com/unknown.bin")).toBe("other");
  });

  test("parseSitemapUrls extracts unique same-origin HTML locations", () => {
    const xml = `
      <urlset>
        <url><loc>https://example.com/</loc></url>
        <url><loc>https://example.com/pricing/?utm_medium=s</loc></url>
        <url><loc>https://example.com/pricing</loc></url>
        <url><loc>https://example.com/logo.svg</loc></url>
        <url><loc>https://other.example/about</loc></url>
        <url><loc><![CDATA[https://example.com/docs/a&amp;b]]></loc></url>
      </urlset>
    `;
    expect(parseSitemapUrls(xml, "https://example.com")).toEqual([
      "https://example.com/",
      "https://example.com/docs/a&b",
      "https://example.com/pricing",
    ]);
  });

  test("slugifyFileName produces bounded safe kebab-case slugs", () => {
    expect(slugifyFileName("Hero Banner (v2)!.png", "asset")).toBe("hero-banner-v2-png");
    expect(slugifyFileName("!!!", "fallback")).toBe("fallback");
    const long = slugifyFileName("a".repeat(80), "asset");
    expect(long.length).toBeLessThanOrEqual(48);
  });
});

describe("string extraction and media manifest helpers", () => {
  test("dedupeAndMergeStrings collapses whitespace, promotes highest role, sums counts, and tracks pages", () => {
    const pages: PageExtract[] = [
      makePage({
        path: "/pricing",
        strings: [
          { text: "  Ship   faster ", role: "body", context: "footer" },
          { text: "Start free", role: "button", context: "cta" },
        ],
      }),
      makePage({
        path: "/",
        strings: [
          { text: "Ship faster", role: "h1", context: "hero" },
          { text: "   ", role: "body" },
        ],
      }),
    ];
    const merged = dedupeAndMergeStrings(pages);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({
      id: "str-0001",
      text: "Ship faster",
      role: "h1",
      count: 2,
      pages: ["/", "/pricing"],
      sampleContext: "hero",
    });
    expect(merged[1]).toEqual({
      id: "str-0002",
      text: "Start free",
      role: "button",
      count: 1,
      pages: ["/pricing"],
      sampleContext: "cta",
    });
  });

  test("dedupeMediaItems merges sha256 duplicates, keeps richer metadata and non-unclassified status", () => {
    const items: MediaItem[] = [
      makeMedia({ id: "med-0001", sha256: "same", pages: ["/pricing"], classification: "unclassified" }),
      makeMedia({
        id: "med-0002",
        sha256: "same",
        pages: ["/"],
        width: 1200,
        height: 630,
        ratio: 1.9,
        alt: "Dashboard",
        classification: "product-screenshot",
        confidence: 0.92,
        notes: "Primary app view",
      }),
    ];
    const merged = dedupeMediaItems(items);
    expect(merged).toHaveLength(1);
    expect(merged[0].pages).toEqual(["/", "/pricing"]);
    expect(merged[0].width).toBe(1200);
    expect(merged[0].alt).toBe("Dashboard");
    expect(merged[0].classification).toBe("product-screenshot");
    expect(merged[0].confidence).toBe(0.92);
  });

  test("parseMediaClassifications accepts array or items envelope and rejects invalid inputs", () => {
    expect(
      parseMediaClassifications({
        items: [{ id: "med-0001", classification: "logo-mark", confidence: 0.95, videoRole: "pin" }],
      }),
    ).toEqual([{ id: "med-0001", classification: "logo-mark", confidence: 0.95, videoRole: "pin" }]);

    expect(parseMediaClassifications([{ id: "med-0002", classification: "hero-photo" }])).toEqual([
      { id: "med-0002", classification: "hero-photo" },
    ]);

    expect(() => parseMediaClassifications([{ id: "med-0001", classification: "invalid-cat" }])).toThrow(
      /classification/i,
    );
    expect(() => parseMediaClassifications([{ id: "med-0001", classification: "logo-mark", confidence: 1.5 }])).toThrow(
      /confidence/i,
    );
    expect(() => parseMediaClassifications({ wrong: [] })).toThrow(/array|items/i);
  });

  test("applyMediaClassifications updates copy without mutation and reports unknown IDs", () => {
    const media = [makeMedia({ id: "med-0001" }), makeMedia({ id: "med-0002", sha256: "def456" })];
    const res = applyMediaClassifications(media, [
      { id: "med-0001", classification: "logo-wordmark", confidence: 0.88, notes: "Header mark" },
      { id: "med-9999", classification: "other" },
    ]);
    expect(res.matched).toBe(1);
    expect(res.unknownIds).toEqual(["med-9999"]);
    expect(res.updated[0].classification).toBe("logo-wordmark");
    expect(res.updated[1].classification).toBe("unclassified");
    expect(media[0].classification).toBe("unclassified");
  });

  test("preserveExistingClassifications copies classified fields by sha256 across re-runs", () => {
    const existing = [
      makeMedia({
        id: "old-1",
        sha256: "hash-a",
        classification: "logo-mark",
        confidence: 0.99,
        videoRole: "corner-pin",
        notes: "Verified SVG",
      }),
      makeMedia({ id: "old-2", sha256: "hash-b", classification: "unclassified" }),
    ];
    const incoming = [
      makeMedia({ id: "new-1", sha256: "hash-a", classification: "unclassified" }),
      makeMedia({ id: "new-2", sha256: "hash-b", classification: "unclassified" }),
    ];
    const merged = preserveExistingClassifications(incoming, existing);
    expect(merged[0].classification).toBe("logo-mark");
    expect(merged[0].confidence).toBe(0.99);
    expect(merged[0].videoRole).toBe("corner-pin");
    expect(merged[0].notes).toBe("Verified SVG");
    expect(merged[1].classification).toBe("unclassified");
  });

  test("buildMediaClassifyPrompt lists categories, manifest path, and apply command", () => {
    const report: SiteReport = {
      version: 1,
      targetUrl: "https://example.com",
      domain: "example.com",
      crawledAt: "2026-12-26T00:00:00.000Z",
      maxPages: 10,
      maxDepth: 2,
      pagesVisited: 1,
      pagesSkipped: 0,
      pages: [makePage()],
      skippedUrls: [],
      strings: [],
      media: [
        makeMedia({ id: "med-0001", classification: "unclassified" }),
        makeMedia({ id: "med-0002", sha256: "xyz", classification: "logo-mark" }),
      ],
      designMdSources: [],
      ecosystem: { designmd: true, stitchRequested: false, geminiApi: false, raea: true },
    };
    const prompt = buildMediaClassifyPrompt(report, "/work/out/media/manifest.json");
    expect(prompt).toContain("med-0001");
    expect(prompt).not.toContain("med-0002");
    expect(prompt).toContain("/work/out/media/manifest.json");
    expect(prompt).toContain("media apply --dir");
    for (const cat of MEDIA_CATEGORIES) {
      expect(prompt).toContain(cat);
    }
  });
});

describe("probeImageDimensions", () => {
  test("parses PNG, GIF, WebP (VP8X/VP8L/VP8 ), JPEG (SOF0/SOF2), ICO, and SVG dimensions", () => {
    const png = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(png, 0);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(320, 16);
    png.writeUInt32BE(180, 20);
    expect(probeImageDimensions(png, "image/png")).toEqual({ width: 320, height: 180 });

    const gif = Buffer.alloc(10);
    gif.write("GIF89a", 0, "ascii");
    gif.writeUInt16LE(120, 6);
    gif.writeUInt16LE(64, 8);
    expect(probeImageDimensions(gif, "image/gif")).toEqual({ width: 120, height: 64 });

    const vp8x = Buffer.alloc(30);
    vp8x.write("RIFF", 0, "ascii");
    vp8x.writeUInt32LE(22, 4);
    vp8x.write("WEBP", 8, "ascii");
    vp8x.write("VP8X", 12, "ascii");
    vp8x.writeUInt32LE(10, 16);
    vp8x.writeUIntLE(640 - 1, 24, 3);
    vp8x.writeUIntLE(480 - 1, 27, 3);
    expect(probeImageDimensions(vp8x, "image/webp")).toEqual({ width: 640, height: 480 });

    const vp8l = Buffer.alloc(25);
    vp8l.write("RIFF", 0, "ascii");
    vp8l.writeUInt32LE(17, 4);
    vp8l.write("WEBP", 8, "ascii");
    vp8l.write("VP8L", 12, "ascii");
    vp8l.writeUInt32LE(5, 16);
    vp8l[20] = 0x2f;
    vp8l.writeUInt32LE((200 - 1) | ((100 - 1) << 14), 21);
    expect(probeImageDimensions(vp8l, "image/webp")).toEqual({ width: 200, height: 100 });

    const vp8 = Buffer.alloc(30);
    vp8.write("RIFF", 0, "ascii");
    vp8.writeUInt32LE(22, 4);
    vp8.write("WEBP", 8, "ascii");
    vp8.write("VP8 ", 12, "ascii");
    vp8.writeUInt32LE(10, 16);
    vp8[23] = 0x9d;
    vp8[24] = 0x01;
    vp8[25] = 0x2a;
    vp8.writeUInt16LE(512, 26);
    vp8.writeUInt16LE(256, 28);
    expect(probeImageDimensions(vp8, "image/webp")).toEqual({ width: 512, height: 256 });

    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x06, 1, 2, 3, 4, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0x58, 0x03, 0x20, 0, 0, 0, 0,
    ]);
    expect(probeImageDimensions(jpeg, "image/jpeg")).toEqual({ width: 800, height: 600 });

    const ico = Buffer.alloc(6 + 16 * 2);
    ico.writeUInt16LE(0, 0);
    ico.writeUInt16LE(1, 2);
    ico.writeUInt16LE(2, 4);
    ico[6] = 16;
    ico[7] = 16;
    ico[22] = 0;
    ico[23] = 0;
    expect(probeImageDimensions(ico, "image/x-icon")).toEqual({ width: 256, height: 256 });

    expect(
      probeImageDimensions(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 100 100"></svg>'),
        "image/svg+xml",
      ),
    ).toEqual({ width: 240, height: 80 });
    expect(
      probeImageDimensions(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="auto" viewBox="0 0 120.4 40.6"></svg>',
        ),
        "image/svg+xml",
      ),
    ).toEqual({ width: 120, height: 41 });
    expect(
      probeImageDimensions(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10em" height="2em" viewBox="0 0 64 32"></svg>'),
        "image/svg+xml",
      ),
    ).toEqual({ width: 64, height: 32 });
    expect(
      probeImageDimensions(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" stroke-width="2" viewBox="0 0 24 24"></svg>'),
        "image/svg+xml",
      ),
    ).toEqual({ width: 24, height: 24 });
  });

  test("returns empty object safely on truncated or malformed buffers", () => {
    expect(probeImageDimensions(Buffer.alloc(0), "image/png")).toEqual({});
    expect(probeImageDimensions(Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/png")).toEqual({});
    expect(probeImageDimensions(Buffer.from("GIF89a"), "image/gif")).toEqual({});
    expect(probeImageDimensions(Buffer.from("RIFF1234WEBPVP8X"), "image/webp")).toEqual({});
    expect(probeImageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40]), "image/jpeg")).toEqual({});
    expect(probeImageDimensions(Buffer.from([0, 0, 1, 0, 2, 0, 32, 32]), "image/x-icon")).toEqual({});
    expect(probeImageDimensions(Buffer.from('<svg width="100%" height="auto"></svg>'), "image/svg+xml")).toEqual({});
  });
});
