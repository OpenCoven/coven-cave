# Shared UI development and delivery

OpenCoven/ui owns the package, registry and specimen. Cave pins a release tarball under `vendor/opencoven-ui` with its pnpm integrity entry. Its desktop shell and web renderer use the same package. Cave’s React icon provider supplies Phosphor glyphs to shared component slots and their portals.

## Local development

Install each worktree’s locked dependencies. Start the specimen in OpenCoven/ui with `pnpm dev`. From Cave run `pnpm dev:ui /absolute/path/to/the/ui/worktree`. Set `COVEN_CAVE_PORT` to choose a free local port and use an isolated `COVEN_HOME` for qualification. The development command watches upstream TypeScript and CSS and stages them inside the consumer’s Turbopack root. Dependencies resolve from Cave’s own install. After changing package dependencies, pack and install the new pin, then restart the preview. Startup refreshes generated dependency links that still point at an older pnpm store entry.

## Versioned consumer

From the UI workspace run `pnpm build`, `pnpm package:check` and `pnpm --filter @opencoven/ui pack --pack-destination /absolute/output`. Use a distinct prerelease version for a local candidate. In Cave run `node scripts/update-canonical-ui.mjs /absolute/output/opencoven-ui-VERSION.tgz SHA256`, followed by `pnpm install --frozen-lockfile` and `pnpm build`. The updater checks the checksum, package name, version and required exports and refuses different bytes for an existing version. A fully populated pnpm store supports `pnpm install --offline --frozen-lockfile`. Application startup uses bundled components and styles.

## Releases

The upstream package-release workflow builds and checks an approved `ui-vVERSION` tag, then publishes the matching tarball to GitHub Releases. Cave’s scheduled sync selects a stable release from the current or a newer version series. It requires GitHub’s immutable-release flag, verifies the downloaded archive against the signed release attestation, and checks its SHA-256 digest before installing it. A repository-scoped `CANONICAL_UI_SYNC_TOKEN` with contents and pull-request write access allows the update PR to trigger normal consumer checks. Use one bot branch per release. The scheduler checks for an existing PR and an available branch slot before starting the browser suite. It uses read access for that check, then rechecks availability with the sync identity before pushing or recovering a branch. A full repository defers new proposals to a later schedule. A checked update branch can still recover its pending PR at capacity. Manual workflow dispatch runs the same path. Review and merge follow Cave’s protected-main workflow.

To verify which scheduled run opened a dependency PR, run `python3 scripts/verify-canonical-ui-proposal.py VERSION PR_NUMBER RUN_ID` while its GitHub Actions logs are retained. The command uses read access through GitHub CLI. It checks the PR creation response in the successful proposal step, the consumer checks in that attempt, and the manifest, archive digest and lockfile integrity at the PR head. For a manually dispatched run, add `--event workflow_dispatch`. To inspect an earlier attempt, add `--attempt NUMBER`.

To roll back, restore the previously reviewed dependency, lockfile and tarball from the earlier consumer revision, install with a frozen lockfile, and rebuild. A version change cannot alter an already-built desktop installation.

## Inventory

Run `pnpm ui:inventory /absolute/path/inventory.json` to record JSX sites, candidate definitions and matching CSS selectors with file and line locations. These are review candidates. Feature-specific actions and legitimate native semantics can share a family without being duplicate implementations.

The report also lists statically named native button, input, textarea, select and summary controls created by React or DOM factories in JavaScript and TypeScript. The separate `factoryControls` array preserves the historical JSX counts. Each entry gives its file, line, factory and tag. Inspect DOM assignments and dynamic React props when the input type depends on runtime values.

Cave tracks the following factory uses in #6613.

| Source | Use and decision |
| --- | --- |
| `message-dom-wiring.ts` and `mermaid-viewer.ts` | Four DOM button creation sites supply table expansion and dismissal, diagram expansion and the viewer toolbar. Use the public button variants on elements attached to rendered Markdown. Preserve keyboard focus, the zoom controls and touch targets. |
| `document-reader-markdown.tsx` | Inline wiki links open a document in the active reader. Keep the inline text treatment. The disabled task checkbox represents authored document content. |
| `streaming-markdown-blocks.tsx` | The JSX task marker represents authored Markdown during generation. Preserve its disabled state and spoken completion label. |
| `chat-tool-run-disclosure.ts` | The native summary drives a details element. Repeated runs preserve their expansion state and keep focus during streamed updates. |
| `clipboard.ts` | This offscreen textarea supports selecting text for the WebView clipboard fallback. It is removed immediately after copying. |

The table and diagram viewers open above the shell in a native browser dialog. Their controls inherit the public button variants. Run `CI=1 pnpm exec playwright test tests/chat-response-output.spec.ts --grep @chat-feedback --project=desktop --project=composer-options-iphone` to check both viewers, keyboard focus return after Markdown rerenders, zoom, fit, touch sizing and the phone navigation layer. The test saves a screenshot of each open viewer.

The inventory also reports repeated native control styling within each file. Each group includes its signature, source path and matching lines. The [file-local review](canonical-ui-local-presentations.md) records the target component or retained exception and the behavior to verify.

## Reproducing a live update

Start the specimen and linked Cave preview in two terminals using the commands above. Use an upstream worktree reserved for this demonstration. The following command temporarily changes the shared button outline and the dark Coven menu surface. It opens the menu once, takes six before-and-after screenshots across both apps, verifies the restored appearance, and saves the measurements to `live-update.json`. It checks for intervening source edits before restoring either file.

```sh
node scripts/verify-linked-ui.mjs "$UI_WORKTREE" "$SPECIMEN_ORIGIN" "$CAVE_ORIGIN" "$EVIDENCE_DIR"
```

The launcher also checks upstream file metadata periodically to recover editor saves missed by the operating system’s file watcher. The linked launcher watches the compiled Next.js stylesheet chunks. When their bytes change, the preview refreshes the corresponding stylesheet URL with its content digest. Open menus and the current document keep their state through the update. Production builds load the pinned package through Cave’s regular CSS imports.

The verifier first changes an invisible button attribute and exercises the menu token with the menu closed to establish that both development servers are delivering component and stylesheet updates. A cold Cave tab can absorb the first edit while initializing Fast Refresh. The verifier tries a second marker on the same tab, then reconnects once if needed. It records those attempts in `live-update.json` and restores both sources before opening the composer menu. The measured edit updates the button first, then changes the token while the menu is open. Restoration follows the same order. Each change must reach both original documents before the verifier continues. A stalled update fails the proof and restores the source files.

The release watcher requires GitHub’s immutable-release flag before proposing a stable update. It verifies the tarball digest and commits those exact bytes and the lockfile into Cave. The release flag is visible on the OpenCoven/ui release page and in the releases API.

## Checking a packed consumer

Install the reviewed pin in a clean source checkout with a populated pnpm store. Keep the linked preview in its own checkout. The production build and the browser test use the installed tarball. To exercise the opt-in Crafts workflow, set `NEXT_PUBLIC_CAVE_CRAFTS=1` for the build. Run the repository’s Playwright fixtures for product actions. The canonical consumer test covers a portaled menu, focus return, bundled fonts, both color modes and the full named palette roster.

```sh
pnpm install --offline --frozen-lockfile
node --test scripts/update-canonical-ui.test.mjs
pnpm check:ui-consistency
pnpm check:tokens:defined
pnpm exec playwright install chromium webkit
CI=1 pnpm exec playwright test tests/canonical-ui-consumer.spec.ts tests/canonical-role-controls.spec.ts tests/canonical-switch.spec.ts tests/canonical-file-picker.spec.ts tests/board-github-identity.spec.ts --project=desktop --project=iphone-13
CI=1 pnpm exec playwright test --grep '@composer-options|@chat-feedback|@composer-submit' --project=desktop --project=composer-options-iphone
CI=1 pnpm exec playwright test tests/familiar-studio-destinations.spec.ts --grep @canonical-file-picker --project=desktop --project=canonical-files-iphone
```

To repeat the entire release browser check, run `node scripts/test-canonical-ui-browser.mjs`. Pass `--list` to see its selected tests. It collects the named journeys for each browser profile, removes duplicate prerequisites and builds one production server for the run. The normal Playwright configuration creates a fresh workspace and closes the server afterward.

To compare two package revisions, save the first reviewed tarball outside the consumer checkout. Pack the upstream candidate under a new version, pin it with its SHA-256 digest, and repeat the frozen install, build and browser checks. Run the updater again with the archived first package and its original digest to verify rollback. The updater restores the prior manifest and lockfile if resolution fails.

The role-room fixtures exercise Writing Desk draft and audience selection, the Archive’s keyboard tag submission and the Chart Room’s table search and expanded layout. The X publishing recovery fixture intercepts all drafting, publishing and OAuth requests.

The Board tests open a task from the keyboard, edit and clear a date, toggle diagnostics, cancel deletion, detach a GitHub reference and check focus after closing the inspector. A second flow covers New task validation and values in its optional fields. Both run with isolated Board fixtures. The phone profile also measures the touch target and editable text size. Run the Board filter suite in desktop Chromium and WebKit to check keyboard entry, persistent checkbox selection, and focus return after Escape. Its phone-width case covers the compact status list, viewport bounds, and the popup’s position above bottom navigation. Cave applies its shared popover layer to the package positioner because the positioner creates the stacking context.

## Reviewing adoption

| Family | Public implementation | Behavior retained by Cave |
| --- | --- | --- |
| Buttons and icon buttons | Button and buttonVariants | Keyboard shortcuts, loading indicators, navigation targets and accessible action names |
| Binary preferences and grants | Switch | Controlled values, read-only and busy states, persistence, descriptions and review-grid focus |
| Text inputs and search | Input, Textarea and SearchField | Field descriptions, validation associations, clear actions and draft persistence |
| Menus and disclosures | MenuSurface, Disclosure, Button and Card | Positioned submenus, pointer intent, Escape ordering and focus return. GitHub review and X dispatch use the controlled disclosure adapter so their hosts retain expansion state and actions. |
| Exclusive choices | SegmentedControl | Chart lens, filter, chain view and Settings values retain manual keyboard activation |
| Tabs and composer modes | Tabs, TabsList and TabsTrigger | Selected destination, external panel IDs, project context and read-only Plan requests |
| Dialogs and drawers | DialogSurface | Overlay stacking, focus trapping, focus restoration and dismissal policy |
| Notifications | Notice and ListRow | Announcement urgency, undo, mark-read, snooze and retries |
| Cards and rows | Card and ListRow | Navigation, secondary actions, permissions and data loading |
| Empty and error states | EmptyState and ErrorState | Recovery actions, local context and duplicate-announcement suppression |

Home and Chat share the primary composer button for Send, Draft plan and Queue. Stop uses the destructive button and keeps its Escape shortcut. Cave controls the destination, attachments, queued messages and cancellation. The product sets the touch target and uses the package for the radius, focus and button colors. The release checks exercise queue ordering, pending file reads and cancellation.

In role rooms, use the public Button, Input and Textarea for standard actions and text entry. Use a selected treatment and a checkmark for the current audience, reserving the accent fill for the publish action. The UI consistency scan flags new raw text fields in these rooms. Chart Room’s overlaid native select preserves the platform picker. Hidden file inputs remain native to preserve file selection and accepted types.

The inventory distinguishes direct public imports, verified adapter imports, feature components and native elements. A CSS selector or feature component name is only a review candidate. Use the locations in the JSON report to follow an instance to the owning screen and verify its behavior. The report also groups native controls with exactly matching static classes across multiple files under `repeatedPresentation`. Use those locations to review common interaction patterns and measure which groups disappear after adoption. Count a retired duplicate when its implementation is removed or consolidated.

The upstream specimen library exposes the shared button at `/#button` and the interactive switch at `/#switch`. The switch uses a native button with Base UI semantics, reports its checked value while rendering on the server, and enables user changes once hydrated. Cave owns each preference or permission mutation. The UI consistency check reports a new hand-built element with the switch role.

The GitHub subscription preferences in the Rituals inbox and the Settings fleet control apply changes immediately with the shared Switch. The GitHub repository field uses the package Input. The fleet’s “Expose Omnigent hosts in composer” checkbox stages a choice until Save. The release browser suite exercises a failed subscription write and retry, dependent event preferences, and the distinction between immediate and staged fleet changes.

The Chart Room and Settings use the shared segmented control for mutually exclusive choices. Arrow keys move focus and Enter or Space selects a value. Decisions can be open with every chart lens unpressed. All six X communications groups use the upstream SegmentedRadioGroup. The radio group selects immediately on arrow movement and supports Home and End. On narrow panes, the Work queue control reveals the same queue used on desktop and returns focus after a draft is selected. Quick Chat uses the content-sized package textarea. Server-rendered controlled drafts become editable after hydration. Uncontrolled native forms remain editable during startup. The delayed-script Quick Chat test exercises that boundary and stages a file after the first edit.

To verify a cold start, run the Home and Quick Chat cases in `tests/chat-entry-ux.spec.ts`. They hold client scripts while the server-rendered page is visible, then exercise the first available edit or attachment action. The Settings case in `tests/canonical-ui-consumer.spec.ts` delays the preference read until the corner control is on screen and checks both the selected option and its computed radius after the response arrives. The release sync includes this test, the shared switch, Chart Room and the Board inspector on desktop Chromium and iPhone WebKit.

## Search fields

Use the public `SearchField` for filters with a magnifier or shortcut hint. Projects, Weaves, the shipped-work report, Journal, the event inspector and the Memories graph use it. Keep each screen’s query, filter and shortcut handlers in Cave. The two command-palette launchers use the public `Input` inside their existing search forms so clicking or submitting opens the palette and restoring focus keeps it closed. GitHub activity and Memories Recall use Cave’s `SearchInput` adapter for the clear button and Escape handling. The palette also uses the public input for its combobox and the shared icon button to clear it. The desktop and web UI consistency check flags new raw search fields. Run `pnpm exec playwright test --grep @canonical-search --project=desktop --project=canonical-search-iphone` to verify filtering, shortcut focus, clear actions, and palette recovery and tab order on package updates.

The Chats session filter and linked-task picker use the public SearchField. The session list owns its slash shortcut, filtered results and clear action. Clearing returns focus to the input. The linked-task picker retains the query after a rejected link so the user can retry. Both flows run in the desktop and iPhone search checks.

## Radio choice inventory

Cave issue [#6613](https://github.com/OpenCoven/coven-cave/issues/6613) owns the following review. Before the X migration the inventory found 19 JSX radio declarations in 11 desktop and web source files. One declaration can produce an entire group. The migrated X communications adapter serves six groups. The Home and Chat composer options now use the same control for runtime, model, access and capability choices. Mission feedback also uses the shared radio control for its five-star rating. Workspace setup uses an initially unanswered radio group for project access. Changing the familiar or project clears the answer. Marketplace uses the shared control for the seed destination. The remaining 13 JSX radio declarations span six files.

| Sources under `src/components/` | Declarations | Behavior the migration must preserve |
| --- | ---: | --- |
| `role-surfaces/x-comms/segmented.tsx` | 1 | Arrow keys select and wrap, Home and End select the extremes, and exactly one option participates in Tab navigation. Migrated. The room owns draft and publication decisions. |
| `role-surfaces/x-comms/slot-picker.tsx` | 1 | Day and hour navigation retain their chosen send time. |
| `automation-create-dialog.tsx`, `automations/revision-conflict-review.tsx`, `chat-approve-card.tsx` | 5 | Native form groups preserve per-question names, free-text alternatives, revision scope and explicit approval. |
| `composer-options-menu.tsx` | 1 | Migrated. A stored model missing from discovery stays selected until the user chooses another option. Long identifiers wrap within the panel. |
| `composer-host-chip.tsx` | 1 | Host rows include availability and independent removal actions. |
| `first-use-guide.tsx` | 1 | Migrated. The named radio group preserves explicit access confirmation and both descriptions. The shared Button and Textarea prepare an unsent draft. |
| `marketplace/knowledge-pack-seed-modal.tsx` | 2 | Migrated. Vault and project destinations use shared radios, and the project subfolder uses the package Input. Optional bundled skills use the package Checkbox. Selections are locked during installation and after success, and can be revised before retrying a failed install. |
| `familiar-summoning-circle.tsx` | 6 | Vessel, runtime, agent, profile and aura choices preserve selection, availability and focus recovery. |
| `auto-mode-feedback-modal.tsx` | 1 | Migrated. The shared group starts unrated and supports keyboard selection. Each star has an accessible label. The dialog owns tag selection, note routing and the feedback request. |

The release watcher compares the stable release with the version in the local package pin. It accepts a stable promotion of the same prerelease series and skips a stable release from an older series. The manual update command still accepts an explicit rollback.

## File selection

Use the public `FilePickerButton` for a labeled file chooser. The input owns native keyboard activation, file filters and multiple selection. Cave owns validation, preview, saving and restore. Run `tests/canonical-file-picker.spec.ts` on desktop and phone to check visible focus, the native dialog, touch sizing and selection before committing a change.

| Surface owner | Hidden native input | Reason |
| --- | --- | --- |
| Home composer | `src/components/home-composer.tsx` | The portaled attachment menu and shortcut invoke the same file chooser. |
| Chat composer | `src/components/chat-view.tsx` | The attachment action takes files from the menu and dispatches them into the current draft. |
| Tasks | `src/components/board-inspector.tsx` | The shared attachment button and drag target use the same batch handler and attachment limit. |
| Familiar Studio | `src/components/familiar-studio-inline.tsx` | The portrait itself is a keyboard-operable replace button and image drop target. |

The shared Popover and its cascading submenus inherit their fill, ink, border, radius and elevation from the public MenuSurface. Cave positions the portal and handles dismissal and focus return. The Memories test compares the rendered graph settings panel with the active theme’s popover token.

## Checkbox selection

Use the public Checkbox for independent selections. An aggregate control passes `indeterminate` when some eligible rows are selected. Cave supplies the state and decides when to save it. [Upstream specimen](https://ui.opencoven.ai/#checkbox)

| Surface | Behavior |
| --- | --- |
| Workspace setup | Keep unavailable familiars visible and prevent removal of the acting familiar. |
| Settings → Phone | Require a separate consent action before submitting the device-access form. |
| Projects | Select cards for a bulk action without changing a grant until the user applies it. |
| Settings → Daemon | Stage composer host visibility until Save Omnigent. The fleet switch saves independently. |
| Familiar Settings → Vault | Stage the required flag with the variable and apply it on Save in the selected familiar’s scope. |
| Code → New session | Stage a branch name in the dialog. Provision the worktree only when the user starts the session. |
| Code → GitHub organizations | Select memberships and remove stale entries. Clearing the final organization restores All and returns keyboard focus to the scope control. |
| Familiar Analytics → Thread signals | Select eligible rows together. Pending rows keep their selection, failed writes can be retried, and successful writes disable the added rows. |
| Memories → Relations | Group and connection filters change the visible graph locally. The optional rotation control follows layout and motion preferences. |
| Marketplace → Craft details | Inspect a role independently from equipping or detaching the Craft. Changes apply to the named role and familiar. |
| Marketplace → Create Craft | Stage role selections, preview the extracted contents, then save the draft for that familiar. |
| Records table specimen | Expose partial selection to assistive technology and toggle all visible rows from the keyboard. |

The release workflow runs `pnpm exec playwright test --grep @canonical-checkbox --project=desktop --project=canonical-checkbox-iphone`. These tests use isolated fixtures for settings and permission changes.

## Numeric ranges

Chat pricing, Memories graph forces, appearance preferences and profile tuning use the package RangeInput. The native input keeps its accessible label, numeric step, form events and keyboard controls. Graph repel changes by 0.05 and link distance by 5. Backdrop intensity writes the preview immediately and confirms a completed edit on pointer release, key release or blur. Profile axes stay in the draft until Save changes. Chat sliders update their bound state and formatted spoken value.

## Coding Desk terminal

Use Cave’s upstream-backed Button for the named toolbar actions and IconButton for each pane’s split and close actions. The drawer header controls the mounted terminal session. The focus-mode pane carousel retains its native listbox options and roving focus. The terminal owns its split limits, session routing and persisted height. The release check exercises keyboard selection, touch targets and landscape dismissal.

Three native inputs in `ui/beautiful/ApprovalCard.tsx`, `ui/beautiful/SearchList.tsx` and `ui/beautiful/SidebarNav.tsx` render exclusively in the vendored compatibility gallery at `/aesthetic/beautiful`. Preserve them when comparing the vendor snapshot across Cave palettes. Production approval forms, navigation and search should use the public input or search component. Cave tracks the gallery exception in #6613.

### Backdrops and transcript disclosures

Use the public DialogBackdrop from `@opencoven/ui/components/ui/dialog-surface` behind the Chat threads sheet, code rail, broadcast composer and Chart Room dialogs. Supply a descriptive accessible name and keep closing, focus return and pending-request guards in Cave. The broadcast backdrop remains disabled while its request is pending. The chart table scrolls horizontally within its own region so each step action stays reachable at phone widths.

Use the public Disclosure for typed reasoning and grouped tool activity. Its summary props carry the spoken progress label and expanded state. Cave owns the transcript, individual expansion state and the saved Show thinking preference. On desktop that preference lives in Session options. On phones it is available in Open chat context. The release workflow exercises both paths with typed and legacy streams before and after reloading the saved history.
