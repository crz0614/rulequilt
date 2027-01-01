import { useState } from "react";
import { Copy, Download, Check, ArrowRight } from "lucide-react";
import {
  applySplitPlan,
  instructionKind,
  estimateTokens,
  matchGlob,
  type Diagnostic,
  type VirtualRepo,
  type SplitPlan,
} from "@rulequilt/core";
import { Budget } from "./Simulator";
import { number } from "./repo";

export function Diagnostics({
  issues,
  simulate,
}: {
  issues: Diagnostic[];
  simulate: (path: string) => void;
}) {
  const kinds = [
    "all",
    "dead-path",
    "ghost-command",
    "unmatched-glob",
    "contradiction",
    "duplicate-rule",
  ] as const;
  const [filter, setFilter] = useState<(typeof kinds)[number]>("all");
  const visible = issues.filter((i) => filter === "all" || i.type === filter);
  return (
    <div className="column">
      <div className="row">
        {kinds.map((kind) => (
          <button
            key={kind}
            aria-pressed={filter === kind}
            onClick={() => setFilter(kind)}
          >
            {kind}
          </button>
        ))}
      </div>
      {!visible.length && (
        <div className="card pad">No matching diagnostics.</div>
      )}
      {visible.map((issue, i) => (
        <article className="card pad issue" key={i}>
          <div className="row">
            <b className={issue.severity === "error" ? "red" : "amber"}>
              {issue.severity}
            </b>
            <strong>{issue.type}</strong>
            <code>
              {issue.file}:{issue.line}
            </code>
            {issue.related && (
              <code>
                ↔ {issue.related.file}:{issue.related.line}
              </code>
            )}
          </div>
          <p>{issue.message}</p>
          {issue.suggestion && (
            <span>
              Did you mean: <code className="green">{issue.suggestion}</code>
            </span>
          )}
          {issue.affectedFile && (
            <button onClick={() => simulate(issue.affectedFile!)}>
              Simulate on {issue.affectedFile}
              <ArrowRight />
            </button>
          )}
        </article>
      ))}
    </div>
  );
}
function Patch({ diff, apply }: { diff: string; apply: () => void }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(diff);
      setStatus("Copied!");
    } catch {
      setStatus("Clipboard unavailable. Select the patch below to copy it.");
    }
    setTimeout(() => setStatus(""), 2500);
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([diff], { type: "text/plain" }));
    link.download = "rulequilt.patch";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <section className="card pad">
      <div className="row">
        <h2>Unified diff preview</h2>
        <button className="push" disabled={!diff} onClick={copy}>
          <Copy />
          Copy Patch
        </button>
        <button disabled={!diff} onClick={download}>
          <Download />
          Download .patch
        </button>
        <button disabled={!diff} className="primary" onClick={apply}>
          <Check />
          Apply Plan to Workspace
        </button>
      </div>
      <span role="status">{status}</span>
      {diff ? (
        <pre className="diff">
          {diff.split("\n").map((line, i) => (
            <span
              key={i}
              className={
                line.startsWith("+")
                  ? "green"
                  : line.startsWith("-")
                    ? "red"
                    : ""
              }
            >
              {line}
              {"\n"}
            </span>
          ))}
        </pre>
      ) : (
        <p>No changes selected.</p>
      )}
    </section>
  );
}
export function Planner({
  repo,
  plan,
  changeTarget,
  select,
  apply,
}: {
  repo: VirtualRepo;
  plan: SplitPlan;
  changeTarget: (t: SplitPlan["target"]) => void;
  select: (ids: string[]) => void;
  apply: (repo: VirtualRepo) => void;
}) {
  const paths = Object.keys(repo.files);
  return (
    <div className="column">
      <div className="row">
        <span className="label">Target format</span>
        <button
          aria-pressed={plan.target === "claude"}
          onClick={() => changeTarget("claude")}
        >
          Claude Code (.claude/rules/*.md)
        </button>
        <button
          aria-pressed={plan.target === "cursor"}
          onClick={() => changeTarget("cursor")}
        >
          Cursor (.cursor/rules/*.mdc)
        </button>
      </div>
      {plan.rootFile &&
        plan.unifiedDiff &&
        instructionKind(plan.rootFile) !== plan.target && (
          <div className="card pad amber">
            This split removes sections from {plan.rootFile} and moves them to{" "}
            {plan.target} rules. The original agent may lose those instructions.
            The averages below cover only {plan.target}.
          </div>
        )}
      <Budget
        title="Repo-wide average token budget"
        before={plan.beforeAvgTokens}
        after={plan.afterAvgTokens}
      />
      <section className="card moves">
        <h2>Suggested moves</h2>
        {!plan.proposals.length && (
          <p>
            No scoped sections to split in {plan.rootFile ?? "this repository"}.
          </p>
        )}
        {plan.proposals.map((p) => {
          const outside = paths.filter(
            (path) => !matchGlob(p.pattern, path),
          ).length;
          return (
            <label className="row" key={p.id}>
              <input
                type="checkbox"
                checked={p.selected}
                onChange={() =>
                  select(
                    plan.proposals
                      .filter((item) =>
                        item.id === p.id ? !item.selected : item.selected,
                      )
                      .map((item) => item.id),
                  )
                }
              />
              <strong>
                {plan.rootFile} / {p.heading}
              </strong>
              <ArrowRight />
              <code>{p.path}</code>
              <b>{p.pattern}</b>
              <small
                className="push green"
                title={
                  p.tokens + " tokens × " + outside + " out-of-scope files"
                }
              >
                {number(p.tokens * outside)} token exposure avoided
              </small>
            </label>
          );
        })}
      </section>
      <Patch
        key={plan.unifiedDiff}
        diff={plan.unifiedDiff}
        apply={() => apply(applySplitPlan(repo, plan))}
      />
    </div>
  );
}
export function Editor({
  repo,
  paths,
  path,
  choose,
  update,
}: {
  repo: VirtualRepo;
  paths: string[];
  path: string;
  choose: (p: string) => void;
  update: (r: VirtualRepo) => void;
}) {
  if (!paths.length)
    return (
      <div className="card pad">
        No instruction files, package.json or Makefile found.
      </div>
    );
  return (
    <section className="card pad">
      <div className="row">
        <select
          aria-label="Editable file"
          value={path}
          onChange={(e) => choose(e.target.value)}
        >
          {paths.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <code className="push">
          {number(estimateTokens(repo.files[path]))} tokens
        </code>
      </div>
      <textarea
        key={path}
        aria-label={"Edit " + path}
        spellCheck={false}
        value={repo.files[path]}
        onChange={(e) =>
          update({ ...repo, files: { ...repo.files, [path]: e.target.value } })
        }
      />
      <small>
        Edits stay in this browser tab. Editing refreshes split suggestions and
        selects all moves.
      </small>
    </section>
  );
}
