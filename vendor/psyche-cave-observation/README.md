# Pinned Psyche Cave observation kit

These unmodified experimental prerelease archives were produced by OpenCoven/psyche candidate commit `c2fed26d6fcfd6485e771a2c7ce30228b47de391` in workflow run `48431731167` and delivered with the same source tree by squash commit `40fc98dac3efbce6b446b1f2fbbf118d36904eaa` for Cave issue #6703. They pin the read-only `psyche.experimental.cave-observation.v1` profile for consumer development.

`provenance.json` records the GitHub artifact identities, outer download digests, vendored archive digests, byte sizes and extracted manifest digests. `scripts/dependency-policy.test.mjs` independently pins both archive and manifest bytes and checks each manifest's producer revision, target and profile. Refreshes require reviewing the producer delta, replacing both target archives and manifests from one immutable run, updating every independent pin, and rerunning the supply-chain and oversight-boundary gates.

The kits contain schemas, vectors, a task-lane projection, denial cases and a target-specific verification executable. Cave does not install or bundle that executable, does not declare a Psyche package dependency, and gains no transport or authority path from these files. A decoded record remains observation only; it is not completion, execution admission, approval authority or permission to dispatch.
