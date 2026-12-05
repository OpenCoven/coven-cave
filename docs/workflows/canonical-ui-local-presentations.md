# Repeated controls within Cave components

The desktop and web migration in [#6613](https://github.com/OpenCoven/coven-cave/issues/6613) owns the following decisions and their interaction checks. The reviewed consumer source is `5f27a56759ab2518136e4024ac02287daf507204`. Its inventory found 114 groups across 280 JSX locations in 78 files that repeat the same static control styling inside a file. A group counts a repeated tag, role and class list. It can represent two uses of the same interaction.

From a Cave checkout, run `pnpm ui:inventory /tmp/cave-ui-inventory.json`. Read `fileLocalPresentation` for current paths and line numbers. The separate `repeatedPresentation` field covers matches spanning files. A signature can qualify for both. Each row below records the product behavior that must survive adoption. Locations refer to the reviewed source.

Buttons, inputs, segmented controls, disclosures and cards refer to the public OpenCoven/ui components or Cave’s existing upstream-backed adapters. IconButton uses Cave’s Phosphor icon contract. Row and card actions retain their button or link semantics inside their host. Treat a menu item and its owning menu as one migration so keyboard navigation and focus return work together. The gallery, listbox and native select entries record deliberate exceptions and their reasons.

The nine Input groups below now use the public component at all 23 reviewed locations. The same change covers two adjacent backup settings fields for destination and snapshot retention. The Settings browser tests cover password masking, enabling Restore, preserving an unsaved draft and committing edits with Enter or Tab.

Six adjacent fields also use Input for the Canvas inspector, commit message and pull request title, group rename, and two workspace paths. Cave’s consistency check covers all nine screens. Settings retains the inline stop-phrase entry beside its removable chips so the entire editor has one focus surface. Issue #6613 owns that exception.

The Chat header, compact workspace and Task work view share the code rail toggle, including its expanded state and changed-file count. The rail uses the package Button and Badge and Cave’s IconButton adapter. Composer environment icons use the secondary text color. The selected rail tab pairs the theme accent with a visible edge marker.

The Marketplace card layout, Canvas viewport size and Canvas editor mode use the shared segmented control. Marketplace saves the selected layout. Canvas keeps the iframe mounted across viewport changes, and Gallery returns keyboard focus to the sketch that opened the editor. Expand and native fullscreen are independent actions.

## Checking changes

Run `pnpm check:ui-consistency` when changing desktop or web controls. It checks repeated static styling on native buttons, inputs, selects, textareas and disclosure summaries throughout `src`. A signature combines the native element, its static role and its sorted CSS classes. The check recognizes JSX string attributes and string literals in JSX expressions. It ignores controls with only focus or screen-reader utilities. For class templates with interpolated values, the same check records repeated, complete component class names such as `toolbar__item` in `conditionalPresentation`. A modifier class or a token touching an interpolation cannot establish a shared base class. Other dynamic expressions and controls constructed through factories still need inventory review. The GitHub composer uses the public Button for slash commands, mentions, metadata choices and removable chips. The split overlay uses drag-only regions. Each sidebar destination also exposes the same left and right actions through a context menu on desktop. Pane Close and Focus use the shared icon button.

The [baseline](../../scripts/native-presentation-baseline.json) records the count for each file and signature that occurs at least twice anywhere in the source. A duplicate that crosses a file boundary counts even if each file contains only one use. New or expanded repetitions fail with source locations. Use the shared component that owns the behavior, or document a necessary exception with its owner and rationale during review.

After removing repetitions, run `node scripts/ui-consistency.mjs --ratchet-presentations` and commit the reduced baseline with the migration. This command can only retire allowances and leaves the baseline untouched when it finds an increase. `node scripts/ui-consistency.mjs --json` includes the same comparison for CI.

## Adoption review

| Source and lines | Decision | Behavior |
| --- | --- | --- |
| [arcade-panel.tsx](../../src/components/arcade-panel.tsx) · 58, 72 | Button | Preserve the game restart action separately from closing its overlay. |
| [automations/familiar-carousel.tsx](../../src/components/automations/familiar-carousel.tsx) · 138, 162 | Card action | Keep the all-familiars option and the individual familiar selection distinct. |
| [automations/ritual-overview.tsx](../../src/components/automations/ritual-overview.tsx) · 110, 153, 180 | Row action | Keep opening an inbox item, expanding a group and resolving a familiar separate. |
| [board-card-stack.tsx](../../src/components/board-card-stack.tsx) · 281, 294 | Button with visible label and icon (adopted) | Keep jumping to a linked conversation separate from starting new work. |
| [board-inspector.tsx](../../src/components/board-inspector.tsx) · 353, 626 | Button | Keep app-browser and Asana destinations distinct, with truncation inside the attachment row. |
| [board-inspector.tsx](../../src/components/board-inspector.tsx) · 2260, 2271 | Button | Retain local and fleet dispatch permissions. |
| [board-kanban.tsx](../../src/components/board-kanban.tsx) · 527, 535 | IconButton | Scroll the originating board lane and retain boundary disabled states. |
| [bottom-terminal.tsx](../../src/components/bottom-terminal.tsx) · 1145, 1149, 1153 | IconButton | Preserve terminal search direction and focus return when closing find. |
| [browser-pane.tsx](../../src/components/browser-pane.tsx) · 921, 927 | IconButton | Retain embedded browser back and forward availability. |
| [browser-pane.tsx](../../src/components/browser-pane.tsx) · 933, 964, 970 | IconButton | Preserve reload versus stop, Home and opening the system browser. |
| [canvas-add-tile.tsx](../../src/components/canvas-add-tile.tsx) · 575, 607, 636, 711 | Button (adopted) | Stop generation, dismiss errors and discard draft changes through their existing handlers. |
| [canvas-add-tile.tsx](../../src/components/canvas-add-tile.tsx) · 599, 612, 621, 640, 715, 844, 921 | Button (adopted) | Keep sign-in, generation retries and save actions tied to the active canvas operation. |
| [canvas-add-tile.tsx](../../src/components/canvas-add-tile.tsx) · 695, 745 | Button (adopted) | Apply only the selected suggestion to the current draft. |
| [canvas-add-tile.tsx](../../src/components/canvas-add-tile.tsx) · 816, 875 | Button (adopted) | Switch between code and description without discarding the canvas draft. |
| [canvas-editor.tsx](../../src/components/canvas-editor.tsx) · 1217, 1227 | Button with visible label and icon (adopted) | Keep attachment selection separate from opening a design inspector. |
| [canvas-editor.tsx](../../src/components/canvas-editor.tsx) · 1291, 1355 | Button | Preserve the saving and generating states for sketch and comment actions. |
| [canvas-editor.tsx](../../src/components/canvas-editor.tsx) · 1368, 1429 | Input (adopted) | Preserve canvas comment and improvement drafts and Enter submission. |
| [chat-artifact-viewer.tsx](../../src/components/chat-artifact-viewer.tsx) · 737, 750, 915 | IconButton | Retain clipboard feedback, external browser and refine dismissal. |
| [chat-artifact-viewer.tsx](../../src/components/chat-artifact-viewer.tsx) · 758, 884, 978 | Button | Preserve copy, generation cancellation and the saving state. |
| [chat-canvas-view.tsx](../../src/components/chat-canvas-view.tsx) · 410, 420 | IconButton | Keep live-preview interaction and fullscreen expansion independently selectable. |
| [chat-familiar-capabilities.tsx](../../src/components/chat-familiar-capabilities.tsx) · 741, 761 | Button | Keep retry and familiar setup reachable when capability loading fails. |
| [chat-find-band.tsx](../../src/components/chat-find-band.tsx) · 155, 165 | Button (adopted) | Keep match-case and whole-word pressed state and query updates. |
| [chat-find-band.tsx](../../src/components/chat-find-band.tsx) · 179, 189, 199 | IconButton (adopted) | Previous and next match and close must preserve find navigation. |
| [chat-find-band.tsx](../../src/components/chat-find-band.tsx) · 306, 312 | Button (adopted) | Preserve the labels and keyboard actions for find options. |
| [chat-router.tsx](../../src/components/chat-router.tsx) · 769, 804 | Button | Keep chat routing retries and the setup recovery destination. |
| [chat-settings-view.tsx](../../src/components/chat-settings-view.tsx) · 95, 139 | Input (adopted) | Retain numeric bounds, Enter-to-blur and preference commit behavior. |
| [chat-start-from-bands.tsx](../../src/components/chat-start-from-bands.tsx) · 203, 212 | IconButton (adopted) | Keep carousel boundaries and the selected start page. |
| [chat-view.tsx](../../src/components/chat-view.tsx) · 2132, 2136, 2140, 2144 | Button | Keep retry, stop, summarize and attachment availability tied to the active turn. |
| [chat-view.tsx](../../src/components/chat-view.tsx) · 11051, 11056, 11064 | Button | Retain pending undo and the confirmation needed to revert a file. |
| [code-composer.tsx](../../src/components/code-composer.tsx) · 201, 253 | Button | Keep the full-thread and continuation destinations tied to the current code session. |
| [code-review-rail.tsx](../../src/components/code-review-rail.tsx) · 296, 313 | IconButton | Preserve rail width and visibility commands. |
| [code-session-picker.tsx](../../src/components/code-session-picker.tsx) · 328, 342 | Button | Preserve the search query for a new session and the all-groups reset. |
| [code-work-scheduler.tsx](../../src/components/code-work-scheduler.tsx) · 573, 663, 678 | Button | Retain issue-specific navigation targets in each scheduler view. |
| [code-workbench.tsx](../../src/components/code-workbench.tsx) · 847, 859 | Button with visible label and icon (adopted) | Keep workspace inspection separate from the keyboard-shortcut dialog. |
| [command-palette.tsx](../../src/components/command-palette.tsx) · 1150, 1166 | IconButton | Remove the named scope or filter and keep the palette open. |
| [composer-context-pill.tsx](../../src/components/composer-context-pill.tsx) · 357, 442, 461 | Button | Keep project, worktree and branch pickers anchored to their opener. |
| [coven-roster-popover.tsx](../../src/components/coven-roster-popover.tsx) · 67, 76 | IconButton | Move the correct familiar and retain disabled reorder boundaries. |
| [daily-report-carousel.tsx](../../src/components/daily-report-carousel.tsx) · 539, 547 | IconButton | Retain carousel boundaries for previous and next daily views. |
| [daily-report-day.tsx](../../src/components/daily-report-day.tsx) · 364, 378 | Selectable row | Preserve chapter selection and the whole-day option. |
| [daily-report-day.tsx](../../src/components/daily-report-day.tsx) · 458, 476 | Button | Return to the whole day or expand the current section independently. |
| [daily-report-day.tsx](../../src/components/daily-report-day.tsx) · 592, 598 | Button | Open the outstanding items or reminders for the current report. |
| [daily-report-shipped.tsx](../../src/components/daily-report-shipped.tsx) · 151, 160 | Selectable control | Keep counts attached to the selected shipped-work facet. |
| [dashboard/bento-dashboard.tsx](../../src/components/dashboard/bento-dashboard.tsx) · 562, 565, 622, 625 | IconButton | Page the familiar and chart carousels independently. |
| [debug-pane.tsx](../../src/components/debug-pane.tsx) · 242, 293 | Disclosure | Reveal the matching debug record without changing the selected entry. |
| [detail-split-host.tsx](../../src/components/detail-split-host.tsx) · 357, 411 | IconButton | Close the intended split tile and keep its accessible name. |
| [document-reader-markdown.tsx](../../src/components/document-reader-markdown.tsx) · 166, 174 | IconButton | Keep copy feedback separate from the code wrapping toggle. |
| [document-reader.tsx](../../src/components/document-reader.tsx) · 605, 615 | IconButton | Keep reader size bounds and spoken current size. |
| [familiar-analytics-content.tsx](../../src/components/familiar-analytics-content.tsx) · 718, 731 | Button with visible label and icon (adopted) | Page the current familiar’s sessions and retain disabled boundaries. |
| [familiar-studio-brain-tab.tsx](../../src/components/familiar-studio-brain-tab.tsx) · 943, 995, 1019, 1043, 1227, 1337, 1447 | Input (adopted) | Preserve provider drafts, datalist suggestions and blur or Enter commits. |
| [familiar-summoning-circle.tsx](../../src/components/familiar-summoning-circle.tsx) · 568, 1731 | IconButton | Close the summoning or enhancement layer and restore focus to its trigger. |
| [familiar-switcher.tsx](../../src/components/familiar-switcher.tsx) · 388, 395 | Button | Keep familiar management and reorder mode distinct in the switcher. |
| [familiar-tab-analytics.tsx](../../src/components/familiar-tab-analytics.tsx) · 275, 370 | Button | Retry only the analytics request that failed. |
| [familiar-work-queue-sections.tsx](../../src/components/familiar-work-queue-sections.tsx) · 612, 630 | Button | Claim work or add handoff notes subject to the existing availability rules. |
| [familiar-work-queue-sections.tsx](../../src/components/familiar-work-queue-sections.tsx) · 678, 684, 687, 690 | Button | Keep selection and editor focus when inserting code, quotes, lists and links. |
| [github-card/meta-section.tsx](../../src/components/github-card/meta-section.tsx) · 78, 130 | IconButton | Remove only the named assignee or label. |
| [github-pr-reader.tsx](../../src/components/github-pr-reader.tsx) · 269, 396 | Button | Open the current pull request on GitHub from either reader location. |
| [github-view.tsx](../../src/components/github-view.tsx) · 243, 260 | Input (adopted) | Preserve username autocomplete and password masking in the GitHub connection form. |
| [github-view.tsx](../../src/components/github-view.tsx) · 496, 686 | Menu action | Preserve familiar selection and the separate safe-merge confirmation. |
| [github-view.tsx](../../src/components/github-view.tsx) · 1042, 1053 | Button | Keep profile links mapped to their external destinations. |
| [github-view.tsx](../../src/components/github-view.tsx) · 1827, 1849 | Button | Open the check run or commit status linked to the selected result. |
| [grimoire-launcher.tsx](../../src/components/grimoire-launcher.tsx) · 198, 262 | Button | Open the same new-stitch flow from both launcher layouts. |
| [grimoire-launcher.tsx](../../src/components/grimoire-launcher.tsx) · 300, 310 | Card action | Preserve template selection and the blank-entry alternative. |
| [grimoire-view.tsx](../../src/components/grimoire-view.tsx) · 674, 709 | Button | Keep collection selection separate from creating a document. |
| [grimoire-view.tsx](../../src/components/grimoire-view.tsx) · 2117, 2125, 2133 | SegmentedControl (adopted) | Keep Library, Journal and Relations selection, browser history and graph return. |
| [grimoire-view.tsx](../../src/components/grimoire-view.tsx) · 2293, 2302 | IconButton (adopted) | Open the correct Memories navigator and restore its previous selection. |
| [grimoire-view.tsx](../../src/components/grimoire-view.tsx) · 2346, 2405 | Disclosure | Keep each memory group’s expanded state and nesting in the Library. |
| [group-chat-view.tsx](../../src/components/group-chat-view.tsx) · 1793, 1805 | Input (adopted) | Commit the conversation topic and goal independently on blur. |
| [group-chat-view.tsx](../../src/components/group-chat-view.tsx) · 1968, 1985 | Button | Retain the pending group run when resuming or revealing other runs. |
| [home/home-feed.tsx](../../src/components/home/home-feed.tsx) · 193, 244 | Row action | Keep the repository and task destinations of Home feed rows distinct. |
| [inspector-pane.tsx](../../src/components/inspector-pane.tsx) · 138, 210 | Button | Return to the preceding inspector level in each detail view. |
| [inspector-pane.tsx](../../src/components/inspector-pane.tsx) · 145, 153, 232 | IconButton | Preserve reader fullscreen state and the Open in Memories destination. |
| [journal/journal-entries.tsx](../../src/components/journal/journal-entries.tsx) · 694, 704, 740, 752 | IconButton | Keep previous and next journal entries separate from edit and cancel. |
| [marketplace/marketplace-detail.tsx](../../src/components/marketplace/marketplace-detail.tsx) · 351, 528 | IconButton (adopted) | Listing and Craft draft details return focus to their opener. Skill details and Craft creation use the same Close control. |
| [md-editor/md-editor.tsx](../../src/components/md-editor/md-editor.tsx) · 383, 397 | Button | Keep toolbar metadata and cancellation actions tied to the local draft. |
| [message-bubble.tsx](../../src/components/message-bubble.tsx) · 1497, 1509 | Button with visible label and icon (adopted) | Keep retry availability and expandable response state independent. |
| [message-bubble.tsx](../../src/components/message-bubble.tsx) · 1526, 1538 | IconButton | Move between response branches without changing the underlying conversation. |
| [message-reader.tsx](../../src/components/message-reader.tsx) · 452, 492 | IconButton | Keep export separate from copy feedback inside the reader. |
| [message-reader.tsx](../../src/components/message-reader.tsx) · 465, 475 | Menu action | Keep the export menu’s item roles, keyboard handling and Markdown or PDF format. |
| [message-reader.tsx](../../src/components/message-reader.tsx) · 509, 676, 952 | IconButton | Dismiss only the active reader, selection or source layer. |
| [mobile-handoff-modal.tsx](../../src/components/mobile-handoff-modal.tsx) · 455, 496 | Button | Retain explicit copy of the selected handoff address and copy feedback. |
| [new-chat-launch.tsx](../../src/components/new-chat-launch.tsx) · 63, 68 | Card action | Retain familiar selection and the read-only chat destination as distinct launch options. |
| [notification-bell.tsx](../../src/components/notification-bell.tsx) · 919, 947 | Button | Preserve independent pressed states for muted event kinds and muted familiars. |
| [onboarding-overlay.tsx](../../src/components/onboarding-overlay.tsx) · 2417, 2449 | Button | Preserve pending connection checks and cancellation inside setup. |
| [projects-view.tsx](../../src/components/projects-view.tsx) · 892, 1006 | Disclosure | Keep each project access detail panel associated with its trigger. |
| [proposal-approval.tsx](../../src/components/proposal-approval.tsx) · 75, 416 | Button | Refresh only the requested outcome or proposal feed. |
| [rail-file-preview.tsx](../../src/components/rail-file-preview.tsx) · 623, 643, 682, 692, 726, 740, 749 | Button | Retain edit, copy and conflict-resolution actions for the selected file. |
| [right-chat-panel.tsx](../../src/components/right-chat-panel.tsx) · 122, 133, 915, 925, 936, 947 | IconButton | Keep follow, new chat, pop-out and close distinct in each panel state. |
| [role-surfaces/chart-room-band.tsx](../../src/components/role-surfaces/chart-room-band.tsx) · 206, 217 | IconButton | Move through owed decisions without changing their state. |
| [role-surfaces/chart-room-orchestration.tsx](../../src/components/role-surfaces/chart-room-orchestration.tsx) · 224, 255, 295, 321 | Selectable row | Keep the row layout and lock the chosen familiar, step or capability. |
| [role-surfaces/chart-room-step-sheet.tsx](../../src/components/role-surfaces/chart-room-step-sheet.tsx) · 212, 243 | IconButton | Retain lane boundaries and unavailable move directions. |
| [role-surfaces/chart-room-step-sheet.tsx](../../src/components/role-surfaces/chart-room-step-sheet.tsx) · 221, 235 | Button | Keep neighboring step navigation independent of lane mutation. |
| [role-surfaces/chart-room-step-sheet.tsx](../../src/components/role-surfaces/chart-room-step-sheet.tsx) · 271, 350 | Button | Keep upstream and downstream task links distinguishable. |
| [role-surfaces/chart-room-step-sheet.tsx](../../src/components/role-surfaces/chart-room-step-sheet.tsx) · 309, 367 | Button | Keep each dependency picker anchored with its own focus return. |
| [role-surfaces/navigator-surface.tsx](../../src/components/role-surfaces/navigator-surface.tsx) · 1331, 1442, 1476 | Disclosure | Keep each log section independently expanded and its header keyboard-accessible. |
| [role-surfaces/scribe-surface.tsx](../../src/components/role-surfaces/scribe-surface.tsx) · 281, 373 | Row action | Keep document and journal navigation within the Scribe surface. |
| [role-surfaces/x-comms/approval-card.tsx](../../src/components/role-surfaces/x-comms/approval-card.tsx) · 273, 283, 293 | Button | Preserve draft return and queue removal as distinct approval decisions. |
| [role-surfaces/x-comms/composer.tsx](../../src/components/role-surfaces/x-comms/composer.tsx) · 198, 271 | Button | Keep the thread-post and tone menus scoped to the active X draft. |
| [role-surfaces/x-comms/queue-rail.tsx](../../src/components/role-surfaces/x-comms/queue-rail.tsx) · 203, 218 | Button | Keep the blocker detail destination separate from declining to draft. |
| [session-changes-rows.tsx](../../src/components/session-changes-rows.tsx) · 239, 330 | Button | Cancel the current change review without mutating the underlying files. |
| [settings-shell.tsx](../../src/components/settings-shell.tsx) · 711, 919 | Input (adopted) | Preserve password masking and separate backup and sync submissions. |
| [stitch-intake.tsx](../../src/components/stitch-intake.tsx) · 329, 454 | Input (adopted) | Keep stitch title and reference drafts separately controlled. |
| [top-bar.tsx](../../src/components/top-bar.tsx) · 127, 140 | IconButton | Preserve navigation and chat list drawers and their expanded states. |
| [vault-panel.tsx](../../src/components/vault-panel.tsx) · 231, 340 | Input (adopted) | Keep variable name validation separate from the optional description. |
| [vault-panel.tsx](../../src/components/vault-panel.tsx) · 273, 282 | Button | Preserve secret visibility and the user-initiated clipboard operation. |
| [vault-panel.tsx](../../src/components/vault-panel.tsx) · 355, 498, 608 | Button | Keep cancel, refresh and reference review separate from secret value edits. |
| [vault-panel.tsx](../../src/components/vault-panel.tsx) · 617, 629, 645 | Button | Copy a reference, edit metadata and request grant changes without exposing values. |
| [voice-call-overlay.tsx](../../src/components/voice-call-overlay.tsx) · 443, 449, 655, 673 | Button | Keep call controls independently toggleable and preserve their accessible names. |
| [voice-call-overlay.tsx](../../src/components/voice-call-overlay.tsx) · 510, 558, 588, 601 | Button | Retain retry destinations and the saving state during voice recovery. |
| [voice-provider-settings.tsx](../../src/components/voice-provider-settings.tsx) · 141, 310 | Input (adopted) | Preserve provider field Enter behavior and secret input handling. |
| [workspace-sidebar.tsx](../../src/components/workspace-sidebar.tsx) · 826, 835 | IconButton | The shared class only prevents shrinkage. Preserve the independent error dismissal and spoken label. |
| [workspace-sidebar.tsx](../../src/components/workspace-sidebar.tsx) · 964, 1038, 1100 | Button | Expand each sidebar bucket independently and retain its remaining count. |

## Retained native behavior and specimens

| Source and lines | Decision | Behavior |
| --- | --- | --- |
| [role-surfaces/navigator-surface.tsx](../../src/components/role-surfaces/navigator-surface.tsx) · 1249, 1267 | Listbox exception | Retain the host listbox’s option role, selected state and closed-on-select behavior until a compatible shared listbox is available. |
| [stitch-intake.tsx](../../src/components/stitch-intake.tsx) · 363, 433 | Native select exception | Keep the browser picker and its keyboard behavior for collections and chat sessions. The pinned package exposes no native select. |
| [ui/beautiful/ApprovalCard.tsx](../../src/components/ui/beautiful/ApprovalCard.tsx) · 373, 402 | Gallery exception | Retain the vendored Beautiful UI comparison specimen so its reference appearance can be compared. |
