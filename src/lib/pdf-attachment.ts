// The parts of the PDF viewer that need no browser: where pages sit, which
// ones to draw, and what to say when a file can't be shown.

export type PageSize = { width: number; height: number };
export type PageBox = PageSize & { top: number };
export type PageLayout = { pages: PageBox[]; width: number; height: number };
/** A spot in the document that survives a change of size. */
export type PdfPlace = { page: number; part: number };

/** PDF units are 1/72 inch; a CSS pixel is 1/96. At 100% a page is life-size. */
export const PDF_TO_CSS = 96 / 72;

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** Stack the pages with a gap above, between and below them. */
export function layoutPages(sizes: readonly PageSize[], scale: number, gap: number): PageLayout {
  let top = gap;
  let width = 0;
  const pages = sizes.map((size) => {
    const page = { top, width: size.width * scale, height: size.height * scale };
    top += page.height + gap;
    width = Math.max(width, page.width);
    return page;
  });
  return { pages, width, height: top };
}

/** Show the widest page whole, never larger than life. */
export function fitScale(sizes: readonly PageSize[], available: number): number {
  const widest = Math.max(0, ...sizes.map((size) => size.width));
  return available > 0 && widest > 0 ? Math.min(1, available / widest) : 1;
}

/** The next step up or down from the size on screen, or null at the end. */
export function nextZoom(scale: number, direction: 1 | -1): number | null {
  const close = 0.01;
  return direction === 1
    ? ZOOM_STEPS.find((step) => step > scale + close) ?? null
    : ZOOM_STEPS.findLast((step) => step < scale - close) ?? null;
}

/** Index of the last page that starts at or above `y`. */
function lastStartingBy(layout: PageLayout, y: number): number {
  let low = 0;
  let high = layout.pages.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (layout.pages[middle].top <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** Pages on screen, plus one window's worth either side. */
export function pagesNear(layout: PageLayout, scrollTop: number, viewport: number): { first: number; last: number } {
  if (layout.pages.length === 0) return { first: 0, last: -1 };
  return {
    first: lastStartingBy(layout, scrollTop - viewport),
    last: lastStartingBy(layout, scrollTop + viewport * 2),
  };
}

/** The page under the middle of the window. */
export function pageAt(layout: PageLayout, scrollTop: number, viewport: number): number {
  return lastStartingBy(layout, scrollTop + viewport / 2);
}

export function placeAt(layout: PageLayout, scrollTop: number): PdfPlace {
  const page = lastStartingBy(layout, scrollTop);
  const box = layout.pages[page];
  if (!box || scrollTop < box.top) return { page: 0, part: 0 };
  return { page, part: Math.min(1, (scrollTop - box.top) / box.height) };
}

export function offsetOf(layout: PageLayout, place: PdfPlace): number {
  const box = layout.pages[place.page];
  if (!box || (place.page === 0 && place.part === 0)) return 0;
  return box.top + box.height * place.part;
}

/** The file could not be fetched. `status` is absent when there was no answer. */
export class PdfUnavailable extends Error {
  readonly status?: number;

  constructor(status?: number) {
    super("PDF unavailable");
    this.name = "PdfUnavailable";
    this.status = status;
  }
}

/** pdf.js calling off its own work, which is not a fault in the file. */
export function isPdfCancellation(error: unknown): boolean {
  return error instanceof Error &&
    ["AbortError", "AbortException", "RenderingCancelledException"].includes(error.name);
}

export type PdfProblem = { message: string; retry: boolean };

export const PDF_NOT_KEPT: PdfProblem = {
  message: "Cave no longer has a copy of this PDF. Attach it again to read it here.",
  retry: false,
};

/** What to tell the reader. Matched by name, because pdf.js rebuilds its
 *  errors when they cross from its worker. The raw text can hold an internal
 *  address, so it is never shown. */
export function pdfProblem(error: unknown): PdfProblem {
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return { message: "This PDF needs a password. Download it to open it in another app.", retry: false };
  }
  if (name === "InvalidPDFException") {
    return { message: "This PDF is damaged, so its pages can’t be shown.", retry: false };
  }
  if (name === "PdfUnavailable") {
    const { status } = error as PdfUnavailable;
    if (status === 404) return PDF_NOT_KEPT;
    // The kept copy is only served to the computer itself, not to a paired phone.
    if (status === 403) return { message: "Open this PDF on the computer that runs Cave.", retry: false };
    return { message: "Cave couldn’t load this PDF.", retry: true };
  }
  return { message: "Cave couldn’t show this PDF.", retry: true };
}
