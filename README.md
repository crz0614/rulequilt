# rulequilt

**See which instructions your coding agents actually load, catch repo drift and contradictions, and split bloated `CLAUDE.md` / `AGENTS.md` / `.cursor` rules where they belong.**

[Live Web Workbench (100% browser-local)](https://crz0614.github.io/rulequilt/)

---

## Why rulequilt exists

Repository instruction files start small and quietly turn into 3,000+ token dumping grounds:

- Every time a coding agent opens a backend file, it still pays for your frontend CSS rules, database migration checklists, and release procedures.
- Refactors leave behind dead file paths, renamed `package.json` scripts, stale `Makefile` targets, and frontmatter globs that match zero files.
- Teams running Claude Code, Cursor, Codex, and Copilot side by side end up with contradicting directives (`pnpm` vs `npm`, `vitest` vs `jest`, opposing export rules) and duplicated paragraphs across nested files.

**rulequilt** is a deterministic, zero-API-key instruction simulator, drift auditor, and refactoring workbench. It runs locally as a CLI or entirely inside your browser with zero uploads.

---

## What it does

1. **Path-Aware Instruction Simulator**
   Pick an agent (`claude`, `cursor`, `codex`, `copilot`) and any file in your repo to see the exact stack of loaded instruction files, why each loaded (`root-always`, `ancestor-dir`, `glob-match`, `always-apply`, `import`), which conditional files were skipped, and which sections are irrelevant noise for that file.
2. **Repository-Backed Drift Detection**
   Cross-checks every instruction file against your real directory tree, `package.json` scripts (root + workspaces), and `Makefile` targets:
   - **Dead paths** with fuzzy *"Did you mean?"* suggestions (ignoring placeholders, URLs, and example blocks).
   - **Ghost commands** (`npm run`, `pnpm`, `yarn`, `bun run`, `make`) that no longer exist.
   - **Unmatched globs** in `.claude/rules/*.md`, `.cursor/rules/*.mdc`, or `.github/instructions/*.instructions.md` frontmatter that match zero files.
3. **Scope-Aware Contradictions & Duplicates**
   Flags conflicting package manager, test runner, formatter, and explicit opposite directives across files that are co-loaded for at least one real repo file—showing both locations and an example affected file—plus normalized duplicate paragraphs.
4. **Context Cost Attribution**
   Estimates always-loaded vs. conditional tokens and ranks sections by wasted exposure across files outside their directory scope.
5. **Interactive Split Planner & Unified Diff Export**
   Suggests moving directory-scoped sections out of root `CLAUDE.md` / `AGENTS.md` / `.cursorrules` into `.claude/rules/<scope>.md` (with `paths:` frontmatter) or `.cursor/rules/<scope>.mdc` (with `globs:` and `alwaysApply: false`), previews exact Before → After token savings, and outputs a reviewable unified diff (`.patch`).

---

## Quickstart

### Browser Workbench (zero install)

Open **[crz0614.github.io/rulequilt](https://crz0614.github.io/rulequilt/)** to try 3 built-in sample repos in one click, or click **Load Local Folder** to inspect your own repository entirely client-side.

### CLI

```bash
git clone https://github.com/crz0614/rulequilt.git
cd rulequilt
npm install
npm run build

# Scan the current repository for drift, contradictions, and context cost
node packages/cli/bin/rulequilt.js scan .

# Fail CI when errors (dead paths, ghost commands, contradictions) are found
node packages/cli/bin/rulequilt.js scan . --fail-on-error --json

# Simulate exactly what Claude Code loads when editing a specific file
node packages/cli/bin/rulequilt.js simulate apps/api/src/routes/accounts.ts --agent claude

# Preview a split plan and emit a unified diff patch
node packages/cli/bin/rulequilt.js plan . --target claude --patch

# Export a self-contained static HTML report
node packages/cli/bin/rulequilt.js report . --out rulequilt-report.html
```

Supported instruction formats:

- **Claude Code**: `CLAUDE.md`, `.claude/CLAUDE.md`, nested `**/CLAUDE.md`, `.claude/rules/**/*.md`, `@path` imports
- **Codex / Cross-Agent**: `AGENTS.md`, nested `**/AGENTS.md`
- **Cursor**: `.cursorrules`, `.cursor/rules/**/*.mdc`
- **GitHub Copilot**: `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md`
- **Skills**: `**/SKILL.md` (audited for drift and cost; treated as on-demand in simulation)

---

## Architecture

```text
packages/core/   Pure TypeScript engine (zero runtime deps, Node + browser safe)
                 parser, glob matcher, simulator, drift/contradiction auditor, split planner
packages/cli/    Zero-runtime-dependency Node CLI (scan, simulate, plan, report)
apps/web/        100% browser-local Vite + React workbench deployed to GitHub Pages
```

### Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm run dev -w apps/web
```

---

## License

[MIT](./LICENSE) © 2027 Vesper Chen
