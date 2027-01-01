import { expect, it } from "vitest";
import {
  estimateTokens,
  matchGlob,
  parseInstructionFile,
  parseFrontmatter,
  instructionKind,
} from "../src/index.js";

it.each([
  ["**/*.{ts,tsx}", "src/a.tsx", true],
  ["{src/**,lib/**}", "lib/a/b", true],
  ["**/*.ts", "index.ts", true],
  ["./src/**/x?.{tsx,ts}", "src/x2.tsx", true],
  ["apps/{api,web}/**", "apps/api/lib/x", true],
  ["src/*", "src/lib/x", false],
  ["src/**/a", "src/lib/utils/a", true],
  ["src", "src2/a", false],
  ["src/", "./src/lib/a", true],
  ["**/x?.ts", "x12.ts", false],
  ["a+b.ts", "aab.ts", false],
  ["**/*.ts", "foo.tsx", false],
] as const)("matches %s against %s", (pattern, file, expected) =>
  expect(matchGlob(pattern, file)).toBe(expected),
);

it("estimates code deterministically", () => {
  expect(estimateTokens(" \n")).toBe(0);
  expect(estimateTokens("const x = 123;")).toBe(5);
  expect(estimateTokens("one two")).toBe(2);
});
it("parses frontmatter arrays, booleans, quotes and brace commas", () => {
  const { frontmatter, body } = parseFrontmatter(
    "---\r\nglobs: ['**/*.{ts,tsx}', '*.js']\r\nalwaysApply: false\r\ndescription: 'App: UI'\r\n---\r\nok",
  );
  expect(frontmatter).toEqual({
    globs: ["**/*.{ts,tsx}", "*.js"],
    alwaysApply: false,
    description: "App: UI",
  });
  expect(body).toBe("ok");
  expect(parseFrontmatter("---\nunfinished").body).toBe("---\nunfinished");
});
it("keeps section locations, ancestry and references", () => {
  const doc = parseInstructionFile(
    "CLAUDE.md",
    "---\npaths:\n - 'src/**'\n - docs/**\n---\n# Main\n@docs/a.md\n## Code\nRun npm run check in src/app.ts\n~~~example\n# ignored\n~~~\n### API\ntext\n",
  );
  expect(doc.patterns).toEqual(["src/**", "docs/**"]);
  expect(doc.imports).toEqual(["docs/a.md"]);
  expect(doc.sections).toHaveLength(3);
  expect(doc.sections[1]).toMatchObject({
    level: 2,
    startLine: 8,
    endLine: 12,
    mentionedCommands: ["npm run check"],
    mentionedPaths: ["src/app.ts"],
  });
  expect(doc.sections[2].ancestors).toEqual(["Main", "Code"]);
});
it.each([
  "README.md",
  ".cursor/rules/b.md",
  ".github/instructions/no.md",
  "NOTAGENTS.md",
  "notes/.cursorrules",
])("ignores %s", (p) => expect(instructionKind(p)).toBeUndefined());
