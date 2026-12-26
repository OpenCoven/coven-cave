import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const staged = process.argv.includes("--staged");
const requested = staged ? undefined : process.env.CAVE_POLICY_BASE;
function comparisonBase() {
  // Recovery checks out a branch tip instead of a synthetic merge.
  if (requested === "origin/main") return git("merge-base", "origin/main", "HEAD").trim();
  if (requested !== "HEAD^1") return requested;
  // Checkout downloads both parents. The freshness guard then fetches at
  // depth one, hiding ancestry from rev-parse but retaining the objects.
  const header = git("cat-file", "commit", "HEAD").split("\n\n", 1)[0];
  const parent = /^parent ([a-f0-9]{40})$/m.exec(header)?.[1];
  if (!parent) throw new Error("Cannot identify the PR base. Check out the merge commit at depth 2.");
  return parent;
}
const base = comparisonBase();
const args = staged ? ["--cached"] : base ? [base, "HEAD"] : ["HEAD"];
const raw = git("diff", "--raw", "--no-abbrev", "--no-renames", "--diff-filter=ACMT", "-z", ...args, "--").split("\0");
const files = [];
for (let i = 0; i + 1 < raw.length; i += 2) {
  const [, mode, oldId, newId] = raw[i].split(" ");
  if (mode.startsWith("100")) files.push([raw[i + 1], oldId, newId]);
}
if (!staged && !base) {
  for (const file of git("ls-files", "-oz", "--exclude-standard").split("\0")) {
    if (file) files.push([file]);
  }
}
let count = 0;
let additions;
for (const [file, oldId, newId] of files) {
  if (!/^(?:src|scripts|tests)\/.*\.[cm]?[jt]sx?$/.test(file) && !/^[^/]+\.[cm]?[jt]sx?$/.test(file)
      && !/^\.github\/(?:workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/.test(file)) continue;
  try {
    additions ??= (await import("./security-conventions.mjs")).additions;
    const before = oldId && !/^0+$/.test(oldId) ? git("cat-file", "blob", oldId) : "";
    if (!staged && !base && !lstatSync(file).isFile()) continue;
    const after = staged || base ? git("cat-file", "blob", newId) : readFileSync(file, "utf8");
    for (const { line, key, message } of additions(file, before, after)) {
      console.error(`${file}:${line ?? 1} [${key[0]}] ${message}`);
      process.exitCode = 1;
    }
    count++;
  } catch (error) {
    console.error(`${file}: policy check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
console.log(`Security conventions checked ${count} files (${staged ? "index" : base ? base + " to HEAD" : "working tree"}).`);
