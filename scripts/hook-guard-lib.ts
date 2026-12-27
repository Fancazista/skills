export type HookInput = {
  toolCall?: {
    name?: string;
    args?: {
      CommandLine?: string;
    };
  };
};

export type HookDecision = { decision: "allow" } | { decision: "deny"; reason: string };

export const ALLOW: HookDecision = { decision: "allow" };
export const MAX_WRAPPER_DEPTH = 16;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toPosixPath(p: string): string {
  return p.replaceAll("\\", "/");
}

export function resolvePluginRoot(envRoot: string | undefined, fallbackRoot: string): string {
  return envRoot?.trim() || fallbackRoot;
}

export function binPattern(nameRe: string): string {
  return `(?:"(?:[^"]*[\\\\/])?${nameRe}"|'(?:[^']*[\\\\/])?${nameRe}'|(?:[^\\s"']*[\\\\/])?${nameRe})`;
}

export function buildAllowEnvRegexes(envVar: string): { psRe: RegExp; posixRe: RegExp } {
  return {
    psRe: new RegExp(`^\\$env:${envVar}\\s*=\\s*['"]?1['"]?(?:$|\\s)`, "i"),
    posixRe: new RegExp(`^(?:env\\s+)?${envVar}=1(?:$|\\s)`, "i"),
  };
}

const WRAPPER_PREFIX_RES = [
  new RegExp(`^${binPattern("cmd(?:\\.exe)?")}\\s+(?:\\/[a-z]+\\s+)*\\/[ck]\\s+`, "i"),
  new RegExp(
    `^${binPattern("(?:powershell|pwsh)(?:\\.exe)?")}\\s+(?:-\\w+(?:\\s+[^-\\s]\\S*)?\\s+)*?-(?:c|command)\\s+`,
    "i",
  ),
  new RegExp(`^${binPattern("(?:ba|z)?sh(?:\\.exe)?")}\\s+(?:-[a-z]+\\s+)*-[a-z]*c\\s+`, "i"),
  /^(?:&\s*|\$\(\s*)/,
];

const PS_ASSIGN_PREFIX_RE = /^\$(?!env:)[A-Za-z_]\w*\s*=\s*/i;
const PS_PARENS_KEYWORD_RE = /^(?:if|elseif|foreach|while|switch)\s*\(/i;
const PS_BARE_KEYWORD_RE = /^(?:else|try|catch|finally|do|ForEach-Object)(?=\s|\{|$)/i;

export function parseHookInput(raw: string): HookInput | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const { toolCall } = parsed;
    if (toolCall !== undefined) {
      if (!isRecord(toolCall)) return null;
      const { args } = toolCall;
      if (args !== undefined) {
        if (!isRecord(args)) return null;
        if (args.CommandLine !== undefined && typeof args.CommandLine !== "string") return null;
      }
    }
    return parsed as HookInput;
  } catch {
    return null;
  }
}

export function unquoteOuter(text: string): string | null {
  const q = text[0];
  if ((q !== '"' && q !== "'") || text.length < 2 || text[text.length - 1] !== q) return null;
  if (q === "'") {
    const inner = text.slice(1, -1);
    return inner.includes("'") ? null : inner.trim();
  }

  let out = "";
  for (let i = 1; i < text.length - 1; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if ((ch === "\\" || ch === "`") && i + 1 < text.length - 1 && (next === '"' || next === ch)) {
      out += next;
      i++;
      continue;
    }
    if (ch === '"') return null;
    out += ch;
  }
  return out.trim();
}

function stripLeadingParenKeyword(text: string): string {
  const match = PS_PARENS_KEYWORD_RE.exec(text);
  if (!match) return text;
  let depth = 1;
  let quote: '"' | "'" | null = null;
  for (let i = match[0].length; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote !== null) {
      if (quote === '"' && (ch === "\\" || ch === "`") && i + 1 < text.length && (next === '"' || next === ch)) {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) return text.slice(i + 1).trim();
    }
  }
  return text;
}

export function stripLeadingGrouping(raw: string): string {
  let text = raw.trim();
  while (true) {
    const prev = text;
    text = text
      .replace(/^[({]+/, "")
      .replace(/[)}]+$/, "")
      .trim();
    text = text.replace(PS_ASSIGN_PREFIX_RE, "").trim();
    text = stripLeadingParenKeyword(text);
    text = text.replace(PS_BARE_KEYWORD_RE, "").trim();
    if (text === prev) return text;
  }
}

export function splitShellSegments(commandLine: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < commandLine.length; i++) {
    const ch = commandLine[i];
    const next = commandLine[i + 1];
    if (quote !== null) {
      current += ch;
      if (quote === '"' && (ch === "\\" || ch === "`") && i + 1 < commandLine.length && (next === '"' || next === ch)) {
        current += next;
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "\r" && next === "\n") {
      segments.push(current);
      current = "";
      i++;
    } else if ((ch === "&" && next === "&") || (ch === "|" && next === "|") || (ch === "$" && next === "(")) {
      segments.push(current);
      current = "";
      i++;
    } else if (ch === "\n" || ch === ";" || ch === "|" || ch === "&" || ch === "{" || ch === "}") {
      segments.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  segments.push(current);
  return segments;
}

function stripOneWrapper(text: string): string | null {
  for (const re of WRAPPER_PREFIX_RES) {
    if (re.test(text)) {
      return text.replace(re, "").trim();
    }
  }
  return null;
}

export function expandSegments(commandLine: string, isAllowEnvPrefix: (text: string) => boolean, depth = 0): string[] {
  const result: string[] = [];
  for (const raw of splitShellSegments(commandLine)) {
    const trimmed = stripLeadingGrouping(raw);
    if (trimmed.length === 0) continue;
    if (isAllowEnvPrefix(trimmed)) {
      result.push(trimmed);
      continue;
    }
    const stripped = depth < MAX_WRAPPER_DEPTH ? stripOneWrapper(trimmed) : null;
    if (stripped !== null) {
      result.push(...expandSegments(unquoteOuter(stripped) ?? stripped, isAllowEnvPrefix, depth + 1));
    } else {
      result.push(trimmed);
    }
  }
  return result;
}
