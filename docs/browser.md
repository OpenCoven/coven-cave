# The Browser

How Cave's built-in Browser works, what a web page may do in it, and how to test it.

## How it works

In the desktop app each tab is a native web view. The system draws it above
Cave's own interface, so nothing in Cave can appear on top of a page. Cave
measures the page area and tells Rust where to put the web view.

- A visible `dialog`, `menu` or `listbox` hides the page while it is open. The
  open-tabs tray doesn't: it pushes the page down. A floating notice makes the
  page shorter.
- Only the tab on screen is drawn. Other tabs keep their place, typed text and
  sound, but stop drawing. On macOS the page is moved aside at full size before
  it is hidden, because shrinking it can bring it back black.
- Every command carries a rising number, so a late answer can't undo a newer one.
- Tabs you keep are saved on this device. A chat link opened for one visit isn't.
- The web version has no native view. It shows pages in a frame, which many
  sites refuse.

| File | Role |
| --- | --- |
| `src/components/browser-pane.tsx` | Tabs, history, loading, failures and sharing |
| `src/components/browser-bar.tsx` | The bar: address, search, open tabs and the menu |
| `src/components/browser-share.ts` | Exactly what goes to a chat or a project |
| `src/components/browser-tab-state.ts` | Saved tabs, titles and typed addresses |
| `src/lib/browser-live-tabs.ts` | Which pages are still loaded |
| `src/lib/browser-native-overlay.ts` | Where the page may sit |
| `src-tauri/src/browser_native.rs` | Showing and hiding a page |
| `src-tauri/src/browser_address.rs` | Which addresses may open |
| `src-tauri/src/browser_leaving.rs` | New tabs and downloads |
| `src-tauri/src/browser_failures.rs` | Why a page failed (macOS) |
| `src-tauri/src/browser_reading.rs` | The selection or a picture, when you share it (macOS) |

Back and Forward follow [`navigation-history.md`](navigation-history.md), which
stores a number for each page and never its address.

## Safety limits

Every page is untrusted.

- **Addresses.** Only `http` and `https` open. Rust refuses Cave's own address on
  every move a tab makes, including redirects, and for downloads. Frames inside
  a page are checked on macOS only. Other local ports still open, so you can view
  your own dev server.
- **Commands.** A page can send its title and say that a link was clicked.
  It can't call any other Cave command. Rust reads the address from the web
  view, never from the page, and ignores a page that isn't on screen yet or
  any more. So a page can't show itself under another site's address.
- **New tabs.** Only the tab on screen can open one, at most one a second. On
  macOS you must have clicked the page first.
- **Downloads** are shown in their folder and never opened.
- **Camera and microphone** are refused for every page. Cave's own voice calls keep
  the microphone.
- **Sharing.** You start every share. It fills in a draft that you can read,
  change and send yourself, in the chat on screen or in a new one.
  - **Text** you selected (macOS) or copied is cut at 8,000 characters, quoted, and
    marked as page text, not instructions. Characters you can't see are removed.
  - **A picture** (macOS) shows the part of the page on screen and nothing of Cave.
    You see it beside the draft and can remove it.
  - Cave reads the page once for each click, and a page can't ask for it. If the
    page or the chat changes first, nothing is added.
  - A page's scripts can't fake the answer, but they can change what is selected.
    Check the text before you send it.
    Text selected inside a frame isn't read; copy and paste it instead.
  - **"Save to a project"** stores the title and address only.
  - User names and passwords are removed from addresses.
- **Familiars can't see or control a page.**

Known gap: a public name that points at this computer isn't recognised as Cave's
address. Cave's server still checks each request itself.

## How to test it

| What | Command |
| --- | --- |
| What Cave asks for and shows | `pnpm exec playwright test --project=desktop tests/browser-native.spec.ts tests/browser-tabs.spec.ts` |
| Phone size | `pnpm exec playwright test --project=pixel-5 --project=iphone-13 tests/mobile/browser-bar.spec.ts` |
| Order, addresses and limits in Rust | `cd src-tauri && cargo test --lib browser` |
| What a page may call | `node --test src-tauri/permissions/desktop-permissions.test.mjs` |

The browser tests use a stand-in for the desktop app
(`tests/fixtures/native-browser.ts`). They can't prove that a real page loads,
hides or comes back. For that, run the desktop app with `bash scripts/dev-app.sh`.
Use your own port and bundle ID if Cave is already installed.

In the desktop app, check at least:

1. Open two tabs, scroll and type in one, switch away and back. Nothing reloads.
2. Open a menu over the page, then close it. The page comes back, not black.
3. Open an address that doesn't exist. The message names one next step.
4. Leave the Browser and return.
5. With ten tabs open, hidden pages should use almost no processor time.

Failure reasons and the click needed before a new tab are macOS only. Windows
has its own script, `scripts/windows-native-browser-regression.ps1`.
