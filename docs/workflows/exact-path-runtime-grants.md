# Charm X account file access

Projects → Access shows **X account files** when Charm is selected. Familiar Studio's full Projects tab shows the same control. Choose a persisted Charm conversation (or enter its ID), select **Review access**, inspect the four-path policy, then select **Grant file access**. No grant is saved just by opening this surface or loading a conversation.

| Path relative to the host home | Access |
| --- | --- |
| `.xurl` | Read/write, descendants if a directory |
| `.xurl.migrating` | Read/write, including creation |
| `.xurl.migrating.bak` | Read/write, including creation |
| `.twurlrc` | Read only |

The grant belongs to this Charm conversation, not every Charm session or another familiar. The API requires the existing trusted-human gate, rejects relayed approval fields, verifies conversation ownership, and uses a revision precondition. Saving or revoking stops that conversation's active run through the existing Stop registry. The next native session is refreshed when the revision changes. A disabled grant retains a restrictive policy rather than reverting to broad runtime defaults.

Only the local direct Codex adapter is eligible. Unknown versions, unsupported transports, conflicting legacy sandbox settings, existing operator-selected permission profiles, unavailable paths, and grants overlapping writable Cave authority state refuse the turn. Existing configuration is never rewritten, HOME is never changed, and approval policy is never overridden. Native managed requirements remain authoritative. The initial eligibility range is stable Codex 0.138–0.170, bounded independently of event-schema compatibility. Eligibility is not an enforcement receipt.

Before each model attempt, the host runs the exact profile compiler against synthetic fixtures. Both the selected access mode and revoked mode must produce the expected native receipt. The fixtures cover file reads, absent migration-file and directory creation, migration renames, denied siblings, read-only replacement, existing and dynamically created symlink escape attempts, and revocation. Probe failures refuse model launch, do not forward native stderr, and do not expose credentials. Stop aborts an in-flight probe too. Runtime-boundary text names the exact effective paths and protected Cave state; only a successfully qualified attempt launches the model.

The policy uses Codex's named permission profiles and does not combine them with `--sandbox` or `--add-dir`. The generated profile restricts filesystem access, preserves protected workspace metadata and excludes Cave authority state. Write mode extends the workspace profile; Read-only mode extends the read-only profile, including its temp-write restrictions. It does not change network or approval settings. Operator integration may be needed where existing config selects a legacy sandbox or a different profile; the feature refuses those configurations rather than overriding them.

## Native qualification

This is an operator-run, model-free check in a host session with permission to construct the native sandbox. It creates a scratch `COVEN_HOME` and synthetic fixtures only; it does not authenticate to X or read any real credential store. Do not run it as an alternate wrapper after a runtime sandbox denial.

```sh
node --experimental-strip-types scripts/verify-exact-path-runtime.mjs
```

The final JSON gives an absolute receipt path. A verified receipt requires both write and read-only native policy rows, each including revocation. A configuration or native-sandbox refusal exits nonzero and remains unverified. Store/HTTP/UI tests, mocked probe receipts, typechecks and builds do not replace this check. Qualify the same source, executable, managed configuration and native platform used by Cave before treating it as available.

After qualified source is installed and the human applies the exact grants, Charm may run the separately authorized public `whoami` identity check. No live grants, identity check, posting, installed-build replacement, commit, push or release is performed by this patch. Authentication alone does not prove posting rights.
