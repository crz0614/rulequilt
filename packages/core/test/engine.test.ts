import { expect, it } from "vitest";
import {
  simulateInstructions,
  analyzeCost,
  estimateTokens,
  createSplitPlan,
  applySplitPlan,
  SAMPLE_REPOS,
  instructionKind,
  type Agent,
} from "../src/index.js";

const repo = {
  name: "tree",
  files: {
    "CLAUDE.md": "@guide.md\n# Web\nOnly apps/web/**",
    "guide.md": "@CLAUDE.md\nGeneral advice",
    ".claude/CLAUDE.md": "Common",
    "apps/CLAUDE.md": "@../guide.md",
    "apps/web/CLAUDE.md": "UI",
    "apps/api/CLAUDE.md": "API",
    ".claude/rules/team/web.md": "---\npaths: apps/web/**\n---\nBrowser",
    ".claude/rules/js.md": "---\nglobs: '**/*.js'\n---\nJS",
    "tools/SKILL.md": "skill",
    "AGENTS.md": "root",
    "apps/AGENTS.md": "nested",
    ".cursorrules": "legacy",
    ".cursor/rules/sub/always.mdc":
      "---\nalwaysApply: true\nglobs: '*.js'\n---\nHello",
    ".cursor/rules/types.mdc": "---\nglobs: ['**/*.tsx']\n---\nReact",
    ".github/copilot-instructions.md": "base",
    ".github/instructions/a/ui.instructions.md":
      "---\napplyTo: '**/*.tsx,**/*.ts'\n---\nUI",
    "apps/web/page.tsx": "",
    "apps/api/index.ts": "",
  },
};
const run = (agent: Agent, targetFile = "apps/web/page.tsx") =>
  simulateInstructions(repo, { agent, targetFile });
it("loads ancestors in order and breaks import cycles", () => {
  const r = run("claude");
  expect(r.loaded.map((f) => f.path)).toEqual([
    "CLAUDE.md",
    "guide.md",
    ".claude/CLAUDE.md",
    "apps/CLAUDE.md",
    "apps/web/CLAUDE.md",
    ".claude/rules/team/web.md",
  ]);
  expect(r.loaded.map((f) => f.reason)).toEqual([
    "root-always",
    "import",
    "root-always",
    "ancestor-dir",
    "ancestor-dir",
    "glob-match",
  ]);
  expect(r.loaded.at(-1)?.matchedGlob).toBe("apps/web/**");
  expect(r.skipped).toEqual(
    expect.arrayContaining([
      { path: "tools/SKILL.md", reason: "on-demand-skill" },
      { path: "apps/api/CLAUDE.md", reason: "other-subtree" },
      { path: ".claude/rules/js.md", reason: "glob-mismatch" },
      { path: "AGENTS.md", reason: "other-agent" },
    ]),
  );
  expect(r.totalTokens).toBe(r.alwaysLoadedTokens + r.conditionalTokens);
  expect(r.irrelevantTokens).toBe(0);
  expect(run("claude", "apps/api/index.ts").irrelevantTokens).toBe(
    estimateTokens("# Web\nOnly apps/web/**"),
  );
});
it("loads agent-specific formats", () => {
  expect(run("codex").loaded.map((f) => f.path)).toEqual([
    "AGENTS.md",
    "apps/AGENTS.md",
  ]);
  expect(run("copilot").loaded.map((f) => f.reason)).toEqual([
    "root-always",
    "glob-match",
  ]);
  expect(
    run("cursor")
      .loaded.map((f) => f.reason)
      .sort(),
  ).toEqual(["always-apply", "glob-match", "root-always"]);
  expect(run("cursor", "README.md").loaded).toHaveLength(2);
});
it("counts actual out-of-scope loads", () => {
  const cost = analyzeCost({
    name: "mini",
    files: {
      "CLAUDE.md": "# Frontend\napps/web/**",
      "apps/web/a": "",
      other: "",
      "tools/SKILL.md": "# Web\napps/web/**",
    },
  });
  expect(cost.expensiveSections[0].wastedTokenExposure).toBe(
    3 * cost.alwaysLoadedTokens,
  );
  expect(cost.expensiveSections[1].wastedTokenExposure).toBe(0);
  expect(cost.conditionalTokens).toBeGreaterThan(0);
});
it.each(["claude", "cursor"] as const)(
  "splits and resimulates %s",
  (target) => {
    const files: Record<string, string> = { ...SAMPLE_REPOS[0].files };
    if (target === "cursor") {
      files[".cursorrules"] = files["CLAUDE.md"];
      delete files["CLAUDE.md"];
    }
    const original = { name: "work", files };
    const p = createSplitPlan(original, { target });
    expect(p.proposals.map((x) => x.pattern)).toEqual([
      "apps/web/**",
      "apps/api/**",
      "packages/db/**",
      "**/*.test.ts",
    ]);
    const after = applySplitPlan(original, p);
    const workload = Object.keys(files).filter((f) => !instructionKind(f));
    for (const [input, expected] of [
      [original, p.beforeAvgTokens],
      [after, p.afterAvgTokens],
    ] as const) {
      const sum = workload.reduce(
        (n, targetFile) =>
          n +
          simulateInstructions(input, { agent: target, targetFile })
            .totalTokens,
        0,
      );
      expect(expected).toBeCloseTo(sum / workload.length);
    }
    expect(p.savedPercent).toBeGreaterThan(40);
    const partial = createSplitPlan(original, {
      target,
      selectedIds: [p.proposals[0].id],
    });
    expect(Object.keys(partial.changes)).toHaveLength(2);
    expect(files[p.rootFile!]).toContain("## Frontend");
    expect(partial.changes[p.rootFile!]).toContain("## Backend");
    expect(
      createSplitPlan(original, { target, selectedIds: [] }).unifiedDiff,
    ).toBe("");
  },
);
it("handles empty input and avoids collisions", () => {
  expect(
    createSplitPlan({ name: "blank", files: {} }, { target: "cursor" })
      .savedPercent,
  ).toBe(0);
  const p = createSplitPlan(
    {
      name: "generic",
      files: {
        "AGENTS.md": "## Web\napps/web/**",
        "apps/web/x": "",
        ".claude/rules/web.md": "stay",
      },
    },
    { target: "claude" },
  );
  expect(p.proposals[0].path).toBe(".claude/rules/web-2.md");
});

it("audits imported files and charges their cost once per origin scope", () => {
  const r = {
    name: "imports",
    files: {
      "app/CLAUDE.md": "@../docs/guide.md\n@../docs/guide.md",
      "docs/guide.md": "# Rules\nRead docs/missing.md",
      "app/a": "",
      outside: "",
    },
  };
  const cost = analyzeCost(r);
  expect(cost.conditionalTokens).toBe(
    simulateInstructions(r, { agent: "claude", targetFile: "app/a" })
      .totalTokens,
  );
  expect(cost.alwaysLoadedTokens).toBe(0);
  expect(
    simulateInstructions(r, { agent: "claude", targetFile: "outside" })
      .totalTokens,
  ).toBe(0);
  expect(cost.expensiveSections[0].outsideFileCount).toBe(2);
});
it("moves related nested headings together and leaves mixed guidance alone", () => {
  const r = {
    name: "nested",
    files: {
      "CLAUDE.md":
        "# Team\n## Web\nFor apps/web/**\n### Components\nUse props.\n## Shared\nFor apps/web/** and apps/api/**",
      "apps/web/x": "",
      "apps/api/y": "",
    },
  };
  const plan = createSplitPlan(r, { target: "claude" });
  expect(plan.proposals).toHaveLength(1);
  expect(plan.proposals[0].content).toContain("### Components");
  expect(plan.changes["CLAUDE.md"]).toContain("## Shared");
});
it("reports actual target-agent costs across formats", () => {
  const r = {
    name: "shared",
    files: { "AGENTS.md": "# Web\napps/web/**", "apps/web/index.ts": "" },
  };
  const plan = createSplitPlan(r, { target: "cursor" });
  expect(plan.beforeAvgTokens).toBe(0);
  expect(plan.afterAvgTokens).toBe(
    simulateInstructions(applySplitPlan(r, plan), {
      agent: "cursor",
      targetFile: "apps/web/index.ts",
    }).totalTokens,
  );
});
