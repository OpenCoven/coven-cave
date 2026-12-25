# String handling and validation workflows

Run `pnpm check:security-policy` at the repository root for tracked changes since HEAD and untracked source files. Run `pnpm check:security-policy --staged` to check the exact next commit. Diagnostics name the path, rule and suggested change. A workflow diagnostic names the job and points to the file start.

The Git hook runs after the existing secret checks. Install it with `bash scripts/install-git-hooks.sh` and install dependencies with `pnpm install --frozen-lockfile`. A checkout missing the toolchain warns and retains the Git-only checks. The PR gate always installs pinned dependencies and invokes the policy through `pnpm lint`.

## Choose the operation first

- Prefer literal operations such as `includes`, `startsWith`, `split` and `replaceAll`. Keep regex literals to one level of unbounded repetition. For a literal fragment in a RegExp template, call `escapeRegExp(value)` from `src/lib/string-literals.ts` outside character classes and away from adjacent escapes. Prefer a fixed pattern when the structure is known.
- For HTML text or a quoted HTML attribute, pass raw input once to `escapeHtml`. In React use normal text interpolation. Use URLSearchParams for query parameters and JSON.stringify for JSON. These contexts have different encodings. In named escape and encode helpers, literal substitutions must handle every occurrence. Test repeated punctuation, empty input and Unicode.
- For candidate builds use the pinned setup and isolated pnpm store in the reusable full-validation workflow. Reuse its YAML anchors within that file. Do not introduce cache publishers, cache-enabled setup actions or the caching Cave Node composite into validation jobs. Keep credential persistence off and permissions minimal. A restore-only step still requires review of the source and contents.

## Maintenance

The policy compares syntax in root JS/TS files and under src, scripts and tests, plus parsed workflow and composite action YAML. It counts existing uses per path and expression or job configuration. Adding a copy fails. Removing one lowers the allowance on the next merge. Renames are new paths. There is no suppression list. To change a convention, include the rationale and positive and negative cases in scripts/security-policy.test.mjs. Run `node --test scripts/security-policy.test.mjs scripts/codeql-workflow.test.mjs` and the CI path and release workflow tests.

PR lint compares the checked-out merge commit with its first parent. Recovery runs use the merge base with origin/main. Reproduce a merge check from the checked-out merge commit with `CAVE_POLICY_BASE=HEAD^1 pnpm check:security-policy`. Use a clean environment for normal local runs. The checker reads Git blobs and parses syntax without evaluating the changed source.

These conventions cover specific syntax and common setup actions. They cannot prove match complexity, follow data through variables, establish the correct output context or inspect arbitrary external actions. Keep reviewing changes and retain [CodeQL](../codeql.md) on main and weekly under #6808. Add regression cases when a new convention is justified.
