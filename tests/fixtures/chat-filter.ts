import type { Locator, Page } from "@playwright/test";

// The familiar selection, which is also Chat's familiar filter. From 1024px it
// is the familiar column at the window's left edge, one avatar per familiar;
// narrower windows keep the dropdown, opened from the "Filter chats" button on
// Chat (#6478).

/** True when this viewport shows the familiar column. */
export function familiarColumnShown(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) >= 1024;
}

/** The familiar column (desktop widths). */
export function familiarColumn(page: Page): Locator {
  return page.getByRole("navigation", { name: "Familiars", exact: true });
}

/** One toggle in the familiar column; "All familiars" is the clear-all button. */
export function columnFamiliar(page: Page, name: string): Locator {
  return familiarColumn(page).getByRole("button", { name, exact: true });
}

export type ChatFilter = {
  /** Scope that holds the familiar controls. */
  controls: Locator;
  /** Dismisses the narrow-width popover; the column needs nothing. */
  close: () => Promise<void>;
};

export async function openChatFilter(page: Page): Promise<ChatFilter> {
  if (familiarColumnShown(page)) {
    return { controls: familiarColumn(page), close: async () => {} };
  }
  await page.getByRole("button", { name: /^Filter chats:/ }).click();
  const dialog = page.getByRole("dialog", { name: "Filter chats", exact: true });
  return { controls: dialog, close: () => page.keyboard.press("Escape") };
}

/**
 * Choose a familiar at this viewport. A plain choice selects only that
 * familiar (on Chat it opens their chat). `add` toggles it in the selection
 * without opening anything: ⌘/Ctrl-click in the column, the row's checkbox in
 * the dropdown. "All familiars" clears the selection. Leaves the narrow-width
 * popover open, so callers can assert on it.
 */
export async function chooseFamiliar(page: Page, name: string, { add = false } = {}): Promise<ChatFilter> {
  const filter = await openChatFilter(page);
  if (familiarColumnShown(page)) {
    await columnFamiliar(page, name).click(add ? { modifiers: ["ControlOrMeta"] } : undefined);
    return filter;
  }
  await filter.controls.getByRole("button", { name: /^Switch familiar/ }).click();
  const option = page.getByRole("option").filter({ hasText: name });
  if (add && name !== "All familiars") {
    await option.locator(".familiar-switcher__checkbox").click();
    await page.keyboard.press("Escape");
  } else {
    await option.click();
  }
  return filter;
}

/** The control that shows the selection at All familiars, at this viewport. */
export function chatFilterAtAllChats(page: Page): Locator {
  return familiarColumnShown(page)
    ? familiarColumn(page).getByRole("button", { name: "All familiars", exact: true, pressed: true })
    // The phone chat-list sheet repeats the button while it is open.
    : page.getByRole("button", { name: "Filter chats: All familiars", exact: true }).first();
}

/**
 * Cave's search entry: the title-bar search field on phones, or the search
 * button at the top of the familiar column from 1024px. Either one painting is
 * the shell's "chrome is up" signal that specs used to read off the field.
 */
export function shellSearchEntry(page: Page): Locator {
  return page.getByRole("searchbox").or(page.getByRole("button", { name: "Search Cave", exact: true })).first();
}
