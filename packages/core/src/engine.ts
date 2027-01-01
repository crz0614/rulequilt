import {
  instructionKind,
  matchGlob,
  parseInstructionFile,
  type Agent,
  type InstructionFile,
  type InstructionSection,
  type VirtualRepo,
} from "./parse.js";

export function relativeTo(path: string, ref: string) {
  const parts = path.split("/").slice(0, -1);
  for (const piece of ref.split("/")) {
    if (piece === "..") {
      if (!parts.length) return "";
      parts.pop();
    } else if (piece && piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}

export function directories(paths: string[]) {
  const dirs = new Set<string>();
  for (let path of paths) {
    while (path.includes("/")) {
      path = path.slice(0, path.lastIndexOf("/"));
      if (dirs.has(path)) break;
      dirs.add(path);
    }
  }
  return dirs;
}

function infer(s: InstructionSection, dirs: Set<string>, paths: string[]) {
  const explicit = s.content.match(
    /(?:^|[\s`(])((?:[\w.-]+\/)*\*{1,2}[\w*./{},?-]*)/g,
  );
  const globs = new Set(
    explicit
      ?.map((x) => x.trim().replace(/^[`(]|[.,]$/g, ""))
      .filter(
        (x) =>
          x.includes("*") && x.length > 2 && paths.some((p) => matchGlob(x, p)),
      ),
  );
  if (globs.size > 1) return;
  if (globs.size === 1) return [...globs][0];
  const candidates = new Set<string>();
  for (const mention of s.mentionedPaths) {
    const p = mention.replace(/^\.\//, "").replace(/\/$/, "");
    if (!p.includes("/") && !dirs.has(p)) continue;
    const [base, project] = p.split("/");
    const dir = /^(apps|packages|services|libs)$/.test(base)
      ? base + "/" + project
      : dirs.has(p)
        ? p
        : p.slice(0, p.lastIndexOf("/"));
    if (dirs.has(dir)) candidates.add(dir);
  }
  if (candidates.size === 1) return [...candidates][0] + "/**";
  if (candidates.size) return;
  const aliases: [RegExp, string[]][] = [
    [
      /\b(frontend|web|client)\b/i,
      ["apps/web", "apps/frontend", "frontend", "web", "client"],
    ],
    [
      /\b(backend|api|server)\b/i,
      ["apps/api", "apps/backend", "backend", "api", "server"],
    ],
    [/\b(database|db|schema)\b/i, ["packages/db", "db", "database"]],
    [/\bui\b/i, ["packages/ui", "ui"]],
  ];
  for (const [re, names] of aliases) {
    const dir = names.find((n) => dirs.has(n));
    if (dir && re.test(s.heading)) return dir + "/**";
  }
  if (/\btests?(ing)?\b/i.test(s.heading)) {
    return ["**/*.test.ts", "**/*.spec.ts", "tests/**"].find((g) =>
      paths.some((p) => matchGlob(g, p)),
    );
  }
}
export function discoverInstructions(repo: VirtualRepo) {
  const paths = Object.keys(repo.files);
  const dirs = directories(paths);
  const files = paths
    .filter(instructionKind)
    .sort()
    .map((p) => parseInstructionFile(p, repo.files[p]));
  // Record each directly loadable origin once, even for cyclic imports.
  const known = new Map(files.map((f) => [f.path, f]));
  for (const origin of [...files]) {
    if (!origin.imports.length) continue;
    const queue = [origin];
    const visited = new Set([origin.path]);
    for (const parent of queue)
      for (const ref of parent.imports) {
        const path = relativeTo(parent.path, ref);
        if (visited.has(path) || !Object.hasOwn(repo.files, path)) continue;
        visited.add(path);
        let file = known.get(path);
        if (!file) {
          file = parseInstructionFile(path, repo.files[path]);
          files.push(file);
          known.set(path, file);
        }
        if (file.agent === "skill") continue;
        file.importedBy.push(origin.path);
        queue.push(file);
      }
  }
  for (const file of files) {
    const parents: InstructionSection[] = [];
    for (const section of file.sections) {
      while (parents.length && parents.at(-1)!.level >= section.level)
        parents.pop();
      section.inferredScope =
        infer(section, dirs, paths) ?? parents.at(-1)?.inferredScope;
      parents.push(section);
    }
  }
  return files;
}

export type LoadReason =
  | "root-always"
  | "ancestor-dir"
  | "glob-match"
  | "always-apply"
  | "import";
type SkipReason =
  | "glob-mismatch"
  | "other-agent"
  | "on-demand-skill"
  | "other-subtree"
  | "manual";
function scope(file: InstructionFile) {
  const { path, agent, patterns, frontmatter } = file;
  if (agent === "skill") return "skill";
  if (file.importedBy.length && !instructionKind(path)) return "manual";
  if (frontmatter.alwaysApply === true) return "always-apply";
  if (patterns.length) return "glob-match";
  if (path.startsWith(".cursor/rules/")) return "manual";
  if (
    path.includes("/") &&
    !path.startsWith(".claude/") &&
    !path.startsWith(".github/")
  )
    return "ancestor-dir";
  return "root-always";
}
export function applies(file: InstructionFile, target: string) {
  switch (scope(file)) {
    case "skill":
    case "manual":
      return false;
    case "ancestor-dir":
      return target.startsWith(
        file.path.slice(0, file.path.lastIndexOf("/") + 1),
      );
    case "glob-match":
      return file.patterns.some((g) => matchGlob(g, target));
    default:
      return true;
  }
}
function always(file: InstructionFile) {
  return ["root-always", "always-apply"].includes(scope(file));
}

export function loadingScopes(files: InstructionFile[]) {
  const known = new Map(files.map((f) => [f.path, f]));
  const origins = new Map(
    files.map((f) => [f, [f, ...f.importedBy.map((path) => known.get(path)!)]]),
  );
  return {
    fixed: (f: InstructionFile) => origins.get(f)!.some(always),
    matches: (f: InstructionFile, p: string) =>
      origins.get(f)!.some((origin) => applies(origin, p)),
  };
}

export interface SimulationOptions {
  agent: Agent;
  targetFile: string;
}
export function simulator(
  repo: VirtualRepo,
  files = discoverInstructions(repo),
) {
  const known = new Map(files.map((f) => [f.path, f]));
  const priority = (f: InstructionFile) =>
    always(f)
      ? 0
      : scope(f) === "ancestor-dir"
        ? f.path.split("/").length
        : Infinity;
  const ordered = [...files].sort(
    (a, b) =>
      priority(a) - priority(b) ||
      Number(a.path.includes("/")) - Number(b.path.includes("/")),
  );
  return ({ agent, targetFile }: SimulationOptions) => {
    targetFile = targetFile.replace(/^\.\//, "");
    const seen = new Set<string>();
    const loaded: {
      path: string;
      reason: LoadReason;
      matchedGlob?: string;
      tokens: number;
      sections: (InstructionSection & {
        relevance: "general" | "relevant" | "irrelevant-scope";
      })[];
    }[] = [];
    const skipped: { path: string; reason: SkipReason }[] = [];
    let alwaysLoadedTokens = 0,
      conditionalTokens = 0,
      irrelevantTokens = 0;
    function load(file: InstructionFile, reason: LoadReason, fixed: boolean) {
      const { path, estimatedTokens: tokens } = file;
      if (seen.has(path) || file.agent === "skill") return;
      seen.add(path);
      if (fixed) alwaysLoadedTokens += tokens;
      else conditionalTokens += tokens;
      loaded.push({
        path,
        reason,
        tokens,
        matchedGlob:
          reason === "glob-match"
            ? file.patterns.find((g) => matchGlob(g, targetFile))
            : undefined,
        sections: file.sections.map((s) => {
          const relevance = !s.inferredScope
            ? "general"
            : matchGlob(s.inferredScope, targetFile)
              ? "relevant"
              : "irrelevant-scope";
          if (relevance === "irrelevant-scope")
            irrelevantTokens += s.estimatedTokens;
          return { ...s, relevance };
        }),
      });
      if (agent === "claude")
        for (const ref of file.imports) {
          const resolved = relativeTo(path, ref);
          const imported = known.get(resolved);
          if (imported) load(imported, "import", fixed);
        }
    }
    for (const f of ordered) {
      const reason = scope(f);
      if (
        f.agent === agent &&
        reason !== "manual" &&
        reason !== "skill" &&
        applies(f, targetFile)
      )
        load(f, reason, always(f));
    }
    for (const f of files)
      if (!seen.has(f.path)) {
        const kind = scope(f);
        skipped.push({
          path: f.path,
          reason:
            kind === "skill"
              ? "on-demand-skill"
              : f.agent !== agent
                ? "other-agent"
                : kind === "manual"
                  ? "manual"
                  : kind === "ancestor-dir"
                    ? "other-subtree"
                    : "glob-mismatch",
        });
      }
    return {
      agent,
      targetFile,
      loaded,
      skipped,
      alwaysLoadedTokens,
      conditionalTokens,
      irrelevantTokens,
      totalTokens: alwaysLoadedTokens + conditionalTokens,
    };
  };
}
export function simulateInstructions(
  repo: VirtualRepo,
  options: SimulationOptions,
) {
  return simulator(repo)(options);
}
export type SimulationResult = ReturnType<typeof simulateInstructions>;

export function analyzeCost(
  repo: VirtualRepo,
  files = discoverInstructions(repo),
) {
  const paths = Object.keys(repo.files);
  const scopes = loadingScopes(files);
  let alwaysLoadedTokens = 0,
    conditionalTokens = 0;
  const perFile = files.map((f) => {
    const fixed = scopes.fixed(f);
    if (fixed) alwaysLoadedTokens += f.estimatedTokens;
    else conditionalTokens += f.estimatedTokens;
    return { path: f.path, alwaysLoaded: fixed, tokens: f.estimatedTokens };
  });
  const expensiveSections = files
    .flatMap((f) =>
      f.sections.map((s) => {
        const outsideFileCount = s.inferredScope
          ? paths.filter(
              (p) => scopes.matches(f, p) && !matchGlob(s.inferredScope!, p),
            ).length
          : 0;
        return {
          path: f.path,
          heading: s.heading,
          startLine: s.startLine,
          inferredScope: s.inferredScope,
          tokens: s.estimatedTokens,
          outsideFileCount,
          wastedTokenExposure: outsideFileCount * s.estimatedTokens,
        };
      }),
    )
    .sort((a, b) => b.wastedTokenExposure - a.wastedTokenExposure);
  return {
    alwaysLoadedTokens,
    conditionalTokens,
    totalTokens: alwaysLoadedTokens + conditionalTokens,
    perFile,
    expensiveSections,
  };
}
export type CostSummary = ReturnType<typeof analyzeCost>;
