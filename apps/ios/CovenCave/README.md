# Coven Cave — Native iOS app

A native, chat-only SwiftUI client for Coven Cave. It connects to your desktop
over your **Tailscale** network with a paired Cave access credential:
desktop-approved device access (or a legacy QR/invite credential), stored in
Keychain and scoped to the desktop endpoint.
Tailnet membership alone does not grant access.
This is *not* a webview wrapper around the web app.

See [`docs/ios-current-direction.md`](../../../docs/ios-current-direction.md)
for the canonical active product direction. The older native rebuild and dated
implementation plans are historical lineage, not active priority queues.

## Chat-only experience

Chats lists direct and group conversations across projects and devices, with
pinning, archives, unread state, and chat search. When chats span more than one
project, a chip strip under the title narrows the list to one project, or to
Unassigned history, in one tap; at accessibility text sizes it becomes a single
project menu, and the header title takes its own line when the scaled
controls leave it no room, rather than breaking mid-word. It never changes a
chat's project binding. An
imported server session appears once, alongside locally created chats. iPhone starts at the conversation
list; iPad keeps a conversation sidebar and detail pane.

The drawer contains Chats, recent conversations, New chat, Search chats, and
Settings. There are no Tasks, Projects, Automations, standalone Familiar hub,
terminal, or global project filter. Familiar selection, permissions, appearance,
connection, and security settings serve the chat experience.

Project access is selected for a new conversation, not for the application.
Existing chats keep their exact project root, participants, session IDs, drafts,
and queued recipients. Cached history remains available during access-catalog
recovery; sending requires current grants for the conversation's actual targets.

### Flow execution visibility

Ordinary Chat lists, searches, and conversation counts exclude Flow execution
sessions using the server's `origin: "flow"` or exact `flow` ownership metadata.
Opening a transcript directly does not delete it or turn it into an ordinary
Chat: its execution session ID is retained in the local snapshot so it stays
hidden offline. Titles never establish Flow ownership; an intentional discussion
with a similar title remains a normal conversation.

Directly opened execution transcripts replace the composer with a read-only
notice, disable continuation/queued sends and voice calls, and omit reply, retry,
and message-delete actions. Start a discussion from the Flow on desktop; Flow
management is not part of native chat-only navigation.

Client v1's canonical conversation inventory remains unfiltered. It publishes
the same exact execution provenance without changing pagination, and both
conversation detail and message reads remain available to `chat:read` clients.
Client v1 currently exposes no conversation send or resume operation.

## Distribution

Maintainer release builds use TestFlight, but Coven Cave does not currently
publish a public TestFlight or App Store enrollment link. End users cannot
install the native iOS client publicly yet; the source-build path below is the
available contributor route.

TestFlight uploads carry a known, cosmetic App Store Connect warning that the
vendored WebRTC.framework (SPM binary package, pinned in project.yml) has no
matching dSYM, so WebRTC-side crash frames cannot be symbolicated. It does not
block uploads; the release pipeline audits dSYM coverage and injects vendored
dSYMs from apps/ios/vendor/WebRTC.dSYMs when they exist. See
docs/ios-webrtc-dsym-symbolication.md for the root cause and options.

## Requirements

- Xcode 27.1 with the iOS 27.1 SDK for release archives and Duo support. The older-SDK CI build covers the fallback.
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`) — the
  `.xcodeproj` is generated from `project.yml`, not checked in.

## Build & run

```bash
# from the repo root: build the generated Markdown resources the app embeds.
# (Resources/markdown.html — generated & gitignored, the Xcode build can't run
# node). Run `pnpm install --frozen-lockfile` first.
pnpm mobile:ios:xcodegen       # builds the bundle, verifies it, then
                               # runs xcodegen — in that order, which matters
                               # (alias for scripts/ios-xcodegen.sh)

cd apps/ios/CovenCave
open CovenCave.xcodeproj    # ⌘R to run, or:

xcodebuild -project CovenCave.xcodeproj -scheme CovenCave \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' \
  -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

Markdown resources include `markdown.html`, `markdown.css`, and the lazy
`markdown-mermaid.js` diagram engine. All three are packaged locally; ordinary
replies and streaming diagram placeholders do not load the diagram engine.
Settled diagrams load it once per renderer without requiring a network connection.

⚠️ **`cannot find type <Something> in scope` means a stale `.xcodeproj`, not a
code bug.** `xcodegen` SCANS the source directory, so a project generated before
a Swift file was added simply does not contain it — the file is on disk, in git,
and excluded from the target. Regenerate with `pnpm mobile:ios:xcodegen` rather
than adding the file to `CovenCave.xcodeproj/project.pbxproj`: that file is
generated and gitignored, so a hand-edit fixes one machine, is invisible to git,
and is erased by the next generation. `project.yml` declares the target's
sources as the whole `CovenCave` directory, so regeneration always picks new
files up. CI regenerates before every iOS build (`ci.yml`), which is why `main`
stays green while one laptop fails (`cave-bkp0o`).

On first launch, pair with the address and credential provided by your desktop.
`.ts.net` MagicDNS hosts use HTTPS; bare hosts/IPs default to the packaged
desktop's dedicated production port. An explicit URL can include a different
port. Keep the desktop's access gate enabled.

For desktop-managed pairing, enter the desktop's HTTPS Tailscale Serve address,
including its published port. Once the desktop is found, tap **Request access**.
Compare the last eight characters of the request ID on both devices, then choose
**Allow** in desktop Settings → Phone → Device access. Denied, revoked, and
expired requests require a new explicit request; pending requests last five
minutes. **Cancel** pauses waiting without connecting, and a saved pending
request can resume through the status endpoint after app restart.

The installation UUID lives in platform preferences. Pending and approved
credentials live in device-only, non-synchronizing Keychain items bound to the
exact HTTPS origin. Approved grants have no scheduled expiry and never enter
legacy mobile-token refresh. Outages retain credentials. Managed requests do
not follow redirects or gain terminal/WebSocket or client-v1 scopes.
Older desktops returning 404 for device access retain the QR/invite path.
The `x-coven-device-pairing: 1` gateway marker distinguishes managed approval
from a legacy authentication gate. A managed QR contains only the actual HTTPS
origin plus `/connect`; scanning or pasting it shows **Request access** without
connecting or granting access. A disabled-policy response also retains the
legacy QR/invite path; a forbidden tailnet does not downgrade to legacy access.

## Layout

```
CovenCave/
  Models/        Familiar, SessionRow, ChatTurn, StreamEvent (SSE decoding),
                 PermissionModels (grants, proposals, effective access)
  Networking/    CaveConnection (origin-bound credential), DeviceAccess (pairing),
                 CaveClient (REST + SSE stream),
                 CaveClient+Permissions (grants console API)
  State/         AppModel (connection, familiars, threads), ChatThread (1:1 + group fan-out)
  Views/         Connection, ChatsHome, NewChat (group picker), Chat, MessageBubble,
                 Settings, Permissions (Access / Requests / Audit console), Avatar
  Theme/         per-familiar colour + initials, glass chrome,
                 DisplayFold (iPhone Duo hinge)
```

## iPhone Duo

Build with Xcode 27.1 (iOS 27.1 SDK) for the full-screen layout on both
displays. The closed outer display is a compact width, about 466×678pt. The
open inner display is a regular width and landscape-native, 951×669pt in the
simulator. Each display puts the status bar in a column on the trailing
edge, so trailing safe-area insets are large and opposite insets are never
equal. Layout follows size classes and live window geometry, never the
device idiom, the interface orientation, or `UIScreen.main`. Opening or
closing the device resizes the window. Two columns need 700pt of width
(`SplitWidth`). The open inner display (867pt inside its safe area) splits
the list from the conversation. Rotated upright (669pt), it stacks like a
phone, even though the system reports a regular width there.

The hinge arrives as an iOS 27.1 *division* reserved region.
`Theme/DisplayFold.swift` reads it once at the root and publishes
`\.displayFold`. When the device is folded in book pose, the split views
keep the list before the hinge and the conversation or task after it
(`sidebarColumn`/`splitDetailColumn`). The lock, connecting, and connect
screens move as a unit into one pane (`foldAvoiding`). Scrolling content
stays where it is. The reader compiles only against the 27.1 SDK
(`canImport(SwiftUI, _version: 8.0.85)`), so older Xcodes, including the fallback CI lane,
still build.

To test, choose the **iPhone Duo** simulator and use Device Hub's controls
to open, close, rotate, and fold it. `xcrun simctl io <udid> enumerate` lists
both panels. Pass `--display=<uuid>` to `simctl io … screenshot` to capture
one. A closed device's inner panel captures black. Neither `simctl` nor
XCTest can fold the device, so DEBUG builds accept `--ui-simulate-fold`. It
reports an active hinge across the middle of the window's long side, on any
simulator: book pose in a wide window, tabletop in a tall one.
`FoldLayoutUITests` uses it.

## Familiar permissions & phone write access

Settings → **Familiar permissions** opens the same permissions console the
desktop has: per-familiar project access (read/write, including "via group"
levels inherited from access groups), the grant-request inbox (accept/reject
with the 30-second undo window), and the recent allow/deny audit log. Each
familiar's access remains associated with its authoritative ID.

Changing anything from the phone is **off by default**. The desktop's
Settings → Phone section has an "Allow permission changes from phone" opt-in,
which can only be enabled on the desktop itself: the server refuses its PATCH
from any non-loopback origin, so a phone (or anything else on the tailnet) can
never widen its own authority. Until the opt-in is enabled the iOS console
renders read-only with a banner pointing at the desktop setting.

## Connectors

Settings → **Connectors** shows whether the paired desktop can lend GitHub and
Asana to a chat (#5845). It reads `GET /api/connectors` and is read-only: the
desktop holds every credential, and the phone never stores or asks for a
token. A connector that isn't connected shows the desktop's own setup hint.
A desktop older than #5989 has no such route, and the screen asks for a
desktop update instead. A connected desktop is not consent for any chat:
turning a connector on stays a per-chat choice.

In a chat, the composer's **+ → Connectors** opens a sheet with a toggle per
connector for that chat only (Val, 19 November). A connector can be turned on
only while the desktop reports it connected; one already on can always be
turned off. Chips above the composer show what is on, and a chip's x turns it
off. Each user turn records the connectors that were on when it was written
and sends them as `connectors` on `/api/chat/send`. A retry or queued replay
sends that record, never the chat's current choice, so turning a connector on
later never widens an earlier turn.
