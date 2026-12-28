# Reviewed CLI install verification

Setup installs Coven CLI 0.5.3, moved from 0.4.10 by
[issue #7252](https://github.com/OpenCoven/coven-cave/issues/7252).
[Issue #6164](https://github.com/OpenCoven/coven-cave/issues/6164) had moved it
from 0.4.0 to 0.4.10. The minimum compatible version remains 0.4.0. Install and repair use the existing reviewed manifest
and lifecycle; opening Cave does not upgrade an existing installation.

Native [PR #794](https://github.com/OpenCoven/coven/pull/794) already separated
the standalone Memory dashboard from the CLI's default dependencies. Cave's
released-daemon canary already used 0.4.10 through
[PR #6047](https://github.com/OpenCoven/coven-cave/pull/6047). This change adopts
that released package in setup without adding another module or installer.

## Moving the pin

Review this pin before every release (step 1 of the
[release train](workflows/release-train.md)). Compare it with
`npm view @opencoven/cli version`. If npm is newer, move it in one PR or record
why it stays.

1. Read the Coven release notes between the two versions.
2. Change the version in `fixtures/coven-automations-release/package.json` and
   regenerate its lockfile with `npm install --package-lock-only`.
3. Run `pnpm canary:automations-release` against the new release. If a check
   fails, find the Coven change behind it before changing the expectation.
4. Copy the same version and integrity value to `coven-cli` in
   `src/lib/onboarding-prerequisites.ts`. A test fails when the two differ.
5. Run setup from a new profile, create a first familiar, and record it here.

## 0.5.3 on a new profile

On 2026-12-28, a production build ran on macOS 27.3 arm64 with a new empty home
and no other Coven, Node.js or AI tool on its path. **Set up Cave** installed
the pinned package and started Coven 0.5.3 in 77 seconds on a heavily loaded
Mac. Cave reported the service online. A first familiar on Codex was then
created through the summoning circle and appeared in the roster. No AI
conversation was started.

The managed npm prefix holds 55,013,947 bytes in 7 files, up from 32,421,185
bytes on 0.4.10.

The canary passes against 0.5.3. One expectation changed, because Coven now
marks a paused routine's "Run now" as failed at once when it can't start
([coven#1801](https://github.com/OpenCoven/coven/pull/1801)). On 0.4.10 it
stayed claimed, and another manual run was refused.

Not checked on 0.5.3: Windows, Linux, the packaged app, and a first chat with a
real provider.

## Observed installation footprint (0.4.10)

On 2026-10-21, production browser setup installed each reviewed version into
a fresh synthetic home on Apple M5 Max, Darwin 25.6 arm64, 128 GiB RAM, using
managed Node 24.18.0 and Chromium 151.0.7922.34. Counts sum regular-file logical
bytes and exclude symlinks, directories, npm caches and OS allocation effects.

| Installed subtree | CLI 0.4.0 | CLI 0.4.10 |
| --- | ---: | ---: |
| Managed npm prefix | 365,518,250 bytes / 11,926 files | 32,421,185 bytes / 7 files |
| Managed Node tree | 193,337,140 bytes / 4,703 files | 193,337,140 bytes / 4,703 files |

The npm prefix shrank by 333,097,065 logical bytes (91.1%). The old tree
included Next, its native compiler and the standalone Memory dashboard;
the new tree contains the CLI wrapper and the host's native CLI package.
The five published wrapper/platform version, integrity and tarball records
match the existing release-canary lockfile and registry metadata.

Baseline Cave source was `4fd4ceed945b664ff886a9cdc49511919750ac5c`, build
`nuGAs2KGR0OB94D-3NFkw`. Candidate source was
`7bde4ca3f594276d3de3a2d30d78b32949d969ba`, build
`giGG-oAOfBeKM9NtDK60D`. These builds have different main-branch bases;
the comparison measures installed package files, not frontend performance.
Candidate production build, existing size budgets, full typecheck and the
14 relevant canonical test files passed, including the API contracts.

## Actual setup and absence checks (0.4.10)

The candidate's real **Set up Cave** action installed the pinned package,
completed all three local setup stages and returned successful daemon,
familiars and memory responses. Native status and Cave agreed on PID, socket
and start identity. After dismissal, stale daemon/familiar errors cleared.

A synthetic existing familiar memory note remained byte-identical and
readable through Cave's memory API without the companion. A separate Cave
state marker also survived setup and cleanup. `coven memory open` exited
promptly with the existing explicit companion-install instruction. The
standalone dashboard remains available through its separate installation;
this does not make Cave's Memories room optional.

Normal daemon stop succeeded. Independent checks found every recorded owned
process group and intended daemon PID absent, the server port closed, the
socket absent and both marker hashes unchanged. No user profile, credentials
or real daemon participated.

## Evidence limits and maintenance (0.4.10)

There was one fully asserted fresh browser profile per version. The candidate
observed setup completion at 9.481 seconds and UI completion at 10.268 seconds;
network and filesystem caches were uncontrolled, so these are observations,
not a causal speedup or latency budget. Packaged native, mobile, Windows
runtime, provider execution, upgrade migration and sustained operation were
not established by this experiment. The released CLI does not contain
unreleased native fixes under the parent program.

Exact reports, scripts, screenshots and fixture locations are recorded on
issue #6164. Candidate report SHA-256:
`8bcb8bf9aab57f45d59766909525a02b7496f16c101a3b35a248d33537bb3677`.
Keep future version and integrity updates together and re-run the installer
and released-daemon checks. Reverting this manifest update restores the old
installation target and its larger implicit dependency tree; it does not
restore or alter user data.
