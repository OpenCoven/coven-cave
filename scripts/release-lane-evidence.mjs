import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repository = "OpenCoven/coven-cave";
const lanes = [...Array.from({length: 6}, (_, index) => `shard-${index + 1}`), "agentic"];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const command = (name, args) => execFileSync(name, args, { encoding: "utf8", timeout: 60000 }).trim();
const api = route => JSON.parse(command("gh", ["api", `repos/${repository}/${route}`]));
const additionalJobs = {
  "web-static": "full-validation / Validate candidate frontend / Web checks",
  "windows-native": "full-validation / Validate candidate Windows native behavior",
};
const jobName = lane => additionalJobs[lane] ?? browserJob(lane);
const browserJob = lane => lane === "agentic" ? "full-validation / Validate candidate E2E (agentic)" : `full-validation / Validate candidate E2E (${lane.slice(6)}/6)`;

function identity(lane, env) {
  if ((!lanes.includes(lane) && !additionalJobs[lane]) || !env.ImageVersion || !env.GITHUB_WORKFLOW_SHA) throw new Error("Missing browser environment identity");
  const common = {lane, source: command("git", ["rev-parse", "HEAD"]), workflow: env.GITHUB_WORKFLOW_SHA, runner: env.ImageVersion};
  if (lane === "windows-native") return {...common, rust: command("rustc", ["-vV"]), cargo: command("cargo", ["-V"]), lock: digest(readFileSync("src-tauri/Cargo.lock"))};
  if (lane === "web-static") return {...common, node: process.version, pnpm: command("pnpm", ["--version"]), lock: digest(readFileSync("pnpm-lock.yaml"))};
  const version = JSON.parse(readFileSync("node_modules/@playwright/test/package.json")).version;
  return {
    ...common,
    node: process.version, pnpm: command("pnpm", ["--version"]),
    image: command("docker", ["image", "inspect", "--format", "{{.Id}}", `mcr.microsoft.com/playwright:v${version}-noble`]),
    lock: digest(readFileSync("pnpm-lock.yaml")), agentic: env.NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS ?? "",
  };
}

export function candidateArtifacts({run, jobs, artifacts, commit, runId, tag, event, workflow, requested}) {
  if (event !== "push" || workflow !== commit || run.head_sha !== commit || run.event !== "push" ||
      run.path !== ".github/workflows/release-candidate.yml" || run.repository?.full_name !== repository ||
      String(run.id) !== runId || run.head_branch !== tag || run.status !== "completed" || run.conclusion !== "success") return null;
  if (!run.referenced_workflows?.some(ref => ref.path.startsWith(repository + "/.github/workflows/full-validation.yml@") && ref.sha === commit)) return null;
  const attemptStart = Date.parse(run.run_started_at);
  if (!Number.isFinite(attemptStart)) return null;
  const result = {};
  for (const lane of additionalJobs[requested] ? [...lanes, requested] : lanes) {
    const matches = jobs.filter(job => job.name === jobName(lane));
    const items = artifacts.filter(a => a.name === `${additionalJobs[lane] ? "validation" : "playwright-evidence"}-${lane}-${runId}-${run.run_attempt}`);
    if (matches.length !== 1 || matches[0].run_attempt !== run.run_attempt || matches[0].conclusion !== "success" || matches[0].status !== "completed" ||
        items.length !== 1 || items[0].expired !== false || !/^sha256:[0-9a-f]{64}$/.test(items[0].digest) ||
        items[0].workflow_run?.id !== run.id || items[0].workflow_run?.head_sha !== commit) return null;
    const job = matches[0];
    if (job.head_sha !== commit || job.run_id !== run.id || !(Date.parse(job.started_at) >= attemptStart)) return null;
    const requiredSteps = lane === "windows-native" ? ["Run ./.workflow-tooling/.github/actions/validate-windows-native", "Test Windows upgrade diagnostics fixture"] :
      lane === "web-static" ? ["Run node scripts/check-conflict-markers.mjs", "Run pnpm lint", "Run pnpm typecheck", "Run pnpm check:tests-wired"] :
      ["Load evidence checker from the workflow revision", "Preserve Playwright execution evidence"];
    if (!requiredSteps.every(name => job.steps?.some(step => step.name === name && step.conclusion === "success"))) return null;
    result[lane] = items[0];
  }
  return result;
}

function reuse(lane, env) {
  const runId = env.CANDIDATE_RUN;
  if (!/^\d+$/.test(runId) || env.GITHUB_EVENT_NAME !== "push") return false;
  const route = `actions/runs/${runId}`;
  const run = api(route);
  const jobs = api(`${route}/attempts/${run.run_attempt}/jobs?per_page=100`);
  const artifacts = api(`${route}/artifacts?per_page=100`);
  if (jobs.total_count !== jobs.jobs.length || artifacts.total_count !== artifacts.artifacts.length) return false;
  const expected = identity(lane, env);
  const eligible = candidateArtifacts({run, jobs: jobs.jobs, artifacts: artifacts.artifacts, commit: expected.source, workflow: expected.workflow, event: env.GITHUB_EVENT_NAME, runId, tag: env.CANDIDATE_TAG, requested: lane});
  if (!eligible) return false;
  const artifact = eligible[lane];
  const archive = execFileSync("gh", ["api", `repos/${repository}/actions/artifacts/${artifact.id}/zip`], {timeout: 60000, maxBuffer: 32 * 1024 * 1024});
  return verifyArchive(archive, artifact.digest, expected, runId, run.run_attempt);
}

export function verifyArchive(archive, expectedDigest, expected, runId, attempt) {
  const lane = expected.lane;
  if (`sha256:${digest(archive)}` !== expectedDigest) return false;
  const directory = mkdtempSync(path.join(tmpdir(), "cave-rc-evidence-"));
  try {
    const zip = path.join(directory, "artifact.zip");
    writeFileSync(zip, archive);
    // Hosted Windows images may lack unzip. Read only the small JSON members
    // with Python's standard library and never extract archive-supplied paths.
    const reader = `import json, re, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    def one(pattern):
        matches = [entry for entry in archive.infolist() if re.fullmatch(pattern, entry.filename)]
        if len(matches) != 1 or matches[0].file_size > 1024 * 1024:
            return None
        return json.loads(archive.read(matches[0]))
    print(json.dumps([one(r"environment[.]json"), one(r"run-[\\w-]+/summary[.]json")]))`;
    const [saved, summary] = JSON.parse(command(process.platform === "win32" ? "python" : "python3", ["-c", reader, zip]));
    if (!saved || !Object.entries(expected).every(([key, value]) => saved[key] === value)) return false;
    if (saved.runId !== runId || saved.attempt !== String(attempt)) return false;
    if (additionalJobs[lane]) return true;
    if (!summary) return false;
    const args = lane === "agentic" ? ["tests/agentic-enhance.spec.ts","tests/research-desk-tabs.spec.ts","--project=desktop","--workers=1","--no-deps"] : [`--shard=${lane.slice(6)}/6`,"--workers=1"];
    return summary.counts?.executed > 0 && summary.counts.unexpected === 0 &&
      summary.collectionExit?.status === 0 && summary.executionExit?.status === 0 &&
      summary.passed === true && summary.phase === "complete" && summary.planned > 0 &&
      summary.workflowSha === expected.source && summary.workflowDefinitionSha === expected.workflow &&
      summary.runId === runId && summary.runAttempt === String(attempt) && JSON.stringify(summary.arguments) === JSON.stringify(args);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, lane] = process.argv.slice(2);
  if (mode === "record") {
    const file = additionalJobs[lane] ? "environment.json" : "playwright-evidence/environment.json";
    writeFileSync(file, JSON.stringify({...identity(lane, process.env), runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT}));
  } else if (mode === "reuse") {
    let verified = false;
    try { verified = reuse(lane, process.env); } catch (error) { console.log("Candidate evidence unavailable:", error.message); }
    console.log(`${lane}: ${verified ? "reuse verified candidate execution" : "execute release validation"}`);
    writeFileSync(process.env.GITHUB_OUTPUT, `verified=${verified}\n`, {flag: "a"});
  } else throw new Error("Expected record or reuse");
}
