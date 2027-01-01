import {
  loadingScopes,
  directories,
  discoverInstructions,
  relativeTo,
} from "./engine.js";
import {
  commandsIn,
  matchGlob,
  pathsIn,
  type InstructionFile,
  type VirtualRepo,
} from "./parse.js";

interface Location {
  file: string;
  line: number;
}
export interface Diagnostic extends Location {
  type:
    | "dead-path"
    | "ghost-command"
    | "unmatched-glob"
    | "contradiction"
    | "duplicate-rule";
  severity: "error" | "warning";
  message: string;
  suggestion?: string;
  related?: Location;
  affectedFile?: string;
}

function levenshtein(a: string, b: string) {
  const row = Array<number>(a.length + 1);
  for (let i = 0; i < row.length; i++) row[i] = i;
  for (let j = 0; j < b.length; j++) {
    let diagonal = row[0];
    row[0] = j + 1;
    for (let i = 1; i < row.length; i++) {
      const prev = row[i];
      row[i] = Math.min(
        prev + 1,
        row[i - 1] + 1,
        diagonal + Number(a[i - 1] !== b[j]),
      );
      diagonal = prev;
    }
  }
  return row[a.length];
}

function stem(p: string) {
  const base = p.split("/").pop() ?? p;
  return base.toLowerCase().replace(/\.(test|spec)\.[^.]+$/, "").replace(/\.[^.]+$/, "");
}

function nearest(value: string, options: Iterable<string>) {
  const isPath = value.includes("/");
  const vStem = stem(value);
  let best = Infinity,
    result: string | undefined;
  for (const option of options) {
    const oStem = stem(option);
    const fullDist = levenshtein(value.toLowerCase(), option.toLowerCase());
    let score = fullDist;
    if (isPath) {
      const vDir = value.includes("/") ? value.slice(0, value.lastIndexOf("/")).toLowerCase() : "";
      const oDir = option.includes("/") ? option.slice(0, option.lastIndexOf("/")).toLowerCase() : "";
      const sameDir = Boolean(vDir && vDir === oDir);
      const stemDist = levenshtein(vStem, oStem);
      const stemRatio = stemDist / Math.max(vStem.length, oStem.length, 1);
      if (vStem && oStem && (vStem === oStem || oStem.includes(vStem) || vStem.includes(oStem))) {
        score = stemDist + fullDist * 0.15;
      } else if (sameDir) {
        score = stemDist + 1;
      } else if (stemRatio > 0.6 && fullDist > Math.max(value.length, option.length) * 0.55) {
        continue;
      }
    } else if (fullDist > Math.max(value.length, option.length) * 0.65) {
      continue;
    }
    if (score < best) {
      best = score;
      result = option;
    }
  }
  return result;
}

const builtins = new Set(
  "for and or to in is only instead with as by on at from install i add remove uninstall update up test exec dlx init version publish run start ci create config info list ls link unlink audit cache why workspace workspaces pack help global set rebuild prune login logout fetch outdated".split(
    " ",
  ),
);
function inventory(repo: VirtualRepo) {
  const scripts = new Set<string>(),
    targets = new Set<string>();
  for (const [path, content] of Object.entries(repo.files)) {
    if (/(^|\/)package\.json$/.test(path)) {
      try {
        for (const key of Object.keys(JSON.parse(content)?.scripts ?? {}))
          scripts.add(key);
      } catch {
        /* A malformed workspace should not prevent scanning its siblings. */
      }
    }
    if (/(^|\/)Makefile$/.test(path)) {
      for (const [, names] of content.matchAll(/^([ \w./-]+):(?!=)/gm)) {
        for (const name of names.trim().split(/\s+/))
          if (name && !name.startsWith(".")) targets.add(name);
      }
    }
  }
  return { scripts, targets };
}

const groups = [
  ["package manager", /\b(pnpm|npm|yarn|bun)\b/i],
  ["test runner", /\b(vitest|jest|pytest|mocha)\b/i],
  ["formatting", /\b(biome|eslint|prettier)\b/i],
  ["default exports", /\b(default exports?)\b/i],
  ["semicolons", /\b(semicolons?)\b/i],
  ["indentation", /\b(tabs|spaces)\b/i],
  ["direct commits", /\b(commit directly)\b/i],
] as const;
function directives(line: string) {
  const result = new Map<string, string>();
  for (const [topic, re] of groups) {
    const match = re.exec(line);
    if (!match) continue;
    const prefix = line.slice(0, match.index).split(/[.;,]/).at(-1)!;
    const negative = /\b(avoid|never|no|without|not|don't|forbid|skip)\b/i.test(
      prefix,
    );
    if (["default exports", "semicolons", "direct commits"].includes(topic)) {
      result.set(topic, negative ? "forbid" : "require");
    } else if (!negative) result.set(topic, match[1].toLowerCase());
  }
  return result;
}
export function diagnose(
  repo: VirtualRepo,
  files = discoverInstructions(repo),
) {
  const diagnostics: Diagnostic[] = [];
  const paths = Object.keys(repo.files).sort();
  const dirs = directories(paths);
  const exists = (p: string) => dirs.has(p) || Object.hasOwn(repo.files, p);
  const { scripts, targets } = inventory(repo);
  const blocks = new Map<string, Location>();
  const rules = new Map<
    string,
    { loc: Location; value: string; source: InstructionFile }[]
  >();
  const scopes = loadingScopes(files);
  const instructions = new Set(files.map((f) => f.path));
  const witnesses = [
    ...paths.filter((p) => !instructions.has(p)),
    ...files.map((f) => f.path),
  ];
  for (const source of files) {
    const file = source.path;
    for (const pattern of source.patterns) {
      if (!paths.some((p) => matchGlob(pattern, p))) {
        const line =
          repo.files[file].split("\n").findIndex((l) => l.includes(pattern)) +
          1;
        diagnostics.push({
          type: "unmatched-glob",
          severity: "warning",
          file,
          line: line || 1,
          message: `No files match ${pattern}`,
        });
      }
    }
    let paragraph = "",
      first = 0;
    function flush() {
      const key = paragraph
        .trim()
        .toLowerCase()
        .replace(/[`*_]/g, "")
        .replace(/\s+/g, " ");
      paragraph = "";
      if (key.length < 40) return;
      const related = blocks.get(key);
      if (related)
        diagnostics.push({
          type: "duplicate-rule",
          severity: "warning",
          file,
          line: first,
          related,
          message: key,
        });
      else blocks.set(key, { file, line: first });
    }
    source.auditLines.forEach((line, index) => {
      const loc = { file, line: index + source.offset + 1 };
      if (!line.trim() || /^#+\s/.test(line)) {
        flush();
        if (!line.trim()) return;
      } else {
        const bullet = /^\s*(?:[-+*]|\d+\.)\s+/;
        if (bullet.test(line)) flush();
        if (!paragraph) first = loc.line;
        paragraph += " " + line.replace(bullet, "");
      }
      const refs = pathsIn(line);
      const imp = line.match(/^\s*@(\S+\.md)\s*$/);
      if (imp && source.agent === "claude") refs.push(imp[1]);
      for (const raw of new Set(refs)) {
        const p = raw.replace(/^\.\//, "").replace(/\/$/, "");
        if (exists(p) || exists(relativeTo(file, p))) continue;
        diagnostics.push({
          ...loc,
          type: "dead-path",
          severity: "error",
          message: `Missing path ${raw}`,
          suggestion: nearest(p, raw.endsWith("/") ? dirs : paths),
        });
      }
      for (const { tool, name, full } of commandsIn(line)) {
        const make = tool === "make";
        if (!make && builtins.has(name)) continue;
        if (
          make &&
          /^(sure|a|an|it|the|changes|this|your|use|them)$/.test(name)
        )
          continue;
        const choices = make ? targets : scripts;
        if (!choices.has(name))
          diagnostics.push({
            ...loc,
            type: "ghost-command",
            severity: "error",
            message: `Unknown command ${full}`,
            suggestion: nearest(name, choices),
          });
      }
      for (const [topic, value] of directives(line)) {
        const prior = rules.get(topic) ?? [];
        if (prior.some((r) => r.source === source && r.value === value))
          continue;
        for (const other of prior) {
          if (other.source === source || other.value === value) continue;
          if (topic === "formatting" && ![value, other.value].includes("biome"))
            continue;
          const affectedFile = witnesses.find(
            (p) => scopes.matches(source, p) && scopes.matches(other.source, p),
          );
          if (affectedFile)
            diagnostics.push({
              ...loc,
              type: "contradiction",
              severity: "error",
              related: other.loc,
              affectedFile,
              message: `Conflicting ${topic} (${other.value} vs ${value})`,
            });
        }
        prior.push({ loc, value, source });
        rules.set(topic, prior);
      }
    });
    flush();
  }
  return diagnostics;
}
