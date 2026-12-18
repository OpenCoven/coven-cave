# Projects page handoff: 2026-12-09

## Source and scope

For [#6811](https://github.com/OpenCoven/coven-cave/issues/6811), Val supplied
`Coven Cave projects page (2).zip` and asked for it to be implemented as a
new, designated Projects page. The archive is the source for this work; the
live Claude Design project was not consulted.

Archive SHA-256:
`771e7aae04488e640f933ed16451ac07351daf89d02a12cd48f1964657316a51`.
[manifest.json](manifest.json) records all 21 entries with byte sizes and
hashes. Nothing from the archive is copied into the repository: the prototype,
its runtime bundles and the nine screenshots stay in the original zip. The
prototype is a reference, not a runnable app or a production dependency.

## What the handoff describes

One project-centric surface in two parts:

- **Index.** Every registered project in three views: dense sortable Rows,
  a card Grid grouped by organization with a Pinned section, and an Access
  matrix of projects against familiars.
- **Project page.** A header with status and actions, then five tabs:
  Overview, Chats, Tasks, Access and Settings. A New project dialog registers
  a folder and sets the active familiar's access in the same step.

## Where it landed

| Part | Implementation |
| --- | --- |
| Page container, routing, keyboard | `src/components/projects/projects-page.tsx` |
| Rows, Grid, Access matrix | `src/components/projects/projects-index-views.tsx` |
| Project header, Overview, Chats | `src/components/projects/project-detail.tsx` |
| Tasks, Access, Settings tabs | `src/components/projects/project-tabs.tsx` |
| New project dialog | `src/components/projects/new-project-dialog.tsx` |
| Styles | `src/styles/projects-page.css` |
| Stats, status, index, access and form models | `src/lib/projects/project-stats.ts`, `src/lib/projects/project-page-status.ts`, `src/lib/projects/projects-index.ts`, `src/lib/projects/project-access-matrix.ts`, `src/lib/projects/project-form-validation.ts`, `src/lib/projects/projects-page-state.ts` |
| Browser coverage | `tests/projects-page.spec.ts` |

## Decisions that differ from the handoff

The handoff was drawn before Projects moved out of Chat, so a few of its
notes no longer match the app. Each difference below is deliberate.

1. **A page of its own, not a Chat tab.** The handoff says to mount the
   surface in Chat's detail tab. #6731 moved Projects to Familiar → Projects
   the same day, and the request was for a designated page, so this is a
   workspace page named Projects beside Familiar in the sidebar.
2. **Familiar → Projects stays.** It remains the place to see one familiar's
   access across every project. The new page links to it from each project's
   Access tab. Existing entry points (⌘9, `/projects`, search results, the
   chat refusals) still open Familiar → Projects.
3. **Off the phone tab bar.** The phone bar already holds six tabs. Projects
   is in the sidebar on desktop and in the navigation drawer on phones.
4. **Real statuses.** Running, needs you, idle and quiet come from Board card
   lifecycles and session status. A running chat that a running task already
   owns is counted once.
5. **Approve means completed.** The Board has no separate approval state, so
   Approve moves a task in review to completed and Retry queues a failed task
   again. Both use the Board's existing lifecycle route.
6. **Removal has no Undo.** The handoff shows an undo toast after removing a
   project. Removing revokes the project's grants on the server and re-adding
   the folder would not restore them, so removal keeps the two-step
   confirmation and offers no undo. Adding a project does offer Undo.
7. **The project icon, not a colour picker.** Settings on the project page
   covers the folder, name and repository. The icon generator stays in the
   existing project settings dialog.
8. **Pins are local.** Pinned projects and the chosen view, sort and collapsed
   sections are kept in this browser's storage, not on the server.
9. **Copy.** "Try again" reads "Retry" to match the rest of the app.

## Not built

- The `explorations/` frames (`CaveNav.dc.html`, `Projects.dc.html`) are
  earlier studies, not deliverables.
- No pixel comparison against the nine screenshots is claimed. The build was
  checked by eye in the running app, in dark, light and one further theme, at
  desktop and phone widths.
