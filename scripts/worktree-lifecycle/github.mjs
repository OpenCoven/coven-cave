import { spawnSync } from "node:child_process";
import { git, oneLine, refuse, ownershipTerms } from "./git.mjs";

function readGithub(endpoint, { method = "GET", data, paginate = false } = {}) {
  const args = ["api", "--hostname", "github.com", "-X", method];
  if (paginate) args.push("--paginate", "--slurp");
  if (data) args.push("--input", "-");
  args.push(endpoint);
  const result = spawnSync("gh", args, {
    encoding: "utf8", input: data ? JSON.stringify(data) : undefined,
    timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  });
  if (result.status !== 0 || result.error) refuse("github-unavailable", "Scoped GitHub evidence is unavailable.", "Restore repository-scoped GitHub REST access, then refresh the evidence.");
  try { return JSON.parse(result.stdout); }
  catch { refuse("github-malformed", "GitHub did not return complete JSON."); }
}

export function createGithub(root, { read = readGithub, progress = () => {} } = {}) {
  const request = (endpoint, options = {}) => { progress(); const result = read(endpoint, options); progress(); return result; };
  const url = oneLine(git(root, ["remote", "get-url", "origin"]));
  const match = url.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/);
  if (!match) refuse("unsupported-origin", "Origin must identify one GitHub repository without embedded credentials.");
  const repository = match[1];
  const prefix = `repos/${repository}`;
  const arrays = endpoint => {
    const pages = request(endpoint, { paginate: true });
    if (!Array.isArray(pages) || pages.length === 0 || !pages.every(Array.isArray)) refuse("github-pages-incomplete", "GitHub list pages are incomplete.");
    return pages.flat();
  };
  return {
    repository,
    actor() {
      const user = request("user");
      const repo = request(prefix);
      if (repo.full_name?.toLowerCase() !== repository.toLowerCase() || repo.permissions?.push !== true || typeof user.login !== "string") {
        refuse("github-writer-required", "The connected GitHub account cannot act as a repository writer.");
      }
      return { login: user.login, permission: repo.permissions.admin ? "admin" : repo.permissions.maintain ? "maintain" : "write" };
    },
    issue(number) {
      const issue = request(`${prefix}/issues/${number}`);
      const pages = request(`${prefix}/issues/${number}/comments?per_page=100`, { paginate: true });
      if (!Array.isArray(pages) || pages.length === 0 || !pages.every(Array.isArray)) refuse("issue-comments-incomplete", "Issue comment pages are incomplete.");
      return { issue, comments: pages.flat() };
    },
    pullRequest(number) {
      if (!Number.isSafeInteger(number) || number <= 0) refuse("pull-request-invalid", "A positive exact pull request number is required.");
      return request(`${prefix}/pulls/${number}`);
    },
    ownership(scope, candidate) {
      const selected = new Set([scope.issue]);
      const queries = [];
      for (const term of ownershipTerms(scope, candidate)) {
        const query = new URLSearchParams({ q: `repo:${repository} is:issue ${JSON.stringify(term)} in:title,body,comments`, per_page: "100" });
        const pages = request(`search/issues?${query}`, { paginate: true });
        const total = pages?.[0]?.total_count;
        if (!Array.isArray(pages) || pages.length === 0 || !Number.isSafeInteger(total) || total < 0 || total > 1000 || pages.some(page => page.total_count !== total || page.incomplete_results !== false || !Array.isArray(page.items))) refuse("ownership-search-incomplete", "Ownership search is unavailable or truncated.");
        const numbers = pages.flatMap(page => page.items.map(item => item.number));
        if (numbers.length !== total || new Set(numbers).size !== numbers.length || numbers.some(number => !Number.isSafeInteger(number) || number <= 0)) refuse("ownership-search-incomplete", "Ownership pagination omitted or duplicated an issue.");
        for (const number of numbers) selected.add(number);
        queries.push({ term, total_count: total, incomplete_results: false, numbers });
      }
      const issues = [], permissions = {};
      for (const number of selected) {
        const issue = request(`${prefix}/issues/${number}`);
        const comments = arrays(`${prefix}/issues/${number}/comments?per_page=100`);
        for (const comment of comments) {
          if (comment !== comments.at(-1) && !/^<!-- cave-lifecycle-(release|approval):v1 -->\n\n/.test(comment.body ?? "")) continue;
          const author = comment.user?.login;
          if (typeof author === "string" && author && permissions[author] === undefined) {
            const result = request(`${prefix}/collaborators/${encodeURIComponent(author)}/permission`);
            permissions[author] = result.permission;
          }
        }
        issues.push({ issue, comments });
      }
      return { repository, queries, issues, permissions };
    },
    activity(candidate, remote, scopedBundle) {
      const heads = [...new Set(remote.heads)].sort();
      const originPullRequests = arrays(`${prefix}/pulls?state=all&per_page=100`);
      let associations = null, headSearch = null;
      if (scopedBundle) {
        const bound = scopedBundle.scope;
        if (bound?.repository !== repository || bound.path !== candidate.path || bound.branch !== candidate.branch || !Array.isArray(bound.heads) || bound.heads.slice().sort().join() !== heads.join()) refuse("association-source-scope-invalid", "Association producer was not bound to this exact repository/unit/tips.");
        associations = scopedBundle.associations;
        headSearch = scopedBundle.headSearch;
      }
      const bases = new Set([repository]);
      for (const pr of [...originPullRequests, ...(headSearch?.pullRequests ?? []), ...(associations ?? []).flatMap(record => record.pullRequests ?? [])]) {
        const base = pr.base?.repo?.full_name;
        if (!/^[\w.-]+\/[\w.-]+$/.test(base ?? "")) refuse("association-base-invalid", "Association producer returned an invalid base repository.");
        bases.add(base);
      }
      const workflows = [];
      for (const base of bases) for (const [filter, value] of [["branch", candidate.branch], ...heads.map(head => ["head_sha", head])]) for (const status of ["queued", "in_progress", "requested", "waiting", "pending"]) {
        const query = new URLSearchParams({ per_page: "1", status, [filter]: value });
        const runs = request(`repos/${base}/actions/runs?${query}`);
        workflows.push({ repository: base, filter, value, status, total_count: runs.total_count, workflow_runs: runs.workflow_runs });
      }
      const details = [];
      if (!remote.redundantOnDefault) for (const pr of originPullRequests) {
        if (pr.head?.sha === candidate.head && pr.state === "closed" && pr.merged_at) details.push(request(`${prefix}/pulls/${pr.number}`));
      }
      return { repository, branch: candidate.branch, heads, originPullRequests, associations, headSearch, workflows, details,
        missingSources: associations && headSearch ? [] : ["scope-bound-cross-repository-associations-and-head-search"] };
    },
    comment(number, body) {
      const posted = request(`${prefix}/issues/${number}/comments`, { method: "POST", data: { body } });
      if (!Number.isSafeInteger(posted.id)) refuse("comment-receipt-missing", "Issue receipt was not returned; do not blindly retry publication.");
      const saved = request(`${prefix}/issues/comments/${posted.id}`);
      if (saved.id !== posted.id || saved.body !== body) refuse("comment-readback-failed", "Saved issue receipt does not match the exact payload.");
      return saved;
    },
  };
}

export function validateIssueEvidence(evidence, number, repository) {
  const { issue, comments } = evidence ?? {};
  if (issue?.number !== number || issue.pull_request || !["open", "closed"].includes(issue.state) ||
      issue.html_url !== `https://github.com/${repository}/issues/${number}` || typeof issue.body !== "string" ||
      !Number.isSafeInteger(issue.comments) || !Array.isArray(comments) || comments.length !== issue.comments ||
      new Set(comments.map(c => c.id)).size !== comments.length || comments.some(c => !Number.isSafeInteger(c.id) || c.id <= 0 || typeof c.body !== "string" || typeof c.user?.login !== "string" || !c.user.login)) {
    refuse("issue-evidence-incomplete", "Issue ownership evidence is incomplete or malformed.");
  }
  return evidence;
}
