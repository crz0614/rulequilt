import { expect, it } from "vitest";
import { readFolder } from "./repo";

it("reads instruction sources and manifests while indexing other files by path only", async () => {
  const readable = [
    "CLAUDE.md",
    "AGENTS.md",
    ".cursorrules",
    ".cursor/rules/api.mdc",
    "docs/import.md",
    "api/package.json",
    "api/Makefile",
  ];
  const ignored = [
    "node_modules/a/CLAUDE.md",
    ".git/a.md",
    "api/dist/package.json",
  ];
  const files = [...readable, ...ignored, "src/file.ts"].map(
    (path) =>
      ({
        webkitRelativePath: "project/" + path,
        async text() {
          if (!readable.includes(path)) throw new Error("Unexpected read");
          return "content";
        },
      }) as File,
  );
  const repo = await readFolder(files);
  expect(repo.name).toBe("project");
  expect(repo.files).toEqual({
    ...Object.fromEntries(readable.map((path) => [path, "content"])),
    "src/file.ts": "",
  });
});
