/**
 * mermaid-viewer — fullscreen zoom/pan viewer for chat mermaid diagrams.
 *
 * Mermaid diagrams render as `<div class="cm-mermaid-diagram"><svg></svg></div>`
 * injected via dangerouslySetInnerHTML (see message-bubble.tsx mdToHtml /
 * postProcess), so there's no React node to hang an expand button off. Instead
 * this module wires the injected DOM directly — mirroring the copy/expand-button
 * pattern in message-bubble.tsx — adding an "Expand" affordance to each diagram
 * that opens a fullscreen overlay with wheel/pinch/button zoom and drag-to-pan,
 * the same reading experience as the doc reader's fullscreen mode.
 *
 * The overlay is plain DOM appended to document.body (one at a time) so it can be
 * driven from the injected-HTML wiring without a portal. It cleans up all of its
 * window-level listeners on close.
 */

import { captureViewerFocus } from "./markdown-viewer-focus";
import { buttonVariants } from "@opencoven/ui/components/ui/button";
import { staticPhosphorIcon } from "@/lib/static-phosphor-icon";

const MIN_SCALE = 0.1;
const MAX_SCALE = 12;
const ZOOM_STEP = 1.25; // per button click / keyboard +/-
const WHEEL_SENSITIVITY = 0.0015;

const EXPAND_ICON = staticPhosphorIcon("arrows-out-simple", 12);
const PLUS_ICON = staticPhosphorIcon("plus", 13);
const MINUS_ICON = staticPhosphorIcon("minus", 13);
const FIT_ICON = staticPhosphorIcon("frame-corners", 13);
const CLOSE_ICON = staticPhosphorIcon("x", 13);

type WiredEl = HTMLElement & { _mermaidWired?: boolean };

let activeViewer: { close: () => void } | null = null;

// WebKit can give a Mermaid flowchart a multi-thousand-unit viewBox even
// when the drawing is only a few hundred units wide. Measure the live group
// only when it accounts for all visible artwork in the SVG.
function fitFlowchartViewBox(svg: SVGSVGElement): void {
  if (!svg.querySelector(".flowchart-link")) return;
  const graphics = Array.from(svg.children).filter(child =>
    !child.matches("defs, style, title, desc, metadata, linearGradient, radialGradient"),
  );
  const group = graphics[0];
  if (graphics.length !== 1 || !(group instanceof SVGGElement) || group.hasAttribute("transform")) return;

  let drawing: DOMRect;
  try {
    drawing = group.getBBox();
  } catch {
    // Some browsers cannot measure an SVG in a hidden transcript.
    return;
  }
  if (drawing.width <= 0 || drawing.height <= 0) return;
  const padding = 8; // Mermaid's default flowchart diagramPadding, in SVG units.
  const width = drawing.width + padding * 2;
  const height = drawing.height + padding * 2;
  const view = svg.viewBox.baseVal;
  if (view.width <= width * 2 && view.height <= height * 2) return;
  svg.setAttribute("viewBox", `${drawing.x - padding} ${drawing.y - padding} ${width} ${height}`);
  svg.style.maxWidth = `min(100%, ${width}px)`;
}

/**
 * Wire every (rendered) mermaid diagram inside `container` with an Expand
 * button + click-to-open. Idempotent per DOM element via a `_mermaidWired`
 * flag — re-renders that replace innerHTML produce fresh elements, so a new
 * settled render re-wires the new nodes.
 */
export function wireMermaidDiagrams(container: HTMLElement): void {
  const diagrams = container.querySelectorAll<HTMLElement>(".cm-mermaid-diagram");
  for (const diagram of Array.from(diagrams)) {
    if ((diagram as WiredEl)._mermaidWired) continue;
    const svg = diagram.querySelector("svg");
    // Pre-render placeholder / render failure leaves no <svg> — skip; the next
    // settled render will replace this element and we'll wire that one.
    if (!svg) continue;
    fitFlowchartViewBox(svg);
    (diagram as WiredEl)._mermaidWired = true;
    diagram.classList.add("cm-mermaid-diagram--interactive");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = buttonVariants({ size: "icon", variant: "outline", density: "compact", class: "cm-mermaid-expand" });
    btn.setAttribute("aria-label", "Expand diagram");
    btn.title = "Expand diagram";
    btn.innerHTML = EXPAND_ICON;
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      openMermaidViewer(svg, btn);
    });
    diagram.appendChild(btn);

    diagram.addEventListener("click", () => openMermaidViewer(svg, btn));
  }
}

function naturalSize(svg: SVGSVGElement): { w: number; h: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return { w: vb.width, h: vb.height };
  const rect = svg.getBoundingClientRect();
  return { w: rect.width || 600, h: rect.height || 400 };
}

/** Open the fullscreen viewer for a (live, rendered) mermaid `<svg>`. */
export function openMermaidViewer(source: SVGSVGElement, trigger?: HTMLElement): void {
  if (typeof document === "undefined") return;
  // Only one viewer at a time — reopening replaces any existing one.
  activeViewer?.close();

  const { w: baseW, h: baseH } = naturalSize(source);

  const previousActive = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const restoreFocus = previousActive ? captureViewerFocus(previousActive, ".cm-mermaid-expand") : undefined;
  const overlay = document.createElement("dialog");
  overlay.className = "cm-mermaid-viewer";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Diagram viewer");

  const stage = document.createElement("div");
  stage.className = "cm-mermaid-viewer__stage";

  const canvas = document.createElement("div");
  canvas.className = "cm-mermaid-viewer__canvas";

  const clone = source.cloneNode(true) as SVGSVGElement;
  // The chat CSS caps the inline svg at max-width:100%; height:auto. Inside the
  // viewer we drive size purely via the transform, so pin the clone to its
  // natural pixel box and let transform: scale() do the rest.
  clone.style.maxWidth = "none";
  clone.style.width = `${baseW}px`;
  clone.style.height = `${baseH}px`;
  // Mermaid frequently measures label widths before the webfont loads, so node
  // boxes (and sometimes the viewBox itself) end up a hair too narrow and the
  // outer <svg>/<foreignObject> clip the final, wider text. Letting overflow
  // show keeps every label fully readable when enlarged.
  clone.style.overflow = "visible";
  // IMPORTANT: keep the svg id. Mermaid embeds its theme CSS in an inner <style>
  // with every rule scoped to the svg id (`#diagram-N .cluster rect { fill }`),
  // so stripping the id drops all fills/borders and the diagram renders as a
  // black-on-black silhouette. The clone is byte-identical to the live inline
  // diagram, so sharing the id (and its internal url(#…) marker refs) is safe.
  canvas.appendChild(clone);
  stage.appendChild(canvas);
  overlay.appendChild(stage);

  // --- Toolbar ---------------------------------------------------------------
  const toolbar = document.createElement("div");
  toolbar.className = "cm-mermaid-viewer__toolbar";

  const makeBtn = (label: string, html: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = buttonVariants({ size: "icon", variant: "ghost", density: "compact", class: "cm-mermaid-viewer__btn" });
    b.setAttribute("aria-label", label);
    b.title = label;
    b.innerHTML = html;
    return b;
  };

  const zoomOutBtn = makeBtn("Zoom out", MINUS_ICON);
  const level = document.createElement("span");
  level.className = "cm-mermaid-viewer__level";
  const zoomInBtn = makeBtn("Zoom in", PLUS_ICON);
  const fitBtn = makeBtn("Fit to screen", FIT_ICON);
  const closeBtn = makeBtn("Close diagram viewer", CLOSE_ICON);

  toolbar.append(zoomOutBtn, level, zoomInBtn, fitBtn, closeBtn);
  overlay.appendChild(toolbar);

  const hint = document.createElement("div");
  hint.className = "cm-mermaid-viewer__hint";
  hint.textContent = matchMedia("(pointer: coarse)").matches
    ? "Drag to pan · Use the buttons to zoom"
    : "Scroll to zoom · drag to pan · Esc to close";
  overlay.appendChild(hint);

  document.body.appendChild(overlay);
  overlay.showModal();

  // --- Transform state -------------------------------------------------------
  let scale = 1;
  let tx = 0;
  let ty = 0;

  const apply = () => {
    canvas.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    level.textContent = `${Math.round(scale * 100)}%`;
  };

  const fit = () => {
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    const pad = 48;
    const target = Math.min((sw - pad) / baseW, (sh - pad) / baseH);
    // Clamp into range, but never auto-blow a small diagram past 100%.
    scale = Math.max(MIN_SCALE, Math.min(target, 1));
    tx = (sw - baseW * scale) / 2;
    ty = (sh - baseH * scale) / 2;
    apply();
  };

  const zoomAt = (factor: number, px: number, py: number) => {
    const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * factor));
    if (next === scale) return;
    // Keep the point under (px, py) — coords relative to the stage origin —
    // anchored while scaling.
    tx = px - (px - tx) * (next / scale);
    ty = py - (py - ty) * (next / scale);
    scale = next;
    apply();
  };

  const zoomCenter = (factor: number) => {
    zoomAt(factor, stage.clientWidth / 2, stage.clientHeight / 2);
  };

  // --- Interaction -----------------------------------------------------------
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    const factor = Math.exp(-event.deltaY * WHEEL_SENSITIVITY);
    zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
  };

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let moved = 0; // total drag distance — distinguishes a pan from a backdrop tap
  let downOnBackdrop = false;
  let pointerId: number | null = null;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    dragging = true;
    moved = 0;
    // A tap that both starts and ends on empty space (not the diagram) closes.
    downOnBackdrop = event.target === stage || event.target === overlay;
    pointerId = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add("cm-mermaid-viewer__stage--grabbing");
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    tx += dx;
    ty += dy;
    lastX = event.clientX;
    lastY = event.clientY;
    apply();
  };
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (pointerId !== null && stage.hasPointerCapture(pointerId)) {
      stage.releasePointerCapture(pointerId);
    }
    pointerId = null;
    stage.classList.remove("cm-mermaid-viewer__stage--grabbing");
    if (downOnBackdrop && moved < 5) close();
    downOnBackdrop = false;
  };

  // Registered capture-phase with stopPropagation so a host surface's own
  // window-level key handling (e.g. a modal focus trap under the overlay —
  // the Research Studio viewer hosts diagrams inside one) never sees the keys
  // this top layer consumes: one Escape peels one layer, and Tab cycles the
  // overlay's toolbar instead of being recaptured by the trap underneath.
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      event.stopPropagation();
      zoomCenter(ZOOM_STEP);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      event.stopPropagation();
      zoomCenter(1 / ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      event.stopPropagation();
      fit();
    } else if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const buttons = Array.from(
        overlay.querySelectorAll<HTMLElement>("button:not([disabled])"),
      );
      if (buttons.length === 0) return;
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      buttons[(index + step + buttons.length) % buttons.length].focus();
    }
  };

  // Double-click to zoom in at the cursor (double-click again past max wraps to fit).
  const onDblClick = (event: MouseEvent) => {
    const rect = stage.getBoundingClientRect();
    if (scale >= MAX_SCALE * 0.95) fit();
    else zoomAt(ZOOM_STEP * ZOOM_STEP, event.clientX - rect.left, event.clientY - rect.top);
  };

  function close() {
    if (activeViewer?.close !== close) return; // already closed / superseded
    activeViewer = null;
    stage.removeEventListener("wheel", onWheel);
    stage.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("keydown", onKey, { capture: true });
    stage.removeEventListener("dblclick", onDblClick);
    overlay.close();
    overlay.remove();
    restoreFocus?.();
  }

  overlay.addEventListener("cancel", event => { event.preventDefault(); close(); });
  closeBtn.addEventListener("click", close);
  zoomInBtn.addEventListener("click", () => zoomCenter(ZOOM_STEP));
  zoomOutBtn.addEventListener("click", () => zoomCenter(1 / ZOOM_STEP));
  fitBtn.addEventListener("click", fit);

  stage.addEventListener("wheel", onWheel, { passive: false });
  stage.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("keydown", onKey, { capture: true });
  stage.addEventListener("dblclick", onDblClick);

  activeViewer = { close };

  // Initial fit needs layout — clientWidth/Height are 0 until the overlay is in
  // the flow, which it now is.
  fit();
  closeBtn.focus();
}
