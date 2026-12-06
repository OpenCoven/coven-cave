import { replaceHistoryUrl } from "@/lib/history-url";
import { MODE_ALIASES } from "@/lib/workspace-mode";
import { isWorkspacePageId, type WorkspacePageId } from "@/lib/workspace-page-registry";

const CHAT_HASH_PREFIX = "#chat-";

export function readChatHash(): string | null {
  if (typeof window === "undefined" || !window.location.hash.startsWith(CHAT_HASH_PREFIX)) return null;
  try {
    return decodeURIComponent(window.location.hash.slice(CHAT_HASH_PREFIX.length));
  } catch {
    return null;
  }
}

export function clearChatHash() {
  if (typeof window === "undefined" || !window.location.hash.startsWith(CHAT_HASH_PREFIX)) return;
  replaceHistoryUrl(window.location.pathname + window.location.search);
}

function readWorkspacePageParam(name: string): WorkspacePageId | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get(name);
  if (!raw) return null;
  return isWorkspacePageId(raw) ? raw === "home" ? MODE_ALIASES.home : raw : null;
}

export function readModeParam(): WorkspacePageId | null {
  return readWorkspacePageParam("mode");
}

export function readSplitPageParam(): WorkspacePageId | null {
  return readWorkspacePageParam("split");
}

export function readSplitSideParam(): "left" | "right" {
  if (typeof window === "undefined") return "right";
  return new URLSearchParams(window.location.search).get("splitSide") === "left" ? "left" : "right";
}

/** Calendar and Browser are addressable across reloads. Preserve unrelated link parameters. */
export function syncWorkspacePageParam(next: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  const previous = url.searchParams.get("mode");
  if (previous === next) return;
  const addressable = next === "calendar" || next === "browser";
  if (!addressable && previous !== "calendar" && previous !== "browser") return;
  if (previous === "calendar") {
    for (const key of ["date", "item", "familiar"]) url.searchParams.delete(key);
  }
  if (addressable) {
    url.searchParams.set("mode", next);
    if (/^#(?:card-|chat-|grimoire:)/.test(url.hash)) url.hash = "";
  } else {
    url.searchParams.delete("mode");
  }
  if (next !== "browser" && url.hash === "#browser") url.hash = "";
  replaceHistoryUrl(url.pathname + url.search + url.hash);
}

export function clearModeParam() {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("mode") && !params.has("split") && !params.has("splitSide")) return;
  params.delete("mode");
  params.delete("split");
  params.delete("splitSide");
  const query = params.toString();
  replaceHistoryUrl(window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
}
