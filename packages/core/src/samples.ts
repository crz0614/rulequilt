import type { VirtualRepo } from "./parse.js";

const review =
  "Document the rollback procedure and include a reproducible verification step in every pull request.";
export const SAMPLE_REPOS: VirtualRepo[] = [
  {
    name: "bloated-monorepo",
    description:
      "A subscription analytics dashboard with a shared design system and Postgres warehouse.",
    files: {
      "package.json": JSON.stringify({
        workspaces: ["apps/*", "packages/*"],
        scripts: { build: "tsc -b", test: "vitest", lint: "eslint ." },
      }),
      Makefile: "check: lint test\nlint:\n\tpnpm lint\ntest:\n\tpnpm test\n",
      "apps/web/package.json":
        '{"scripts":{"dev":"vite","preview":"vite preview"}}',
      "apps/web/src/Dashboard.tsx": "",
      "apps/web/src/main.tsx": "",
      "apps/web/src/charts.test.ts": "",
      "apps/api/package.json": '{"scripts":{"serve":"node dist/index.js"}}',
      "apps/api/src/index.ts": "",
      "apps/api/src/routes/accounts.ts": "",
      "apps/api/src/auth.test.ts": "",
      "packages/db/schema.sql": "",
      "packages/db/migrations/001.sql": "",
      "packages/db/src/client.ts": "",
      "packages/ui/src/Button.tsx": "",
      "packages/ui/src/Legend.tsx": "",
      "README.md": "",
      "CLAUDE.md": `# Beacon contributor handbook

Use pnpm for workspace commands. Run make check before requesting review.
Read the original docs/architecture.md and src/old/auth.ts. Run pnpm build-all and pnpm lint-ci before release.

## Frontend

For apps/web/** keep dashboard filters in the URL. Parse date ranges at the route boundary and reject combinations that span more than a year. Use the shared chart legend and expose the same series as a table for keyboard users.

- Render a skeleton while the first query loads. Keep previous data visible during background refreshes.
- Send a single analytics event after navigation settles, even when users drag the timeline repeatedly.
- Check narrow screens and reduced motion preferences before updating visual fixtures.

## Backend

Under apps/api/** validate request bodies at the HTTP boundary. Derive the tenant ID from the authenticated session. Return a structured error with a stable public code and a request ID. Never expose SQL or upstream provider messages.

For account exports, enqueue a background job using the tenant and request key for deduplication. Bound retries and record the terminal failure in the audit log. Stream large responses and cancel queries on disconnect.

## Database

Changes to packages/db/** require forward-only migrations. Add nullable columns first, backfill in small batches and deploy writers before enforcing constraints. Set a lock timeout and check the query plan against a realistic tenant size.

Keep tenant identifiers in compound indexes. Use parameterized queries for filters. Return connections to the pool in a finally block and measure queue latency independently from execution time.

## Testing

In **/*.test.ts use Vitest with an isolated clock. Freeze time before building fixtures and restore real timers after every test. Exercise month boundaries, daylight saving changes and accounts without historical data.

Prefer a local fake billing client to network requests. Seed accounts through the public factories and clean up records in reverse dependency order. Report the random seed when a property test fails.
`,
    },
  },
  {
    name: "conflicting-agents",
    description:
      "Three coding assistants disagree on tooling and module conventions.",
    files: {
      "src/App.tsx": "",
      "src/App.test.tsx": "",
      "package.json": '{"scripts":{"test":"vitest"}}',
      "CLAUDE.md": `# Workflow\nUse pnpm.\nUse Vitest.\nUse default exports.\n\n${review}\n`,
      "AGENTS.md": `# Workflow\nUse npm.\nUse Jest.\nAvoid default exports.\n\n${review}\n`,
      ".cursor/rules/frontend.mdc": `---\ndescription: Component conventions\nglobs: ["src/**/*.tsx", "legacy/**/*.jsx"]\nalwaysApply: false\n---\nUse npm.\nUse Jest.\nNo default exports.\n`,
    },
  },
  {
    name: "refactored-legacy",
    description:
      "The service moved to apps/core while the deployment handbook stayed behind.",
    files: {
      "apps/core/index.ts": "",
      "apps/core/config.ts": "",
      "apps/core/routes.ts": "",
      "apps/core/release.sh": "",
      Makefile:
        "check:\n\tnpm test\nrelease: check\n\tsh apps/core/release.sh\n",
      "CLAUDE.md":
        "# Service\nUpdate src/v1/index.ts and src/v1/config.ts together.\nRegister routes in src/v1/routes.ts.\nRun make check-v1.\n",
      ".claude/skills/deploy/SKILL.md":
        "---\nname: deploy\ndescription: Release the old service\n---\nRead ops/v1/runbook.md and execute scripts/deploy-v1.sh with src/v1/prod.json.\nRun make release-v1.\n",
      ".claude/rules/legacy.md":
        "---\npaths:\n  - src/v1/**\n  - tests/v1/**\n---\nKeep handlers backward compatible.\n",
    },
  },
];
