import { useMemo, useState } from "react";
import {
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Braces,
  FileCode2,
  ArrowDownRight,
  ArrowUpRight,
} from "lucide-react";
import {
  applySplitPlan,
  simulateInstructions,
  type Agent,
  type VirtualRepo,
  type SplitPlan,
} from "@rulequilt/core";
import { number } from "./repo";

interface Props {
  repo: VirtualRepo;
  path: string;
  agent: Agent;
  plan: SplitPlan;
  setAgent: (agent: Agent) => void;
  setPath: (path: string) => void;
}
type TreeProps = Pick<Props, "path" | "setPath">;
interface Branch {
  folders: Map<string, Branch>;
  files: string[];
}
function branch(): Branch {
  return { folders: new Map(), files: [] };
}
function makeTree(files: string[]) {
  const root = branch();
  for (const path of files.sort()) {
    let node = root;
    const parts = path.split("/");
    const file = parts.pop()!;
    for (const part of parts) {
      if (!node.folders.has(part)) node.folders.set(part, branch());
      node = node.folders.get(part)!;
    }
    node.files.push(file);
  }
  return root;
}
function FolderBranch({
  name,
  dir,
  node,
  path,
  setPath,
  expand,
}: TreeProps & { name: string; dir: string; node: Branch; expand: boolean }) {
  const [open, setOpen] = useState(expand || path.startsWith(dir));
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight />
        <Folder />
        <FolderOpen />
        {name}
      </summary>
      {open && (
        <Tree
          node={node}
          prefix={dir}
          path={path}
          setPath={setPath}
          expand={expand}
        />
      )}
    </details>
  );
}
function Tree({
  node,
  prefix = "",
  path,
  setPath,
  expand,
}: TreeProps & { node: Branch; prefix?: string; expand: boolean }) {
  return (
    <div className="tree">
      {Array.from(node.folders, ([name, child]) => {
        const dir = prefix + name + "/";
        return (
          <FolderBranch
            key={dir}
            name={name}
            dir={dir}
            node={child}
            path={path}
            setPath={setPath}
            expand={expand}
          />
        );
      })}
      {node.files.map((name) => {
        const file = prefix + name;
        return (
          <button
            key={file}
            title={file}
            aria-pressed={file === path}
            onClick={() => setPath(file)}
          >
            {/\.tsx?$/.test(name) ? (
              <span className="ts">TS</span>
            ) : name.endsWith(".json") ? (
              <Braces className="amber" />
            ) : name.endsWith(".md") ? (
              <FileText />
            ) : (
              <FileCode2 />
            )}
            {name}
          </button>
        );
      })}
    </div>
  );
}
export function Budget({
  before,
  after,
  title,
  path,
  irrelevant = 0,
}: {
  before: number;
  after: number;
  title: string;
  path?: string;
  irrelevant?: number;
}) {
  const max = Math.max(before, after, 1);
  const saved = before - after;
  const Trend = saved < 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <section className="card budget">
      <div className="row">
        <h2>{title}</h2>
        <span className={"pill push " + (saved < 0 ? "amber" : "green")}>
          <Trend />
          {number(Math.abs(saved))} tokens {saved < 0 ? "added" : "saved"}
          {before > 0 && " (" + number((Math.abs(saved) * 100) / before) + "%)"}
        </span>
      </div>
      {path && <code>{path}</code>}
      {[before, after].map((tokens, i) => (
        <div key={i} className="bar">
          <span>{i ? "After split" : "Before"}</span>
          <div className="track">
            <div
              className={i ? "after" : "before"}
              style={{ width: (tokens / max) * 100 + "%" }}
            >
              {!i && irrelevant > 0 && (
                <div
                  className="stripe"
                  style={{ width: (irrelevant / before) * 100 + "%" }}
                />
              )}
            </div>
          </div>
          <strong>
            {number(tokens)} <small>tokens</small>
          </strong>
        </div>
      ))}
      {irrelevant > 0 && (
        <div className="legend amber">
          <i className="stripe" />
          {number(irrelevant)} irrelevant tokens before split
        </div>
      )}
    </section>
  );
}
export function Simulator({
  repo,
  path,
  agent,
  plan,
  setAgent,
  setPath,
}: Props) {
  const tree = useMemo(() => makeTree(Object.keys(repo.files)), [repo]);
  const options = { targetFile: path, agent };
  const current = simulateInstructions(repo, options);
  const next = simulateInstructions(applySplitPlan(repo, plan), options);
  return (
    <div className="layout">
      <aside className="card">
        <label className="label">
          Agent
          <select
            value={agent}
            onChange={(e) => setAgent(e.target.value as Agent)}
          >
            <option value="claude">Claude Code</option>
            <option value="cursor">Cursor</option>
            <option value="codex">Codex</option>
            <option value="copilot">GitHub Copilot</option>
          </select>
        </label>
        <div className="label row">
          Repo files{" "}
          <span className="push">{Object.keys(repo.files).length}</span>
        </div>
        <div className="files">
          <Tree
            node={tree}
            expand={Object.keys(repo.files).length < 80}
            path={path}
            setPath={setPath}
          />
        </div>
      </aside>
      <div className="column">
        <Budget
          title="Token budget"
          path={path}
          before={current.totalTokens}
          after={next.totalTokens}
          irrelevant={current.irrelevantTokens}
        />
        {agent !== plan.target && (
          <small>
            Previewing a {plan.target === "claude" ? "Claude Code" : "Cursor"}{" "}
            split for the selected agent.
          </small>
        )}
        <h2 className="row">
          <Layers />
          Loaded instruction stack <b>{current.loaded.length}</b>
        </h2>
        {!current.loaded.length && (
          <div className="card pad">
            No instructions load for this agent and path.
          </div>
        )}
        {current.loaded.map((file) => (
          <article key={file.path} className="card stack">
            <div className="row">
              <FileText />
              <strong>{file.path}</strong>
              <b>{file.reason}</b>
              <code>{file.matchedGlob}</code>
              <strong className="push">
                {file.tokens} <small>tokens</small>
              </strong>
            </div>
            {file.sections.map((s) => (
              <details key={s.startLine} className={s.relevance}>
                <summary>
                  <ChevronRight />
                  <span>{s.heading || "Preamble"}</span>
                  <b
                    className={
                      s.relevance === "relevant"
                        ? "green"
                        : s.relevance === "general"
                          ? ""
                          : "amber"
                    }
                  >
                    {s.relevance}
                  </b>
                  <code className="push">
                    {s.estimatedTokens} <small>tokens</small>
                  </code>
                </summary>
                <pre>{s.content}</pre>
              </details>
            ))}
          </article>
        ))}
        <details className="card skipped">
          <summary>
            <ChevronRight />
            Skipped / conditional files <b>{current.skipped.length}</b>
          </summary>
          {current.skipped.map((f) => (
            <div className="row" key={f.path}>
              <code>{f.path}</code>
              <b className="push">{f.reason}</b>
            </div>
          ))}
          {!current.skipped.length && <p>No skipped instructions.</p>}
        </details>
      </div>
    </div>
  );
}
