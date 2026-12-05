// Read-only decision used both before consumer verification and immediately before proposing.
import { execFileSync } from "node:child_process";
import { BRANCH_CAP } from "./enforce-branch-cap.mjs";

const version = process.argv[2];
const repository = process.env.GITHUB_REPOSITORY;
if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !repository?.includes("/")) {
  throw new Error("Expected a stable UI version and GITHUB_REPOSITORY.");
}
const branch = "bot/canonical-ui-" + version;
const get = (path, ...args) => execFileSync("gh", ["api", "-X", "GET", "repos/" + repository + path, ...args], {
  encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
}).trim();

const count = get("/pulls", "-f", "state=all", "-f", "head=" + repository.split("/")[0] + ":" + branch, "--jq", "length");
if (!/^\d+$/.test(count)) throw new Error("Could not read the existing proposal count.");
if (Number(count) > 0) {
  console.error("OpenCoven UI " + version + " already has a dependency PR.");
  console.log("existing");
} else {
  const names = get("/branches?per_page=100", "--paginate", "--jq", ".[].name").split("\n");
  if (!names.includes("main")) throw new Error("Could not establish Cave's current branch inventory.");
  if (names.includes(branch)) {
    console.log("recover");
  } else if (names.length >= BRANCH_CAP) {
    console.error("::notice::Deferred OpenCoven UI " + version + " until a repository branch slot is available.");
    console.log("deferred");
  } else {
    console.log("create");
  }
}
