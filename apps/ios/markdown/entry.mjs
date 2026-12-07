// Browser-side markdown renderer for the native iOS app's WKWebView.
// Same @create-markdown/* + mermaid pipeline as the desktop chat, with
// highlight.js for code syntax colours (shiki doesn't bundle into a browser
// IIFE via esbuild — @shikijs/vscode-textmate's Resolver breaks). Bundled to a
// local resources by scripts/build-ios-markdown.mjs.

import { bashBlockSources } from "../../../src/lib/chat-bash-blocks.mjs";
import { parse } from "@create-markdown/core";
import { renderAsync } from "@create-markdown/preview";
import { renderTableReplacements } from "../../../src/lib/markdown-table-cells.ts";
import { sliceReadableUiBlocks } from "../../../src/lib/ui-block-readable.ts";
// Keep prose-only WebViews free of syntax engines and language grammars.
// A failed optional resource leaves readable code plus Copy/Expand controls.
let highlighterReady = null;
function initHighlighter() {
  if (!highlighterReady) {
    highlighterReady = new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "markdown-highlight.js";
      script.onload = () => resolve(window.caveHighlight ?? null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return highlighterReady;
}

let mermaidReady = null;
function initMermaid() {
  // A dynamic import inside the old IIFE still bundled the entire diagram
  // engine into every message. Load a separate local script only on settle.
  if (!mermaidReady) {
    mermaidReady = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "markdown-mermaid.js";
      script.onload = () => {
        const plugin = window.caveMermaid;
        if (!plugin) {
          reject(new Error("Bundled Mermaid renderer unavailable"));
          return;
        }
        Promise.resolve(plugin.init?.()).then(() => resolve(plugin), reject);
      };
      script.onerror = () => reject(new Error("Could not load bundled Mermaid renderer"));
      document.head.appendChild(script);
    });
  }
  return mermaidReady;
}

function isMermaid(block) {
  if (block.type !== "codeBlock") return false;
  return (block.props?.language ?? block.props?.info ?? "").trim().toLowerCase() === "mermaid";
}
function codeText(block) {
  return (block.content ?? []).map((s) => s.text).join("");
}
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function highlightCode(code, rawLang, highlighter) {
  const { inner, resolved } = highlighter
    ? highlighter.highlight(code, rawLang)
    : { inner: escapeHtml(code), resolved: "" };
  // A header bar (language label + Expand + Copy) sits above the code, like the
  // desktop chat. Expand lifts the highlighted <pre> to a full-screen viewer;
  // Copy reads the <code> textContent (raw, de-highlighted) and hands it to
  // native. Both are explicit buttons so reading/scrolling code never triggers
  // them by accident.
  const label = resolved ? `<span class="code-lang">${escapeHtml(resolved)}</span>` : `<span class="code-lang"></span>`;
  return `<div class="code-block">`
    + `<div class="code-toolbar">${label}<span class="code-actions">`
    + `<button class="code-btn code-expand" type="button" aria-label="Expand code">⤢ Expand</button>`
    + `<button class="code-btn code-copy" type="button" aria-label="Copy code">Copy</button>`
    + `</span></div>`
    + `<pre class="hljs"><code class="hljs">${inner}</code></pre></div>`;
}

// While a reply is still streaming we DON'T run Mermaid: the fence is usually
// incomplete (so it errors) and re-rendering a diagram on every token is heavy
// and flickers. Show a lightweight placeholder instead; the real diagram renders
// once on settle (streaming === false).
function mermaidPlaceholder(code) {
  const preview = escapeHtml(code).trim().slice(0, 400);
  return `<div class="cm-mermaid" style="opacity:.8">`
    + `<div style="font:600 10.5px ui-monospace,'SF Mono',Menlo,monospace;letter-spacing:.05em;text-transform:uppercase;color:var(--txt-muted);text-align:left;margin-bottom:6px">◇ Diagram · rendering on completion</div>`
    + `<pre style="margin:0;background:transparent;border:0;padding:0;white-space:pre-wrap;text-align:left;font-size:12px;color:var(--txt-muted)">${preview}</pre></div>`;
}

async function renderMarkdown(md, { streaming = false, reviewScripts } = {}) {
  const blocks = parse(md || "");
  const codeBlocks = blocks.filter((b) => b.type === "codeBlock");
  const hasMermaid = !streaming && codeBlocks.some(isMermaid);
  const hasCode = codeBlocks.some((block) => !isMermaid(block));
  const [mermaid, highlighter] = await Promise.all([
    hasMermaid ? initMermaid() : null,
    hasCode ? initHighlighter() : null,
  ]);

  const sources = reviewScripts && !streaming ? bashBlockSources(md) : [];
  const replacements = new Array(codeBlocks.length);
  codeBlocks.forEach((block, i) => {
    if (isMermaid(block)) {
      replacements[i] = streaming
        ? mermaidPlaceholder(codeText(block))
        : (mermaid.renderBlock?.(block, () => "") ?? "");
      return;
    }
    replacements[i] = highlightCode(codeText(block), block.props?.language ?? block.props?.info ?? "", highlighter);
    const script = sources[i];
    // Confirm the source span belongs to the block the user can see.
    if (script && script.replace(/\r\n/g, "\n").slice(0, -1) === codeText(block)) {
      const index = reviewScripts.push(script) - 1;
      replacements[i] = replacements[i].replace('<span class="code-actions">',
        `<span class="code-actions"><button class="code-btn code-run" type="button" aria-label="Review Bash command" data-run-index="${index}">Run</button>`);
    }
  });

  // Re-render table cells through the inline path so **bold**/`code`/[links]
  // inside a cell render as formatting, not literal markdown (preview emits
  // cells as escaped plain text). Supplied positionally via `table`.
  const tableReplacements = await renderTableReplacements(blocks, renderAsync);

  let idx = 0;
  let tableIdx = 0;
  let html = await renderAsync(blocks, {
    linkTarget: "_blank",
    sanitize: true,
    customRenderers: {
      codeBlock: () => replacements[idx++] ?? "",
      table: () => tableReplacements[tableIdx++] ?? "",
    },
  });
  if (hasMermaid && mermaid.postProcess) html = await mermaid.postProcess(html);
  return html;
}

// A coven:ui block has no native renderer here: it reads as plain lines from
// the same projection desktop uses (#6060), never as its markup. Lines are
// escaped text, so nothing in a block links, runs or sends.
function readableBlockHtml(lines) {
  return `<div class="ui-block-readable" data-ui-block-readable="">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>`;
}

async function renderMessage(md, options) {
  const pieces = sliceReadableUiBlocks(md || "", { streaming: options.streaming });
  if (pieces.length === 1 && pieces[0].kind === "text") return renderMarkdown(pieces[0].text, options);
  const parts = await Promise.all(pieces.map((piece) =>
    piece.kind === "ui" ? readableBlockHtml(piece.lines) : piece.text.trim() ? renderMarkdown(piece.text, options) : ""));
  return parts.join("");
}

function classifyInlineTokens(root) {
  root.querySelectorAll("code:not(pre code)").forEach((element) => {
    const text = (element.textContent || "").trim();
    if (text && text.length <= 28 && !/\s/.test(text)) {
      element.classList.add("inline-token");
    }
  });
}

// Reader theming: override the prose-level CSS variables (declared on :root in
// markdown.css) so the same bundle can render dark / light / sepia. Code blocks
// keep their dark card (we deliberately DON'T touch --code-bg / hljs colours) —
// a dark code card on a light page is intentional and dodges contrast problems.
// Inline-code bg/fg are color-mixed off var(--accent) (declared in markdown.css)
// so they track whatever --accent ends up being — the per-theme accent here, or
// the desktop's published accent layered on top by applyAccent(). Light/sepia
// pages mix the pill text toward black (the dark default lifts toward white) so
// it stays legible on a light bubble.
const THEME_VARS = {
  dark: null,
  light: { "--txt": "#1c1c22", "--txt-muted": "#5b5b66", "--accent": "#5a51d6", "--hairline": "rgba(0,0,0,0.14)", "--code-inline-bg": "color-mix(in srgb, var(--accent) 9%, transparent)", "--code-inline-fg": "color-mix(in srgb, var(--accent), #000000 18%)", "--th-bg": "rgba(0,0,0,0.04)", bg: "#ffffff" },
  sepia: { "--txt": "#43382a", "--txt-muted": "#7a6a55", "--accent": "#9a5a2a", "--hairline": "rgba(0,0,0,0.16)", "--code-inline-bg": "color-mix(in srgb, var(--accent) 10%, transparent)", "--code-inline-fg": "color-mix(in srgb, var(--accent), #000000 20%)", "--th-bg": "rgba(0,0,0,0.05)", bg: "#f4ecd8" },
};
const THEME_KEYS = ["--txt", "--txt-muted", "--accent", "--hairline", "--code-inline-bg", "--code-inline-fg", "--th-bg"];
function applyTheme(name) {
  const de = document.documentElement;
  const t = THEME_VARS[name] || null;
  THEME_KEYS.forEach((k) => de.style.removeProperty(k));
  if (t) for (const k of THEME_KEYS) if (t[k]) de.style.setProperty(k, t[k]);
  document.body.style.background = t && t.bg ? t.bg : "";
}

// Override --accent with the desktop theme's published accent (a `#rrggbb[aa]`)
// so inline code, links, and list markers match the selected theme rather than
// the bundle's built-in lavender. Inline-code bg/fg are color-mixed off --accent
// (markdown.css / THEME_VARS), so they follow this automatically. Runs AFTER
// applyTheme (which clears --accent), so a falsy/invalid accent cleanly falls
// back to the per-theme accent.
function applyAccent(accent) {
  if (typeof accent !== "string") return;
  const v = accent.trim();
  if (!/^#?[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v)) return;
  document.documentElement.style.setProperty("--accent", v[0] === "#" ? v : "#" + v);
}

// fontScale zooms the whole document uniformly (px + em both scale); reader mode
// adds page padding so the full-screen scroll view isn't edge-to-edge.
function applyStyle(opts = {}) {
  const { fontScale = 1, theme = "dark", reader = false, accent = null } = opts || {};
  applyTheme(theme);
  applyAccent(accent);
  document.body.style.zoom = fontScale && fontScale !== 1 ? String(fontScale) : "";
  document.body.style.padding = reader ? "18px 18px 80px" : "";
}

// Heading elements from the last render, in document order, so the reader's TOC
// can scroll to one by index without round-tripping coordinates.
let lastHeadingEls = [];
// Native reply height must track reflow after the render completes, including
// width changes when streaming controls settle and delayed rich content.
let lastReportedHeight = 0;
function reportHeightIfChanged() {
  const h = Math.ceil(document.body.getBoundingClientRect().height);
  if (!Number.isFinite(h) || h <= 0 || h === lastReportedHeight) return;
  lastReportedHeight = h;
  window.webkit?.messageHandlers?.cave?.postMessage({ type: "height", height: h });
}
if (typeof ResizeObserver === "function") {
  new ResizeObserver(reportHeightIfChanged).observe(document.body);
}
function reportLayout() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const h = Math.ceil(document.body.getBoundingClientRect().height);
      lastReportedHeight = h;
      window.webkit?.messageHandlers?.cave?.postMessage({ type: "height", height: h });
      const root = document.getElementById("root");
      lastHeadingEls = root ? [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")] : [];
      const headings = lastHeadingEls
        .map((el, i) => ({ index: i, level: Number(el.tagName[1]), text: (el.textContent || "").trim() }))
        .filter((x) => x.text);
      window.webkit?.messageHandlers?.cave?.postMessage({ type: "headings", headings });
    });
  });
}

const reviewedSources = new WeakMap();

window.caveRender = async (md, opts = {}) => {
  const root = document.getElementById("root");
  if (!root) return;
  applyStyle(opts);
  try {
    const reviewScripts = opts.reviewBash && !opts.streaming ? [] : undefined;
    root.innerHTML = await renderMessage(md, { streaming: !!opts.streaming, reviewScripts });
    if (reviewScripts) {
      for (const button of root.querySelectorAll("button.code-run[data-run-index]")) {
        const script = reviewScripts[Number(button.dataset.runIndex)];
        if (script) reviewedSources.set(button, script);
      }
    }
    classifyInlineTokens(root);
  } catch (err) {
    root.textContent = String(md || "");
    window.webkit?.messageHandlers?.cave?.postMessage({ type: "error", message: String(err) });
    throw err;
  } finally {
    reportLayout();
  }
};

// Re-style without re-rendering markdown — used when the reader's font size or
// theme changes, so the scroll position survives (innerHTML is untouched).
window.caveStyle = (opts = {}) => {
  applyStyle(opts);
  reportLayout();
};

// Reader TOC: scroll the (internally-scrolling) reader WebView to a heading.
window.caveScrollToHeading = (i) => {
  lastHeadingEls[i]?.scrollIntoView({ behavior: "smooth", block: "start" });
};

document.addEventListener("click", (e) => {
  const a = e.target?.closest?.("a[href]");
  if (!a) return;
  e.preventDefault();
  window.webkit?.messageHandlers?.cave?.postMessage({ type: "link", href: a.getAttribute("href") });
});

// A gesture opens a native review. The bridge has no launch action.
document.addEventListener("click", (event) => {
  if (!event.isTrusted) return;
  const button = event.target?.closest?.("button.code-run");
  const script = button && reviewedSources.get(button);
  if (script) window.webkit?.messageHandlers?.cave?.postMessage({ type: "reviewBash", script });
});

// Copy a code block: native owns the clipboard (UIPasteboard), so post the raw
// text and flip the button to a confirmation briefly.
document.addEventListener("click", (e) => {
  const btn = e.target?.closest?.(".code-copy");
  if (!btn) return;
  const text = btn.closest(".code-block")?.querySelector("code")?.textContent ?? "";
  window.webkit?.messageHandlers?.cave?.postMessage({ type: "copy", text });
  btn.textContent = "Copied";
  btn.classList.add("is-copied");
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("is-copied"); }, 1400);
});

// Expand a code block: lift the highlighted <pre> into a full-screen, scrollable
// code viewer (native owns the surface) and pass the raw text so the viewer's
// own Copy button works without round-tripping through the WebView again.
document.addEventListener("click", (e) => {
  const btn = e.target?.closest?.(".code-expand");
  if (!btn) return;
  const block = btn.closest(".code-block");
  const pre = block?.querySelector("pre");
  const text = block?.querySelector("code")?.textContent ?? "";
  window.webkit?.messageHandlers?.cave?.postMessage({
    type: "enlarge",
    kind: "code",
    html: pre?.outerHTML ?? "",
    text,
  });
});

// Tap a table, Mermaid diagram, or inline image to enlarge it full-screen —
// native owns the zoom surface. Links / copy buttons keep their own behavior,
// so skip taps that land on them.
const MERMAID_SEL = ".cm-mermaid, .mermaid, [class*='mermaid']";
document.addEventListener("click", (e) => {
  if (e.target?.closest?.("a[href], button, .code-copy")) return;
  const hit = e.target?.closest?.(`table, img, svg, ${MERMAID_SEL}`);
  if (!hit) return;
  // A Mermaid SVG: lift its styled wrapper so the enlarged view keeps the card.
  const target =
    hit.tagName?.toLowerCase() === "svg" ? (hit.closest(MERMAID_SEL) || hit) : hit;
  const tag = target.tagName?.toLowerCase();
  const kind = tag === "table" ? "table" : tag === "img" ? "image" : "diagram";
  // For an <img>, also pass its src so native can decode it into a UIImage and
  // present the smooth native zoom (pinch/pan/double-tap) instead of a WebView,
  // and its alt text so VoiceOver can name the enlarged image.
  const src = kind === "image" ? (target.getAttribute("src") || "") : "";
  const alt = kind === "image" ? (target.getAttribute("alt") || "") : "";
  window.webkit?.messageHandlers?.cave?.postMessage({
    type: "enlarge",
    kind,
    html: target.outerHTML,
    src,
    alt,
  });
});

window.webkit?.messageHandlers?.cave?.postMessage({ type: "ready" });
