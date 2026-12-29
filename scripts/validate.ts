import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export type Finding = {
  check: string;
  file: string;
  message: string;
};

export type ValidationResult = {
  ok: boolean;
  checksRun: number;
  findings: Finding[];
};

type Check = {
  name: string;
  run: (root: string) => Finding[];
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

const HOOK_EVENTS_GROUPED = new Set(["PreToolUse", "PostToolUse"]);
const HOOK_EVENTS_FLAT = new Set(["SessionStart", "PreInvocation", "PostInvocation", "Stop"]);
const WALLPAPER_SURFACES = ["home", "chat", "chatColumn"] as const;
const CORE_THEME_SEEDS = new Set(["background", "foreground", "primary", "primaryForeground", "codeForeground"]);

const MAX_RULE_BYTES = 24_000;
const MAX_THEME_BYTES = 65_536;
const MAX_THEMES = 32;
const MAX_SVG_BYTES = 524_288;
const MAX_RASTER_BYTES = 4_194_304;
const OPAQUE_HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const IMPORT_SPECIFIER_RE =
  /(?:\bfrom\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s+["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']\s*\))/g;
const LOCAL_SCRIPT_CMD_RE = /^(?:bun|node|python3?)\s+(?:run\s+)?(?:"([^"]+)"|'([^']+)'|(\S+))/i;
const SCRIPT_EXT_RE = /\.(?:ts|js|mjs|cjs|sh|py)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHttpsUrl(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("https://");
}

function isHttpOrHttpsUrl(value: unknown): boolean {
  return typeof value === "string" && (value.startsWith("https://") || value.startsWith("http://"));
}

function finding(check: string, file: string, message: string): Finding {
  return { check, file, message };
}

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function readJsonc(filePath: string): unknown {
  return Bun.JSONC.parse(readFileSync(filePath, "utf8"));
}

function isRelativeSafePath(relPath: string): boolean {
  return relPath.length > 0 && !relPath.startsWith("/") && !/^[a-zA-Z]+:/.test(relPath) && !relPath.includes("\\");
}

function validateRelativeAsset(
  root: string,
  check: string,
  ownerFile: string,
  relPath: unknown,
  extPattern: RegExp,
  label: string,
  maxBytes?: number,
): { findings: Finding[]; resolvedPath?: string } {
  if (typeof relPath !== "string" || !isRelativeSafePath(relPath)) {
    return { findings: [finding(check, ownerFile, `${label} must be a relative POSIX path inside the plugin`)] };
  }

  const candidate = resolve(root, relPath);
  const relCandidate = relative(root, candidate);
  if (relCandidate.startsWith("..") || relCandidate.length === 0) {
    return { findings: [finding(check, ownerFile, `${label} escapes the plugin root: ${relPath}`)] };
  }

  if (!extPattern.test(relPath)) {
    return { findings: [finding(check, ownerFile, `${label} has unsupported extension: ${relPath}`)] };
  }

  if (!existsSync(candidate)) {
    return { findings: [finding(check, ownerFile, `${label} file not found: ${relPath}`)] };
  }

  const realRoot = realpathSync(root);
  const realTarget = realpathSync(candidate);
  const relReal = relative(realRoot, realTarget);
  if (relReal.startsWith("..") || relReal.length === 0) {
    return { findings: [finding(check, ownerFile, `${label} resolves outside the plugin root: ${relPath}`)] };
  }

  const stats = statSync(realTarget);
  if (!stats.isFile()) {
    return { findings: [finding(check, ownerFile, `${label} must be a regular file: ${relPath}`)] };
  }

  if (maxBytes !== undefined && stats.size > maxBytes) {
    return { findings: [finding(check, ownerFile, `${label} exceeds ${maxBytes} bytes (${stats.size}): ${relPath}`)] };
  }

  return { findings: [], resolvedPath: realTarget };
}

type FrontmatterResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

function parseFrontmatter(content: string): FrontmatterResult | null {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;

  try {
    const parsed = Bun.YAML.parse(match[1]);
    if (!isRecord(parsed)) {
      return { ok: false, error: "Frontmatter must be a YAML mapping" };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    return { ok: false, error: `Invalid YAML frontmatter: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function extractLocalScriptPath(command: string): string | null {
  const match = command.trim().match(LOCAL_SCRIPT_CMD_RE);
  if (!match) return null;
  const candidate = match[1] ?? match[2] ?? match[3];
  if (!candidate || !SCRIPT_EXT_RE.test(candidate)) return null;
  return candidate;
}

function validateHookHandlers(
  root: string,
  check: string,
  hookName: string,
  event: string,
  handlers: unknown,
): Finding[] {
  if (!Array.isArray(handlers)) {
    return [finding(check, "hooks.json", `${hookName}.${event} must be an array`)];
  }
  const findings: Finding[] = [];
  for (let i = 0; i < handlers.length; i++) {
    const h = handlers[i];
    if (!isRecord(h)) {
      findings.push(finding(check, "hooks.json", `${hookName}.${event}[${i}] must be an object`));
      continue;
    }
    if (h.type !== undefined && h.type !== "command") {
      findings.push(finding(check, "hooks.json", `${hookName}.${event}[${i}].type must be "command"`));
    }
    if (typeof h.command !== "string" || h.command.trim().length === 0) {
      findings.push(finding(check, "hooks.json", `${hookName}.${event}[${i}].command must be a non-empty string`));
    } else {
      const scriptPath = extractLocalScriptPath(h.command);
      if (scriptPath !== null) {
        findings.push(
          ...validateRelativeAsset(
            root,
            check,
            "hooks.json",
            scriptPath,
            SCRIPT_EXT_RE,
            `${hookName}.${event}[${i}].command script`,
          ).findings,
        );
      }
    }
    if (h.timeout !== undefined && (typeof h.timeout !== "number" || !Number.isInteger(h.timeout) || h.timeout <= 0)) {
      findings.push(finding(check, "hooks.json", `${hookName}.${event}[${i}].timeout must be a positive integer`));
    }
  }
  return findings;
}

function checkManifest(root: string): Finding[] {
  const manifestPath = join(root, "plugin.json");
  if (!existsSync(manifestPath)) {
    return [finding("manifest", "plugin.json", "Missing required plugin.json")];
  }

  let data: unknown;
  try {
    data = readJsonc(manifestPath);
  } catch (err) {
    return [finding("manifest", "plugin.json", `Invalid JSONC: ${err instanceof Error ? err.message : String(err)}`)];
  }

  if (!isRecord(data)) {
    return [finding("manifest", "plugin.json", "Must be a JSON object")];
  }

  const out: Finding[] = [];
  for (const key of Object.keys(data)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      out.push(finding("manifest", "plugin.json", `Unsupported top-level key: ${key}`));
    }
  }

  if (typeof data.name !== "string" || !KEBAB_CASE.test(data.name)) {
    out.push(finding("manifest", "plugin.json", "name must be lowercase kebab-case"));
  }
  if (typeof data.description !== "string" || data.description.trim().length === 0) {
    out.push(finding("manifest", "plugin.json", "description must be a non-empty string"));
  }
  if (
    data.displayName !== undefined &&
    (typeof data.displayName !== "string" || data.displayName.trim().length === 0)
  ) {
    out.push(finding("manifest", "plugin.json", "displayName must be a non-empty string"));
  }
  if (data.version !== undefined && (typeof data.version !== "string" || !SEMVER.test(data.version))) {
    out.push(finding("manifest", "plugin.json", "version must be a valid semver string (e.g. 0.1.0)"));
  }
  if (data.disabled !== undefined && typeof data.disabled !== "boolean") {
    out.push(finding("manifest", "plugin.json", "disabled must be a boolean"));
  }
  if (data.homepage !== undefined && !isHttpsUrl(data.homepage)) {
    out.push(finding("manifest", "plugin.json", "homepage must be an https:// URL"));
  }
  if (data.author !== undefined) {
    if (typeof data.author === "string") {
      if (data.author.trim().length === 0) {
        out.push(finding("manifest", "plugin.json", "author string must be non-empty"));
      }
    } else if (isRecord(data.author)) {
      if (typeof data.author.name !== "string" || data.author.name.trim().length === 0) {
        out.push(finding("manifest", "plugin.json", "author.name must be a non-empty string"));
      }
      if (data.author.url !== undefined && !isHttpsUrl(data.author.url)) {
        out.push(finding("manifest", "plugin.json", "author.url must be an https:// URL"));
      }
    } else {
      out.push(finding("manifest", "plugin.json", "author must be a string or object"));
    }
  }
  if (data.repository !== undefined) {
    if (typeof data.repository === "string") {
      if (!isHttpsUrl(data.repository)) {
        out.push(finding("manifest", "plugin.json", "repository URL must start with https://"));
      }
    } else if (isRecord(data.repository)) {
      if (!isHttpsUrl(data.repository.url)) {
        out.push(finding("manifest", "plugin.json", "repository.url must start with https://"));
      }
    } else {
      out.push(finding("manifest", "plugin.json", "repository must be a string or object"));
    }
  }
  if (data.logo !== undefined) {
    const isSvg = typeof data.logo === "string" && /\.svg$/i.test(data.logo);
    out.push(
      ...validateRelativeAsset(
        root,
        "manifest",
        "plugin.json",
        data.logo,
        /\.(png|svg|jpe?g|webp)$/i,
        "logo",
        isSvg ? MAX_SVG_BYTES : MAX_RASTER_BYTES,
      ).findings,
    );
  }
  if (data.suggestedPrompts !== undefined) {
    if (
      !Array.isArray(data.suggestedPrompts) ||
      data.suggestedPrompts.length > 3 ||
      data.suggestedPrompts.some((p) => typeof p !== "string" || p.trim().length === 0)
    ) {
      out.push(finding("manifest", "plugin.json", "suggestedPrompts must be an array of at most 3 non-empty strings"));
    }
  }

  return out;
}

function checkHooks(root: string): Finding[] {
  const out: Finding[] = [];
  if (existsSync(join(root, "hooks", "hooks.json"))) {
    out.push(finding("hooks", "hooks/hooks.json", "Native plugins must place hooks.json at the plugin root"));
  }

  const hooksPath = join(root, "hooks.json");
  if (!existsSync(hooksPath)) return out;

  let data: unknown;
  try {
    data = readJson(hooksPath);
  } catch (err) {
    return [
      ...out,
      finding("hooks", "hooks.json", `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`),
    ];
  }

  if (!isRecord(data)) {
    return [...out, finding("hooks", "hooks.json", "Must be a JSON object")];
  }

  for (const [hookName, spec] of Object.entries(data)) {
    if (!isRecord(spec)) {
      out.push(finding("hooks", "hooks.json", `${hookName} must be an object`));
      continue;
    }
    for (const [event, value] of Object.entries(spec)) {
      if (event === "enabled") {
        if (typeof value !== "boolean") {
          out.push(finding("hooks", "hooks.json", `${hookName}.enabled must be a boolean`));
        }
        continue;
      }
      if (HOOK_EVENTS_FLAT.has(event)) {
        out.push(...validateHookHandlers(root, "hooks", hookName, event, value));
      } else if (HOOK_EVENTS_GROUPED.has(event)) {
        if (!Array.isArray(value)) {
          out.push(finding("hooks", "hooks.json", `${hookName}.${event} must be an array of matcher groups`));
          continue;
        }
        for (let i = 0; i < value.length; i++) {
          const group = value[i];
          if (!isRecord(group)) {
            out.push(finding("hooks", "hooks.json", `${hookName}.${event}[${i}] must be an object`));
            continue;
          }
          if (group.matcher !== undefined && typeof group.matcher !== "string") {
            out.push(finding("hooks", "hooks.json", `${hookName}.${event}[${i}].matcher must be a string`));
          }
          out.push(...validateHookHandlers(root, "hooks", hookName, `${event}[${i}].hooks`, group.hooks));
        }
      } else {
        out.push(finding("hooks", "hooks.json", `${hookName} has unknown event: ${event}`));
      }
    }
  }

  return out;
}

function checkMcpConfig(root: string): Finding[] {
  const mcpPath = join(root, "mcp_config.json");
  if (!existsSync(mcpPath)) return [];

  let data: unknown;
  try {
    data = readJson(mcpPath);
  } catch (err) {
    return [finding("mcp", "mcp_config.json", `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`)];
  }

  if (!isRecord(data) || !isRecord(data.mcpServers)) {
    return [finding("mcp", "mcp_config.json", "Must contain an mcpServers object")];
  }

  const out: Finding[] = [];
  for (const [name, cfg] of Object.entries(data.mcpServers)) {
    if (!name.startsWith("fanca-")) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" must start with "fanca-"`));
    }
    if (!isRecord(cfg)) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" must be an object`));
      continue;
    }
    const hasCommand = typeof cfg.command === "string" && cfg.command.trim().length > 0;
    const rawUrl = cfg.url ?? cfg.serverUrl;
    const hasUrl = rawUrl !== undefined;
    if (!hasCommand && !hasUrl) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" must specify command or url`));
    }
    if (hasUrl && !isHttpOrHttpsUrl(rawUrl)) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" url must start with http:// or https://`));
    }
    if (cfg.args !== undefined && (!Array.isArray(cfg.args) || cfg.args.some((a) => typeof a !== "string"))) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" args must be an array of strings`));
    }
    if (cfg.env !== undefined && (!isRecord(cfg.env) || Object.values(cfg.env).some((v) => typeof v !== "string"))) {
      out.push(finding("mcp", "mcp_config.json", `Server "${name}" env must map strings to strings`));
    }
  }

  return out;
}

function checkRules(root: string): Finding[] {
  const rulesDir = join(root, "rules");
  if (!existsSync(rulesDir)) return [];

  const out: Finding[] = [];
  for (const entry of readdirSync(rulesDir)) {
    if (!entry.endsWith(".md")) continue;
    const size = statSync(join(rulesDir, entry)).size;
    if (size > MAX_RULE_BYTES) {
      out.push(finding("rules", `rules/${entry}`, `Exceeds ${MAX_RULE_BYTES} bytes (${size})`));
    }
  }
  return out;
}

function checkSkills(root: string): Finding[] {
  const skillsDir = join(root, "skills");
  if (!existsSync(skillsDir)) return [];

  const out: Finding[] = [];
  const seenNames = new Set<string>();
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!KEBAB_CASE.test(entry.name)) {
      out.push(finding("skills", `skills/${entry.name}`, "Folder name must be lowercase kebab-case"));
    }
    const rel = `skills/${entry.name}/SKILL.md`;
    const skillMd = join(skillsDir, entry.name, "SKILL.md");
    if (!existsSync(skillMd)) {
      out.push(finding("skills", `skills/${entry.name}`, "Missing SKILL.md"));
      continue;
    }
    const fm = parseFrontmatter(readFileSync(skillMd, "utf8"));
    if (!fm) {
      out.push(finding("skills", rel, "Missing YAML frontmatter"));
      continue;
    }
    if (!fm.ok) {
      out.push(finding("skills", rel, fm.error));
      continue;
    }
    const { name, description } = fm.data;
    if (typeof name !== "string" || !KEBAB_CASE.test(name)) {
      out.push(finding("skills", rel, "Frontmatter name must be lowercase kebab-case"));
    } else {
      if (name !== entry.name) {
        out.push(finding("skills", rel, `Frontmatter name "${name}" must match folder name "${entry.name}"`));
      }
      if (seenNames.has(name)) {
        out.push(finding("skills", rel, `Duplicate skill name: ${name}`));
      } else {
        seenNames.add(name);
      }
    }
    if (typeof description !== "string" || description.trim().length === 0) {
      out.push(finding("skills", rel, "Frontmatter description must be non-empty"));
    }
    const disableModelInvocation = fm.data["disable-model-invocation"];
    if (disableModelInvocation !== undefined && typeof disableModelInvocation !== "boolean") {
      out.push(finding("skills", rel, "Frontmatter disable-model-invocation must be a boolean"));
    }
    const skillScriptsDir = join(skillsDir, entry.name, "scripts");
    const rootScriptsDir = resolve(root, "scripts");
    if (existsSync(skillScriptsDir)) {
      for (const scriptEntry of readdirSync(skillScriptsDir, { withFileTypes: true })) {
        if (!scriptEntry.isFile() || !/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(scriptEntry.name)) continue;
        const scriptPath = join(skillScriptsDir, scriptEntry.name);
        const relScript = `skills/${entry.name}/scripts/${scriptEntry.name}`;
        const source = readFileSync(scriptPath, "utf8");
        for (const match of source.matchAll(IMPORT_SPECIFIER_RE)) {
          const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
          if (!spec || !spec.startsWith(".")) continue;
          const target = resolve(skillScriptsDir, spec);
          const relToRootScripts = relative(rootScriptsDir, target);
          if (
            relToRootScripts.length === 0 ||
            (!relToRootScripts.startsWith("..") && !relToRootScripts.startsWith("/"))
          ) {
            out.push(
              finding(
                "skills",
                relScript,
                `Skill helper script must be self-contained and must not import from root scripts/: ${spec}`,
              ),
            );
          }
        }
      }
    }
  }
  return out;
}

function checkAgents(root: string): Finding[] {
  const agentsDir = join(root, "agents");
  if (!existsSync(agentsDir)) return [];

  const out: Finding[] = [];
  for (const entry of readdirSync(agentsDir)) {
    if (!entry.endsWith(".md")) continue;
    const content = readFileSync(join(agentsDir, entry), "utf8");
    if (content.trim().length === 0) {
      out.push(finding("agents", `agents/${entry}`, "Agent definition must not be empty"));
    }
  }
  return out;
}

function checkThemes(root: string): Finding[] {
  const themesDir = join(root, "themes");
  if (!existsSync(themesDir)) return [];

  const files = readdirSync(themesDir)
    .filter((f) => f.endsWith(".json"))
    .toSorted();
  const out: Finding[] = [];
  if (files.length > MAX_THEMES) {
    out.push(finding("themes", "themes/", `Exceeds max ${MAX_THEMES} theme files (${files.length})`));
  }

  const seenIds = new Set<string>();
  for (const file of files) {
    const rel = `themes/${file}`;
    const full = join(themesDir, file);
    const size = statSync(full).size;
    if (size > MAX_THEME_BYTES) {
      out.push(finding("themes", rel, `Exceeds ${MAX_THEME_BYTES} bytes (${size})`));
    }

    let data: unknown;
    try {
      data = readJsonc(full);
    } catch (err) {
      out.push(finding("themes", rel, `Invalid JSONC: ${err instanceof Error ? err.message : String(err)}`));
      continue;
    }
    if (!isRecord(data)) {
      out.push(finding("themes", rel, "Must be a JSON object"));
      continue;
    }

    const id = typeof data.id === "string" ? data.id : file.replace(/\.json$/, "");
    if (seenIds.has(id)) {
      out.push(finding("themes", rel, `Duplicate theme id: ${id}`));
    }
    seenIds.add(id);

    const label = typeof data.label === "string" ? data.label : id;
    if (RESERVED_THEME_LABELS.has(label)) {
      out.push(finding("themes", rel, `Uses reserved built-in label: ${label}`));
    }

    if (data.mode !== undefined) {
      const mode = typeof data.mode === "string" ? data.mode.toLowerCase() : "";
      if (mode !== "dark" && mode !== "light") {
        out.push(finding("themes", rel, 'mode must be "dark" or "light"'));
      }
    }

    if (data.seeds !== undefined) {
      if (!isRecord(data.seeds)) {
        out.push(finding("themes", rel, "seeds must be an object"));
      } else {
        for (const [k, v] of Object.entries(data.seeds)) {
          if (CORE_THEME_SEEDS.has(k) && (typeof v !== "string" || !OPAQUE_HEX.test(v))) {
            out.push(finding("themes", rel, `seeds.${k} must be opaque #rgb or #rrggbb`));
          }
        }
      }
    }

    if (data.wallpapers !== undefined) {
      if (!isRecord(data.wallpapers)) {
        out.push(finding("themes", rel, "wallpapers must be an object"));
      } else {
        for (const surface of WALLPAPER_SURFACES) {
          const wp = data.wallpapers[surface];
          if (wp === undefined) continue;
          if (!isRecord(wp)) {
            out.push(finding("themes", rel, `wallpapers.${surface} must be an object`));
            continue;
          }
          const isSvg = typeof wp.src === "string" && /\.svg$/i.test(wp.src);
          const asset = validateRelativeAsset(
            root,
            "themes",
            rel,
            wp.src,
            /\.(svg|webp|png|jpe?g)$/i,
            `wallpapers.${surface}.src`,
            isSvg ? MAX_SVG_BYTES : MAX_RASTER_BYTES,
          );
          out.push(...asset.findings);
          if (isSvg && asset.resolvedPath) {
            const svg = readFileSync(asset.resolvedPath, "utf8");
            if (!svg.includes("<svg") || !svg.includes('xmlns="http://www.w3.org/2000/svg"')) {
              out.push(
                finding("themes", rel, `wallpapers.${surface}.src SVG must declare xmlns="http://www.w3.org/2000/svg"`),
              );
            }
            if (/<!DOCTYPE/i.test(svg)) {
              out.push(finding("themes", rel, `wallpapers.${surface}.src SVG must not contain a DOCTYPE declaration`));
            }
          }
          if (wp.rendering !== undefined && wp.rendering !== "auto" && wp.rendering !== "pixelated") {
            out.push(finding("themes", rel, `wallpapers.${surface}.rendering must be "auto" or "pixelated"`));
          }
          if (wp.opacity !== undefined && (typeof wp.opacity !== "number" || wp.opacity <= 0 || wp.opacity > 1)) {
            out.push(finding("themes", rel, `wallpapers.${surface}.opacity must be in (0, 1]`));
          }
        }
      }
    }
  }
  return out;
}

const CHECKS: Check[] = [
  { name: "manifest", run: checkManifest },
  { name: "hooks", run: checkHooks },
  { name: "mcp", run: checkMcpConfig },
  { name: "rules", run: checkRules },
  { name: "skills", run: checkSkills },
  { name: "agents", run: checkAgents },
  { name: "themes", run: checkThemes },
];

export function validatePlugin(root: string): ValidationResult {
  const findings: Finding[] = [];
  for (const check of CHECKS) {
    findings.push(...check.run(root));
  }
  return {
    ok: findings.length === 0,
    checksRun: CHECKS.length,
    findings,
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const result = validatePlugin(root);
  if (!result.ok) {
    console.error("Plugin validation failed:");
    for (const f of result.findings) {
      console.error(`  - [${f.check}] ${f.file}: ${f.message}`);
    }
    process.exit(1);
  }
  console.log(`Validated ${result.checksRun} checks cleanly.`);
}
