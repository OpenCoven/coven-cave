#!/usr/bin/env bash
set -euo pipefail
: "${GH_TOKEN:?Configure the repository-scoped sync identity to trigger consumer PR checks}"
branch="bot/canonical-ui-$VERSION"
existing=$(gh api -X GET "repos/$GITHUB_REPOSITORY/pulls" -f state=all -f head="${GITHUB_REPOSITORY_OWNER}:$branch" --jq 'length')
[[ "$existing" = 0 ]] || exit 0
gh auth setup-git
git add vendor/opencoven-ui package.json pnpm-lock.yaml
remote_heads="$RUNNER_TEMP/ui-remote-heads"
git ls-remote --heads origin | cut -f2 > "$remote_heads"
if grep -Fxq "refs/heads/$branch" "$remote_heads"; then
  # A prior job may have pushed successfully before PR creation failed.
  git fetch --depth=2 origin "refs/heads/$branch"
  release_tip=$(git rev-parse FETCH_HEAD)
  # Compare file names, modes and complete blob IDs including binary release assets.
  git diff --cached --raw --no-abbrev --no-renames -z HEAD > "$RUNNER_TEMP/expected-ui.diff"
  git diff --raw --no-abbrev --no-renames -z "$release_tip^" "$release_tip" > "$RUNNER_TEMP/pushed-ui.diff"
  cmp "$RUNNER_TEMP/expected-ui.diff" "$RUNNER_TEMP/pushed-ui.diff"
  # Reject unrelated commits below an otherwise matching tip.
  if [[ "$(git rev-parse --is-shallow-repository)" = true ]]; then
    git fetch --unshallow origin main
  fi
  git merge-base --is-ancestor "$release_tip^" HEAD
else
  # The repository rolls back new branches above its cap. A future scheduled
  # run can still propose this version after an existing branch is retired.
  limit=$(cd "$(dirname "$0")" && node --input-type=module -e 'import { BRANCH_CAP } from "./enforce-branch-cap.mjs"; console.log(BRANCH_CAP)')
  count=$(wc -l < "$remote_heads")
  if (( count >= limit )); then
    echo "::notice::Deferred OpenCoven UI $VERSION until a repository branch slot is available."
    exit 0
  fi
  git switch -c "$branch"
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git commit -m "chore(ui): consume OpenCoven UI $VERSION"
  git push origin "HEAD:refs/heads/$branch"
fi
gh api -X POST "repos/$GITHUB_REPOSITORY/pulls" -f base=main -f head="$branch" -f title="Consume OpenCoven UI $VERSION" -f body="Update the pinned shared components and theme to the verified OpenCoven UI $VERSION release. The consumer build and UI consistency checks passed before this proposal."
