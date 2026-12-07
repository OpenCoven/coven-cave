# Copilot capability output and deadline admission

Status: proposed small repair for #6303; not approved or implemented. The current-source counterexample receipt is [the controlled audit](../evidence/2026-10-31-copilot-capability-output-red.json). Five output cases fail; the exact-limit valid banner and unchanged-source controls pass. A separate [deadline audit](../evidence/2026-10-31-copilot-capability-deadline-red.json) has two failing late-success cases and two passing controls. This revision expands the proposed repair; it does not infer approval from the earlier pending request.

The existing version probe silently clips stdout to 4,096 characters before parsing and has no stream-error listeners. A valid version prefix followed by hidden output is admitted and may be cached. The repair must preserve complete ordinary version banners, direct array arguments, the existing launch plan and safe diagnostics. It must use the existing probe and process-execution foundations, with no additional runner.

## Approach and decision

Recommended: treat the existing 4,096 limit as a raw stdout byte admission budget. Count before collecting, preserve split valid UTF-8, reject overflow or malformed/truncated decoding, and handle stdout/stderr errors as version-unavailable. Invalid output cannot publish or cache a version. Keep stderr private and drained; a separate complete combined-output/lifetime contract remains unqualified.

The alternative is migrating this probe wholesale to the existing shared runner. That would combine output admission with the unresolved native identity, normal-result and cleanup decisions; it cannot establish those guarantees without the native-owner work. Do not block the bounded output refusal on that migration, and do not claim the small repair solves lifecycle ownership. Silently clipping or collecting unlimited stdout would violate the complete bounded version contract and is excluded. These are the agent's recommendations, not a choice attributed to the user.

## Version-process deadline

Keep launcher discovery and the version process as separate budgets, preserving the existing thirty-second process allowance. Capture the version-process start before invoking spawn and derive one deadline using the existing injected clock. Check remaining time after spawn returns and before accepting a successful close; equal-to-deadline is expired. Timer callbacks request the existing best-effort termination and produce probe-timeout, while explicit freshness checks prevent an overdue successful close from winning merely because its timer callback is delayed. Neither a timeout nor other refused result can enter the cache. Preserve timely ordinary banners and existing safe diagnostics. This is the agent's proposed implementation choice, not a user-approved decision.

The boundary cannot interrupt synchronous spawn work or prevent event-loop stalls. A late-result refusal establishes admission behavior only; the existing termination request does not prove descendant quiescence, identity retention or native lifetime bounds. Preserve these residuals rather than presenting a timer as physical process cleanup.

## Verification and scope

Integrate the five controlled counterexamples into canonical issue-owned tests and preserve their initial failures. Add split UTF-8, malformed final bytes, exact byte limit, stream-error/close ordering, no-cache-on-refusal and complete valid-version controls. Run relevant existing capability/schema/launch tests with all credential and filesystem dependencies owned or stubbed. Add timely, exact-deadline and overdue close cases with the timer callback deliberately deferred; synchronous spawn time consumes the same process allowance. Exercise timer-first/close-first ordering, timeout-cache refusal, spawn errors, nonzero close and timely cache reuse. Preserve the two initial deadline failures as well as the output failures. Refresh inventory source/dependency bindings, affected source-only witnesses, registration, strict proof and current residual documentation.

No change to version grammar, schema selection, provider credentials, native supervisor, #6305, release or delivery permissions. A best-effort existing termination request is not trusted cleanup proof; retain the native identity/containment and actual Windows gaps. This revised design changes stdout protocol and version-process result admission, and does not introduce a new stderr budget policy or a new runner. User design approval and the required reviewed implementation plan remain pending before product code changes.
