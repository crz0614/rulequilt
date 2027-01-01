export interface VirtualRepo {
  name: string;
  description?: string;
  files: Record<string, string>;
}
export type Agent = "claude" | "cursor" | "codex" | "copilot";
export function instructionKind(path: string): Agent | "skill" | undefined {
  if (/(^|\/)SKILL\.md$/.test(path)) return "skill";
  if (/(^|\/)CLAUDE\.md$|^\.claude\/rules\/.*\.md$/.test(path)) return "claude";
  if (/(^|\/)AGENTS\.md$/.test(path)) return "codex";
  if (path === ".cursorrules" || /^\.cursor\/rules\/.*\.mdc$/.test(path))
    return "cursor";
  if (
    path === ".github/copilot-instructions.md" ||
    /^\.github\/instructions\/.*\.instructions\.md$/.test(path)
  )
    return "copilot";
}

export function estimateTokens(text: string) {
  let total = 0;
  for (const [part] of text.matchAll(/[a-zA-Z]+|\d{1,3}|[^\s]/gu))
    total += Math.ceil(part.length / 7);
  return total;
}
const cache = new Map<string, RegExp>();
export function matchGlob(pattern: string, filePath: string): boolean {
  const p = pattern.replace(/^\.\//, "").replace(/\/$/, "");
  const file = filePath.replace(/^\.\//, "");
  if (!p) return false;
  if (!/[*?{]/.test(p)) return file === p || file.startsWith(p + "/");
  let re = cache.get(pattern);
  if (!re) {
    const compile = (value: string): string =>
      value.replace(/\*\*\/|\*\*|\*|\?|\{[^{}]*\}|./g, (token) => {
        if (token === "**/") return "(?:.*/)?";
        if (token === "**") return ".*";
        if (token === "*") return "[^/]*";
        if (token === "?") return "[^/]";
        const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (token.startsWith("{") && token.endsWith("}"))
          return (
            "(?:" + token.slice(1, -1).split(",").map(compile).join("|") + ")"
          );
        return escape(token);
      });
    re = new RegExp(
      "^" + compile(p) + (pattern.endsWith("/") ? "(?:/.*)?" : "") + "$",
    );
    if (cache.size >= 512) cache.clear();
    cache.set(pattern, re);
  }
  return re.test(file);
}

function splitList(raw: string) {
  let quote = "",
    depth = 0,
    start = 0;
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "," && !depth) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, raw.slice(start)].map(unquote).filter(Boolean);
}
const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, "$2");
export function parseFrontmatter(text: string) {
  const lines = text.split(/\r?\n/);
  const frontmatter: Record<string, string | string[] | boolean> =
    Object.create(null);
  const end =
    lines[0].trim() === "---"
      ? lines.findIndex((l, i) => i > 0 && l.trim() === "---")
      : -1;
  let key = "";
  for (const line of lines.slice(1, Math.max(1, end))) {
    const l = line
      .trim()
      .replace(/("[^"]*"|'[^']*')|\s+#.*$/g, (_, quoted) => quoted ?? "");
    const list = frontmatter[key];
    if (l.startsWith("- ") && Array.isArray(list))
      list.push(unquote(l.slice(2)));
    const pair = l.match(/^([\w-]+):\s*(.*)$/);
    if (!pair) continue;
    const [, k, v] = pair;
    key = k;
    frontmatter[k] = !v
      ? []
      : v.startsWith("[") && v.endsWith("]")
        ? splitList(v.slice(1, -1))
        : /^(true|false)$/i.test(v)
          ? v.toLowerCase() === "true"
          : unquote(v);
  }
  return {
    frontmatter,
    body: lines.slice(end + 1).join("\n"),
    offset: end + 1,
  };
}

export function pathsIn(line: string) {
  const paths: string[] = [];
  for (const [raw] of line
    .replace(/(?:\w+:\/\/|--\S+=|www\.)\S+/g, "")
    .replace(/\S*<[^> ]+>\S*/g, "")
    .matchAll(/[`]?[@\w./<>*?{}-]+[`]?/g)) {
    const p = raw.replaceAll("`", "").replace(/\.$/, "");
    if (
      !p.includes("/") &&
      !(raw.startsWith("`") && /^[\w.-]+\.[a-z]\w*$/i.test(p))
    )
      continue;
    if (
      /^[\/@-]|[<>*?{}]|(?:^|\/)(?:path\/to|foo\/bar|example|your-[^/]*)(?:\/|$)/i.test(
        p,
      )
    )
      continue;
    if (
      /^(and|or|read|input|client|frontend)\/(or|write|output|server|backend)$/i.test(
        p,
      )
    )
      continue;
    if (p !== "./" && p !== "../") paths.push(p);
  }
  return paths;
}
export function commandsIn(line: string) {
  return Array.from(
    line.matchAll(
      /\b(npm\s+run|pnpm(?:\s+run)?|yarn(?:\s+run)?|bun\s+run|make)\s+([a-zA-Z0-9_][\w:.-]*)/g,
    ),
    ([full, tool, name]) => ({
      full: full.replace(/\.$/, ""),
      tool,
      name: name.replace(/[.:]+$/, ""),
    }),
  );
}
export interface InstructionSection {
  heading: string;
  level: number;
  ancestors: string[];
  startLine: number;
  endLine: number;
  content: string;
  estimatedTokens: number;
  mentionedPaths: string[];
  mentionedCommands: string[];
  inferredScope?: string;
}
export function parseInstructionFile(path: string, text: string) {
  const { frontmatter, body, offset } = parseFrontmatter(text);
  const patterns = ["paths", "globs", "applyTo"].flatMap((k) => {
    const v = frontmatter[k];
    return Array.isArray(v) ? v : typeof v === "string" ? splitList(v) : [];
  });
  const lines = body.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const sections: InstructionSection[] = [];
  const imports: string[] = [];
  const auditLines: string[] = [];
  let start = 0,
    level = 0,
    heading = "",
    fence = "",
    ignore = false;
  const stack: { heading: string; level: number }[] = [];
  function finish(end: number) {
    const content = lines.slice(start, end).join("\n");
    if (!content.trim()) return;
    const visible = auditLines.slice(start, end);
    sections.push({
      heading,
      level,
      ancestors: stack.slice(0, -1).map((s) => s.heading),
      content,
      startLine: start + offset + 1,
      endLine: end + offset,
      estimatedTokens: estimateTokens(content),
      mentionedPaths: visible.flatMap(pathsIn),
      mentionedCommands: visible.flatMap(commandsIn).map((c) => c.full),
    });
  }
  lines.forEach((line, i) => {
    const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) {
        fence = marker;
        ignore = /\b(examples?|output)\b/i.test(
          line + " " + (lines[i - 1] ?? ""),
        );
      } else if (marker.startsWith(fence)) {
        fence = "";
        ignore = false;
      }
      auditLines.push("");
      return;
    }
    const h = !fence && line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (h) {
      finish(i);
      start = i;
      level = h[1].length;
      heading = h[2].trim();
      while (stack.length && stack.at(-1)!.level >= level) stack.pop();
      stack.push({ heading, level });
    }
    const imp = !fence && line.match(/^\s*@([^\s]+\.md)\s*$/);
    if (imp && (instructionKind(path) ?? "claude") === "claude")
      imports.push(imp[1]);
    auditLines.push(ignore ? "" : line);
  });
  finish(lines.length);
  return {
    path,
    agent: instructionKind(path) ?? "claude",
    frontmatter,
    patterns,
    sections,
    imports,
    importedBy: [] as string[],
    estimatedTokens: estimateTokens(text),
    auditLines,
    offset,
  };
}
export type InstructionFile = ReturnType<typeof parseInstructionFile>;
