import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type CliErrorCode = "usage" | "io" | "parse" | "external" | "runtime";

export type CliError = {
  error: string;
  code: CliErrorCode;
  hint: string;
};

export type CliValueResult<T> = { ok: true; value: T } | { ok: false; error: CliError };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function formatError(err: CliError, json: boolean): string {
  if (json) {
    return JSON.stringify(err);
  }
  return `error [${err.code}]: ${err.error}\nhint: ${err.hint}`;
}

export function fail(err: CliError, json: boolean): never {
  console.error(formatError(err, json));
  process.exit(2);
}

export function isHelpFlag(argv: string[]): boolean {
  return argv.includes("--help") || argv.includes("-h");
}

export function isFlagValueMissing(val: string | undefined): boolean {
  if (val === undefined || val.trim().length === 0) return true;
  if (val === "--") return true;
  return val.startsWith("-") && val !== "-" && !/^-\d+(\.\d+)?$/.test(val);
}

export function readRequiredFlagValue(
  argv: string[],
  index: number,
  flag: string,
  hint: string,
  _json: boolean,
): CliValueResult<string> {
  const val = argv[index + 1];
  if (isFlagValueMissing(val)) {
    return {
      ok: false,
      error: {
        error: `Missing value for ${flag}`,
        code: "usage",
        hint,
      },
    };
  }
  return { ok: true, value: val };
}

export function parseBoundedInt(
  flag: string,
  raw: string | undefined,
  min: number,
  max: number,
  example: string,
  _json: boolean,
): CliValueResult<number> {
  const hint = `Pass ${flag} as an integer between ${min} and ${max} (e.g. ${example}).`;
  if (raw === undefined || raw.trim().length === 0) {
    return { ok: false, error: { error: `Missing integer value for ${flag}`, code: "usage", hint } };
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return { ok: false, error: { error: `${flag} must be an integer, got "${trimmed}"`, code: "usage", hint } };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return {
      ok: false,
      error: { error: `${flag} must be between ${min} and ${max}, got ${trimmed}`, code: "usage", hint },
    };
  }
  return { ok: true, value };
}

export function readInputText(
  filePath: string | undefined,
  useStdin: boolean,
  hint: string,
): { ok: true; text: string } | { ok: false; error: CliError } {
  if (useStdin && filePath) {
    return {
      ok: false,
      error: { error: "Pass either a file path or --stdin, not both", code: "usage", hint },
    };
  }
  if (!useStdin && !filePath) {
    return {
      ok: false,
      error: { error: "No input source specified", code: "usage", hint },
    };
  }
  if (useStdin) {
    try {
      return { ok: true, text: readFileSync(0, "utf8") };
    } catch (err) {
      return {
        ok: false,
        error: { error: `Failed to read stdin: ${errorMessage(err)}`, code: "io", hint },
      };
    }
  }
  try {
    return { ok: true, text: readFileSync(resolve(filePath!), "utf8") };
  } catch (err) {
    return {
      ok: false,
      error: { error: `Failed to read "${filePath}": ${errorMessage(err)}`, code: "io", hint },
    };
  }
}

export function writeAtomic(filePath: string, content: string): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, content, "utf8");
    renameSync(tmp, abs);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function runCli(
  cmd: string[],
  cwd?: string,
): { status: number; stdout: string; stderr: string; missingBinary?: boolean } {
  if (cmd.length === 0) {
    return { status: 1, stdout: "", stderr: "Empty command" };
  }
  try {
    const proc = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
    return {
      status: proc.exitCode ?? 1,
      stdout: proc.stdout.toString("utf8"),
      stderr: proc.stderr.toString("utf8"),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    const msg = errorMessage(err);
    const missingBinary = code === "ENOENT" || /executable not found|enoent/i.test(msg);
    return {
      status: missingBinary ? 127 : 1,
      stdout: "",
      stderr: msg,
      missingBinary: missingBinary || undefined,
    };
  }
}

export function commandExists(name: string): boolean {
  return Bun.which(name) !== null;
}
