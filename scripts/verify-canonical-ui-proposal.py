"""Identify the hosted run that opened a versioned Cave dependency PR."""
import argparse
import base64
from datetime import datetime
import hashlib
import json
import re
import subprocess
import sys

CAVE = "repos/OpenCoven/coven-cave"
WORKFLOW = ".github/workflows/sync-canonical-ui.yml"


class EvidenceError(ValueError):
    """The supplied run does not prove creation of the requested proposal."""


def require(condition, message):
    if not condition:
        raise EvidenceError(message)


def api(path, *, log=False):
    args = ["gh", "api", path]
    if log:
        args.append("--allow-escape-sequences")
    data = subprocess.check_output(args)
    return data.decode("utf-8", errors="replace") if log else json.loads(data)


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def created_in_step(log, step, pr):
    start = timestamp(step["started_at"])
    end = timestamp(step["completed_at"])
    for line in log.splitlines():
        when, _, content = line.partition(" ")
        if not content.startswith("{"):
            continue
        try:
            response = json.loads(content)
            logged = timestamp(when).replace(microsecond=0)
        except ValueError:
            continue
        if not isinstance(response, dict) or response.get("id") != pr["id"]:
            continue
        if (start <= logged <= end and response.get("created_at") == pr["created_at"]
                and response.get("url") == pr["url"]
                and response.get("head", {}).get("sha") == pr["head"]["sha"]
                and response.get("base", {}).get("ref") == "main"):
            return when
    raise EvidenceError("The proposal step has no creation response for this PR and head.")


def verify(version, number, run_id, event, attempt=None):
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "Supply a stable x.y.z version.")
    run_path = f"{CAVE}/actions/runs/{run_id}"
    current = api(run_path)
    attempt = attempt or current["run_attempt"]
    run = api(f"{run_path}/attempts/{attempt}")
    require(run["path"] == WORKFLOW and run["head_repository"]["full_name"] == "OpenCoven/coven-cave"
            and run["head_branch"] == "main", "Run is outside the Cave main sync workflow.")
    require(run["event"] == event, f"GitHub recorded {run['event']}, expected {event}.")
    require(event != "schedule" or attempt == 1, "A rerun needs separate evidence of unattended creation.")
    require(run["conclusion"] == "success", "The selected run attempt did not succeed.")
    pr = api(f"{CAVE}/pulls/{number}")
    require(pr["head"]["ref"] == f"bot/canonical-ui-{version}" and pr["base"]["ref"] == "main"
            and pr["head"]["repo"]["full_name"] == "OpenCoven/coven-cave",
            "The PR does not match this release branch and repository.")
    release = api(f"repos/OpenCoven/ui/releases/tags/ui-v{version}")
    require(release["immutable"] and not release["draft"] and not release["prerelease"]
            and timestamp(release["published_at"]) <= timestamp(run["run_started_at"]),
            "This attempt did not follow publication of the immutable stable release.")
    jobs = api(f"{run_path}/attempts/{attempt}/jobs?per_page=100")["jobs"]
    proposals = [job for job in jobs if job["name"] == "propose" and job["conclusion"] == "success"]
    require(len(proposals) == 1, "Expected one successful proposal job.")
    job = proposals[0]
    steps = {step["name"]: step for step in job["steps"] if step["conclusion"] == "success"}
    proposal = steps.get("Propose one checked update per release")
    require(proposal and "Verify the pinned consumer" in steps, "Missing completed consumer or proposal step.")
    require(timestamp(proposal["started_at"]) <= timestamp(pr["created_at"]) <= timestamp(proposal["completed_at"]),
            "GitHub created the PR outside this proposal step.")
    created = created_in_step(api(f"{CAVE}/actions/jobs/{job['id']}/logs", log=True), proposal, pr)

    asset = f"opencoven-ui-{version}.tgz"
    path = "vendor/opencoven-ui/" + asset
    head = pr["head"]["sha"]

    def at_head(file):
        return base64.b64decode(api(f"{CAVE}/contents/{file}?ref={head}")["content"])

    archive = at_head(path)
    digest = hashlib.sha256(archive).hexdigest()
    require([item["digest"] for item in release["assets"] if item["name"] == asset] == ["sha256:" + digest],
            "Cave's archive differs from the immutable release.")
    require(json.loads(at_head("package.json"))["dependencies"]["@opencoven/ui"] == "file:" + path,
            "The manifest does not select the verified archive.")
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(archive).digest()).decode()
    lock = at_head("pnpm-lock.yaml").decode()
    key = f"  '@opencoven/ui@file:{path}':\n"
    resolution = lock.partition(key)[2].splitlines()[:1]
    require(f"      '@opencoven/ui':\n        specifier: file:{path}\n" in lock and resolution and integrity in resolution[0]
            and f"tarball: file:{path}" in resolution[0], "The verified package entry is missing from the lock.")
    return {"pr": pr["html_url"], "head": head, "release": release["html_url"], "sha256": digest,
            "created": pr["created_at"], "creationResponseAt": created, "event": event,
            "attempt": attempt, "run": run["html_url"], "job": job["html_url"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("pr", type=int)
    parser.add_argument("run", type=int)
    parser.add_argument("--attempt", type=int)
    parser.add_argument("--event", choices=("schedule", "workflow_dispatch"), default="schedule")
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.version, args.pr, args.run, args.event, args.attempt), indent=2))
    except EvidenceError as error:
        sys.exit(str(error))
