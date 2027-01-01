import { discoverInstructions, simulator, applies } from "./engine.js";
import { type VirtualRepo } from "./parse.js";

export interface PlanOptions {
  target: "claude" | "cursor";
  selectedIds?: string[];
}
function lines(text: string) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}
function patchLine(prefix: string, line: string) {
  return (
    prefix +
    line +
    (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n")
  );
}
function diff(
  path: string,
  original: string | undefined,
  content: string,
  removed: Set<number>,
) {
  const old = lines(original ?? ""),
    next = lines(content);
  const creation = original === undefined;
  const header =
    `diff --git a/${path} b/${path}\n` +
    (creation ? "new file mode 100644\n--- /dev/null\n" : `--- a/${path}\n`) +
    `+++ b/${path}\n@@ -${old.length ? 1 : 0},${old.length} +${next.length ? 1 : 0},${next.length} @@\n`;
  return (
    header +
    (creation
      ? next.map((l) => patchLine("+", l))
      : old.map((l, i) => patchLine(removed.has(i + 1) ? "-" : " ", l))
    ).join("")
  );
}
export function applySplitPlan(
  repo: VirtualRepo,
  plan: { changes: Record<string, string> },
): VirtualRepo {
  return { ...repo, files: { ...repo.files, ...plan.changes } };
}
export function createSplitPlan(
  repo: VirtualRepo,
  { target, selectedIds }: PlanOptions,
) {
  const files = discoverInstructions(repo);
  const candidates =
    target === "claude"
      ? ["CLAUDE.md", "AGENTS.md", ".cursorrules"]
      : [".cursorrules", "CLAUDE.md", "AGENTS.md"];
  const root = candidates
    .map((p) => files.find((f) => f.path === p))
    .find(Boolean);
  const changes: Record<string, string> = {};
  const reserved = new Set(Object.keys(repo.files));
  const removed = new Set<number>();
  let coveredThrough = 0;
  const proposals = (root?.sections ?? []).flatMap((s, i, sections) => {
    const pattern = s.inferredScope;
    if (!root || !pattern || !s.level || s.startLine <= coveredThrough)
      return [];
    // Preserve complete Markdown subtrees when all descendants share one scope.
    let last = i;
    while (sections[last + 1]?.level > s.level) last++;
    const subtree = sections.slice(i, last + 1);
    if (
      subtree.some(
        (child) =>
          child.inferredScope !== pattern ||
          /^\s*@\S+\.md/m.test(child.content),
      )
    )
      return [];
    const body = subtree.map((child) => child.content).join("\n");
    coveredThrough = sections[last].endLine;
    const slug =
      s.heading
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "rule";
    let path = "",
      n = 0;
    do {
      const name = slug + (n ? "-" + (n + 1) : "");
      path =
        target === "claude"
          ? `.claude/rules/${name}.md`
          : `.cursor/rules/${name}.mdc`;
      n++;
    } while (reserved.has(path));
    reserved.add(path);
    const id = root.path + ":" + s.startLine;
    const selected = !selectedIds || selectedIds.includes(id);
    const yaml =
      target === "claude"
        ? `paths:\n  - ${JSON.stringify(pattern)}`
        : `description: ${JSON.stringify(s.heading)}\nglobs: ${JSON.stringify([pattern])}\nalwaysApply: false`;
    const content = `---\n${yaml}\n---\n\n${body.trimEnd()}\n`;
    if (selected) {
      changes[path] = content;
      for (let line = s.startLine; line <= coveredThrough; line++)
        removed.add(line);
    }
    return [
      {
        id,
        heading: s.heading,
        pattern,
        path,
        content,
        selected,
        tokens: subtree.reduce((sum, child) => sum + child.estimatedTokens, 0),
      },
    ];
  });
  let unifiedDiff = "";
  if (root && removed.size) {
    const original = repo.files[root.path];
    const next = lines(original)
      .filter((_, i) => !removed.has(i + 1))
      .join("");
    unifiedDiff = diff(root.path, original, next, removed);
    for (const [path, text] of Object.entries(changes))
      unifiedDiff += diff(path, undefined, text, removed);
    changes[root.path] = next;
  }
  // Compare the same workload even when the split adds instruction files.
  const instructions = new Set(files.map((f) => f.path));
  const workload = Object.keys(repo.files).filter((p) => !instructions.has(p));
  if (!workload.length) workload.push(...Object.keys(repo.files));
  function average(input: VirtualRepo, docs = discoverInstructions(input)) {
    const relevant = docs.filter((f) => f.agent === target);
    if (!workload.length || !relevant.length) return 0;
    // Independent scopes can be counted directly. Imports need traversal and deduplication.
    if (!relevant.some((f) => f.imports.length)) {
      let total = 0;
      for (const f of relevant) {
        const count = workload.reduce((n, p) => n + Number(applies(f, p)), 0);
        total += count * f.estimatedTokens;
      }
      return total / workload.length;
    }
    const simulate = simulator(input, docs);
    return (
      workload.reduce(
        (sum, targetFile) =>
          sum + simulate({ agent: target, targetFile }).totalTokens,
        0,
      ) / workload.length
    );
  }
  const beforeAvgTokens = average(repo, files);
  const afterAvgTokens = removed.size
    ? average(applySplitPlan(repo, { changes }))
    : beforeAvgTokens;
  const savedAvgTokens = beforeAvgTokens - afterAvgTokens;
  return {
    target,
    rootFile: root?.path,
    proposals,
    changes,
    unifiedDiff,
    beforeAvgTokens,
    afterAvgTokens,
    savedAvgTokens,
    savedPercent: beforeAvgTokens
      ? (savedAvgTokens * 100) / beforeAvgTokens
      : 0,
  };
}
export type SplitPlan = ReturnType<typeof createSplitPlan>;
