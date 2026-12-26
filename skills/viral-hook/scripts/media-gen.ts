import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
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

export type MediaGenKind = "nano-banana" | "flow-clip";

type MediaGenSize = "1K" | "2K" | "4K" | "8K";
type MediaGenResolution = "360p" | "720p" | "1080p" | "4k";
type MediaGenBackground = "auto" | "transparent" | "opaque";

export type MediaGenerateOptions = {
  kind: MediaGenKind;
  prompt?: string;
  useStdin: boolean;
  inputs: string[];
  aspectRatio: string;
  size: MediaGenSize;
  resolution: MediaGenResolution;
  background?: MediaGenBackground;
  model?: string;
  allowPaid: boolean;
  specPath?: string;
  shotId?: string;
  outPath: string;
  force: boolean;
  dryRun: boolean;
  json: boolean;
};

const MEDIA_GEN_KINDS = new Set<MediaGenKind>(["nano-banana", "flow-clip"]);
const IMAGE_SIZES = new Set<MediaGenSize>(["1K", "2K", "4K", "8K"]);
const VIDEO_RESOLUTIONS = new Set<MediaGenResolution>(["360p", "720p", "1080p", "4k"]);
const IMAGE_BACKGROUNDS = new Set<MediaGenBackground>(["auto", "transparent", "opaque"]);

const GEMINI_API_INSTALL_HINT =
  "Install gemini-api (https://aistudio.google.com/docs/cli.md) and ensure it is on PATH.";
const PAID_MEDIA_HINT =
  "Pass --allow-paid after confirming a billed Gemini API key or paid tier. Free/local fallbacks: keep extracted screenshots, use the image-generator subagent for stills, use chrome_devtools MCP for Google Flow web UI, or omit generated shots.";

export const MEDIA_GENERATE_HELP_TEXT = `Generate a brand-matched still (nano-banana) or motion clip (flow-clip) via gemini-api and optionally patch a LaunchSpec shot's assetPath.

Usage:
  viral-hook media generate --kind <nano-banana|flow-clip> --out <file> [options]

Options:
  --kind <kind>          Required: nano-banana (gemini-api image) | flow-clip (gemini-api video)
  --prompt <text>        Generation prompt (required unless --stdin)
  --stdin                Read prompt text from stdin
  --input <path>         Reference image/video passed as -i (repeatable)
  --aspect-ratio <r>     Output aspect ratio, e.g. 16:9, 9:16, 1:1 (default: 16:9)
  --size <size>          nano-banana only: 1K | 2K | 4K | 8K (default: 2K)
  --resolution <res>     flow-clip only: 360p | 720p | 1080p | 4k (default: 720p)
  --background <mode>    nano-banana only: auto | transparent | opaque
  --model <id>           Optional model override (defaults to gemini-nano-banana-3 / gemini-omni-1.2-flash)
  --allow-paid           Required opt-in confirming billed Gemini API usage
  --spec <file>          Optional launch.spec.json to update with the generated assetPath (requires --shot)
  --shot <id>            Shot id in --spec matching --kind (requires --spec)
  --out <file>           Required output file path (e.g. public/brand/hero.png or public/brand/clip.mp4)
  --force                Overwrite existing --out file
  --dry-run              Print planned gemini-api command and spec patch without executing
  --json                 Emit structured JSON output and errors
  -h, --help             Show this help text

Exit codes:
  0  Generated or dry-run succeeded
  2  Usage error, missing --allow-paid, missing gemini-api, invalid spec/shot, or existing --out without --force

Examples:
  viral-hook media generate --kind nano-banana --prompt "Minimal dark glass dashboard icon" --out public/brand/art.png --spec spec.json --shot art-1 --allow-paid
  viral-hook media generate --kind flow-clip --prompt "Slow camera push across hero card" --resolution 1080p --out public/brand/clip.mp4 --spec spec.json --shot clip-1 --allow-paid --dry-run --json`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emitMediaGenError(err: CliError, json: boolean): number {
  console.error(formatError(err, json));
  return 2;
}

function formatPosixAssetPath(specPath: string | undefined, outAbs: string): string {
  if (!specPath) return outAbs.replace(/\\/g, "/");
  const rel = relative(dirname(resolve(specPath)), outAbs).replace(/\\/g, "/");
  if (!rel.startsWith("..") && rel.length > 0) return rel;
  return outAbs.replace(/\\/g, "/");
}

function validateSpecShotTarget(
  specPath: string,
  shotId: string,
  expectedKind: MediaGenKind,
): { ok: true; spec: Record<string, unknown>; shot: Record<string, unknown> } | { ok: false; error: CliError } {
  const abs = resolve(specPath);
  if (!existsSync(abs)) {
    return {
      ok: false,
      error: {
        error: `Spec file not found: "${abs}"`,
        code: "io",
        hint: "Pass an existing launch.spec.json path with --spec <file>.",
      },
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(abs, "utf8"));
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Invalid JSON in "${abs}": ${err instanceof Error ? err.message : String(err)}`,
        code: "parse",
        hint: "Fix launch.spec.json syntax and retry.",
      },
    };
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.shots)) {
    return {
      ok: false,
      error: {
        error: `Spec "${abs}" must be an object with a shots array`,
        code: "parse",
        hint: "Verify launch.spec.json matches the LaunchSpec schema.",
      },
    };
  }
  const found = parsed.shots.find((item) => isRecord(item) && item.id === shotId);
  if (!isRecord(found)) {
    return {
      ok: false,
      error: {
        error: `Shot id "${shotId}" not found in "${abs}"`,
        code: "usage",
        hint: "Pass a --shot id that exists in launch.spec.json.",
      },
    };
  }
  if (found.kind !== expectedKind) {
    return {
      ok: false,
      error: {
        error: `Shot "${shotId}" has kind "${String(found.kind)}", expected "${expectedKind}"`,
        code: "usage",
        hint: "Match --kind to the target shot's kind in launch.spec.json.",
      },
    };
  }
  return { ok: true, spec: parsed, shot: found };
}

export function patchSpecShotAssetPath(
  specPath: string,
  shotId: string,
  expectedKind: MediaGenKind,
  assetPath: string,
): { ok: true; updated: boolean } | { ok: false; error: CliError } {
  const checked = validateSpecShotTarget(specPath, shotId, expectedKind);
  if (!checked.ok) return checked;
  if (checked.shot.assetPath === assetPath) {
    return { ok: true, updated: false };
  }
  checked.shot.assetPath = assetPath;
  try {
    writeAtomic(resolve(specPath), `${JSON.stringify(checked.spec, null, 2)}\n`);
    return { ok: true, updated: true };
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `Failed updating "${specPath}": ${err instanceof Error ? err.message : String(err)}`,
        code: "io",
        hint: "Check file permissions and retry.",
      },
    };
  }
}

function inferImageOutputMimeType(outAbs: string): "image/png" | "image/jpeg" | undefined {
  const ext = extname(outAbs).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return undefined;
}

export function buildGeminiMediaCommand(opts: MediaGenerateOptions, prompt: string, outAbs: string): string[] {
  const inputArgs = opts.inputs.flatMap((item) => ["-i", resolve(item)]);
  const modelArgs = opts.model ? ["--model", opts.model] : [];

  switch (opts.kind) {
    case "nano-banana": {
      const bgArgs = opts.background ? ["--background", opts.background] : [];
      const mimeType = inferImageOutputMimeType(outAbs);
      const mimeArgs = mimeType ? ["--output-mime-type", mimeType] : [];
      return [
        "gemini-api",
        "image",
        prompt,
        "--aspect-ratio",
        opts.aspectRatio,
        "--image-size",
        opts.size,
        ...bgArgs,
        ...mimeArgs,
        ...modelArgs,
        ...inputArgs,
        "--out",
        outAbs,
      ];
    }
    case "flow-clip":
      return [
        "gemini-api",
        "video",
        prompt,
        "--aspect-ratio",
        opts.aspectRatio,
        "--resolution",
        opts.resolution,
        ...modelArgs,
        ...inputArgs,
        "--out",
        outAbs,
      ];
    default: {
      const exhaustive: never = opts.kind;
      throw new Error(`Unsupported media generate kind: ${String(exhaustive)}`);
    }
  }
}

export function parseMediaGenerateArgs(
  argv: string[],
): { ok: true; value: MediaGenerateOptions } | { ok: false; error: CliError } {
  const hint =
    'Run: viral-hook media generate --kind nano-banana --prompt "..." --out public/brand/art.png --allow-paid';
  const json = argv.includes("--json");
  let kindRaw: string | undefined;
  let prompt: string | undefined;
  let useStdin = false;
  const inputs: string[] = [];
  let aspectRatio = "16:9";
  let size: MediaGenSize = "2K";
  let resolution: MediaGenResolution = "720p";
  let background: MediaGenBackground | undefined;
  let model: string | undefined;
  let allowPaid = false;
  let specPath: string | undefined;
  let shotId: string | undefined;
  let outPath: string | undefined;
  let force = false;
  let hasSize = false;
  let hasResolution = false;
  let hasBackground = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--kind": {
        const val = readRequiredFlagValue(argv, i, "--kind", hint, json);
        if (!val.ok) return val;
        kindRaw = val.value;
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
      case "--stdin":
        useStdin = true;
        break;
      case "--input": {
        const val = readRequiredFlagValue(argv, i, "--input", hint, json);
        if (!val.ok) return val;
        inputs.push(val.value);
        i += 1;
        break;
      }
      case "--aspect-ratio": {
        const val = readRequiredFlagValue(argv, i, "--aspect-ratio", hint, json);
        if (!val.ok) return val;
        aspectRatio = val.value;
        i += 1;
        break;
      }
      case "--size": {
        const val = readRequiredFlagValue(argv, i, "--size", hint, json);
        if (!val.ok) return val;
        if (!IMAGE_SIZES.has(val.value as MediaGenSize)) {
          return {
            ok: false,
            error: { error: `Invalid --size "${val.value}"`, code: "usage", hint: "Allowed sizes: 1K, 2K, 4K, 8K." },
          };
        }
        size = val.value as MediaGenSize;
        hasSize = true;
        i += 1;
        break;
      }
      case "--resolution": {
        const val = readRequiredFlagValue(argv, i, "--resolution", hint, json);
        if (!val.ok) return val;
        if (!VIDEO_RESOLUTIONS.has(val.value as MediaGenResolution)) {
          return {
            ok: false,
            error: {
              error: `Invalid --resolution "${val.value}"`,
              code: "usage",
              hint: "Allowed resolutions: 360p, 720p, 1080p, 4k.",
            },
          };
        }
        resolution = val.value as MediaGenResolution;
        hasResolution = true;
        i += 1;
        break;
      }
      case "--background": {
        const val = readRequiredFlagValue(argv, i, "--background", hint, json);
        if (!val.ok) return val;
        if (!IMAGE_BACKGROUNDS.has(val.value as MediaGenBackground)) {
          return {
            ok: false,
            error: {
              error: `Invalid --background "${val.value}"`,
              code: "usage",
              hint: "Allowed backgrounds: auto, transparent, opaque.",
            },
          };
        }
        background = val.value as MediaGenBackground;
        hasBackground = true;
        i += 1;
        break;
      }
      case "--model": {
        const val = readRequiredFlagValue(argv, i, "--model", hint, json);
        if (!val.ok) return val;
        model = val.value;
        i += 1;
        break;
      }
      case "--allow-paid":
        allowPaid = true;
        break;
      case "--spec": {
        const val = readRequiredFlagValue(argv, i, "--spec", hint, json);
        if (!val.ok) return val;
        specPath = val.value;
        i += 1;
        break;
      }
      case "--shot": {
        const val = readRequiredFlagValue(argv, i, "--shot", hint, json);
        if (!val.ok) return val;
        shotId = val.value;
        i += 1;
        break;
      }
      case "--out": {
        const val = readRequiredFlagValue(argv, i, "--out", hint, json);
        if (!val.ok) return val;
        outPath = val.value;
        i += 1;
        break;
      }
      case "--force":
        force = true;
        break;
      case "--dry-run":
      case "--json":
        break;
      default:
        return {
          ok: false,
          error: { error: `Unknown argument "${arg}"`, code: "usage", hint: `${hint} (or pass --help)` },
        };
    }
  }

  if (!kindRaw || !MEDIA_GEN_KINDS.has(kindRaw as MediaGenKind)) {
    return {
      ok: false,
      error: {
        error: kindRaw ? `Invalid --kind "${kindRaw}"` : "Missing required flag --kind",
        code: "usage",
        hint: "Pass --kind nano-banana or --kind flow-clip.",
      },
    };
  }
  const kind = kindRaw as MediaGenKind;

  if (!allowPaid) {
    return {
      ok: false,
      error: {
        error: "Paid Gemini API media generation is blocked without --allow-paid",
        code: "external",
        hint: PAID_MEDIA_HINT,
      },
    };
  }

  const promptSources = (prompt !== undefined ? 1 : 0) + (useStdin ? 1 : 0);
  if (promptSources !== 1) {
    return {
      ok: false,
      error: {
        error: promptSources === 0 ? "Provide --prompt <text> or --stdin" : "Pass either --prompt or --stdin, not both",
        code: "usage",
        hint,
      },
    };
  }

  if (!outPath) {
    return {
      ok: false,
      error: { error: "Missing required flag --out", code: "usage", hint },
    };
  }

  if ((specPath && !shotId) || (!specPath && shotId)) {
    return {
      ok: false,
      error: { error: "--spec and --shot must be provided together", code: "usage", hint },
    };
  }

  if (kind === "flow-clip" && (hasSize || hasBackground)) {
    return {
      ok: false,
      error: {
        error: "--size and --background are only supported with --kind nano-banana",
        code: "usage",
        hint: "Use --resolution for --kind flow-clip.",
      },
    };
  }

  if (kind === "nano-banana" && hasResolution) {
    return {
      ok: false,
      error: {
        error: "--resolution is only supported with --kind flow-clip",
        code: "usage",
        hint: "Use --size for --kind nano-banana.",
      },
    };
  }

  return {
    ok: true,
    value: {
      kind,
      prompt,
      useStdin,
      inputs,
      aspectRatio,
      size,
      resolution,
      background,
      model,
      allowPaid,
      specPath,
      shotId,
      outPath,
      force,
      dryRun: argv.includes("--dry-run"),
      json,
    },
  };
}

export function runMediaGenerateCli(argv: string[]): number {
  const jsonFlag = argv.includes("--json");
  if (isHelpFlag(argv)) {
    console.log(MEDIA_GENERATE_HELP_TEXT);
    return 0;
  }

  const parsed = parseMediaGenerateArgs(argv);
  if (!parsed.ok) return emitMediaGenError(parsed.error, jsonFlag);
  const opts = parsed.value;

  const promptText = opts.useStdin
    ? (() => {
        const stdinRes = readInputText(undefined, true, "Pipe prompt text into --stdin.");
        if (!stdinRes.ok) return stdinRes;
        const trimmed = stdinRes.text.trim();
        if (!trimmed) {
          return {
            ok: false as const,
            error: { error: "Prompt from stdin is empty", code: "usage" as const, hint: "Pass a non-empty prompt." },
          };
        }
        return { ok: true as const, text: trimmed };
      })()
    : { ok: true as const, text: opts.prompt! };
  if (!promptText.ok) return emitMediaGenError(promptText.error, opts.json);

  const outAbs = resolve(opts.outPath);
  if (existsSync(outAbs) && !opts.force) {
    return emitMediaGenError(
      {
        error: `Output file already exists: "${outAbs}"`,
        code: "usage",
        hint: "Pass --force to overwrite or choose another --out path.",
      },
      opts.json,
    );
  }

  if (opts.specPath && opts.shotId) {
    const check = validateSpecShotTarget(opts.specPath, opts.shotId, opts.kind);
    if (!check.ok) return emitMediaGenError(check.error, opts.json);
  }

  const command = buildGeminiMediaCommand(opts, promptText.text, outAbs);
  const specAssetPath = opts.specPath ? formatPosixAssetPath(opts.specPath, outAbs) : undefined;
  const geminiApiAvailable = commandExists("gemini-api");

  if (opts.dryRun) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            kind: opts.kind,
            geminiApiAvailable,
            outPath: outAbs,
            specPath: opts.specPath ? resolve(opts.specPath) : undefined,
            shotId: opts.shotId,
            specAssetPath,
            command,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`dry-run: kind=${opts.kind} geminiApi=${geminiApiAvailable} out=${outAbs}`);
      console.log(`command: ${command.join(" ")}`);
      if (specAssetPath) console.log(`spec patch: ${opts.specPath} shot=${opts.shotId} assetPath=${specAssetPath}`);
    }
    return 0;
  }

  if (!geminiApiAvailable) {
    return emitMediaGenError(
      { error: "gemini-api binary not found on PATH", code: "external", hint: GEMINI_API_INSTALL_HINT },
      opts.json,
    );
  }

  const res = runCli(command);
  if (res.missingBinary) {
    return emitMediaGenError(
      { error: "gemini-api binary not found on PATH", code: "external", hint: GEMINI_API_INSTALL_HINT },
      opts.json,
    );
  }
  if (res.status !== 0) {
    const flowHint =
      opts.kind === "flow-clip"
        ? " Check `gemini-api whoami`, billing/tier quota, and for long video renders run `gemini-api video ... --async` then `gemini-api video --resume <id>`."
        : " Check `gemini-api whoami`, billing/tier quota, and prompt flags.";
    return emitMediaGenError(
      {
        error: res.stderr.trim() || `gemini-api exited with status ${res.status}`,
        code: "external",
        hint: flowHint.trim(),
      },
      opts.json,
    );
  }

  const printedPath = res.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const finalPath = existsSync(outAbs) ? outAbs : printedPath && existsSync(printedPath) ? printedPath : outAbs;
  if (!existsSync(finalPath)) {
    return emitMediaGenError(
      {
        error: `gemini-api did not write expected output file "${outAbs}"`,
        code: "runtime",
        hint: "Inspect gemini-api output and retry with an explicit --out path.",
      },
      opts.json,
    );
  }

  const finalAssetPath = opts.specPath ? formatPosixAssetPath(opts.specPath, finalPath) : undefined;
  let specUpdated = false;
  if (opts.specPath && opts.shotId && finalAssetPath) {
    const patched = patchSpecShotAssetPath(opts.specPath, opts.shotId, opts.kind, finalAssetPath);
    if (!patched.ok) return emitMediaGenError(patched.error, opts.json);
    specUpdated = patched.updated;
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          kind: opts.kind,
          outPath: finalPath,
          specPath: opts.specPath ? resolve(opts.specPath) : undefined,
          shotId: opts.shotId,
          specAssetPath: finalAssetPath,
          specUpdated,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`generated ${opts.kind}: ${finalPath}${specUpdated ? ` (patched shot ${opts.shotId})` : ""}`);
  }
  return 0;
}
