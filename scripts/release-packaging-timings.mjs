const prerequisites = [
  "Verify available Coven daemon package",
  "Verify tag matches stamped source",
  "Release web validated",
  "Create the release once",
  "Validate release Windows native behavior",
  ...["ubuntu-24.04", "windows-latest", "macos-15"].map(os => `Validate release runtime (${os})`),
];

export function packagingRows(jobs, attempt, seenJobs = new Set()) {
  const completed = prerequisites.map(name => jobs.find(job => job.name === name && job.conclusion === "success")?.completed_at);
  const ready = completed.every(Boolean) ? completed.sort().at(-1) : null;
  const rows = [];
  for (const job of jobs.filter(job => job.name.startsWith("Build macOS "))) {
    // The attempt endpoint includes retained successful jobs from earlier attempts.
    if (job.run_attempt !== attempt || seenJobs.has(job.id)) continue;
    if (job.id) seenJobs.add(job.id);
    const steps = job.steps ?? [];
    const upload = steps.find(step => step.name === "Upload macOS DMG to GitHub Release" && step.conclusion === "success");
    const interval = name => {
      const step = steps.find(entry => entry.name === name && entry.conclusion !== "skipped");
      return step ? [step.started_at, step.completed_at].map(time => time ?? "unrecorded").join(" to ") : null;
    };
    const failed = steps.find(step => step.conclusion === "failure");
    const eligible = ready && job.created_at ? [ready, job.created_at].sort().at(-1) : null;
    const queueSeconds = eligible && job.started_at ? (Date.parse(job.started_at) - Date.parse(eligible)) / 1000 : null;
    rows.push([job.name, attempt, job.labels?.join(", "), job.conclusion ?? job.status, ready, job.created_at, eligible, queueSeconds >= 0 ? queueSeconds : null, job.started_at, job.completed_at, interval("Build macOS DMG with custom release script"), interval("Verify macOS DMG is notarized"), upload?.completed_at, failed?.name]);
  }
  return rows;
}

export function packagingRecord(read, tag, commit) {
  const run = read(`actions/workflows/release.yml/runs?branch=${encodeURIComponent(tag)}&event=push&per_page=1`).workflow_runs[0];
  if (!run || run.head_sha !== commit) return "No matching final-tag push run recorded.";
  const rows = [];
  const seenJobs = new Set();
  const updater = [];
  for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
    const jobs = [];
    for (let page = 1; ; page++) {
      const result = read(`actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100&page=${page}`);
      jobs.push(...result.jobs);
      if (jobs.length >= result.total_count || result.jobs.length < 100) break;
    }
    rows.push(...packagingRows(jobs, attempt, seenJobs));
    const publication = jobs.find(job => job.run_attempt === attempt && job.name === "Publish updater manifest (latest.json)");
    if (publication) {
      const upload = publication.steps?.find(step => step.name === "Upload latest.json to GitHub Release");
      const available = upload?.conclusion === "success" ? upload.completed_at : null;
      updater.push(`- Attempt ${attempt} updater job ${publication.conclusion ?? publication.status}, upload ${upload?.conclusion ?? "unrecorded"}, available by ${available ?? "unrecorded"}.`);
    }
  }
  const assets = read(`releases/tags/${encodeURIComponent(tag)}`).assets;
  const lines = [
    `Final-tag run ${run.html_url}`,
    "",
    "| macOS job | Attempt | Runner labels | Result | Prerequisites complete | Job created | Eligible | Eligible to start (s) | Started | Finished | DMG build and signing | Notarization verification | DMG upload complete | First failed step |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(row => `| ${row.map(value => value ?? "unrecorded").join(" | ")} |`),
    "",
    ...(updater.length ? updater : ["- Updater publication attempt unrecorded."]),
    "",
    ...assets.filter(asset => asset.name === "latest.json" || /(?:dmg|app\.tar\.gz(?:\.sig)?)$/.test(asset.name)).map(asset => `- ${asset.name} last updated ${asset.updated_at ?? "unrecorded"}`),
  ];
  return lines.join("\n");
}
