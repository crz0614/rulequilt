import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  instructionKind,
  parseInstructionFile,
  relativeTo,
  type SplitPlan,
  type VirtualRepo,
} from "@rulequilt/core";

const excluded = new Set(
  ".git .hg .svn node_modules dist build .next coverage .cache .turbo .nuxt .output .venv __pycache__ target vendor out".split(
    " ",
  ),
);
export function readRepo(dir: string): VirtualRepo {
  const files: Record<string, string> = Object.create(null);
  const pending: string[] = [];
  function visit(folder: string) {
    for (const entry of readdirSync(join(dir, folder), {
      withFileTypes: true,
    })) {
      const path = folder ? folder + "/" + entry.name : entry.name;
      if (entry.isDirectory() && !excluded.has(entry.name)) visit(path);
      if (!entry.isFile()) continue;
      const kind = instructionKind(path);
      files[path] =
        kind || ["Makefile", "package.json"].includes(entry.name)
          ? readFileSync(join(dir, path), "utf8")
          : "";
      if (kind === "claude") pending.push(path);
    }
  }
  visit("");
  // Follow only Markdown imports already indexed by the symlink-free traversal.
  const read = new Set<string>();
  for (const path of pending) {
    if (read.has(path)) continue;
    read.add(path);
    for (const ref of parseInstructionFile(path, files[path]).imports) {
      const p = relativeTo(path, ref);
      if (Object.hasOwn(files, p) && !read.has(p)) {
        files[p] = readFileSync(join(dir, p), "utf8");
        pending.push(p);
      }
    }
  }
  return { name: basename(resolve(dir)), files };
}

export function writePlan(dir: string, plan: SplitPlan) {
  // Create rules first. Never truncate the source if a destination is occupied.
  for (const [path, text] of Object.entries(plan.changes)) {
    if (path === plan.rootFile) continue;
    let parent = dir;
    for (const segment of dirname(path).split("/")) {
      parent = join(parent, segment);
      const stat = lstatSync(parent, { throwIfNoEntry: false });
      if (!stat) mkdirSync(parent);
      else if (!stat.isDirectory()) throw Error("Unsafe destination " + parent);
    }
    writeFileSync(join(dir, path), text, { flag: "wx" });
  }
  if (plan.rootFile && Object.hasOwn(plan.changes, plan.rootFile)) {
    writeFileSync(join(dir, plan.rootFile), plan.changes[plan.rootFile]);
  }
}
