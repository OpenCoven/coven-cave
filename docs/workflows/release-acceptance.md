# Release Acceptance — Three-OS Journey

Chat v1 Phase 7, Task 12. This runbook covers the acceptance journey an
operator executes on macOS, Windows, and Linux as soon as a release is
published, and the evidence format that makes "acceptance passed"
checkable rather than asserted.

The release gate depends on it: `scripts/release-rollout.mjs` refuses to pass a
release whose acceptance summary is anything other than `complete`. See
[Production Rollout](production-rollout.md).

## What is and is not automated

The journey itself is manual by design. It installs published, signed artifacts
on real machines with no developer tooling present — that is the entire point,
and a CI runner with a source checkout cannot stand in for it.

What is automated is the *evidence*: `scripts/release-acceptance.mjs` validates
the record an operator produces, so a missing operating system, an unrecorded
step, a malformed checksum, or a leaked credential fails loudly instead of
passing as prose in a release issue.

```bash
pnpm release:acceptance steps                 # the journey, in order, then the deferred steps as a comment
pnpm release:acceptance template 1.0.0 > docs/release-acceptance-results/v1.0.0.json
pnpm release:acceptance validate docs/release-acceptance-results/v1.0.0.json
```

## Before starting

1. Build immutable release candidates from exact candidate tags through the
   signed workflows in [Branching](branching.md#release-and-testflight). Never
   re-cut a tag to fix a candidate; raise `rc.N`.
2. Record every artifact's SHA-256 into the record's `artifacts` array. These
   are the digests the acceptance ran against — a rollout that ships different
   bytes has not been accepted.
3. Confirm the prior stable release is still a viable rollback target before
   any acceptance begins. That verdict comes from the release workflow's
   rollback-readiness gate and is what
   [Production Rollout](production-rollout.md) consumes as
   `rollbackReadiness`.

## The journey

Run all of the following on **each** of macOS, Windows, and Linux, from a
machine with no developer tools and no source checkout.

| Step id | What the operator does |
| --- | --- |
| `install-cave` | Install a supported Cave build |
| `install-chat` | Install Chat with no developer tools present |
| `discover-cave` | Discover and start Cave from Chat |
| `pair-approve` | Pair the client and approve it in Cave |
| `load-lists` | Load familiar and conversation lists |
| `create-send` | Create a conversation and send a message |
| `disconnect-resume` | Disconnect and resume without message loss |
| `restart-history` | Restart both sides and verify canonical history |
| `attachment` | Upload an attachment and reopen it |
| `safe-action` | Confirm one safe action in a test repository |
| `revoke-pairing` | Revoke the client and return to pairing |
| `update-migration` | Update Chat and verify preference/keychain/cache migration |

### Local Chat journey, from v0.5.22 until 1.0

Pairing Chat with Cave is parked
([#7254](https://github.com/OpenCoven/coven-cave/issues/7254)), so nobody can
run the pairing steps above. Four steps change for every release from v0.5.22
until 1.0:

| Instead of | Do this |
| --- | --- |
| `discover-cave` | `runtime-setup`: complete Chat's own setup and check its engine and familiar |
| `pair-approve` | `runtime-auth`: connect a test account to the local runtime and check sign-in |
| `restart-history` | The same step, reopening the conversation from Chat's local history |
| `revoke-pairing` | `archive-restore`: archive the test conversation, restore it and check its messages |

`pnpm release:acceptance steps <version>` prints the right list. Record the
results on each OS with the other steps. Val approved this journey for the
[v0.5.23 release](https://github.com/OpenCoven/coven-cave/issues/4781#issuecomment-7044329920)
and again for v0.5.28. If pairing returns before 1.0, change the list then.

### Deferred: global CLI steps

These steps are **deferred, not required**. Val made that decision on
2026-10-02, recorded on
[#4781](https://github.com/OpenCoven/coven-cave/issues/4781).

The steps install the global `opencoven` CLI from its published package. The
SDK has formally kept `@opencoven/dev-cli` private
([OpenCoven/sdk#37](https://github.com/OpenCoven/sdk/issues/37)): its native
trust requirements are unmet, and a standalone CLI release needs its own
reviewed design. With no published package, no operator can run these steps,
and a required step that nobody can run would hold every release without
testing anything.

| Step id | What the operator would do |
| --- | --- |
| `cli-install` | Install `@opencoven/dev-cli` globally |
| `cli-doctor` | Run `opencoven doctor` |
| `cli-pair` | Pair the CLI against Cave |
| `cli-session` | Inspect Coven sessions |
| `cli-send` | Send a test conversation message |
| `cli-tail` | Tail that conversation |
| `cli-scaffold` | Execute every scaffold |

Until they are restored:
- The template omits these steps and `cliVersion`.
- `complete` does not depend on them.
- A record that still carries one of them is refused, with the reason, rather
  than counted.

Restore them only when a reviewed standalone CLI design has shipped a published
package. Restoring them is a code change in `scripts/release-acceptance.mjs`
and this runbook together, not an edit to one record. Move the steps out of
`DEFERRED_CLI_STEPS` and into `ALL_STEPS`, and make `cliVersion` a required run
field again. A step left in both lists is still refused as deferred.

## The evidence record

Records live in `docs/release-acceptance-results/<tag>.json`. One run per
operating system, keyed by the exact lowercase values the validator accepts —
`macos`, `windows`, `linux` — and each OS exactly once. Every step takes one of
four results:

- `pending` — not attempted yet. This is what a fresh template is full of.
- `pass` — done.
- `blocked` — attempted, could not complete.
- `fail` — failed.

`blocked` and `fail` are outcomes an operator observed, so both must carry a
`diagnosticId`: a failure nobody can look up later is a note rather than a
diagnosis. `pending` owes nothing — an unattempted step is a gap in coverage,
not a defect.

Every field the validator reads has to be a JSON string — the ones matched
against a pattern or one of those four words (`os`, `result`,
`candidate.version`, `candidate.tag`, `candidate.commit`, `artifacts[].name`,
`artifacts[].sha256`) and equally the ones only required to be non-empty
(`osVersion`, `caveVersion`, `chatVersion`, and the `diagnosticId` a `fail`
or `blocked` step owes). A value of another type states
nothing and fails its check, rather than being coerced: `["pass"]` reads as
`"pass"` under coercion, and `{}` reads as `"[object Object]"`, which is
non-empty — that is how a generated record would validate `complete` with no
result and no environment recorded anywhere in it.

```json
{
  "candidate": { "version": "1.0.0", "tag": "v1.0.0", "commit": "<40-hex>" },
  "artifacts": [{ "name": "CovenCave-v1.0.0-aarch64.dmg", "sha256": "<64-hex>" }],
  "runs": [
    {
      "os": "macos",
      "osVersion": "15.5",
      "caveVersion": "0.3.6",
      "chatVersion": "1.0.0",
      "steps": {
        "install-cave": { "result": "pass", "diagnosticId": "", "notes": "" }
      }
    }
  ]
}
```

The validator reports three states:

- **`complete`** — all three operating systems present, every required step
  passed, no deferred step carried, and no structural problem anywhere in the
  file. This is the only state that
  unblocks rollout. A malformed digest or a mismatched tag therefore keeps a
  fully passed journey out of `complete`, deliberately: the record is a claim
  about *which bytes* were accepted, and a record that cannot say which bytes
  those were has not made it.
- **`failed`** — at least one step is recorded as a failure. The rollout gate
  treats this as a rollback decision: the candidate must not become the served
  update.
- **`incomplete`** — anything else. A missing OS, a missing step, or a step
  still `blocked`.

### Do not commit credentials

The record is committed to the repository, so the validator refuses
credential-shaped strings anywhere in the file and names the JSON path so it can
be redacted: GitHub PATs (classic and fine-grained), npm tokens, AWS access
keys, private-key blocks, Slack tokens, `Authorization: Bearer …` headers, and
`?token=`-style credentials in a URL.

The list is literal prefixes rather than an entropy heuristic, and that is a
deliberate trade. Every artifact digest and commit SHA in this record is a long
hex string, so an entropy rule would flag the evidence itself on every run and
be turned off within a week. The cost is real false negatives — an opaque
session cookie or a base64 blob with no recognizable prefix passes — so the
scan is a backstop, not the control. **Sanitize diagnostics before pasting
them**, and reference a diagnostic ID rather than its contents.

## Recording acceptance

Commit the validated record, then note in the release issue: the OSes covered,
the versions under test, the artifact checksums, the result, and the diagnostic
IDs for anything not `pass`. The commit is the durable record; the issue
comment is the pointer to it.
