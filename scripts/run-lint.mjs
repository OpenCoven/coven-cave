// Run the independent lint checks (design codemod drift, defined-token scan,
// test-clock consistency, security conventions, and the ESLint source pass) concurrently, printing
// each step's output deterministically in declared order.
//
// Usage: node scripts/run-lint.mjs [-- <source-lint-command...>]
// Default trailing command when omitted: pnpm lint:source.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sepIndex = process.argv.indexOf("--");
const trailing = sepIndex >= 0 ? process.argv.slice(sepIndex + 1) : ["pnpm", "lint:source"];
const [sourceCmd, ...sourceArgs] = trailing.length > 0 ? trailing : ["pnpm", "lint:source"];

const tasks = [
  {
    name: "check:security-policy",
    cmd: process.execPath,
    args: ["scripts/check-security-policy.mjs"],
  },
  {
    name: "codemod:design:check",
    cmd: process.execPath,
    args: ["scripts/codemods/tokenize-tsx-design.mjs", "--check"],
  },
  {
    name: "check:tokens:defined",
    cmd: process.execPath,
    args: ["scripts/design-system/token-reference-scan.mjs", "--check"],
  },
  {
    name: "check:test-clocks",
    cmd: process.execPath,
    args: ["scripts/check-test-clock-consistency.mjs"],
  },
  {
    name: "lint:source",
    cmd: sourceCmd,
    args: sourceArgs,
  },
];

function runTask(task) {
  return new Promise((resolve) => {
    const child = spawn(task.cmd, task.args, {
      cwd: root,
      env: process.env,
      shell: process.platform === "win32" && task.cmd !== process.execPath,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (err) => {
      resolve({ task, status: 1, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on("close", (code, signal) => {
      resolve({ task, status: code ?? (signal ? 1 : 0), stdout, stderr });
    });
  });
}

const results = await Promise.all(tasks.map(runTask));
let exitCode = 0;
for (const res of results) {
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0 && exitCode === 0) {
    exitCode = res.status;
    console.error(`✗ lint check failed: ${res.task.name}`);
  }
}
process.exit(exitCode);
