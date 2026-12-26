import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesignMdSource, SiteReport } from "./crawl";
import {
  buildSingleDesignMd,
  exportDesignMdFile,
  hexContrastRatio,
  isDesignMdCliAvailable,
  lintDesignMdContent,
  normalizeDurationMs,
  normalizeHexColor,
  parseDesignMdTokens,
  rankColorVotes,
} from "./design-md";

const CANONICAL_HEADINGS = [
  "## Overview",
  "## Colors",
  "## Typography",
  "## Layout",
  "## Elevation & Depth",
  "## Shapes",
  "## Motion & Micro-interaction",
  "## Voice & Content Strategy",
  "## Components",
  "## Do's and Don'ts",
];

function makeReport(overrides: Partial<SiteReport> = {}): SiteReport {
  return {
    version: 1,
    targetUrl: "https://acme.dev",
    domain: "acme.dev",
    crawledAt: "2026-12-26T00:00:00.000Z",
    maxPages: 10,
    maxDepth: 2,
    pagesVisited: 2,
    pagesSkipped: 0,
    pages: [
      {
        url: "https://acme.dev/",
        path: "/",
        status: 200,
        depth: 0,
        title: "Acme Cloud",
        description: "Fast serverless deployments.",
        siteName: "Acme",
        dark: false,
        screenshots: [],
        links: ["https://acme.dev/pricing"],
        rawCssVars: { "--brand-accent": "#2563EB" },
        colorVotes: [
          { hex: "#2563EB", score: 120, roleHint: "accent" },
          { hex: "#0F172A", score: 80, roleHint: "ink" },
        ],
        surfaceBg: "#F8FAFC",
        inkColor: "#0F172A",
        typeSamples: [
          {
            role: "headline-lg",
            fontFamily: "Space Grotesk, sans-serif",
            fontSize: "48px",
            fontWeight: 700,
            lineHeight: "1.1",
            letterSpacing: "-0.02em",
          },
          {
            role: "body-md",
            fontFamily: "Inter, sans-serif",
            fontSize: "16px",
            fontWeight: 400,
            lineHeight: "1.5",
          },
        ],
        spacings: ["4px", "8px", "16px", "24px", "48px"],
        radii: ["4px", "8px", "9999px"],
        motionSamples: [{ duration: "0.2s", delay: "0s", timingFunction: "cubic-bezier(0.2, 0, 0, 1)" }],
        components: [
          {
            name: "button-primary",
            backgroundColor: "#2563EB",
            textColor: "#FFFFFF",
            rounded: "8px",
            padding: "12px",
          },
        ],
        strings: [],
        mediaIds: [],
        designMdUrls: [],
      },
    ],
    skippedUrls: [],
    strings: [
      { id: "str-0001", text: "Deploy in seconds", role: "h1", count: 2, pages: ["/"] },
      { id: "str-0002", text: "Start building", role: "button", count: 3, pages: ["/", "/pricing"] },
      { id: "str-0003", text: "Pricing", role: "nav", count: 2, pages: ["/", "/pricing"] },
    ],
    media: [],
    designMdSources: [],
    ecosystem: { designmd: true, stitchRequested: false, geminiApi: false, raea: true },
    ...overrides,
  };
}

describe("normalization and contrast helpers", () => {
  test("normalizeHexColor converts short hex, full hex, rgb, and rgba", () => {
    expect(normalizeHexColor("#0f8")).toBe("#00FF88");
    expect(normalizeHexColor("#2563eb")).toBe("#2563EB");
    expect(normalizeHexColor("rgb(15, 23, 42)")).toBe("#0F172A");
    expect(normalizeHexColor("rgba(255, 255, 255, 0.9)")).toBe("#FFFFFF");
    expect(normalizeHexColor("rgba(0, 0, 0, 0.2)")).toBeNull();
    expect(normalizeHexColor("var(--brand)")).toBeNull();
  });

  test("normalizeDurationMs normalizes s and ms durations", () => {
    expect(normalizeDurationMs("0.25s")).toBe("250ms");
    expect(normalizeDurationMs("150ms")).toBe("150ms");
    expect(normalizeDurationMs("0s")).toBe("0ms");
    expect(normalizeDurationMs("auto")).toBeNull();
  });

  test("hexContrastRatio computes expected WCAG ratios", () => {
    expect(hexContrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(hexContrastRatio("#777777", "#777777")).toBeCloseTo(1, 3);
  });
});

describe("parseDesignMdTokens", () => {
  test("parses front matter and interleaved YAML blocks", () => {
    const md = `---
version: alpha
name: Acme System
description: Test system
---

## Colors

\`\`\`yaml
colors:
  primary: "#111111"
  surface: "#FFFFFF"
\`\`\`

## Typography

\`\`\`yaml
typography:
  body-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
\`\`\`
`;
    const parsed = parseDesignMdTokens(md);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.meta.name).toBe("Acme System");
    expect(parsed.tokens.colors.primary).toBe("#111111");
    expect((parsed.tokens.typography["body-md"] as Record<string, unknown>).fontFamily).toBe("Inter");
  });

  test("reports warnings on malformed YAML and unknown keys", () => {
    const md = `---
version: alpha
name: Broken
displayFont: Comic Sans
---

\`\`\`yaml
colors:
  - [unclosed
\`\`\`
`;
    const parsed = parseDesignMdTokens(md);
    expect(parsed.warnings.some((w) => /displayFont/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /yaml|parse/i.test(w))).toBe(true);
  });
});

describe("buildSingleDesignMd", () => {
  test("emits exact 10 canonical sections once each and merges imported DESIGN.md with precedence", () => {
    const imported: DesignMdSource = {
      origin: "https://acme.dev/DESIGN.md",
      kind: "remote",
      bytes: 300,
      content: `---
version: alpha
name: Acme Official
description: Official imported design system.
---

## Colors

\`\`\`yaml
colors:
  primary: "#1D4ED8"
  surface: "#FFFFFF"
  on-surface: "#0F172A"
\`\`\`

## Typography

\`\`\`yaml
typography:
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 52px
    fontWeight: 700
    lineHeight: 1.08
\`\`\`

## Components

\`\`\`yaml
components:
  ghost-broken:
    backgroundColor: "{colors.does-not-exist}"
    textColor: "{colors.on-surface}"
\`\`\`
`,
    };
    const result = buildSingleDesignMd(makeReport(), [imported]);
    const headings = Array.from(result.markdown.match(/^## .+$/gm) ?? []);
    expect(headings).toEqual(CANONICAL_HEADINGS);

    const parsed = parseDesignMdTokens(result.markdown);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.meta.name).toBe("Acme Official");
    expect(parsed.tokens.colors.primary).toBe("#1D4ED8");
    expect((parsed.tokens.typography["headline-lg"] as Record<string, unknown>).fontFamily).toBe("Plus Jakarta Sans");
    expect(result.markdown).not.toContain("{colors.does-not-exist}");
    expect(result.markdown).toContain("Deploy in seconds");
    expect(result.markdown).toContain("flash");
    expect(result.tokenCounts.colors).toBeGreaterThanOrEqual(4);
    expect(result.tokenCounts.components).toBeGreaterThanOrEqual(1);
    expect(result.warnings.some((w) => /does-not-exist/i.test(w))).toBe(true);
  });

  test("ignores synthesized sources on re-run so output converges idempotently", () => {
    const stale: DesignMdSource = {
      origin: "previous-run",
      kind: "synthesized",
      bytes: 120,
      content: `---\nversion: alpha\nname: Stale\n---\n\n## Colors\n\n\`\`\`yaml\ncolors:\n  primary: "#FF00FF"\n\`\`\`\n`,
    };
    const first = buildSingleDesignMd(makeReport());
    const second = buildSingleDesignMd(makeReport({ designMdSources: [stale] }));
    expect(second.markdown).toBe(first.markdown);
  });

  test("passes designmd lint with zero errors and warnings and exports css-vars and dtcg", () => {
    if (!isDesignMdCliAvailable()) return;
    const result = buildSingleDesignMd(makeReport());
    const lint = lintDesignMdContent(result.markdown);
    expect(lint.available).toBe(true);
    expect(lint.errors).toBe(0);
    expect(lint.warnings).toBe(0);
    expect(lint.ok).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), "vh-designmd-test-"));
    try {
      const file = join(dir, "DESIGN.md");
      writeFileSync(file, result.markdown, "utf8");

      const cssVars = exportDesignMdFile(file, "css-vars", "acme");
      expect(cssVars.ok).toBe(true);
      if (cssVars.ok) {
        expect(cssVars.content).toContain("--acme-");
      }

      const dtcg = exportDesignMdFile(file, "dtcg");
      expect(dtcg.ok).toBe(true);
      if (dtcg.ok) {
        const json = JSON.parse(dtcg.content) as Record<string, unknown>;
        expect(json.$schema).toBe("https://www.designtokens.org/schemas/2025.10/format.json");
        expect(json.color).toBeDefined();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("never labels small radii like 7px as full, and maps >= 999px to full: 9999px", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [{ ...base.pages[0], radii: ["7px", "2px", "4px", "6px", "8px", "12px", "16px", "24px", "32px"] }],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    expect(parsed.tokens.rounded.full).toBeUndefined();
    expect(Object.values(parsed.tokens.rounded)).not.toContain("0px");
    expect(parsed.tokens.rounded["r-32"]).toBe("32px");

    const withPill = buildSingleDesignMd(
      makeReport({
        pages: [{ ...base.pages[0], radii: ["1200px", "0px", "7px"] }],
      }),
    );
    const parsedPill = parseDesignMdTokens(withPill.markdown);
    expect(parsedPill.tokens.rounded).toEqual({
      none: "0px",
      xs: "7px",
      full: "9999px",
    });
  });

  test("filters 2px/3px spacing noise when >= 4px stops exist and sorts ascending", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [{ ...base.pages[0], spacings: ["32px", "3px", "16px", "2px", "8px", "4px"] }],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    expect(parsed.tokens.spacing).toEqual({
      xs: "4px",
      sm: "8px",
      md: "16px",
      lg: "32px",
    });
  });

  test("sorts inverted heading sizes descending, assigns headline-display >= 40px, and preserves code-md", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            typeSamples: [
              { role: "headline-lg", fontFamily: "Inter", fontSize: "16px", fontWeight: 500, lineHeight: "1.4" },
              { role: "headline-md", fontFamily: "Geist", fontSize: "34px", fontWeight: 700, lineHeight: "1.1" },
              { role: "h3", fontFamily: "Geist", fontSize: "52px", fontWeight: 800, lineHeight: "1.05" },
              { role: "p", fontFamily: "Inter", fontSize: "16px", fontWeight: 400, lineHeight: "1.5" },
              { role: "button", fontFamily: "Inter", fontSize: "14px", fontWeight: 600, lineHeight: "1.2" },
              { role: "code", fontFamily: "JetBrains Mono", fontSize: "13px", fontWeight: 400, lineHeight: "1.5" },
            ],
          },
        ],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    const typo = parsed.tokens.typography as Record<string, Record<string, unknown>>;
    expect(typo["headline-display"].fontSize).toBe("52px");
    expect(typo["headline-lg"].fontSize).toBe("34px");
    expect(typo["headline-md"].fontSize).toBe("16px");
    expect(typo["code-md"].fontFamily).toBe("JetBrains Mono");
    expect(typo["code-md"].fontSize).toBe("13px");

    if (isDesignMdCliAvailable()) {
      const lint = lintDesignMdContent(result.markdown);
      expect(lint.available).toBe(true);
      expect(lint.errors).toBe(0);
      expect(lint.warnings).toBe(0);
      expect(lint.ok).toBe(true);
    }
  });

  test("rankColorVotes weights homepage and logo role above dashboard raw scores and matches DESIGN.md colors.primary", () => {
    const base = makeReport();
    const report = makeReport({
      pages: [
        {
          ...base.pages[0],
          path: "/",
          depth: 0,
          colorVotes: [
            { hex: "#34D399", score: 148, roleHint: "accent" },
            { hex: "#F7981E", score: 72, roleHint: "logo" },
          ],
        },
        {
          ...base.pages[0],
          url: "https://acme.dev/dashboard",
          path: "/dashboard",
          depth: 1,
          colorVotes: [{ hex: "#FACC15", score: 261 }],
        },
      ],
    });
    expect(rankColorVotes(report)).toEqual([
      { hex: "#F7981E", score: 720 },
      { hex: "#34D399", score: 592 },
      { hex: "#FACC15", score: 65.25 },
    ]);
    const parsed = parseDesignMdTokens(buildSingleDesignMd(report).markdown);
    expect(parsed.tokens.colors.primary).toBe("#F7981E");
  });

  test("weights homepage logo votes above dashboard status badges", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            path: "/",
            depth: 0,
            colorVotes: [
              { hex: "#34D399", score: 148, roleHint: "accent" },
              { hex: "#F7981E", score: 72, roleHint: "logo" },
            ],
          },
          {
            ...base.pages[0],
            url: "https://acme.dev/dashboard",
            path: "/dashboard",
            depth: 1,
            colorVotes: [{ hex: "#FACC15", score: 261 }],
          },
        ],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    expect(parsed.tokens.colors.primary).toBe("#F7981E");
    expect(result.primaryAccent).toBe("#F7981E");
  });

  test("binds button-primary.typography to label/body instead of headline-display", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            typeSamples: [
              { role: "headline-display", fontFamily: "Geist", fontSize: "72px", fontWeight: 700, lineHeight: "1.0" },
              { role: "body-md", fontFamily: "Inter", fontSize: "15px", fontWeight: 400, lineHeight: "1.5" },
              { role: "label-lg", fontFamily: "Inter", fontSize: "14px", fontWeight: 600, lineHeight: "1.2" },
            ],
          },
        ],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    const components = parsed.tokens.components as Record<string, Record<string, unknown>>;
    expect(components["button-primary"].typography).toBe("{typography.label-lg}");

    const noLabel = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            typeSamples: [
              { role: "headline-display", fontFamily: "Geist", fontSize: "72px", fontWeight: 700, lineHeight: "1.0" },
              { role: "body-md", fontFamily: "Inter", fontSize: "15px", fontWeight: 400, lineHeight: "1.5" },
            ],
          },
        ],
      }),
    );
    const noLabelParsed = parseDesignMdTokens(noLabel.markdown);
    const noLabelComponents = noLabelParsed.tokens.components as Record<string, Record<string, unknown>>;
    expect(noLabelComponents["button-primary"].typography).toBe("{typography.body-md}");
  });

  test("routes <13px secondary body samples to caption-sm without displacing homepage body-md and passes designmd lint", () => {
    const base = makeReport();
    const result = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            path: "/",
            depth: 0,
            typeSamples: [
              { role: "headline-lg", fontFamily: "Geist", fontSize: "64px", fontWeight: 700, lineHeight: "1.05" },
              { role: "body-md", fontFamily: "Inter", fontSize: "15px", fontWeight: 400, lineHeight: "1.55" },
              { role: "body-md", fontFamily: "Inter", fontSize: "18px", fontWeight: 400, lineHeight: "1.5" },
              { role: "button", fontFamily: "Inter", fontSize: "14px", fontWeight: 600, lineHeight: "1.2" },
            ],
          },
          {
            ...base.pages[0],
            url: "https://acme.dev/docs",
            path: "/docs",
            depth: 1,
            typeSamples: [
              { role: "body-md", fontFamily: "Inter", fontSize: "12px", fontWeight: 400, lineHeight: "1.4" },
              { role: "body-md", fontFamily: "Inter", fontSize: "12px", fontWeight: 400, lineHeight: "1.4" },
              { role: "body-md", fontFamily: "Inter", fontSize: "12px", fontWeight: 400, lineHeight: "1.4" },
            ],
          },
        ],
      }),
    );
    const parsed = parseDesignMdTokens(result.markdown);
    const typo = parsed.tokens.typography as Record<string, Record<string, unknown>>;
    expect(typo["body-md"].fontSize).toBe("15px");
    expect(typo["body-lg"].fontSize).toBe("18px");
    expect(typo["caption-sm"].fontSize).toBe("12px");

    if (isDesignMdCliAvailable()) {
      const lint = lintDesignMdContent(result.markdown);
      expect(lint.available).toBe(true);
      expect(lint.errors).toBe(0);
      expect(lint.warnings).toBe(0);
      expect(lint.ok).toBe(true);
    }
  });

  test("preserves valid cubic-bezier timingFunction and falls back truncated cubic-bezier to ease-out", () => {
    const base = makeReport();
    const valid = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            motionSamples: [{ duration: "200ms", delay: "0ms", timingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }],
          },
        ],
      }),
    );
    const validMotion = parseDesignMdTokens(valid.markdown).tokens.motion as Record<string, Record<string, string>>;
    expect(validMotion["state-change"].timingFunction).toBe("cubic-bezier(0.22, 1, 0.36, 1)");

    const truncated = buildSingleDesignMd(
      makeReport({
        pages: [
          {
            ...base.pages[0],
            motionSamples: [{ duration: "200ms", delay: "0ms", timingFunction: "cubic-bezier(0.22" }],
          },
        ],
      }),
    );
    const truncatedMotion = parseDesignMdTokens(truncated.markdown).tokens.motion as Record<
      string,
      Record<string, string>
    >;
    expect(truncatedMotion["state-change"].timingFunction).toBe("ease-out");

    if (isDesignMdCliAvailable()) {
      const validLint = lintDesignMdContent(valid.markdown);
      expect(validLint.available).toBe(true);
      expect(validLint.errors).toBe(0);
      const truncatedLint = lintDesignMdContent(truncated.markdown);
      expect(truncatedLint.available).toBe(true);
      expect(truncatedLint.errors).toBe(0);
    }
  });
});
