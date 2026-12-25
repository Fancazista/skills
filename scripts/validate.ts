import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

type Check = {
  name: string;
  run: (root: string) => string[];
};

const ALLOWED_MANIFEST_KEYS = new Set([
  "name",
  "description",
  "logo",
  "suggestedPrompts",
  "displayName",
  "version",
  "author",
  "homepage",
  "repository",
  "disabled",
]);

const RESERVED_THEME_LABELS = new Set([
  "Default",
  "Catppuccin",
  "Everforest",
  "Gruvbox Material",
  "Default Light",
  "Legacy Light",
  "One Light",
  "Solarized Light",
  "Default Dark",
  "Legacy Dark",
  "Dracula",
  "Monokai",
  "Nord",
  "One Dark Pro",
  "Solarized Dark",
  "Tokyo Night",
  "Vesper",
]);

const HOOK_EVENTS = new Set([
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PreInvocation",
  "PostInvocation",
  "Stop",
]);

const MAX_RULE_BYTES = 24_000;
const MAX_THEME_BYTES = 65_536;
const MAX_THEMES = 32;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonc(filePath: string): unknown {
  const raw = readFileSync(filePath, "utf8");
  return Bun.JSONC.parse(raw);
}

function isInsideRoot(root: string, relPath: string): boolean {
  if (!relPath || relPath.startsWith("/") || /^[a-zA-Z]+:/.test(relPath)) {
    return false;
  }
  const abs = resolve(root, relPath);
  return !relative(root, abs).startsWith("..");
}

function checkManifest(root: string): string[] {
  const manifestPath = join(root, "plugin.json");
  if (!existsSync(manifestPath)) {
    return ["Missing required plugin.json"];
  }

  let data: unknown;
  try {
    data = readJsonc(manifestPath);
  } catch (err) {
    return [`Invalid plugin.json: ${err instanceof Error ? err.message : String(err)}`];
  }

  if (!isRecord(data)) {
    return ["plugin.json must be a JSON object"];
  }

  const errors: string[] = [];
  for (const key of Object.keys(data)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      errors.push(`plugin.json has unsupported top-level key: ${key}`);
    }
  }

  if (typeof data.name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(data.name)) {
    errors.push("plugin.json name must be lowercase kebab-case");
  }

  if (typeof data.description !== "string" || data.description.trim().length === 0) {
    errors.push("plugin.json description must be a non-empty string");
  }

  if (data.logo !== undefined) {
    if (typeof data.logo !== "string" || !isInsideRoot(root, data.logo)) {
      errors.push("plugin.json logo must be a relative path inside the repository");
    } else if (!/\.(png|svg|jpe?g|webp)$/i.test(data.logo)) {
      errors.push("plugin.json logo must end with .png, .svg, .jpg, .jpeg, or .webp");
    } else if (!existsSync(join(root, data.logo))) {
      errors.push(`plugin.json logo file not found: ${data.logo}`);
    }
  }

  if (data.suggestedPrompts !== undefined) {
    if (!Array.isArray(data.suggestedPrompts) || data.suggestedPrompts.length > 3) {
      errors.push("plugin.json suggestedPrompts must be an array of at most 3 strings");
    }
  }

  return errors;
}

function checkHooks(root: string): string[] {
  const errors: string[] = [];
  const nestedHooks = join(root, "hooks", "hooks.json");
  if (existsSync(nestedHooks)) {
    errors.push("Move hooks/hooks.json to hooks.json at the plugin root");
  }

  const hooksPath = join(root, "hooks.json");
  if (!existsSync(hooksPath)) {
    return errors;
  }

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(hooksPath, "utf8"));
  } catch (err) {
    return [`Invalid hooks.json: ${err instanceof Error ? err.message : String(err)}`];
  }

  if (!isRecord(data)) {
    return ["hooks.json must be a JSON object"];
  }

  for (const [hookName, spec] of Object.entries(data)) {
    if (!isRecord(spec)) {
      errors.push(`hooks.json entry ${hookName} must be an object`);
      continue;
    }
    for (const [event, value] of Object.entries(spec)) {
      if (event === "enabled") continue;
      if (!HOOK_EVENTS.has(event)) {
        errors.push(`hooks.json ${hookName} has unknown event: ${event}`);
        continue;
      }
      if (!Array.isArray(value)) {
        errors.push(`hooks.json ${hookName}.${event} must be an array`);
      }
    }
  }

  return errors;
}

function checkMcpConfig(root: string): string[] {
  const mcpPath = join(root, "mcp_config.json");
  if (!existsSync(mcpPath)) {
    return [];
  }

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(mcpPath, "utf8"));
  } catch (err) {
    return [`Invalid mcp_config.json: ${err instanceof Error ? err.message : String(err)}`];
  }

  if (!isRecord(data) || !isRecord(data.mcpServers)) {
    return ["mcp_config.json must contain an mcpServers object"];
  }

  const errors: string[] = [];
  for (const [name, cfg] of Object.entries(data.mcpServers)) {
    if (!name.startsWith("fanca-")) {
      errors.push(`mcp_config.json server "${name}" must start with "fanca-"`);
    }
    if (!isRecord(cfg)) {
      errors.push(`mcp_config.json server "${name}" must be an object`);
      continue;
    }
    const hasCommand = typeof cfg.command === "string" && cfg.command.length > 0;
    const hasUrl = typeof cfg.url === "string" || typeof cfg.serverUrl === "string";
    if (!hasCommand && !hasUrl) {
      errors.push(`mcp_config.json server "${name}" must specify command or url`);
    }
  }

  return errors;
}

function checkRules(root: string): string[] {
  const rulesDir = join(root, "rules");
  if (!existsSync(rulesDir)) {
    return [];
  }

  const errors: string[] = [];
  for (const entry of readdirSync(rulesDir)) {
    if (!entry.endsWith(".md")) continue;
    const full = join(rulesDir, entry);
    const size = statSync(full).size;
    if (size > MAX_RULE_BYTES) {
      errors.push(`rules/${entry} exceeds ${MAX_RULE_BYTES} bytes (${size})`);
    }
  }
  return errors;
}

function checkSkills(root: string): string[] {
  const skillsDir = join(root, "skills");
  if (!existsSync(skillsDir)) {
    return [];
  }

  const errors: string[] = [];
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillMd = join(skillsDir, entry.name, "SKILL.md");
    if (!existsSync(skillMd)) {
      errors.push(`skills/${entry.name} is missing SKILL.md`);
      continue;
    }
    const content = readFileSync(skillMd, "utf8");
    if (!/^---\r?\n[\s\S]*?\r?\n---/.test(content)) {
      errors.push(`skills/${entry.name}/SKILL.md is missing YAML frontmatter`);
    }
  }
  return errors;
}

function checkThemes(root: string): string[] {
  const themesDir = join(root, "themes");
  if (!existsSync(themesDir)) {
    return [];
  }

  const files = readdirSync(themesDir).filter((f) => f.endsWith(".json"));
  const errors: string[] = [];
  if (files.length > MAX_THEMES) {
    errors.push(`themes/ exceeds max ${MAX_THEMES} theme files (${files.length})`);
  }

  const seenIds = new Set<string>();
  for (const file of files) {
    const full = join(themesDir, file);
    const size = statSync(full).size;
    if (size > MAX_THEME_BYTES) {
      errors.push(`themes/${file} exceeds ${MAX_THEME_BYTES} bytes (${size})`);
    }
    let data: unknown;
    try {
      data = readJsonc(full);
    } catch (err) {
      errors.push(`Invalid themes/${file}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (!isRecord(data)) {
      errors.push(`themes/${file} must be a JSON object`);
      continue;
    }
    const id = typeof data.id === "string" ? data.id : file.replace(/\.json$/, "");
    if (seenIds.has(id)) {
      errors.push(`Duplicate theme id: ${id}`);
    }
    seenIds.add(id);

    const label = typeof data.label === "string" ? data.label : id;
    if (RESERVED_THEME_LABELS.has(label)) {
      errors.push(`themes/${file} uses reserved built-in label: ${label}`);
    }
  }
  return errors;
}

const CHECKS: Check[] = [
  { name: "manifest", run: checkManifest },
  { name: "hooks", run: checkHooks },
  { name: "mcp", run: checkMcpConfig },
  { name: "rules", run: checkRules },
  { name: "skills", run: checkSkills },
  { name: "themes", run: checkThemes },
];

function main(): void {
  const root = resolve(import.meta.dir, "..");
  const errors: string[] = [];

  for (const check of CHECKS) {
    const checkErrors = check.run(root);
    for (const err of checkErrors) {
      errors.push(`[${check.name}] ${err}`);
    }
  }

  if (errors.length > 0) {
    console.error("Plugin validation failed:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(`Validated ${CHECKS.length} checks cleanly.`);
}

main();
