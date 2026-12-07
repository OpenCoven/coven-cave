# One-shot stdout UTF-8 decoding

Status: proposed small repair for #6303; user approval pending. This document does not authorize implementation, a new runner, delivery or native cleanup changes. The source-bound audit is [the one-shot counterexample receipt](../evidence/2026-10-31-oneshot-counterexamples.json). Its split-character case fails on current source. The full original #6303 objective remains incomplete.

## Intent and existing behavior

Preserve the text of complete UTF-8 stdout when the operating system divides a multibyte character between data events. The current helper appends each chunk's independent toString(utf8) result, so valid output can contain replacement characters solely because of chunk boundaries. Existing callers consume a string, and the helper explicitly permits partial output on cancellation. All three inspected callers independently check cancellation before success/write. This change preserves those behaviors rather than deciding the separate complete-result policy.

## Approach

Recommended by the agent, pending the user's choice and approval: use Node's existing StringDecoder pattern, already used in other process collectors in this repository. Create one utf8 decoder per spawnOneShot operation, append decoder.write for each stdout chunk, and append decoder.end exactly once in the existing guarded finish path. Ignore subsequent stdout data after settlement, so late events cannot write into an ended decoder. Keep stdout byte order and retain Node's replacement behavior for malformed or incomplete final input; strict protocol rejection would be a separate policy change.

The alternative is retaining every raw chunk and decoding their concatenation on close. It preserves valid split characters but adds raw collection and final concatenation alongside the existing unbounded output; it does not fit the direction toward bounded collectors. Migrating this helper wholesale to a shared runner belongs to the larger lifecycle design and requires normal-result and native ownership qualification. Neither alternative is selected by the user. A decoder introduces no new execution abstraction or dependency.

## Scope and verification

Keep the command, fixed/launch argument arrays, environment composition, cwd, stdio, returned string, existing error/nonzero/abort settlement and caller checks unchanged. Canonical controlled regressions should cover every split point of valid multibyte text, single-byte chunks, ordinary ASCII, empty output, final incomplete bytes, settlement through error/close, duplicate settlement and late data. Compare valid complete output with decoding the complete byte sequence once. Preserve initial failures and run the affected canonical collector/caller tests with user-state and provider dependencies stubbed or owned.

Refresh the current manifest's source/dependency bindings after code changes, preserve prior contracts as historical when their source context changes, and rerun registration and strict proof. Renew affected source-only witness evidence if scanner/tooling or its recorded inputs change. Do not promote any runtime dimension from decoding tests alone.

## Remaining requirements

This small repair does not add an output cap, a deadline, stream-error policy, descendant cleanup, executable identity or Windows connected-pipe owner/ACL support. The seven first-failing assertions in the audit remain distinct; only the split valid UTF-8 failure is addressed here. The output-limit and complete-result decisions must remain caller-aware. Native-owner and actual Windows execution prerequisites remain required for the complete objective. No release, daemon change, real-user state change, commit, push or merge is authorized.
