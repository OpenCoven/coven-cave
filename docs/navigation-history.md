# Navigation history

What Back and Forward do, and how to add a page, tab or overlay to them.

## The rules

- Each window has **one ordered list of places**. Back shows the nearest earlier
  place, Forward the nearest later one, in the order they were visited.
- A **place** is a page, the chat open on it, and the value of each tab, section
  and filter on it. Going back to a page restores all of them together.
- A new move drops everything after the current place. Back and Forward never
  add to the list.
- A place that no longer exists is passed over. So is one that would look the
  same as the page on screen. An arrow is enabled only if it leads somewhere.
- An overlay (a dialog, drawer or picker) is not a place. While one is open,
  Back closes it. Neither arrow opens it again.
- The list holds at most 100 places. It is kept in session storage, so it
  survives Settings and a reload, and ends with the window.
- It stores ids and tab names only: never message text, search text, web
  addresses or file contents.

## Where things live

| File | Role |
| --- | --- |
| `src/lib/navigation-history.ts` | The rules. No React and no browser globals. |
| `src/lib/surface-history.ts` | This window's list, connected to the browser. |
| `src/lib/use-surface-history.ts` | The hooks that pages use. |
| `src/components/navigation-history-tracker.tsx` | Reports route changes and the browser's own Back. |
| `src/components/workspace.tsx` | Shows a workspace page or a chat when asked (`showPlace`). |
| `src/components/desktop-history-nav.tsx` | The two arrows. |
| `scripts/navigation-inventory.mjs` | What is tracked, what is not, and why. |

`src/lib/navigation-history.test.ts` compares the rules with a plain reference
model over long seeded random runs. If you change a rule, change the model first.
`tests/nav-history-order.spec.ts` covers the same rules in the running app.

## Adding a tab, section or filter

Use `useSurfaceHistory` in place of `useState`:

```tsx
const { value: tab, select, show, restored } = useSurfaceHistory<Tab>({
  id: "board:tab",
  initial: "tasks",
});
```

- `select` is for a person's choice. It adds a step.
- `show` is for everything else: a default, a deep link, a hand-off from another
  page. It changes the current place without adding a step.
- `restored()` is true when Back, Forward or a reload supplied the value. Check
  it in an effect before applying a default read on mount.
- `exists` says whether a stored value can still be shown, for example whether a
  project is still there.
- `persist: false` keeps the value out of storage. Use it for anything typed.
- `coalesceMs` joins quick changes, such as typing in a filter, into one step.

If a parent already owns the state, use `useTrackedSurfaceValue`. For overlays,
use `useOverlayHistory` or `useDetailOverlayHistory`. Leave out an overlay that
a stray Back must not close, such as an active call or a destructive
confirmation.

If a page only learns after loading that what it shows is gone, call
`useMissingPlace(true)`. Back then carries on past it, while someone who followed
a link stays and reads the page's own message.

## The inventory

`scripts/navigation-inventory.mjs` lists every page, tab strip, filter, toggle
and overlay as tracked or left out, with a reason.
`scripts/navigation-inventory.test.mjs` reads the source and fails when a new one
is missing. Track it if choosing it replaces what the page is showing. Leave it
out if the thing the person was looking at is still on screen.

## The browser's own Back

Workspace pages share one browser entry. Opening a chat or another route adds
one. Each entry carries its position in `history.state.caveEntry`, and each place
remembers the entry it was shown in. The arrows ask the browser to go exactly as
far as the place needs; the browser's own Back lands on the place last shown in
the entry it reaches. If the browser no longer has an entry, the place is shown
in the current one after a second.
