// `pnpm performance:journeys [--only a,b] [--viewports desktop,phone]`: the
// isolated production browser gate for the core journeys (#6868). Same
// isolation as the shell and stream gates: allowlisted environment, synthetic
// state root, built production server owned by Playwright, evidence per
// invocation under artifacts/journey-performance/<invocation-id>/.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertIsolatedPerformanceBuild,
  buildBrowserPerformanceInvocation,
  launchPlaywright,
  prepareBrowserPerformanceInvocation,
} from "./browser-performance-launch.mjs";

const JOURNEYS = [
  "launch-to-first-message", "type-while-streaming", "switch-chats",
  "project-chat-from-projects", "recover-failed-turn", "palette-to-settings-and-back",
];
const VIEWPORTS = ["desktop", "phone"];
const USAGE = "Usage: pnpm performance:journeys [--only <journey,...>] [--viewports <desktop,phone>]";

function list(value, allowed, flag) {
  const items = (value ?? "").split(",").filter(Boolean);
  if (items.length === 0 || items.some((item) => !allowed.includes(item))) {
    throw new Error(`${flag} takes a comma-separated subset of: ${allowed.join(", ")}\n${USAGE}`);
  }
  return items;
}

export function parseJourneyArguments(args) {
  const parsed = { only: null, viewports: null };
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (flag === "--only" && parsed.only === null) parsed.only = list(value, JOURNEYS, flag);
    else if (flag === "--viewports" && parsed.viewports === null) parsed.viewports = list(value, VIEWPORTS, flag);
    else throw new Error(USAGE);
  }
  return parsed;
}

export function buildJourneyInvocation({ sourceEnv, stateRoot, artifactRoot, only, viewports }) {
  return buildBrowserPerformanceInvocation({
    sourceEnv, artifactRoot, spec: "tests/journey-performance.spec.ts",
    env: {
      CAVE_JOURNEY_PERFORMANCE: "1",
      CAVE_JOURNEY_STATE_ROOT: stateRoot,
      CAVE_JOURNEY_ARTIFACT_ROOT: artifactRoot,
      ...(only ? { CAVE_JOURNEY_ONLY: only.join(",") } : {}),
      ...(viewports ? { CAVE_JOURNEY_VIEWPORTS: viewports.join(",") } : {}),
    },
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { only, viewports } = parseJourneyArguments(process.argv.slice(2));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assertIsolatedPerformanceBuild(root);
  process.chdir(root);
  const { artifactRoot, stateRoot } = prepareBrowserPerformanceInvocation({
    root, gate: "journey-performance", record: { only, viewports },
  });
  const invocation = buildJourneyInvocation({ sourceEnv: process.env, stateRoot, artifactRoot, only, viewports });
  console.log(`Journey performance evidence: ${artifactRoot}`);
  await launchPlaywright(invocation);
}
