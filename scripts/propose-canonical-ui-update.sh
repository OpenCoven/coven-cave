#!/usr/bin/env bash
set -euo pipefail
: "${GH_TOKEN:?Configure the repository-scoped sync identity to trigger consumer PR checks}"
branch="bot/canonical-ui-$VERSION"
state=$(node "$(dirname "$0")/canonical-ui-proposal-state.mjs" "$VERSION")
case "$state" in
  existing|deferred) exit 0 ;;
  create|recover) ;;
  *) exit 1 ;;
esac

gh auth setup-git
git add vendor/opencoven-ui package.json pnpm-lock.yaml
if [[ "$state" = recover ]]; then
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
  git switch -c "$branch"
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git commit -m "chore(ui): consume OpenCoven UI $VERSION"
  git push origin "HEAD:refs/heads/$branch"
fi
gh api -X POST "repos/$GITHUB_REPOSITORY/pulls" -f base=main -f head="$branch" -f title="Consume OpenCoven UI $VERSION" -f body="Update the pinned shared components and theme to the verified OpenCoven UI $VERSION release. The consumer build and UI consistency checks passed before this proposal."
