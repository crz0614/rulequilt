import { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDownRight,
  CircleAlert,
  CodeXml,
  FolderOpen,
  GitBranch,
  Layers,
  LockKeyhole,
  RotateCcw,
  Split,
  TriangleAlert,
  Zap,
} from "lucide-react";
import {
  SAMPLE_REPOS,
  analyzeCost,
  createSplitPlan,
  diagnose,
  discoverInstructions,
  instructionKind,
  type Agent,
  type PlanOptions,
  type VirtualRepo,
} from "@rulequilt/core";
import { manifest, number, readFolder } from "./repo";
import { Simulator } from "./Simulator";
import { Diagnostics, Editor, Planner } from "./Panels";
import "./styles.css";

const tabs = [
  ["Simulator", Activity],
  ["Drift & Contradictions", TriangleAlert],
  ["Split Planner", Split],
  ["Live Editor", CodeXml],
] as const;
function defaultFile(repo: VirtualRepo) {
  const paths = Object.keys(repo.files);
  return (
    paths.find((p) => p === "apps/api/src/routes/accounts.ts") ??
    paths.find((p) => !instructionKind(p) && !manifest.test(p)) ??
    paths[0]
  );
}
function App() {
  const [initial, setInitial] = useState(SAMPLE_REPOS[0]);
  const [repo, setRepo] = useState(initial);
  const [tab, setTab] = useState(0);
  const [agent, setAgent] = useState<Agent>("claude");
  const [path, setPath] = useState(() => defaultFile(initial));
  const [editing, setEditing] = useState("");
  const [target, setTarget] = useState<PlanOptions["target"]>("claude");
  const [selectedIds, select] = useState<string[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { cost, issues, editable } = useMemo(() => {
    const docs = discoverInstructions(repo);
    return {
      cost: analyzeCost(repo, docs),
      issues: diagnose(repo, docs),
      editable: [
        ...docs.map((d) => d.path),
        ...Object.keys(repo.files).filter((p) => manifest.test(p)),
      ],
    };
  }, [repo]);
  const plan = useMemo(
    () => createSplitPlan(repo, { target, selectedIds }),
    [repo, target, selectedIds],
  );
  const errors = issues.filter((i) => i.severity === "error").length;
  function update(next: VirtualRepo) {
    setRepo(next);
    select(undefined);
  }
  function load(next: VirtualRepo) {
    setInitial(next);
    update(next);
    setPath(defaultFile(next));
    setEditing("");
    setTab(0);
    setError("");
    const docs = discoverInstructions(next);
    const preferred =
      docs.find((d) => d.path === "CLAUDE.md") ??
      docs.find((d) => d.agent !== "skill");
    setAgent(
      preferred && preferred.agent !== "skill" ? preferred.agent : "claude",
    );
    setTarget(preferred?.agent === "cursor" ? "cursor" : "claude");
  }
  async function open(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    try {
      load(await readFolder(files));
    } catch {
      setError(
        "Could not read the folder. Choose a readable folder with files outside excluded directories.",
      );
    } finally {
      setBusy(false);
    }
  }
  const local = !SAMPLE_REPOS.includes(initial);
  return (
    <>
      <header>
        <div className="wrap row">
          <h1>
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path fill="#161922" d="M0 0h15v15H0zM17 17h15v15H17z" />
              <path fill="#0f766e" d="M17 0h15v15H17zM0 17h15v15H0z" />
              <path fill="#72c9b1" d="M0 0h15L0 15zM32 32H17l15-15z" />
              <path fill="#13504d" d="M17 0v15h15zM0 17h15v15z" />
            </svg>
            rulequilt
          </h1>
          <span className="subtitle">
            Path-aware instruction simulator &amp; refactoring workbench
          </span>
          <span className="pill green push">
            <LockKeyhole />
            100% browser-local
          </span>
          <input
            hidden
            multiple
            type="file"
            ref={(el) => {
              input.current = el;
              el?.setAttribute("webkitdirectory", "");
            }}
            onChange={(e) => {
              open(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            className="primary"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <FolderOpen />
            {busy ? "Loading…" : "Load Local Folder"}
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="samples row">
          <span className="label">
            {local ? "Local folder" : "Sample repo"}
          </span>
          {local && <code>{repo.name}</code>}
          {SAMPLE_REPOS.map((sample) => (
            <button
              key={sample.name}
              disabled={busy}
              title={sample.description}
              aria-pressed={sample === initial}
              onClick={() => load(sample)}
            >
              <GitBranch />
              {sample.name}
            </button>
          ))}
          {repo !== initial && (
            <button className="push" onClick={() => load(initial)}>
              <RotateCcw />
              Reset
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <section className="metrics card">
          <div>
            <span>
              <Layers />
              Always-Loaded Tokens
            </span>
            <strong>{number(cost.alwaysLoadedTokens)}</strong>
          </div>
          <div>
            <span>
              <Zap />
              Conditional Tokens
            </span>
            <strong>{number(cost.conditionalTokens)}</strong>
          </div>
          <div>
            <span>
              <CircleAlert />
              Diagnostics
            </span>
            <strong>{issues.length}</strong>{" "}
            <small className="red">{errors} errors</small>{" "}
            <small className="amber">{issues.length - errors} warnings</small>
          </div>
          <div>
            <span>
              <ArrowDownRight />
              Potential Avg Savings
            </span>
            <strong className={plan.savedAvgTokens < 0 ? "amber" : "green"}>
              {number(plan.savedAvgTokens)}
            </strong>{" "}
            <small>tokens</small>{" "}
            <b className={plan.savedAvgTokens < 0 ? "amber" : "green"}>
              {number(plan.savedPercent)}%
            </b>
          </div>
        </section>
        <nav>
          {tabs.map(([name, Icon], i) => (
            <button
              key={name}
              aria-current={tab === i ? "page" : undefined}
              onClick={() => setTab(i)}
            >
              <Icon />
              {name}
              {i === 1 && <b className="red">{issues.length}</b>}
            </button>
          ))}
        </nav>
        {tab === 0 && (
          <Simulator
            repo={repo}
            agent={agent}
            path={path}
            setAgent={setAgent}
            setPath={setPath}
            plan={plan}
          />
        )}
        {tab === 1 && (
          <Diagnostics
            issues={issues}
            simulate={(file) => {
              setPath(file);
              setTab(0);
            }}
          />
        )}
        {tab === 2 && (
          <Planner
            repo={repo}
            plan={plan}
            changeTarget={(t) => {
              setTarget(t);
              select(undefined);
            }}
            select={select}
            apply={(next) => {
              update(next);
              setAgent(target);
              setTab(0);
            }}
          />
        )}
        {tab === 3 && (
          <Editor
            repo={repo}
            paths={editable}
            path={editable.includes(editing) ? editing : editable[0]}
            choose={setEditing}
            update={update}
          />
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
