import { it, expect, beforeEach, afterEach } from "vitest";
import {
  openSync,
  closeSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync, execFileSync } from "node:child_process";
import { SAMPLE_REPOS } from "../../core/src/index.js";
import { readRepo } from "../src/disk.js";

let dir: string;
const bin = fileURLToPath(new URL("../bin/rulequilt.js", import.meta.url));
function run(...args: string[]) {
  const output = join(dir, ".git", "stdout");
  const fd = openSync(output, "w");
  try {
    const result = spawnSync(process.execPath, [bin, ...args], {
      cwd: dir,
      stdio: ["ignore", fd, "ignore"],
      env: { ...process.env, NO_COLOR: "1" },
    });
    if (result.error) throw result.error;
    return { status: result.status, stdout: readFileSync(output, "utf8") };
  } finally {
    closeSync(fd);
  }
}
function apply(patch: string, ...args: string[]) {
  const path = join(dir, ".git", "plan.patch");
  writeFileSync(path, patch);
  execFileSync("git", ["apply", ...args, path], { cwd: dir, stdio: "inherit" });
}
function put(path: string, text = "") {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rulequilt-"));
  mkdirSync(join(dir, ".git"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("provides help, version and usage errors", () => {
  expect(run("--help").stdout).toContain("simulate");
  expect(run("--version").stdout).toMatch(/^\d+\.\d+\.\d+/);
  expect(run("simulate", "foo", "--agent", "wrong").status).toBe(2);
  expect(run("unknown").status).toBe(2);
});
it("reads only metadata, instructions and their imports", () => {
  put("CLAUDE.md", "@notes/read.md");
  put("notes/read.md", "@more.md");
  put("notes/more.md", "Nested");
  put("big.bin", "secret");
  put("a/package.json", "{}");
  put("a/Makefile", "test:");
  for (const name of [
    ".git",
    "node_modules",
    "dist",
    "coverage",
    "build",
    ".next",
  ])
    put(name + "/AGENTS.md", "ignored");
  expect(readRepo(dir).files).toEqual({
    "CLAUDE.md": "@notes/read.md",
    "notes/read.md": "@more.md",
    "notes/more.md": "Nested",
    "big.bin": "",
    "a/package.json": "{}",
    "a/Makefile": "test:",
  });
  const result = JSON.parse(
    run("simulate", "big.bin", "--dir", dir, "--agent", "claude", "--json")
      .stdout,
  );
  expect(result.loaded.map((f: { path: string }) => f.path)).toEqual([
    "CLAUDE.md",
    "notes/read.md",
    "notes/more.md",
  ]);
});
it("separates scan findings from exit policy", () => {
  put("AGENTS.md", "Run npm run missing");
  const scan = run("scan", dir);
  expect(scan.status).toBe(0);
  expect(scan.stdout).toContain("ghost-command");
  expect(scan.stdout).not.toContain("\x1b");
  const fail = run("scan", "--json", "--fail-on-error");
  expect(fail.status).toBe(1);
  expect(JSON.parse(fail.stdout).diagnostics[0].line).toBe(1);
  put("package.json", '{"scripts":{"missing":"true"}}');
  expect(run("scan", "--fail-on-error").status).toBe(0);
});
it.each(["claude", "cursor"])("generates an applicable %s patch", (target) => {
  for (const [p, text] of Object.entries(SAMPLE_REPOS[0].files)) put(p, text);
  const before = readRepo(dir);
  const patch = run("plan", dir, "--target", target, "--patch").stdout;
  expect(patch).toContain("diff --git");
  expect(readRepo(dir)).toEqual(before);
  apply(patch, "--check");
  apply(patch);
  const after = readRepo(dir);
  expect(after.files["CLAUDE.md"]).not.toContain("## Frontend");
  expect(
    Object.keys(after.files).filter((p) =>
      p.startsWith("." + target + "/rules/"),
    ),
  ).toHaveLength(4);
});
it("handles CRLF, missing final newline and writes the same files as the patch", () => {
  const original = "# Root\r\nShared\r\n\r\n## Web\r\napps/web/**";
  put("CLAUDE.md", original);
  put("apps/web/page.ts");
  const plan = JSON.parse(run("plan", "--json").stdout);
  apply(plan.unifiedDiff);
  const expected = readRepo(dir);
  apply(plan.unifiedDiff, "--reverse");
  expect(run("plan", "--write").status).toBe(0);
  expect(readRepo(dir)).toEqual(expected);
  expect(run("plan", "--patch").stdout).toBe("");
});
it("refuses symlink destinations before editing the root", () => {
  put("CLAUDE.md", "## Web\napps/web/**");
  put("apps/web/x");
  symlinkSync(dir, join(dir, ".claude"));
  expect(run("plan", "--write").status).toBe(2);
  expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toContain("## Web");
  expect(existsSync(join(dir, "rules"))).toBe(false);
});
it("escapes untrusted content in standalone reports", () => {
  put("AGENTS.md", "## Web\napps/web/** <script>alert(1)</script>");
  put("apps/web/a");
  expect(run("report", dir, "--out", "audit.html").status).toBe(0);
  const text = readFileSync(join(dir, "audit.html"), "utf8");
  expect(text).toContain("&lt;script&gt;");
  expect(text).not.toContain("<script>");
  expect(run("report").status).toBe(0);
  expect(existsSync(join(dir, "rulequilt-report.html"))).toBe(true);
});
