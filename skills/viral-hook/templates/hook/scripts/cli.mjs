import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const envDir = process.env.VIRAL_HOOK_SKILL_DIR?.trim();
const candidates = [
  envDir ? resolve(envDir, "scripts", "viral-hook.ts") : null,
  resolve(scriptDir, "..", "..", "..", "scripts", "viral-hook.ts"),
  join(homedir(), ".gemini", "config", "skills", "viral-hook", "scripts", "viral-hook.ts"),
].filter(Boolean);

const cliPath = candidates.find((p) => existsSync(p));
if (!cliPath) {
  console.error("error [runtime]: viral-hook.ts not found.");
  console.error(`checked: ${candidates.join(", ")}`);
  console.error("hint: Set VIRAL_HOOK_SKILL_DIR to the folder containing scripts/viral-hook.ts.");
  process.exit(2);
}

const result = spawnSync("bun", ["run", cliPath, ...process.argv.slice(2)], { stdio: "inherit" });
if (result.error) {
  console.error(`error [runtime]: Failed to spawn bun: ${result.error.message}`);
  console.error("hint: Install Bun (https://bun.sh) and ensure it is on PATH.");
  process.exit(2);
}

process.exit(result.status ?? 1);
