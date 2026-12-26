import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { runAudioPrepareCli } from "./audio";
import { formatError, isHelpFlag, readInputText, readRequiredFlagValue, writeAtomic, type CliError } from "./cli-io";
import {
  applyMediaClassifications,
  buildMediaClassifyPrompt,
  parseMediaClassifications,
  type DesignMdSource,
  type MediaItem,
  type MediaKind,
  type SiteReport,
} from "./crawl";
import {
  buildSingleDesignMd,
  exportDesignMdFile,
  lintDesignMdContent,
  lintDesignMdFile,
  type DesignMdExportFormat,
} from "./design-md";
import {
  runExtractCli,
  runExtractStatusCli,
  exportFilenameForFormat,
  loadDesignMdSource,
  parseExportFormats,
  VALID_EXPORT_FORMATS,
} from "./extract";
import { runMediaGenerateCli } from "./media-gen";
import { runPlanCli } from "./plan";
import { runSheetCli } from "./sheet";

const ROOT_HELP_TEXT = `Unified CLI for the viral-hook pipeline.

Usage:
  viral-hook <resource> <verb> [options]

Resources:
  extract   run | status              Crawl site or ingest snapshot; inspect extracted artifacts
  design    build | lint | export     Build, lint, and export DESIGN.md design tokens
  media     list | prompt | apply | generate  Inspect, classify, and optionally generate media assets
  plan      compile                   Compile LaunchSpec JSON into frame-accurate timeline JSON
  audio     prepare                   Prepare soundtrack (silent, user-track, tts, sfx, lyria-music)
  sheet     build                     Build contact sheet PNG from rendered video and timeline

Run \`viral-hook <resource> --help\` or \`viral-hook <resource> <verb> --help\` for options.

Examples:
  viral-hook extract run --url https://example.com --out ./site
  viral-hook extract status --dir ./site --json
  viral-hook design lint --file ./site/DESIGN.md --json
  viral-hook media list --dir ./site --unclassified --json
  viral-hook plan compile --spec launch.spec.json --out timeline.json
  viral-hook audio prepare --mode user-track --track ./music.mp3 --out ./site
  viral-hook sheet build --video out/hook.mp4 --timeline timeline.json --out out/sheet.png`;

const RESOURCE_HELP: Record<string, string> = {
  extract: `Extract site assets, strings, media manifest, DESIGN.md, and brand audit.

Verbs:
  run      Crawl a URL or ingest a browser snapshot
  status   Summarize extracted site artifacts

Examples:
  viral-hook extract run --url https://example.com --out ./site
  viral-hook extract run --dry-run --url https://example.com --max-pages 5 --json
  viral-hook extract status --dir ./site --json`,
  design: `Build, lint, and export DESIGN.md files using the designmd CLI.

Verbs:
  build    Build DESIGN.md from site-report.json (with optional --import and --export)
  lint     Lint DESIGN.md via designmd (exit 1 on lint errors)
  export   Export DESIGN.md tokens (css-vars, css-tailwind, json-tailwind, tailwind, dtcg)

Examples:
  viral-hook design build --report ./site/site-report.json --out ./site/DESIGN.md --export css-vars,dtcg
  viral-hook design lint --file ./site/DESIGN.md --json
  viral-hook design export --file ./site/DESIGN.md --format css-vars`,
  media: `Inspect, classify, and optionally generate media assets.

Verbs:
  list      List media manifest items (filter with --unclassified or --kind)
  prompt    Print or save subagent classification prompt from extracted site
  apply     Validate and apply JSON classification patches to media/manifest.json
  generate  Opt-in paid Gemini API generation for nano-banana stills and flow-clip videos

Examples:
  viral-hook media list --dir ./site --unclassified --json
  viral-hook media prompt --dir ./site
  cat patches.json | viral-hook media apply --dir ./site --stdin --json
  viral-hook media generate --kind flow-clip --prompt "Hero push" --out public/brand/clip.mp4 --allow-paid --dry-run --json`,
  plan: `Compile LaunchSpec JSON into a frame-accurate timeline JSON.

Verbs:
  compile  Validate LaunchSpec and compile timeline

Examples:
  viral-hook plan compile --spec launch.spec.json --out timeline.json
  cat launch.spec.json | viral-hook plan compile --stdin --dry-run --json`,
  audio: `Prepare audio tracks normalized for Remotion rendering.

Verbs:
  prepare  Normalize user track, generate TTS/Lyria audio, or configure silent mode

Examples:
  viral-hook audio prepare --mode silent --out ./site --json
  viral-hook audio prepare --mode user-track --track ./music.mp3 --duration 15 --out ./site
  viral-hook audio prepare --mode tts --text "Ship faster." --voice Kore --out ./site`,
  sheet: `Build contact sheet PNGs from rendered hook videos.

Verbs:
  build    Generate contact sheet PNG from video and timeline

Examples:
  viral-hook sheet build --video out/hook.mp4 --timeline timeline.json --out out/sheet.png
  viral-hook sheet build --dry-run --timeline timeline.json --video out/hook.mp4 --json`,
};

const DESIGN_BUILD_HELP_TEXT = `Build a single Google-spec DESIGN.md from a site-report.json and optional imported DESIGN.md sources.

Usage:
  viral-hook design build [options]

Options:
  --report <file>   Path to site-report.json
  --stdin           Read site-report JSON from stdin
  --import <src>    Local path or URL of an existing DESIGN.md to merge (repeatable)
  --out <file>      Output DESIGN.md path (default: DESIGN.md)
  --export <fmts>   Comma-separated export formats: ${VALID_EXPORT_FORMATS.join(",")}
  --dry-run         Build and lint in memory without writing files
  --json            Emit structured JSON output and errors
  -h, --help        Show this help text

Examples:
  viral-hook design build --report ./site/site-report.json --out ./site/DESIGN.md
  cat ./site/site-report.json | viral-hook design build --stdin --dry-run --json`;

const DESIGN_LINT_HELP_TEXT = `Lint a DESIGN.md file with designmd.

Usage:
  viral-hook design lint [options]

Options:
  --file <file>   Path to DESIGN.md (default: DESIGN.md)
  --json          Emit structured JSON output and errors
  -h, --help      Show this help text

Exit codes:
  0  Zero lint errors
  1  One or more lint errors reported
  2  Missing file, usage error, or designmd unavailable

Examples:
  viral-hook design lint --file ./site/DESIGN.md
  viral-hook design lint --file ./site/DESIGN.md --json`;

const DESIGN_EXPORT_HELP_TEXT = `Export design tokens from a DESIGN.md file via designmd.

Usage:
  viral-hook design export --format <fmt> [options]

Options:
  --file <file>      Path to DESIGN.md (default: DESIGN.md)
  --format <fmt>     Required: ${VALID_EXPORT_FORMATS.join(" | ")}
  --prefix <prefix>  Optional CSS variable / token prefix
  --out <file>       Output file path (default: stdout)
  --dry-run          Preview export target without writing --out
  --json             Emit structured JSON output and errors
  -h, --help         Show this help text

Examples:
  viral-hook design export --file ./site/DESIGN.md --format css-vars
  viral-hook design export --file ./site/DESIGN.md --format dtcg --out ./site/tokens.dtcg.json`;

const MEDIA_LIST_HELP_TEXT = `List items from <dir>/media/manifest.json.

Usage:
  viral-hook media list [options]

Options:
  --dir <dir>      Extracted output directory (default: .)
  --unclassified   Show only items with classification "unclassified"
  --kind <kind>    Filter by kind: svg | image | video | audio | font | document | other
  --json           Emit structured JSON output and errors
  -h, --help       Show this help text

Examples:
  viral-hook media list --dir ./site --unclassified --json
  viral-hook media list --dir ./site --kind svg`;

const MEDIA_PROMPT_HELP_TEXT = `Output the subagent classification prompt for unclassified media assets.

Usage:
  viral-hook media prompt [options]

Options:
  --dir <dir>    Extracted output directory (default: .)
  --out <file>   Write prompt atomically to file (default: stdout)
  --dry-run      Preview target output and item counts without writing --out
  --json         Emit structured JSON output and errors
  -h, --help     Show this help text

Examples:
  viral-hook media prompt --dir ./site
  viral-hook media prompt --dir ./site --out ./site/media/CLASSIFY.md`;

const MEDIA_APPLY_HELP_TEXT = `Validate and apply media classification patches to <dir>/media/manifest.json (and site-report.json if present).

Usage:
  viral-hook media apply (--input <file> | --stdin) [options]

Options:
  --dir <dir>       Extracted output directory (default: .)
  --input <file>    Path to JSON classification patch file
  --stdin           Read JSON classification patches from stdin
  --dry-run         Validate and preview counts without writing files
  --json            Emit structured JSON output and errors
  -h, --help        Show this help text

Examples:
  cat patches.json | viral-hook media apply --dir ./site --stdin --json
  viral-hook media apply --dir ./site --input patches.json --dry-run`;

const MEDIA_KIND_SET = new Set<string>(["svg", "image", "video", "audio", "font", "document", "other"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function emitError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

type ManifestPayload = {
  version: number;
  domain: string;
  targetUrl: string;
  items: MediaItem[];
};

function readManifestFile(manifestPath: string): { ok: true; value: ManifestPayload } | { ok: false; error: CliError } {
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      error: {
        error: `Media manifest not found: "${manifestPath}"`,
        code: "io",
        hint: "Run: viral-hook extract run --url https://example.com --out <dir>",
      },
    };
  }
  try {
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    if (Array.isArray(raw)) {
      return { ok: true, value: { version: 1, domain: "site", targetUrl: "", items: raw as MediaItem[] } };
    }
    if (isRecord(raw) && Array.isArray(raw.items)) {
      return {
        ok: true,
        value: {
          version: typeof raw.version === "number" ? raw.version : 1,
          domain: typeof raw.domain === "string" ? raw.domain : "site",
          targetUrl: typeof raw.targetUrl === "string" ? raw.targetUrl : "",
          items: raw.items as MediaItem[],
        },
      };
    }
    return {
      ok: false,
      error: {
        error: `Invalid manifest format in "${manifestPath}"`,
        code: "parse",
        hint: "Expected a JSON array or an object containing an items array.",
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Failed to parse "${manifestPath}": ${errorMessage(err)}`,
        code: "parse",
        hint: "Regenerate manifest with `viral-hook extract run`.",
      },
    };
  }
}

async function runDesignBuildCli(argv: string[]): Promise<number> {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(DESIGN_BUILD_HELP_TEXT);
    return 0;
  }

  let reportPath: string | undefined;
  let useStdin = false;
  const imports: string[] = [];
  let outPath = "DESIGN.md";
  const exportFormats: DesignMdExportFormat[] = [];
  let dryRun = false;
  let json = jsonFlag;
  const hint = "Run: viral-hook design build --report ./site/site-report.json --out ./site/DESIGN.md";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--report": {
        const val = readRequiredFlagValue(argv, i, "--report", hint, json);
        if (!val.ok) return emitError(val.error, json);
        reportPath = val.value;
        i += 1;
        break;
      }
      case "--stdin":
        useStdin = true;
        break;
      case "--import": {
        const val = readRequiredFlagValue(argv, i, "--import", hint, json);
        if (!val.ok) return emitError(val.error, json);
        imports.push(val.value);
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, json);
        if (!val.ok) return emitError(val.error, json);
        outPath = val.value;
        i += 1;
        break;
      }
      case "--export": {
        const val = readRequiredFlagValue(argv, i, "--export", hint, json);
        if (!val.ok) return emitError(val.error, json);
        const parsed = parseExportFormats(val.value);
        if (!parsed.ok) return emitError(parsed.error, json);
        for (const fmt of parsed.value) {
          if (!exportFormats.includes(fmt)) exportFormats.push(fmt);
        }
        i += 1;
        break;
      }
      case "--dry-run":
        dryRun = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  const input = readInputText(reportPath, useStdin, hint);
  if (!input.ok) return emitError(input.error, json);

  let report: SiteReport;
  try {
    const parsed = JSON.parse(input.text) as SiteReport;
    if (!isRecord(parsed) || !Array.isArray(parsed.pages)) {
      throw new Error("Input must be a SiteReport JSON with a pages array");
    }
    report = {
      ...parsed,
      strings: Array.isArray(parsed.strings) ? parsed.strings : [],
      media: Array.isArray(parsed.media) ? parsed.media : [],
      designMdSources: Array.isArray(parsed.designMdSources) ? parsed.designMdSources : [],
    };
  } catch (err) {
    return emitError({ error: `Invalid site report JSON: ${errorMessage(err)}`, code: "parse", hint }, json);
  }

  const extraSources: DesignMdSource[] = [];
  for (const src of imports) {
    try {
      extraSources.push(await loadDesignMdSource(src));
    } catch (err) {
      return emitError({ error: `Failed loading --import "${src}": ${errorMessage(err)}`, code: "io", hint }, json);
    }
  }

  const built = buildSingleDesignMd(report, extraSources);
  const outAbs = resolve(outPath);

  if (dryRun) {
    const lint = lintDesignMdContent(built.markdown);
    if (json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            outPath: outAbs,
            tokenCounts: built.tokenCounts,
            primaryAccent: built.primaryAccent,
            exportFormats,
            lint,
            warnings: built.warnings,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: ${outAbs} (accent ${built.primaryAccent})`);
      console.log(`lint: ${lint.available ? `${lint.errors} error(s), ${lint.warnings} warning(s)` : "unavailable"}`);
      for (const w of built.warnings) console.log(`warning: ${w}`);
    }
    return 0;
  }

  try {
    writeAtomic(outAbs, built.markdown);
  } catch (err) {
    return emitError({ error: `Failed writing "${outAbs}": ${errorMessage(err)}`, code: "io", hint }, json);
  }

  const lint = lintDesignMdFile(outAbs);
  const exportedFiles: string[] = [];
  const exportErrors: Array<{ format: DesignMdExportFormat; error: CliError }> = [];
  const outDir = dirname(outAbs);
  for (const fmt of exportFormats) {
    const res = exportDesignMdFile(outAbs, fmt);
    if (!res.ok) {
      exportErrors.push({ format: fmt, error: res.error });
      continue;
    }
    const target = join(outDir, exportFilenameForFormat(fmt));
    writeAtomic(target, res.content);
    exportedFiles.push(target);
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          ok: exportErrors.length === 0,
          outPath: outAbs,
          tokenCounts: built.tokenCounts,
          primaryAccent: built.primaryAccent,
          lint,
          exportedFiles,
          exportErrors,
          warnings: built.warnings,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`wrote ${outAbs} (accent ${built.primaryAccent})`);
    console.log(`lint: ${lint.available ? `${lint.errors} error(s), ${lint.warnings} warning(s)` : "unavailable"}`);
    if (exportedFiles.length > 0) console.log(`exports: ${exportedFiles.join(", ")}`);
    for (const w of built.warnings) console.log(`warning: ${w}`);
  }
  return exportErrors.length > 0 ? 2 : 0;
}

function runDesignLintCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(DESIGN_LINT_HELP_TEXT);
    return 0;
  }

  let filePath = "DESIGN.md";
  let json = jsonFlag;
  const hint = "Run: viral-hook design lint --file ./site/DESIGN.md --json";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--file": {
        const val = readRequiredFlagValue(argv, i, "--file", hint, json);
        if (!val.ok) return emitError(val.error, json);
        filePath = val.value;
        i += 1;
        break;
      }
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    return emitError({ error: `DESIGN.md file not found: "${abs}"`, code: "io", hint }, json);
  }

  const lint = lintDesignMdFile(abs);
  if (!lint.available) {
    return emitError(
      {
        error: "designmd CLI is not installed",
        code: "external",
        hint: lint.hint ?? "Install designmd and ensure it is on PATH.",
      },
      json,
    );
  }

  if (json) {
    console.log(JSON.stringify({ file: abs, ...lint }, null, 2));
  } else {
    console.log(`${abs}: ${lint.errors} error(s), ${lint.warnings} warning(s), ${lint.infos} info`);
    for (const f of lint.findings) {
      console.log(`  [${f.severity}]${f.rule ? ` (${f.rule})` : ""} ${f.message}`);
    }
  }
  return lint.errors > 0 ? 1 : 0;
}

function runDesignExportCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(DESIGN_EXPORT_HELP_TEXT);
    return 0;
  }

  let filePath = "DESIGN.md";
  let formatRaw: string | undefined;
  let prefix: string | undefined;
  let outPath: string | undefined;
  let dryRun = false;
  let json = jsonFlag;
  const hint = "Run: viral-hook design export --file ./site/DESIGN.md --format css-vars";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--file": {
        const val = readRequiredFlagValue(argv, i, "--file", hint, json);
        if (!val.ok) return emitError(val.error, json);
        filePath = val.value;
        i += 1;
        break;
      }
      case "--format": {
        const val = readRequiredFlagValue(argv, i, "--format", hint, json);
        if (!val.ok) return emitError(val.error, json);
        formatRaw = val.value;
        i += 1;
        break;
      }
      case "--prefix": {
        const val = readRequiredFlagValue(argv, i, "--prefix", hint, json);
        if (!val.ok) return emitError(val.error, json);
        prefix = val.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, json);
        if (!val.ok) return emitError(val.error, json);
        outPath = val.value;
        i += 1;
        break;
      }
      case "--dry-run":
        dryRun = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  if (!formatRaw) {
    return emitError({ error: "Missing required flag --format", code: "usage", hint }, json);
  }
  const parsedFormats = parseExportFormats(formatRaw);
  if (!parsedFormats.ok) return emitError(parsedFormats.error, json);
  if (parsedFormats.value.length !== 1) {
    return emitError({ error: "Pass a single format to `design export --format`", code: "usage", hint }, json);
  }
  const format = parsedFormats.value[0];
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    return emitError({ error: `DESIGN.md file not found: "${abs}"`, code: "io", hint }, json);
  }

  const outAbs = outPath ? resolve(outPath) : null;
  if (dryRun) {
    if (json) {
      console.log(
        JSON.stringify({ dryRun: true, file: abs, format, prefix: prefix ?? null, outPath: outAbs }, null, 2),
      );
    } else {
      console.log(`dry-run: export ${abs} as ${format} to ${outAbs ?? "stdout"}`);
    }
    return 0;
  }

  const exp = exportDesignMdFile(abs, format, prefix);
  if (!exp.ok) return emitError(exp.error, json);

  if (outAbs) {
    try {
      writeAtomic(outAbs, exp.content);
    } catch (err) {
      return emitError({ error: `Failed writing "${outAbs}": ${errorMessage(err)}`, code: "io", hint }, json);
    }
    if (json) {
      console.log(
        JSON.stringify(
          { ok: true, file: abs, format, outPath: outAbs, bytes: Buffer.byteLength(exp.content, "utf8") },
          null,
          2,
        ),
      );
    } else {
      console.log(`wrote ${outAbs} (${format})`);
    }
    return 0;
  }

  if (json) {
    console.log(JSON.stringify({ ok: true, file: abs, format, content: exp.content }, null, 2));
  } else {
    process.stdout.write(exp.content);
  }
  return 0;
}

function runMediaListCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(MEDIA_LIST_HELP_TEXT);
    return 0;
  }

  let dir = ".";
  let unclassifiedOnly = false;
  let kindFilter: MediaKind | undefined;
  let json = jsonFlag;
  const hint = "Run: viral-hook media list --dir ./site --unclassified --json";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dir": {
        const val = readRequiredFlagValue(argv, i, "--dir", hint, json);
        if (!val.ok) return emitError(val.error, json);
        dir = val.value;
        i += 1;
        break;
      }
      case "--unclassified":
        unclassifiedOnly = true;
        break;
      case "--kind": {
        const val = readRequiredFlagValue(argv, i, "--kind", hint, json);
        if (!val.ok) return emitError(val.error, json);
        if (!MEDIA_KIND_SET.has(val.value)) {
          return emitError(
            {
              error: `Invalid --kind "${val.value}"`,
              code: "usage",
              hint: "Allowed kinds: svg, image, video, audio, font, document, other",
            },
            json,
          );
        }
        kindFilter = val.value as MediaKind;
        i += 1;
        break;
      }
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  const manifestPath = join(resolve(dir), "media", "manifest.json");
  const loaded = readManifestFile(manifestPath);
  if (!loaded.ok) return emitError(loaded.error, json);

  const items = loaded.value.items.filter((item) => {
    if (unclassifiedOnly && item.classification !== "unclassified") return false;
    if (kindFilter && item.kind !== kindFilter) return false;
    return true;
  });

  if (json) {
    console.log(
      JSON.stringify(
        {
          manifestPath,
          total: loaded.value.items.length,
          filtered: items.length,
          items,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`${items.length} of ${loaded.value.items.length} media item(s):`);
    for (const item of items) {
      console.log(`  ${item.id} | ${item.kind} | ${item.classification} | ${item.localPath || item.url || ""}`);
    }
  }
  return 0;
}

function runMediaPromptCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(MEDIA_PROMPT_HELP_TEXT);
    return 0;
  }

  let dir = ".";
  let outPath: string | undefined;
  let dryRun = false;
  let json = jsonFlag;
  const hint = "Run: viral-hook media prompt --dir ./site";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dir": {
        const val = readRequiredFlagValue(argv, i, "--dir", hint, json);
        if (!val.ok) return emitError(val.error, json);
        dir = val.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, json);
        if (!val.ok) return emitError(val.error, json);
        outPath = val.value;
        i += 1;
        break;
      }
      case "--dry-run":
        dryRun = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  const absDir = resolve(dir);
  const reportPath = join(absDir, "site-report.json");
  const manifestPath = join(absDir, "media", "manifest.json");

  let report: SiteReport;
  if (existsSync(reportPath)) {
    try {
      report = JSON.parse(readFileSync(reportPath, "utf8")) as SiteReport;
      if (!Array.isArray(report.media)) report.media = [];
    } catch (err) {
      return emitError({ error: `Failed parsing "${reportPath}": ${errorMessage(err)}`, code: "parse", hint }, json);
    }
  } else {
    const manifest = readManifestFile(manifestPath);
    if (!manifest.ok) return emitError(manifest.error, json);
    report = {
      version: 1,
      targetUrl: manifest.value.targetUrl,
      domain: manifest.value.domain,
      crawledAt: new Date().toISOString(),
      maxPages: 0,
      maxDepth: 0,
      pagesVisited: 0,
      pagesSkipped: 0,
      pages: [],
      skippedUrls: [],
      strings: [],
      media: manifest.value.items,
      designMdSources: [],
      ecosystem: { designmd: false, stitchRequested: false, geminiApi: false, raea: false },
    };
  }

  const prompt = buildMediaClassifyPrompt(report, manifestPath);
  const unclassified = report.media.filter((m) => m.classification === "unclassified").length;
  const outAbs = outPath ? resolve(outPath) : null;

  if (dryRun) {
    if (json) {
      console.log(
        JSON.stringify(
          { dryRun: true, manifestPath, outPath: outAbs, total: report.media.length, unclassified },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: ${unclassified} unclassified of ${report.media.length} total to ${outAbs ?? "stdout"}`);
    }
    return 0;
  }

  if (outAbs) {
    try {
      writeAtomic(outAbs, `${prompt}\n`);
    } catch (err) {
      return emitError({ error: `Failed writing "${outAbs}": ${errorMessage(err)}`, code: "io", hint }, json);
    }
    if (json) {
      console.log(JSON.stringify({ ok: true, outPath: outAbs, total: report.media.length, unclassified }, null, 2));
    } else {
      console.log(`wrote ${outAbs} (${unclassified} unclassified of ${report.media.length})`);
    }
    return 0;
  }

  if (json) {
    console.log(JSON.stringify({ ok: true, manifestPath, total: report.media.length, unclassified, prompt }, null, 2));
  } else {
    console.log(prompt);
  }
  return 0;
}

function runMediaApplyCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(MEDIA_APPLY_HELP_TEXT);
    return 0;
  }

  let dir = ".";
  let inputPath: string | undefined;
  let useStdin = false;
  let dryRun = false;
  let json = jsonFlag;
  const hint = "Run: cat patches.json | viral-hook media apply --dir ./site --stdin --json";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dir": {
        const val = readRequiredFlagValue(argv, i, "--dir", hint, json);
        if (!val.ok) return emitError(val.error, json);
        dir = val.value;
        i += 1;
        break;
      }
      case "--input": {
        const val = readRequiredFlagValue(argv, i, "--input", hint, json);
        if (!val.ok) return emitError(val.error, json);
        inputPath = val.value;
        i += 1;
        break;
      }
      case "--stdin":
        useStdin = true;
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        return emitError({ error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` }, json);
    }
  }

  const input = readInputText(inputPath, useStdin, hint);
  if (!input.ok) return emitError(input.error, json);

  let patches;
  try {
    patches = parseMediaClassifications(JSON.parse(input.text));
  } catch (err) {
    return emitError(
      {
        error: `Invalid classification patches: ${errorMessage(err)}`,
        code: "parse",
        hint: 'Expected { "items": [{ "id": "med-0001", "classification": "logo-mark", "confidence": 0.95 }] }',
      },
      json,
    );
  }

  const absDir = resolve(dir);
  const manifestPath = join(absDir, "media", "manifest.json");
  const loaded = readManifestFile(manifestPath);
  if (!loaded.ok) return emitError(loaded.error, json);

  const prevById = new Map(loaded.value.items.map((item) => [item.id, item]));
  const applied = applyMediaClassifications(loaded.value.items, patches);
  let changedCount = 0;
  for (const next of applied.updated) {
    const prev = prevById.get(next.id);
    if (!prev) continue;
    if (
      prev.classification !== next.classification ||
      prev.confidence !== next.confidence ||
      prev.videoRole !== next.videoRole ||
      prev.notes !== next.notes
    ) {
      changedCount += 1;
    }
  }
  const remainingUnclassified = applied.updated.filter((item) => item.classification === "unclassified").length;
  const reportPath = join(absDir, "site-report.json");
  const hasReport = existsSync(reportPath);

  if (!dryRun) {
    try {
      writeAtomic(
        manifestPath,
        `${JSON.stringify(
          {
            version: loaded.value.version,
            domain: loaded.value.domain,
            targetUrl: loaded.value.targetUrl,
            total: applied.updated.length,
            unclassified: remainingUnclassified,
            items: applied.updated,
          },
          null,
          2,
        )}\n`,
      );
      if (hasReport) {
        const report = JSON.parse(readFileSync(reportPath, "utf8")) as SiteReport;
        writeAtomic(reportPath, `${JSON.stringify({ ...report, media: applied.updated }, null, 2)}\n`);
      }
    } catch (err) {
      return emitError({ error: `Failed writing updated manifest: ${errorMessage(err)}`, code: "io", hint }, json);
    }
  }

  const summary = {
    ok: true,
    dryRun,
    manifestPath,
    siteReportUpdated: !dryRun && hasReport,
    matched: applied.matched,
    updated: changedCount,
    unknownIds: applied.unknownIds,
    remainingUnclassified,
  };

  if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `${dryRun ? "dry-run: " : ""}matched ${applied.matched}, updated ${changedCount}, remaining unclassified ${remainingUnclassified}`,
    );
    if (applied.unknownIds.length > 0) console.log(`unknown ids: ${applied.unknownIds.join(", ")}`);
  }
  return 0;
}

type Resource = "extract" | "design" | "media" | "plan" | "audio" | "sheet";

function isResource(value: string): value is Resource {
  return (
    value === "extract" ||
    value === "design" ||
    value === "media" ||
    value === "plan" ||
    value === "audio" ||
    value === "sheet"
  );
}

function unknownCommand(message: string, json: boolean): number {
  return emitError(
    {
      error: message,
      code: "usage",
      hint: "Run `viral-hook --help` or e.g. `viral-hook extract run --url https://example.com`",
    },
    json,
  );
}

export async function runViralHookCli(argv: string[]): Promise<number> {
  const jsonFlag = argv.includes("--json");
  if (argv.length === 0 || (argv.length === 1 && isHelpFlag(argv)) || argv[0] === "--help" || argv[0] === "-h") {
    console.log(ROOT_HELP_TEXT);
    return 0;
  }

  const [resource, verb, ...rest] = argv;
  if (!isResource(resource)) {
    return unknownCommand(`Unknown resource "${resource}"`, jsonFlag);
  }

  if (!verb || isHelpFlag([verb])) {
    if (verb && isHelpFlag([verb])) {
      console.log(RESOURCE_HELP[resource]);
      return 0;
    }
    return emitError(
      {
        error: `Missing verb for resource "${resource}"`,
        code: "usage",
        hint: RESOURCE_HELP[resource],
      },
      jsonFlag,
    );
  }

  switch (resource) {
    case "extract":
      if (verb === "run") return await runExtractCli(rest);
      if (verb === "status") return runExtractStatusCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for extract (expected: run, status)`, jsonFlag);
    case "design":
      if (verb === "build") return await runDesignBuildCli(rest);
      if (verb === "lint") return runDesignLintCli(rest);
      if (verb === "export") return runDesignExportCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for design (expected: build, lint, export)`, jsonFlag);
    case "media":
      if (verb === "list") return runMediaListCli(rest);
      if (verb === "prompt") return runMediaPromptCli(rest);
      if (verb === "apply") return runMediaApplyCli(rest);
      if (verb === "generate") return runMediaGenerateCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for media (expected: list, prompt, apply, generate)`, jsonFlag);
    case "plan":
      if (verb === "compile") return runPlanCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for plan (expected: compile)`, jsonFlag);
    case "audio":
      if (verb === "prepare") return runAudioPrepareCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for audio (expected: prepare)`, jsonFlag);
    case "sheet":
      if (verb === "build") return runSheetCli(rest);
      return unknownCommand(`Unknown verb "${verb}" for sheet (expected: build)`, jsonFlag);
    default: {
      const exhaustive: never = resource;
      return unknownCommand(`Unknown resource "${String(exhaustive)}"`, jsonFlag);
    }
  }
}

if (import.meta.main) {
  process.exit(await runViralHookCli(process.argv.slice(2)));
}
