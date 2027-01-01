export * from "./parse.js";
export * from "./engine.js";
export * from "./audit.js";
export * from "./plan.js";
export * from "./samples.js";

import { diagnose } from "./audit.js";
import { discoverInstructions, analyzeCost } from "./engine.js";
import { createSplitPlan } from "./plan.js";
import type { VirtualRepo } from "./parse.js";

export function analyzeRepo(repo: VirtualRepo) {
  const instructions = discoverInstructions(repo);
  return {
    name: repo.name,
    instructions,
    diagnostics: diagnose(repo, instructions),
    cost: analyzeCost(repo, instructions),
    splitPlan: createSplitPlan(repo, { target: "claude" }),
  };
}
export type RepoAnalysis = ReturnType<typeof analyzeRepo>;
