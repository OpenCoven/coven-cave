import { captureViewerFocus } from "./markdown-viewer-focus";
import { buttonVariants } from "@opencoven/ui/components/ui/button";
import { staticPhosphorIcon } from "@/lib/static-phosphor-icon";
import { createContext, useEffect, useRef } from "react";
import { copyText } from "@/lib/clipboard";
import { parseFileRef, type FileRef } from "@/lib/file-ref";
import {
  fileRefLinkTitle,
  openFileRef,
  type FileRefDispatch,
} from "@/lib/file-ref-open";
import { toggleCodeBlockCollapse } from "@/lib/code-block-collapse";
import { localPathFromHref, revealLocalPath, revealLocalPathLabel } from "@/lib/local-path-link";
import { FOCUSABLE } from "@/lib/use-focus-trap";
import {
  isCodeProvenance,
  stalenessForRead,
  stalenessLabel,
  stalenessTitle,
  type CodeProvenance,
  type InspectorTabId,
  type WorkingTreeRead,
} from "@/lib/code-reading";
import { wireMermaidDiagrams } from "./mermaid-viewer";

export type FileLinkResolver = (ref: FileRef) => boolean;

/** Chat provides a resolver over its transcript; everywhere else (group chat,
 *  quick chat, previews) the default null keeps prose refs as plain text. */
export const FileLinkResolverContext = createContext<FileLinkResolver | null>(null);

// ── Code reading (cave-f6mu9) ────────────────────────────────────────────────

/** What the Read/Compare buttons hand to the surface that owns the inspector. */
export type CodeReadingRequest = {
  code: string;
  lang: string;
  /** Repo-relative path when the fence named one. */
  path: string | null;
  provenance: CodeProvenance;
  /** Which tab to land on — Compare jumps straight to the diff. */
  tab: InspectorTabId;
};

export type CodeReading = {
  /** Absolute project root; null disables the working-tree check. */
  projectRoot: string | null;
  onRead: (request: CodeReadingRequest) => void;
};

/**
 * Only surfaces that can actually *show* an inspector provide this. Everywhere
 * else the default null leaves the reading controls hidden rather than
 * rendering buttons that do nothing — the same posture as file links, which
 * stay plain text until a resolver confirms they resolve.
 */
export const CodeReadingContext = createContext<CodeReading | null>(null);

/**
 * Click-time code extraction (CHAT-D7-04). The rendered block is the source
 * of truth, so header buttons do not duplicate potentially-large code in DOM
 * attributes. Line-number spans are presentation-only and excluded.
 */
function codeTextFromWrap(btn: HTMLElement): string {
  const codeEl = btn.closest(".cave-code-wrap")?.querySelector("pre code");
  if (!codeEl) return "";
  const lineEls = Array.from(codeEl.querySelectorAll(".cave-line"));
  if (lineEls.length === 0) return codeEl.textContent ?? "";
  return lineEls
    .map((line) => {
      const clone = line.cloneNode(true) as HTMLElement;
      for (const ln of Array.from(clone.querySelectorAll(".cave-ln"))) ln.remove();
      return clone.textContent ?? "";
    })
    .join("\n");
}

function wireCopyButtons(container: HTMLElement) {
  for (const btn of Array.from(container.querySelectorAll<HTMLButtonElement>(".cave-copy-btn-mounted"))) {
    if ((btn as HTMLButtonElement & { _wired?: boolean })._wired) continue;
    (btn as HTMLButtonElement & { _wired?: boolean })._wired = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    btn.addEventListener("click", () => {
      void copyText(codeTextFromWrap(btn)).then((ok) => {
        if (!ok) return;
        btn.textContent = "Copied";
        btn.classList.add("cave-copy-btn--confirmed");
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          btn.textContent = "Copy";
          btn.classList.remove("cave-copy-btn--confirmed");
        }, 2000);
      });
    });
  }
  for (const btn of Array.from(container.querySelectorAll<HTMLButtonElement>(".cave-code-collapse-btn"))) {
    if ((btn as HTMLButtonElement & { _wired?: boolean })._wired) continue;
    (btn as HTMLButtonElement & { _wired?: boolean })._wired = true;
    btn.addEventListener("click", () => {
      const wrap = btn.closest(".cave-code-wrap");
      if (wrap) toggleCodeBlockCollapse(wrap, btn);
    });
  }
  for (const btn of Array.from(container.querySelectorAll<HTMLButtonElement>(".cave-code-expand-btn"))) {
    if ((btn as HTMLButtonElement & { _wired?: boolean })._wired) continue;
    (btn as HTMLButtonElement & { _wired?: boolean })._wired = true;
    btn.addEventListener("click", () => {
      const wrap = btn.closest(".cave-code-wrap");
      if (!wrap) return;
      const expanded = wrap.classList.toggle("cave-code-wrap--expanded");
      btn.textContent = expanded ? "Show less" : "Show more";
      if (!expanded) wrap.scrollTop = 0;
    });
  }
}

type MarkdownLinkWiring = {
  /** The web URL it opens, or `local:<path>` for a file-manager link. */
  href: string;
  onOpenUrl: ((url: string) => void) | null;
  cleanup: () => void;
};

const markdownLinkWirings = new WeakMap<HTMLAnchorElement, MarkdownLinkWiring>();

function clearMarkdownLinkWiring(link: HTMLAnchorElement) {
  markdownLinkWirings.get(link)?.cleanup();
  markdownLinkWirings.delete(link);
}

function cleanupMarkdownLinks(container: HTMLElement) {
  for (const link of Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    clearMarkdownLinkWiring(link);
  }
}

/**
 * A link to a file or folder on this machine opens the system file manager,
 * never the embedded browser: resolved against the page, `/Users/…` or
 * `docs/a.md` became `http://127.0.0.1:<port>/…`, a page that cannot exist.
 * Every click is taken, modified or not, so the anchor can never navigate the
 * app away to that address.
 */
function wireLocalPathLink(link: HTMLAnchorElement, path: string) {
  const key = `local:${path}`;
  if (markdownLinkWirings.get(link)?.href === key) return;
  clearMarkdownLinkWiring(link);
  const previousTitle = link.getAttribute("title");
  const label = revealLocalPathLabel();
  link.title = `${label}: ${path}`;
  link.dataset.localPath = "true";
  const open = (event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void revealLocalPath(path).then((outcome) => {
      if (outcome === "revealed") return;
      link.title =
        outcome === "copied"
          ? `Couldn't ${label.charAt(0).toLowerCase()}${label.slice(1)}. Path copied: ${path}`
          : `Couldn't ${label.charAt(0).toLowerCase()}${label.slice(1)}: ${path}`;
    });
  };
  link.addEventListener("click", open);
  markdownLinkWirings.set(link, {
    href: key,
    onOpenUrl: null,
    cleanup: () => {
      link.removeEventListener("click", open);
      delete link.dataset.localPath;
      if (previousTitle === null) link.removeAttribute("title");
      else link.setAttribute("title", previousTitle);
    },
  });
}

function wireMarkdownLinks(
  container: HTMLElement,
  onOpenUrl?: (url: string) => void,
  resolveOpenUrl?: (url: string) => string | null,
  projectRoot: string | null = null,
) {
  for (const link of Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    if (
      link.getAttribute("href")?.startsWith("#cite-") ||
      link.classList.contains("cave-citation-chip")
    ) {
      clearMarkdownLinkWiring(link);
      continue;
    }
    const rawHref = link.getAttribute("href") ?? "";
    // A surface with its own resolver (a captured README, #5781) decides what
    // its relative links mean; everywhere else a local path is a file.
    const localPath = resolveOpenUrl ? null : localPathFromHref(rawHref, projectRoot);
    if (localPath) {
      wireLocalPathLink(link, localPath);
      continue;
    }
    if (!onOpenUrl) {
      clearMarkdownLinkWiring(link);
      continue;
    }
    const href = resolveOpenUrl ? resolveOpenUrl(rawHref) : link.href;
    if (!href) {
      clearMarkdownLinkWiring(link);
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(href);
    } catch {
      clearMarkdownLinkWiring(link);
      continue;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      clearMarkdownLinkWiring(link);
      continue;
    }
    const current = markdownLinkWirings.get(link);
    if (current?.href === href && current.onOpenUrl === onOpenUrl) continue;
    clearMarkdownLinkWiring(link);
    const open = (event: MouseEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      onOpenUrl(href);
    };
    link.addEventListener("click", open);
    markdownLinkWirings.set(link, {
      href,
      onOpenUrl,
      cleanup: () => link.removeEventListener("click", open),
    });
  }
}

/** Raise the routing decision (src/lib/file-ref-open.ts) on the real window. */
const dispatchFileRefEvent: FileRefDispatch = (name, init) =>
  window.dispatchEvent(new CustomEvent(name, init));

function wireFilePathLinks(container: HTMLElement, resolve: FileLinkResolver | null) {
  for (const code of Array.from(container.querySelectorAll<HTMLElement>("code"))) {
    if (code.closest("pre") || code.closest(".cave-code-wrap")) continue;
    const flagged = code as HTMLElement & { _caveFileLinkCleanup?: () => void };
    const ref = parseFileRef(code.textContent ?? "");
    const want = Boolean(ref && resolve?.(ref));
    if (want === Boolean(flagged._caveFileLinkCleanup)) continue;
    if (!want) {
      flagged._caveFileLinkCleanup?.();
      delete flagged._caveFileLinkCleanup;
      continue;
    }
    const { path, line } = ref!;
    code.classList.add("cave-file-link");
    code.setAttribute("role", "button");
    code.setAttribute("tabindex", "0");
    code.title = fileRefLinkTitle(ref!);
    const open = () => openFileRef({ path, line }, dispatchFileRefEvent);
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    };
    code.addEventListener("click", open);
    code.addEventListener("keydown", onKeydown);
    flagged._caveFileLinkCleanup = () => {
      code.removeEventListener("click", open);
      code.removeEventListener("keydown", onKeydown);
      code.classList.remove("cave-file-link");
      code.removeAttribute("role");
      code.removeAttribute("tabindex");
      code.removeAttribute("title");
    };
  }
}

function openTableLightbox(scroll: HTMLElement, trigger: HTMLButtonElement) {
  const table = scroll.querySelector("table");
  if (!table) return;
  const restoreFocus = captureViewerFocus(trigger, ".cave-table-expand-btn");
  const overlay = document.createElement("dialog");
  overlay.className = "cave-table-lightbox";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Expanded table");
  const panel = document.createElement("div");
  panel.className = "cave-table-lightbox__panel";
  const bar = document.createElement("div");
  bar.className = "cave-table-lightbox__bar";
  const title = document.createElement("span");
  title.className = "cave-table-lightbox__title";
  title.textContent = "Table";
  const close = document.createElement("button");
  close.type = "button";
  close.className = buttonVariants({ variant: "outline", density: "compact", class: "cave-table-lightbox__close" });
  close.textContent = "Close";
  bar.append(title, close);
  const body = document.createElement("div");
  body.className = "cave-table-lightbox__body cave-md";
  body.appendChild(table.cloneNode(true));
  panel.append(bar, body);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  overlay.showModal();
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  const dismiss = () => {
    document.body.style.overflow = prevOverflow;
    document.removeEventListener("keydown", onKey);
    overlay.close();
    overlay.remove();
    restoreFocus();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(overlay.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute("disabled"));
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const activeEl = document.activeElement as HTMLElement | null;
    if (!activeEl || !overlay.contains(activeEl)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && activeEl === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && activeEl === last) {
      event.preventDefault();
      first.focus();
    }
  };
  overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
  overlay.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  close.addEventListener("click", dismiss);
  document.addEventListener("keydown", onKey);
  close.focus();
}

// ── Code reading wiring ──────────────────────────────────────────────────────

/**
 * One read per absolute path, shared across every block that quotes the same
 * file. A long answer routinely quotes one file three times; without this each
 * block would issue its own request for identical bytes.
 *
 * Entries expire so a file edited by the agent mid-conversation is re-read
 * rather than judged against a cached copy of its old contents — a staleness
 * check that is itself stale is worse than none. The window is short enough
 * that a write lands within one exchange and long enough that re-rendering a
 * transcript (which re-wires every block) does not re-fetch the whole file set.
 */
const DISK_CACHE_TTL_MS = 15_000;
type DiskCacheEntry = { at: number; content: Promise<WorkingTreeRead> };
const diskCache = new Map<string, DiskCacheEntry>();
const stalenessChecked = new WeakMap<HTMLElement, { absPath: string; entry: DiskCacheEntry }>();

function getWorkingTreeEntry(absPath: string): DiskCacheEntry {
  const hit = diskCache.get(absPath);
  if (hit && Date.now() - hit.at < DISK_CACHE_TTL_MS) return hit;
  const pending = (async (): Promise<WorkingTreeRead> => {
    try {
      const res = await fetch(`/api/project-file?path=${encodeURIComponent(absPath)}`, {
        cache: "no-store",
      });
      // Only a 404 means the file is not there. A 403 (outside a granted root),
      // a 413 (too large) or a transport failure means we could not look —
      // which must never render as a confident "gone".
      if (res.status === 404) return { kind: "absent" };
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; kind?: string; content?: string }
        | null;
      if (!res.ok || !json?.ok || json.kind !== "text" || typeof json.content !== "string") {
        return { kind: "unreadable" };
      }
      return { kind: "text", content: json.content };
    } catch {
      // Offline or no daemon: unverified, so the block claims nothing.
      return { kind: "unreadable" };
    }
  })();
  const entry: DiskCacheEntry = { at: Date.now(), content: pending };
  diskCache.set(absPath, entry);
  return entry;
}

/** Join a project root and a repo-relative path without doubling the slash. */
export function joinProjectPath(root: string, relative: string): string {
  return `${root.replace(/[/\\]+$/, "")}/${relative.replace(/^[/\\]+/, "")}`;
}

function codeTextFromWrapEl(wrap: Element): string {
  const codeEl = wrap.querySelector("pre code");
  if (!codeEl) return "";
  const lineEls = Array.from(codeEl.querySelectorAll(".cave-line"));
  if (lineEls.length === 0) return codeEl.textContent ?? "";
  return lineEls
    .map((line) => {
      const clone = line.cloneNode(true) as HTMLElement;
      for (const ln of Array.from(clone.querySelectorAll(".cave-ln"))) ln.remove();
      return clone.textContent ?? "";
    })
    .join("\n");
}

function markStaleness(wrap: HTMLElement, root: string, relPath: string) {
  const marker = wrap.querySelector<HTMLElement>(".cave-code-stale");
  if (!marker) return;
  const absPath = joinProjectPath(root, relPath);
  const entry = getWorkingTreeEntry(absPath);
  const previous = stalenessChecked.get(wrap);
  if (previous && previous.absPath === absPath && previous.entry === entry) {
    return;
  }
  stalenessChecked.set(wrap, { absPath, entry });
  void entry.content.then((read) => {
    // The transcript may have re-rendered under us; the marker we captured is
    // then detached and writing to it is a no-op we skip rather than a crash.
    if (!marker.isConnected) return;
    if (stalenessChecked.get(wrap)?.entry !== entry) return;
    const state = stalenessForRead(codeTextFromWrapEl(wrap), read);
    const label = stalenessLabel(state);
    if (wrap.getAttribute("data-code-staleness") !== state) {
      wrap.setAttribute("data-code-staleness", state);
    }
    if (!label) {
      if (!marker.hidden) marker.hidden = true;
      if (marker.textContent !== "") marker.textContent = "";
      return;
    }
    if (marker.hidden) marker.hidden = false;
    if (marker.textContent !== label) marker.textContent = label;
    const nextClass = `cave-code-stale cave-code-stale--${state}`;
    if (marker.className !== nextClass) marker.className = nextClass;
    const title = stalenessTitle(state);
    if (title && marker.title !== title) marker.title = title;
  });
}

function wireCodeReading(container: HTMLElement, reading: CodeReading | null) {
  for (const wrap of Array.from(container.querySelectorAll<HTMLElement>(".cave-code-wrap"))) {
    const flagged = wrap as HTMLElement & { _caveReadingWired?: boolean };
    const raw = wrap.getAttribute("data-code-provenance");
    if (!isCodeProvenance(raw)) continue;
    const provenance = raw;
    const path = wrap.getAttribute("data-code-path");
    const lang = wrap.getAttribute("data-code-lang") ?? "text";

    // Reveal the controls only where an inspector exists to receive them.
    if (reading) wrap.classList.add("cave-code-wrap--readable");
    else wrap.classList.remove("cave-code-wrap--readable");

    if (reading && provenance === "file-backed" && path && reading.projectRoot) {
      markStaleness(wrap, reading.projectRoot, path);
    }

    if (flagged._caveReadingWired || !reading) continue;
    flagged._caveReadingWired = true;
    const open = (tab: InspectorTabId) => () =>
      reading.onRead({ code: codeTextFromWrapEl(wrap), lang, path, provenance, tab });
    wrap.querySelector<HTMLButtonElement>(".cave-code-read-btn")?.addEventListener("click", open("snippet"));
    wrap.querySelector<HTMLButtonElement>(".cave-code-compare-btn")?.addEventListener("click", open("compare"));
  }
}

function wireExpandableTables(container: HTMLElement) {
  for (const scroll of Array.from(container.querySelectorAll<HTMLElement>(".cave-table-scroll"))) {
    const flagged = scroll as HTMLElement & { _caveTableWired?: boolean };
    if (flagged._caveTableWired || !scroll.querySelector("table")) continue;
    flagged._caveTableWired = true;
    const wrap = document.createElement("div");
    wrap.className = "cave-table-block";
    scroll.parentNode?.insertBefore(wrap, scroll);
    wrap.appendChild(scroll);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = buttonVariants({ variant: "outline", density: "compact", class: "cave-table-expand-btn" });
    btn.title = "Expand table";
    btn.setAttribute("aria-label", "Expand table");
    btn.innerHTML = staticPhosphorIcon("arrows-out", 14);
    btn.append("Expand");
    btn.addEventListener("click", () => openTableLightbox(scroll, btn));
    wrap.appendChild(btn);
  }
}

/** Wires DOM injected by markdown and Shiki renderers, preserving rerender,
 * streaming, keyboard, and focus behavior across all message surfaces. */
export function useWireCopyButtons(
  html: string | null,
  onOpenUrl?: (url: string) => void,
  fileLinkResolver: FileLinkResolver | null = null,
  reading: CodeReading | null = null,
  resolveOpenUrl?: (url: string) => string | null,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerFocus = useRef<{ container: HTMLElement; button: HTMLElement; restore: () => void } | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!html || !el) return;
    const rememberOpener = (event: FocusEvent) => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      const selector = [".cave-table-expand-btn", ".cm-mermaid-expand"].find(name => button.matches(name));
      if (selector) viewerFocus.current = { container: el, button, restore: captureViewerFocus(button, selector) };
    };
    function forgetOnBlur(event: FocusEvent) {
      const previous = viewerFocus.current;
      if (!previous || previous.button !== event.target) return;
      if (event.relatedTarget instanceof Element && event.relatedTarget !== document.body) {
        viewerFocus.current = null;
        return;
      }
      // Removing a focused node may dispatch blur before it is disconnected.
      queueMicrotask(() => {
        if (viewerFocus.current === previous && previous.button.isConnected && document.activeElement !== previous.button) {
          viewerFocus.current = null;
        }
      });
    }
    el.addEventListener("focusin", rememberOpener);
    el.addEventListener("focusout", forgetOnBlur);
    let activeObserver: MutationObserver | null = null;
    let wiring = false;
    const wireAll = () => {
      if (wiring) return;
      wiring = true;
      try {
        wireCopyButtons(el);
        wireMarkdownLinks(el, onOpenUrl, resolveOpenUrl, reading?.projectRoot ?? null);
        wireMermaidDiagrams(el);
        wireExpandableTables(el);
        wireFilePathLinks(el, fileLinkResolver);
        wireCodeReading(el, reading);
        const previous = viewerFocus.current;
        if (previous?.container === el && !previous.button.isConnected) {
          viewerFocus.current = null;
          // A newly rendered Markdown tree can replace a button between Tab and Enter.
          if (document.activeElement === document.body) previous.restore();
        }
      } finally {
        // Discard mutations produced synchronously by our own DOM wiring so
        // they never schedule an immediate redundant wireAll pass.
        activeObserver?.takeRecords();
        wiring = false;
      }
    };
    wireAll();
    const observer = new MutationObserver(() => wireAll());
    activeObserver = observer;
    observer.observe(el, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("focusin", rememberOpener);
      el.removeEventListener("focusout", forgetOnBlur);
      cleanupMarkdownLinks(el);
    };
  }, [html, onOpenUrl, fileLinkResolver, reading, resolveOpenUrl]);
  return containerRef;
}
