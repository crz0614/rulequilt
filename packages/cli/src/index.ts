#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  analyzeRepo,
  createSplitPlan,
  simulateInstructions,
  type Agent,
  type Diagnostic,
  type RepoAnalysis,
} from "@rulequilt/core";
import { readRepo, writePlan } from "./disk.js";

const help = `rulequilt — audit repository instructions

  rulequilt scan [dir] [--json] [--fail-on-error]
  rulequilt simulate <file> [--dir <dir>] [--agent claude|cursor|codex|copilot] [--json]
  rulequilt plan [dir] [--target claude|cursor] [--patch] [--write] [--json]
  rulequilt report [dir] [--out rulequilt-report.html]
  rulequilt --help | --version`;

const color = (n: number, s: string) =>
  process.stdout.isTTY && process.env.NO_COLOR === undefined
    ? `\x1b[${n}m${s}\x1b[0m`
    : s;
const json = (data: unknown) => console.log(JSON.stringify(data, null, 2));
function finding(d: Diagnostic) {
  return (
    `${d.file}:${d.line}  ${d.type}  ${d.message}` +
    (d.related ? ` ↔ ${d.related.file}:${d.related.line}` : "") +
    (d.affectedFile ? ` · affects ${d.affectedFile}` : "") +
    (d.suggestion ? ` · try ${d.suggestion}` : "")
  );
}
const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function html({ name, diagnostics, cost, splitPlan }: RepoAnalysis) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rulequilt · ${escape(name)}</title>
<style>body{font:16px/1.6 system-ui;margin:4vw auto;max-width:960px;padding:20px;color:#17323b;background:#f7faf9}
h1,h2{letter-spacing:-.03em}small{color:#066b59;font-weight:700}article,pre{padding:14px;margin:8px 0;background:white;border-left:4px solid #197966;overflow-wrap:anywhere}
.error{border-color:#ca5135}pre{overflow:auto}td{padding:6px 20px 6px 0;border-bottom:1px solid #cadeda}</style>
<small>RULEQUILT / REPOSITORY AUDIT</small><h1>${escape(name)}</h1>
<p>${cost.alwaysLoadedTokens} always-loaded tokens · ${cost.conditionalTokens} conditional tokens</p>
<h2>Findings (${diagnostics.length})</h2>
${diagnostics.map((d) => `<article class="${d.severity}"><strong>${d.severity}</strong> ${escape(finding(d))}</article>`).join("") || "No issues found."}
<h2>Context cost</h2><table><tr><th>File</th><th>Loading</th><th>Tokens</th></tr>
${cost.perFile.map((f) => `<tr><td>${escape(f.path)}</td><td>${f.alwaysLoaded ? "Always" : "Conditional"}</td><td>${f.tokens}</td></tr>`).join("")}</table>
<h2>Split plan</h2>${splitPlan.unifiedDiff ? `Estimated savings of ${splitPlan.savedPercent.toFixed(1)}%<pre>${escape(splitPlan.unifiedDiff)}</pre>` : "No moves suggested."}</html>`;
}

function main() {
  const {
    positionals: [cmd, arg, ...extra],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      json: { type: "boolean" },
      "fail-on-error": { type: "boolean" },
      dir: { type: "string" },
      agent: { type: "string" },
      target: { type: "string" },
      patch: { type: "boolean" },
      write: { type: "boolean" },
      out: { type: "string" },
    },
  });
  if (v.version)
    return console.log(
      JSON.parse(
        readFileSync(new URL("../package.json", import.meta.url), "utf8"),
      ).version,
    );
  if (!cmd || v.help) return console.log(help);
  if (extra.length || !["scan", "plan", "simulate", "report"].includes(cmd))
    throw Error(help);
  const dir = (cmd === "simulate" ? v.dir : arg) ?? ".";
  const repo = readRepo(dir);
  if (cmd === "simulate") {
    const agent = v.agent ?? "claude";
    if (!arg || !["claude", "cursor", "copilot", "codex"].includes(agent))
      throw Error(help);
    const result = simulateInstructions(repo, {
      agent: agent as Agent,
      targetFile: arg.replaceAll("\\", "/"),
    });
    if (v.json) return json(result);
    console.log(
      color(
        36,
        `${agent} · ${arg} · ${result.totalTokens} tokens (${result.irrelevantTokens} outside scope)`,
      ),
    );
    for (const f of result.loaded) {
      console.log(
        color(32, "+ " + f.path),
        f.reason,
        f.matchedGlob ?? "",
        f.tokens,
      );
      for (const s of f.sections)
        console.log(
          "    ",
          s.heading || "Introduction",
          s.relevance,
          s.inferredScope ?? "",
        );
    }
    for (const f of result.skipped)
      console.log(color(90, "- " + f.path), f.reason);
    return;
  }
  if (cmd === "plan") {
    const target = v.target ?? "claude";
    if (target !== "claude" && target !== "cursor")
      throw Error("Invalid target");
    const p = createSplitPlan(repo, { target });
    if (v.write) writePlan(dir, p);
    if (v.json) return json(p);
    if (v.patch) return process.stdout.write(p.unifiedDiff);
    console.log(
      color(
        36,
        `${p.beforeAvgTokens.toFixed(1)} → ${p.afterAvgTokens.toFixed(1)} tokens on average · ${p.savedPercent.toFixed(1)}% saved`,
      ),
    );
    if (p.proposals.length)
      console.log(v.write ? "Updated" : "Source", p.rootFile);
    for (const move of p.proposals)
      console.log(v.write ? "Wrote" : "Propose", move.path, move.pattern);
    return;
  }
  const result = analyzeRepo(repo);
  if (cmd === "report") {
    const out = v.out ?? "rulequilt-report.html";
    writeFileSync(out, html(result));
    return console.log("Report written to", out);
  }
  if (
    v["fail-on-error"] &&
    result.diagnostics.some((d) => d.severity === "error")
  )
    process.exitCode = 1;
  if (v.json) return json(result);
  console.log(
    color(
      36,
      `${repo.name} · ${result.instructions.length} instructions · ${result.diagnostics.length} findings`,
    ),
  );
  console.log(
    `${result.cost.alwaysLoadedTokens} always-loaded tokens · ${result.cost.conditionalTokens} conditional`,
  );
  for (const d of result.diagnostics)
    console.log(
      color(d.severity === "error" ? 31 : 33, d.severity),
      finding(d),
    );
}
try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
