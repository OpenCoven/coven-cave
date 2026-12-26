/**
 * Saving links from the command palette (#7110): a pasted link, or
 * `/save <url>` (alias `/link`), saves to the Research Desk, the same store
 * chat's `/save` writes. Pure, so the palette and its tests share one reading
 * of the query and one set of words for the outcome.
 */

import { extractLinks } from "./link-extractor.ts";
import {
  LINK_CATEGORY_META,
  MAX_LINKS_PER_SAVE,
  categorizeLink,
  deriveLinkTitle,
  linkCategoryMeta,
} from "./link-organizer.ts";

export type PaletteLinkSave = {
  /** The links to save, at most one save's worth. */
  urls: string[];
  /** How many links the query held, when that is more than one save takes. */
  found: number;
  /** Typed as `/save` or `/link`, so the save is what was asked for. */
  command: boolean;
  /** Nothing but links was typed, so saving leads the list. */
  leads: boolean;
};

const SAVE_COMMAND = /^\/(?:save|link)(?=\s|$)([\s\S]*)$/i;
const LINK = /https?:\/\/[^\s)\]>'"`]+/gi;

/**
 * What the query asks to save, or null when it holds no link and isn't
 * `/save`. Bare `/save` returns no links: the palette then asks for one.
 */
export function paletteLinkSave(query: string): PaletteLinkSave | null {
  const text = query.trim();
  const command = text.match(SAVE_COMMAND);
  const found = command ? extractLinks(command[1]) : /https?:\/\//i.test(text) ? extractLinks(text) : [];
  if (!command && found.length === 0) return null;
  const leftover = command ? "" : text.replace(LINK, " ").replace(/[\s,;|]+/g, "");
  return {
    urls: found.slice(0, MAX_LINKS_PER_SAVE),
    found: found.length,
    command: Boolean(command),
    leads: Boolean(command) || leftover.length === 0,
  };
}

/** The palette row's two lines. */
export function paletteLinkSaveRow(save: PaletteLinkSave): { title: string; detail: string } {
  const [first] = save.urls;
  if (!first) return { title: "Save a link to the Research Desk", detail: "Paste a link after /save." };
  if (save.urls.length === 1) {
    return {
      title: "Save to the Research Desk",
      detail: `${deriveLinkTitle(first)} · ${LINK_CATEGORY_META[categorizeLink(first)].label}`,
    };
  }
  const kinds = [...new Set(save.urls.map((url) => LINK_CATEGORY_META[categorizeLink(url)].label))];
  const over = save.found > save.urls.length ? ` The first ${save.urls.length} of ${save.found}.` : "";
  return {
    title: `Save ${save.urls.length} links to the Research Desk`,
    detail: `${kinds.join(", ")}.${over}`,
  };
}

export type SaveLinksResponse = {
  ok?: boolean;
  added?: { category: string; title?: string }[];
  duplicates?: string[];
  invalid?: string[];
  failed?: unknown[];
  error?: string;
};

export type PaletteLinkSaveOutcome =
  | { ok: true; title: string; body?: string }
  | { ok: false; message: string };

/** One sentence for what the save did, from the route's answer. */
export function paletteLinkSaveOutcome(status: number, body: SaveLinksResponse | null): PaletteLinkSaveOutcome {
  if (!body?.ok) {
    // A server fault reports its own internals; say what it means instead.
    if (status >= 500) return { ok: false, message: "Couldn’t save. Cave couldn’t update its saved links." };
    const reason = body?.error?.trim();
    return {
      ok: false,
      message: reason ? `Couldn’t save: ${reason}.`.replace(/\.\.$/, ".") : `Couldn’t save the link (HTTP ${status}).`,
    };
  }
  const added = body.added ?? [];
  const duplicates = body.duplicates?.length ?? 0;
  const failed = (body.invalid?.length ?? 0) + (body.failed?.length ?? 0);
  if (added.length === 0) {
    if (duplicates > 0 && failed === 0) {
      return { ok: true, title: "Already on the Research Desk" };
    }
    return { ok: false, message: failed === 1 ? "That link couldn’t be saved." : "Those links couldn’t be saved." };
  }
  const kinds = [...new Set(added.map((link) => linkCategoryMeta(link.category).label))].join(", ");
  const notes = [
    duplicates > 0 ? `${duplicates} already saved` : "",
    failed > 0 ? `${failed} couldn’t be saved` : "",
  ].filter(Boolean);
  const lead = added.length === 1 ? (added[0].title?.trim() || kinds) : kinds;
  return {
    ok: true,
    title: added.length === 1 ? "Saved to the Research Desk" : `Saved ${added.length} links to the Research Desk`,
    body: [lead, ...notes].join(" · "),
  };
}
