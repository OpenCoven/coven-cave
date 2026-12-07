# Process Output Redaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task in the existing owned worktree. Do not spawn another implementer or change the approved execution scope.

**Goal:** Prevent bounded process-output eviction from exposing credential fragments while preserving the safe tail, byte cap, UTF8 handling and explicit raw-output mode required by #6303.

**Architecture:** Extend the existing secret-redaction foundation with an incremental adapter before BoundedProcessOutput evicts input. Share lexical rules with the existing whole-text redactor; retain bounded continuation state rather than secret values, emit one redaction marker per sensitive value, and resume ordinary output at its confirmed terminator. Keep the existing raw UTF8 tail path for `redact: false`.

**Tech stack:** Existing TypeScript, StringDecoder, node:test and secret-redaction helpers; no dependency or process runner.

**Spec:** [Original boundary plan](2026-10-29-process-boundary-proof.md), #6303 output/confidentiality contracts, and the failing source-bound output-context receipt. This is a proposed local implementation plan, not completed implementation, native cleanup approval or platform acceptance.

## Global constraints

Keep all work local and uncommitted in the preserved #6303 recovery worktree. Preserve #6305, foreign worktrees, native/daemon source, real credentials and user state. Test only synthetic strings and owned in-memory streams; do not execute the native descendant fixture while qualifying this parser.

Returned-text bounds and retained-state bounds are separate assertions. Neither proves a hard CPU bound, whole-process heap cap, transport settlement, arbitrary secret detection or complete process-boundary acceptance. Preserve all first failures and known native/normal-result regressions.

## Files and interfaces

Modify `src/lib/secret-redaction.ts` for shared lexical continuation and `createSecretTextRedactor()`. Its adapter exposes `append(decoded: string): string`, `finish(): string` and a read-only retained-state byte measurement for invariant tests. `append` emits only committed sanitized text; `finish` conservatively resolves unfinished input and is idempotent. Existing `redactSecretText` and detection exports keep their existing contracts.

Modify `src/lib/process-execution.ts` to feed decoded text into the adapter before tail eviction when redaction is enabled. Keep its public constructor, append, text, truncation marker, byte budget, decoder finalization and explicit raw-mode behavior.

Extend `src/lib/secret-redaction.test.ts` and `src/lib/process-execution.test.ts` with synthetic parser and integration cases. Update existing inventory/evidence and the two acceptance documents after final source stabilizes. Add a test file only if the existing file structure cannot keep this responsibility clear, and register any new file canonically.

## Task 1: Share explicit lexical continuation

- [ ] Add failing parser tests distinguishing a complete value ending at EOF from incomplete quotes, escapes, nested values, authorization parameters and colon-indented continuation. The current numeric `scanAssignmentValue` result cannot make that distinction.
- [ ] Refactor shared scanning to return explicit complete, pending or overflow results with bounded continuation state. Reuse key classification, assignment delimiters, quote/backtick/escape rules, balanced values, substitutions, authorization modes and colon indentation rather than creating a weaker password-only grammar.
- [ ] Bound pending character carry to 4,096 UTF8 bytes and reuse the existing nesting limit of 64. Count all retained strings, decoded key carry and closer stacks; retain no discarded credential-value bytes. On overflow, suppress only the affected logical token/value until a confirmed terminator; a newline inside quotes or nesting is not a reset.
- [ ] Cover escaped JSON keys, nested/encoded JSON strings, CRLF and authorization continuations. If a bounded token cannot be classified safely, mask that token and resume only at a confirmed boundary; do not silently treat it as ordinary text.
- [ ] Run the existing secret-redaction suite and focused new cases. Preserve the first failure and any existing-suite discrepancy; do not weaken prior behavior to fit the incremental interface.

## Task 2: Redact before output eviction

- [ ] Add every-split tests for assignment keys, separators, quotes, escapes, whole credential tokens and URL userinfo/query values. Include huge sensitive values, huge ordinary input, malformed/incomplete input and a visible safe suffix after the credential terminates.
- [ ] Implement the adapter using the shared continuation results. Handle existing whole-token and URL credential patterns as well as assignments; assignment-only success is incomplete. Emit a single marker when entering a sensitive value and discard its bytes while advancing state.
- [ ] Feed decoded output through this adapter before applying the existing UTF8 tail cap. Keep raw-mode processing unchanged and finalize the decoder and redactor exactly once in `text()`.
- [ ] Make all four actual BoundedProcessOutput context-loss regressions pass, including many-chunk and multiline input, without hiding `normal completion`. Keep the explicit raw-mode compatibility case and existing byte-limit, split-UTF8, ANSI and repeated-text cases green.
- [ ] Test every-prefix rendering and terminal finalization separately. Assert retained-state bounds independently from rendered-byte bounds. Do not expose a secret prefix during an intermediate render or introduce post-finish mutation.

## Task 3: Qualify the changed foundation

- [ ] Run focused output/redaction tests, scoped lint and typecheck. Run relevant actual controlled callers with synthetic data, and preserve any red native identity/normal-result tests as red rather than filtering them into a passing claim.
- [ ] Obtain an independent read-only review of exact production/test hashes, including overflow recovery, split control sequences, escaped/nested JSON and preserved raw mode.
- [ ] Refresh the inventory with mandatory native parser identity validation. Reject degraded discovery, retain explicit records, and run canonical registration and strict proof. Strict proof remains expected to fail while original boundary obligations are unresolved.
- [ ] Save source-bound first failures, final results, commands, hashes, review scope and limitations. Update connectivity and acceptance documents without claiming exhaustiveness, native cleanup or actual Windows execution from these parser tests.
- [ ] Verify a recovery snapshot. Commit, push, merge, release and retirement remain outside current authority.

## Review focus and self-review

Each confidentiality and compatibility requirement maps to Tasks 1 and 2; Task 3 covers source binding and goal continuity. The cases most likely to escape a narrow repair are escaped/nested JSON, a key or separator split at eviction, arbitrary long URL/userinfo tokens, colon-indented continuation, and overflow while a quote remains open. Each is explicitly assigned above. Do not replace these with an overlap increase, per-chunk regex replacement or permanent suppression of all later ordinary output.

## Execution review

The writing-plans procedure requires review of this concrete plan before implementation. Existing execution remains native in this session; no new implementation method or worker is selected. Independent #6303 work may continue while this plan review is pending. The broader #6303 goal remains active and all original criteria remain intact.
