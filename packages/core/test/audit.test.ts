import { expect, it } from "vitest";
import { diagnose, analyzeRepo, SAMPLE_REPOS } from "../src/index.js";
const audit = (text: string, files: Record<string, string> = {}) =>
  diagnose({ name: "demo", files: { "CLAUDE.md": text, ...files } });

it("filters non-paths and examples without losing line numbers", () => {
  const text = [
    "https://host/a/b `@scope/pkg` path/to/file foo/bar example/src.ts your-app/test src/<name>/a.ts --dir=ghost/dir",
    "```bash example",
    "missing/file.ts",
    "npm run bad",
    "```",
    "~~~output",
    "make fake",
    "~~~",
    "Read `src/aut.ts` and apps/legacy/.",
  ].join("\n");
  expect(
    audit(text, { "src/auth.ts": "", "apps/current/x": "" }),
  ).toMatchObject([
    { type: "dead-path", suggestion: "src/auth.ts", line: 9 },
    { type: "dead-path", suggestion: "apps/current", line: 9 },
  ]);
});
it("collects workspace commands and make targets", () => {
  const files = {
    "package.json": "{",
    "sub/package.json": '{"scripts":{"build":"tsc","check:ci":"test"}}',
    "sub/Makefile": "verify deploy: setup\n\ttrue",
  };
  const lines = [
    "npm run build",
    "pnpm run check:ci",
    "yarn build",
    "bun run build",
    "make deploy",
    "make verify",
    "pnpm install",
    "pnpm --filter foo",
    "yarn add",
    "pnpm dlx",
    "Use pnpm for tooling",
    "pnpm test",
  ];
  expect(audit(lines.join("\n"), files)).toEqual([]);
  expect(audit("npm run biuld\nmake verfy", files)).toMatchObject([
    { suggestion: "build" },
    { suggestion: "verify" },
  ]);
});
it.each(["npm run", "pnpm", "pnpm run", "yarn", "bun run", "make"])(
  "flags missing %s",
  (cmd) => {
    expect(audit(cmd + " stale")).toMatchObject([{ type: "ghost-command" }]);
  },
);
it.each([
  ["Use pnpm", "Use npm"],
  ["Use pytest", "Run mocha"],
  ["Use Biome", "Use ESLint"],
  ["Use Prettier", "Use Biome"],
  ["Use default exports", "No default exports"],
  ["Use semicolons", "Avoid semicolons"],
  ["Use tabs", "Use spaces"],
  ["Commit directly", "Never commit directly"],
])("finds %s vs %s", (a, b) => {
  expect(
    audit(a, { "AGENTS.md": "# Style\n" + b, "src/a.ts": "" }),
  ).toMatchObject([
    {
      type: "contradiction",
      file: "CLAUDE.md",
      line: 1,
      related: { file: "AGENTS.md", line: 2 },
      affectedFile: "src/a.ts",
    },
  ]);
});
it("requires an overlapping witness", () => {
  const files = {
    ".claude/rules/api.md": "---\npaths: api/**\n---\nUse tabs",
    "web/AGENTS.md": "Use spaces",
    "api/a": "",
    "web/b": "",
  };
  expect(audit("", files)).toEqual([]);
  expect(audit("", { ...files, "api/AGENTS.md": "Use spaces" })).toMatchObject([
    { affectedFile: "api/a" },
  ]);
});
it("normalizes repeated blocks within one file", () => {
  expect(
    audit(
      "- Document every public function with a complete example.\n* DOCUMENT every  public function with a complete example.\n- short\n- short",
    ),
  ).toMatchObject([{ type: "duplicate-rule", line: 2, related: { line: 1 } }]);
});
it("audits all sample repos including skills", () => {
  const [a, b, c] = SAMPLE_REPOS.map(analyzeRepo);
  expect(a.diagnostics.map((d) => d.type).sort()).toEqual([
    "dead-path",
    "dead-path",
    "ghost-command",
    "ghost-command",
  ]);
  expect(b.diagnostics.map((d) => d.type)).toEqual(
    expect.arrayContaining([
      "contradiction",
      "duplicate-rule",
      "unmatched-glob",
    ]),
  );
  expect(
    c.diagnostics.filter((d) => d.type === "dead-path").length,
  ).toBeGreaterThanOrEqual(5);
  expect(
    c.diagnostics.some(
      (d) => d.file.endsWith("SKILL.md") && d.type === "ghost-command",
    ),
  ).toBe(true);
});
