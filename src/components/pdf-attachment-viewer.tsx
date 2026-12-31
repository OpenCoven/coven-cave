"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { IconButton } from "@/components/ui/icon-button";
import {
  fitScale,
  isPdfCancellation,
  layoutPages,
  nextZoom,
  offsetOf,
  pageAt,
  pagesNear,
  PDF_TO_CSS,
  pdfProblem,
  PdfUnavailable,
  placeAt,
  type PageSize,
  type PdfPlace,
  type PdfProblem,
} from "@/lib/pdf-attachment";
import { PdfSupportData } from "@/lib/pdf-support-data";
import "@/styles/pdf-attachment-viewer.css";

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type OpenPdf = { pdfjs: Pdfjs; doc: PDFDocumentProxy };
type LoadState =
  | { status: "loading" }
  | { status: "ready"; pdf: OpenPdf }
  | { status: "failed"; problem: PdfProblem };

const PAGE_GAP = 12;
/** Page sizes are read this many at a time, so a long file opens at once. */
const SIZE_BATCH = 50;
/** After this long, offer another try beside "Opening PDF…". */
const SLOW_AFTER_MS = 10_000;
const MAX_OUTPUT_SCALE = 2;
/** iPhone and iPad refuse to draw a canvas larger than this. */
const MAX_CANVAS_PIXELS = 16_777_216;

async function pageSize(doc: PDFDocumentProxy, page: number): Promise<PageSize> {
  const { width, height } = (await doc.getPage(page)).getViewport({ scale: PDF_TO_CSS });
  return { width, height };
}

/**
 * Every page of a PDF in one scrolling column. Only the pages near the window
 * are drawn; each carries pdf.js's text layer, so its words can be selected,
 * copied and read aloud.
 */
export default function PdfAttachmentViewer({ src, name }: { src: string; name: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [sizes, setSizes] = useState<PageSize[]>([]);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let task: PDFDocumentLoadingTask | null = null;

    void (async () => {
      try {
        const [pdfjs, response] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), fetch(src, { signal })]);
        if (!response.ok) throw new PdfUnavailable(response.status);
        const data = await response.arrayBuffer();
        if (signal.aborted) return;
        // Staged into public/ by scripts/copy-pdf-worker.mjs.
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        task = pdfjs.getDocument({ data, BinaryDataFactory: PdfSupportData });
        const doc = await task.promise;
        const first = await pageSize(doc, 1);
        if (signal.aborted) return;
        // Most files use one page size, so guess it and correct as we read.
        const known = Array.from({ length: doc.numPages }, () => first);
        setSizes(known);
        setLoad({ status: "ready", pdf: { pdfjs, doc } });
        for (let start = 1; start < doc.numPages; start += SIZE_BATCH) {
          const count = Math.min(SIZE_BATCH, doc.numPages - start);
          const batch = await Promise.all(Array.from({ length: count }, (_, index) =>
            // A page that can't be read keeps the guess, and says so when drawn.
            pageSize(doc, start + index + 1).catch(() => first)));
          if (signal.aborted) return;
          if (batch.every((size) => size.width === first.width && size.height === first.height)) continue;
          known.splice(start, count, ...batch);
          setSizes([...known]);
        }
      } catch (error) {
        if (signal.aborted || isPdfCancellation(error)) return;
        setLoad({ status: "failed", problem: pdfProblem(error) });
      }
    })();

    return () => {
      abort.abort();
      setLoad({ status: "loading" });
      // Ends the worker too. It rejects anything still in flight.
      task?.destroy().catch(() => {});
    };
  }, [src, attempt]);

  // "Try again" goes away when it is pressed, so the viewer takes its focus.
  const retry = () => {
    rootRef.current?.focus();
    setAttempt((count) => count + 1);
  };

  return (
    <div ref={rootRef} className="pdf-viewer" tabIndex={-1}>
      {load.status === "ready" ? <PdfPages pdf={load.pdf} sizes={sizes} name={name} /> : null}
      {load.status === "loading" ? <Opening key={attempt} onRetry={retry} /> : null}
      {load.status === "failed" ? (
        <ErrorState
          headline={load.problem.message}
          actions={load.problem.retry ? <Button leadingIcon="ph:arrow-clockwise" onClick={retry}>Try again</Button> : undefined}
        />
      ) : null}
    </div>
  );
}

/** Never a dead end: a file that is slow to open can be asked for again. */
function Opening({ onRetry }: { onRetry: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="pdf-viewer__opening">
      <p role="status">{slow ? "This PDF is taking a while to open." : "Opening PDF…"}</p>
      {slow ? <Button leadingIcon="ph:arrow-clockwise" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

type View = { first: number; last: number; current: number };

function PdfPages({ pdf, sizes, name }: { pdf: OpenPdf; sizes: PageSize[]; name: string }) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const placeRef = useRef<PdfPlace>({ page: 0, part: 0 });
  /** What is in the middle of the window, as a part of the width. */
  const acrossRef = useRef(0.5);
  const [available, setAvailable] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [view, setView] = useState<View>({ first: 0, last: 0, current: 0 });

  const scale = zoom ?? fitScale(sizes, available);
  const layout = useMemo(() => layoutPages(sizes, scale, PAGE_GAP), [sizes, scale]);
  const smaller = nextZoom(scale, -1);
  const larger = nextZoom(scale, 1);
  const percent = `${Math.round(scale * 100)}%`;

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = () => setAvailable(scroller.clientWidth - PAGE_GAP * 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // Keep the reader's place whenever the pages or the window change size.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = offsetOf(layout, placeRef.current);
    scroller.scrollLeft = acrossRef.current * scroller.scrollWidth - scroller.clientWidth / 2;
    const look = () => {
      const { scrollTop, clientHeight, scrollLeft, scrollWidth, clientWidth } = scroller;
      acrossRef.current = scrollWidth > clientWidth ? (scrollLeft + clientWidth / 2) / scrollWidth : 0.5;
      placeRef.current = placeAt(layout, scrollTop);
      const next = { ...pagesNear(layout, scrollTop, clientHeight), current: pageAt(layout, scrollTop, clientHeight) };
      setView((now) =>
        now.first === next.first && now.last === next.last && now.current === next.current ? now : next);
    };
    look();
    scroller.addEventListener("scroll", look, { passive: true });
    return () => scroller.removeEventListener("scroll", look);
  }, [layout, available]);

  return (
    <>
      <div className="pdf-viewer__bar">
        <span className="pdf-viewer__count">Page {view.current + 1} of {sizes.length}</span>
        <div className="pdf-viewer__zoom" role="group" aria-label="Zoom">
          <IconButton icon="ph:minus" size="lg" aria-label="Zoom out" aria-disabled={smaller === null} onClick={() => { if (smaller !== null) setZoom(smaller); }} />
          <Button
            variant="ghost"
            size="sm"
            className="pdf-viewer__percent focus-ring"
            title="Fit to the window"
            aria-label={`${percent}. Fit to the window`}
            onClick={() => setZoom(null)}
          >
            {percent}
          </Button>
          <IconButton icon="ph:plus" size="lg" aria-label="Zoom in" aria-disabled={larger === null} onClick={() => { if (larger !== null) setZoom(larger); }} />
        </div>
      </div>
      {/* Focusable, so arrow keys, Page Down, Home and End scroll the pages. */}
      <div ref={scrollerRef} className="pdf-viewer__scroll focus-ring-inset" role="region" aria-label={`Pages of ${name}`} tabIndex={0}>
        <div className="pdf-viewer__pages" style={{ width: layout.width + PAGE_GAP * 2, height: layout.height }}>
          {layout.pages.map((page, index) => (
            <div
              key={index}
              className="pdf-viewer__page"
              role="group"
              aria-label={`Page ${index + 1}`}
              style={{ top: page.top, width: page.width, height: page.height }}
            >
              {available > 0 && index >= view.first && index <= view.last
                ? <PdfPage pdf={pdf} number={index + 1} scale={scale} />
                : null}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function PdfPage({ pdf, number, scale }: { pdf: OpenPdf; number: number; scale: number }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { pdfjs, doc } = pdf;
    let stale = false;
    let drawing: RenderTask | null = null;
    let words: TextLayer | null = null;

    void (async () => {
      try {
        const page = await doc.getPage(number);
        if (stale) return;
        const viewport = page.getViewport({ scale: scale * PDF_TO_CSS });
        const output = Math.min(
          window.devicePixelRatio || 1,
          MAX_OUTPUT_SCALE,
          Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width * output);
        canvas.height = Math.floor(viewport.height * output);
        canvas.setAttribute("aria-hidden", "true");
        drawing = page.render({ canvas, viewport, transform: [output, 0, 0, output, 0, 0] });
        await drawing.promise;
        if (stale) return;
        const layer = document.createElement("div");
        layer.className = "pdf-viewer__words";
        layer.style.setProperty("--total-scale-factor", String(viewport.scale));
        // Swapped in whole: the last drawing stays, stretched, until this one
        // is ready, so zooming never flashes an empty page.
        host.replaceChildren(canvas, layer);
        setFailed(false);
        words = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
        // Without its words the page can still be read, so keep the drawing.
        await words.render().catch(() => {});
      } catch (error) {
        if (stale || isPdfCancellation(error)) return;
        setFailed(true);
      }
    })();

    return () => {
      stale = true;
      drawing?.cancel();
      words?.cancel();
    };
  }, [pdf, number, scale]);

  // Only when the page scrolls away: a zoom draws it again from what is kept.
  useEffect(() => {
    const host = hostRef.current;
    return () => {
      // Safari holds a canvas's memory until it has no size.
      const canvas = host?.querySelector("canvas");
      if (canvas) canvas.width = canvas.height = 0;
      // A closed document has already let go of its pages.
      void pdf.doc.getPage(number).then((page) => page.cleanup()).catch(() => {});
    };
  }, [pdf, number]);

  return (
    <>
      <div ref={hostRef} className="pdf-viewer__drawing" />
      {failed ? <p className="pdf-viewer__page-problem">This page couldn’t be shown.</p> : null}
    </>
  );
}
