import dynamic from "next/dynamic";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DocumentReader } from "@/components/document-reader";
import { ImageCarousel } from "@/components/image-carousel";
import { MarkdownReaderBlock } from "@/components/document-reader-markdown";
import { AuthedImage } from "@/components/ui/authed-image";
import { useAuthedImageState } from "@/lib/authed-image";
import { attachmentIcon, attachmentKindLabel, attachmentMediaKind, chatAttachmentSrc, formatAttachmentBytes, isPdfAttachment, type ChatAttachment } from "@/lib/chat-attachments";
import { parseMarkdownReaderDocument } from "@/lib/document-reader";
import { PDF_NOT_KEPT } from "@/lib/pdf-attachment";
import { IconButton } from "@/components/ui/icon-button";
import { Button as CaveAction } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { useAnnouncer } from "@/components/ui/live-region";
import { copyText } from "@/lib/clipboard";
import { readingStats } from "@/lib/reader-outline";
import { Icon } from "@/lib/icon";
import {
  createFocusTrapPortalLayers,
  FocusTrapPortalLayersContext,
  PortalLayerDepthContext,
  PortalLayerRootContext,
  useFocusTrap,
  usePortalLayerRootId,
} from "@/lib/use-focus-trap";
import "@/styles/chat-attachment-reader.css";

export { formatAttachmentBytes };

// pdf.js is large, so a chat pays for it when someone opens a PDF.
const PdfAttachmentViewer = dynamic(() => import("@/components/pdf-attachment-viewer"), { ssr: false });

const MARKDOWN_ATTACHMENT_EXTENSION = /\.(?:md|mdown|markdown)$/i;

export function isMarkdownAttachment(attachment: ChatAttachment): boolean {
  const mimeType = (attachment.mimeType ?? attachment.type)?.toLowerCase();
  return mimeType === "text/markdown" || MARKDOWN_ATTACHMENT_EXTENSION.test(attachment.name);
}

function attachmentTitle(name: string): string {
  return name.replace(MARKDOWN_ATTACHMENT_EXTENSION, "") || name;
}

/** Who attached a file: you, or a named familiar. Unknown reads "Attachment". */
export type AttachmentOrigin = { kind: "you" } | { kind: "familiar"; name: string };

function originLabel(origin: AttachmentOrigin | undefined): string {
  if (!origin) return "Attachment";
  return origin.kind === "you" ? "Your attachment" : `From ${origin.name}`;
}

/** Bytes the preview actually holds, as UTF-8. */
function previewBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** "Markdown · 6.8 KB · 8 sections · Preview shortened": what a card says
 *  under the file name. Sections count only the ones the reader lists. */
export function attachmentDetails(attachment: ChatAttachment): string {
  const parts = [attachmentKindLabel(attachment)];
  if (attachment.size != null) parts.push(formatAttachmentBytes(attachment.size));
  if (attachment.text && isMarkdownAttachment(attachment)) {
    const named = parseMarkdownReaderDocument(attachment.text, attachmentTitle(attachment.name))
      .sections.filter((section) => section.heading).length;
    if (named > 0) parts.push(`${named} section${named === 1 ? "" : "s"}`);
  }
  if (attachment.truncated) parts.push("Preview shortened");
  return parts.join(" · ");
}

function ShortenedPreviewNote({ attachment, text }: { attachment: ChatAttachment; text: string }) {
  return (
    <p className="chat-attachment-note" role="note">
      <Icon name="ph:info" width={14} aria-hidden className="shrink-0" />
      <span>
        {attachment.size != null
          ? `Cave kept the first ${formatAttachmentBytes(previewBytes(text))} of this ${formatAttachmentBytes(attachment.size)} file, so the preview ends early.`
          : "Cave kept only part of this file, so the preview ends early."}
      </span>
    </p>
  );
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.requestAnimationFrame(() => URL.revokeObjectURL(url));
}

/** Save a file Cave holds as bytes. Fetched, because the desktop app only lets
 *  the page's own requests reach the kept copy. */
function DownloadAttachment({ name, src }: { name: string; src: string }) {
  const { announce } = useAnnouncer();
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const save = async () => {
    if (state === "saving") return;
    setState("saving");
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error("unavailable");
      saveFile(await response.blob(), name);
      setState("idle");
      announce(`Saved ${name}.`, "polite");
    } catch {
      setState("failed");
      announce(`${name} could not be downloaded.`, "assertive");
    }
  };
  return (
    <CaveAction type="button" variant="ghost" size="sm" className="focus-ring" aria-busy={state === "saving"} aria-label={`Download: ${name}`} onClick={() => void save()}>
      <Icon name="ph:download-simple" width={14} aria-hidden />
      <span className="chat-attachment-action__label">{state === "failed" ? "Download failed" : "Download"}</span>
    </CaveAction>
  );
}

function AttachmentActions({ attachment, text }: { attachment: ChatAttachment; text: string }) {
  const { announce } = useAnnouncer();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);
  const copy = async () => {
    const ok = await copyText(text);
    setCopied(ok ? "copied" : "failed");
    announce(ok ? `${attachment.name} copied.` : `${attachment.name} could not be copied.`, ok ? "polite" : "assertive");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied("idle"), 2000);
  };
  const save = () => {
    saveFile(new Blob([text], { type: `${attachment.mimeType ?? attachment.type ?? "text/plain"};charset=utf-8` }), attachment.name);
    announce(attachment.truncated ? `Saved the preview of ${attachment.name}.` : `Saved ${attachment.name}.`, "polite");
  };
  const saveLabel = attachment.truncated ? "Save preview" : "Download";
  return (
    <>
      <CaveAction type="button" variant="ghost" size="sm" className="focus-ring" data-state={copied} aria-label={`Copy ${attachment.name}`} onClick={() => void copy()}>
        <Icon name={copied === "copied" ? "ph:check" : "ph:copy"} width={14} aria-hidden />
        <span className="chat-attachment-action__label">{copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}</span>
      </CaveAction>
      <CaveAction type="button" variant="ghost" size="sm" className="focus-ring" aria-label={`${saveLabel}: ${attachment.name}`} onClick={save}>
        <Icon name="ph:download-simple" width={14} aria-hidden />
        <span className="chat-attachment-action__label">{saveLabel}</span>
      </CaveAction>
    </>
  );
}

function AttachmentLightbox({ attachment, origin, onClose }: { attachment: ChatAttachment; origin?: AttachmentOrigin; onClose: () => void }) {
  const isImage = (attachment.mimeType ?? attachment.type)?.startsWith("image/");
  const imageSrc = chatAttachmentSrc(attachment);
  const isPdf = isPdfAttachment(attachment);
  const pdfSrc = isPdf ? imageSrc : null;
  const markdownDocument = useMemo(
    () =>
      attachment.text && isMarkdownAttachment(attachment)
        ? parseMarkdownReaderDocument(attachment.text, attachmentTitle(attachment.name))
        : null,
    [attachment],
  );
  const namedSections = markdownDocument?.sections.filter((section) => section.heading).length ?? 0;
  const stats = useMemo(() => (markdownDocument && attachment.text ? readingStats(attachment.text) : null), [attachment.text, markdownDocument]);
  const shortenedNote = attachment.truncated && attachment.text
    ? <ShortenedPreviewNote attachment={attachment} text={attachment.text} />
    : null;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const ownerLayerDepth = useContext(PortalLayerDepthContext);
  const portalLayerRootId = usePortalLayerRootId();
  const [portalLayers] = useState(createFocusTrapPortalLayers);
  // This component only mounts while open: trap Tab/Shift+Tab and restore the
  // chip trigger on dismissal, including Escape.
  useFocusTrap(true, dialogRef, {
    onEscape: onClose,
    portalLayers,
    portalRootId: portalLayerRootId,
  });
  // The transcript establishes containing blocks, so the preview must portal
  // to body for a viewport-sized fixed overlay. That places it in the root
  // stacking context next to the other portalled overlays, so it carries the
  // same z-index as the carousel lightbox and for the same reason — an
  // attachment expanded inside the message reader must not land under the
  // reader's scrim (cave-yin71).
  return createPortal(
    <div
      className="chat-attachment-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-[var(--backdrop-scrim)] backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className={[
          "chat-attachment-lightbox relative flex max-h-[90vh] w-[90vw] max-w-screen-2xl flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-base)] shadow-2xl",
          markdownDocument || pdfSrc ? "chat-attachment-lightbox--document" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${attachment.name}`}
        tabIndex={-1}
      >
        <FocusTrapPortalLayersContext.Provider value={portalLayers}>
          <PortalLayerRootContext.Provider value={portalLayerRootId}>
            <PortalLayerDepthContext.Provider value={ownerLayerDepth + 1}>
              <div className="chat-attachment-header">
                <Icon name={attachmentGlyph(attachment)} width={14} className="shrink-0 text-[var(--text-muted)]" />
                <span className="chat-attachment-header__name">{attachment.name}</span>
                <span className="chat-attachment-header__meta">
                  {attachmentKindLabel(attachment)} · {formatAttachmentBytes(attachment.size, "size unknown")}
                </span>
                {attachment.truncated ? <span className="chat-attachment-header__shortened">Preview shortened</span> : null}
                {attachment.text ? <AttachmentActions attachment={attachment} text={attachment.text} /> : null}
                {pdfSrc ? <DownloadAttachment name={attachment.name} src={pdfSrc} /> : null}
                <IconButton icon="ph:x" size="lg" aria-label="Close" onClick={onClose} />
              </div>
              {markdownDocument ? (
                <div className="chat-attachment-reader">
                  <DocumentReader
                    document={markdownDocument}
                    navigation="rail"
                    kicker={originLabel(origin)}
                    context={shortenedNote}
                    collapsibleSections={false}
                    tocMeta={
                      <>
                        <span>
                          {namedSections} section{namedSections === 1 ? "" : "s"}
                        </span>
                        {stats ? (
                          <span>
                            {stats.words.toLocaleString()} word{stats.words === 1 ? "" : "s"} · {stats.minutes} min read
                          </span>
                        ) : null}
                      </>
                    }
                    renderLede={(block) => (
                      <MarkdownReaderBlock block={block} blockKey="attachment-lede" />
                    )}
                    renderBlock={(block, key) => (
                      <MarkdownReaderBlock block={block} blockKey={key} />
                    )}
                  />
                </div>
              ) : isImage && imageSrc ? (
                <div className="flex items-center justify-center overflow-hidden p-4">
                  <AuthedImage src={imageSrc} alt={attachment.name} className="rounded-lg object-contain block [max-height:75vh]! [max-width:min(85vw,_100%)]! [width:auto]! [height:auto]!" />
                </div>
              ) : pdfSrc ? (
                <PdfAttachmentViewer src={pdfSrc} name={attachment.name} />
              ) : isPdf ? (
                <ErrorState icon="ph:file-text" headline={PDF_NOT_KEPT.message} live={false} />
              ) : attachment.text ? (
                <div className="flex min-h-0 flex-col">
                  {shortenedNote ? <div className="px-4 pt-4">{shortenedNote}</div> : null}
                  <pre className="max-h-[70vh] overflow-auto p-4 font-mono text-[length:var(--text-sm)] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">{attachment.text}</pre>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 px-8 py-10 text-[var(--text-muted)]">
                  <Icon name="ph:file-code" width={32} />
                  <span className="text-[length:var(--text-base)]">No preview available</span>
                </div>
              )}
            </PortalLayerDepthContext.Provider>
          </PortalLayerRootContext.Provider>
        </FocusTrapPortalLayersContext.Provider>
      </div>
    </div>,
    document.body,
  );
}

/** A document's glyph: Markdown and PDF read as documents even without a MIME. */
function attachmentGlyph(attachment: ChatAttachment) {
  return isMarkdownAttachment(attachment) || isPdfAttachment(attachment) ? "ph:file-text" : attachmentIcon(attachment);
}

function AttachmentCard({ attachment, onOpen }: { attachment: ChatAttachment; onOpen: () => void }) {
  const details = useMemo(() => attachmentDetails(attachment), [attachment]);
  return (
    <button
      type="button"
      className="chat-attachment-card focus-ring"
      title={`View ${attachment.name}`}
      onClick={onOpen}
    >
      <span className="chat-attachment-card__icon" aria-hidden>
        <Icon name={attachmentGlyph(attachment)} width={16} />
      </span>
      <span className="chat-attachment-card__text">
        <span className="chat-attachment-card__name">{attachment.name}</span>
        <span className="chat-attachment-card__meta">{details}</span>
      </span>
    </button>
  );
}

/**
 * Files a turn carries that have nothing to show inline: one card each, with
 * the name and what the file is. A familiar's files line up under its reply
 * (`align="start"`); your own stay on your side (#7073).
 */
export function AttachmentList({
  attachments,
  origin,
  align = "end",
}: {
  attachments: ChatAttachment[];
  origin?: AttachmentOrigin;
  align?: "start" | "end";
}) {
  const [selected, setSelected] = useState<ChatAttachment | null>(null);
  return (
    <>
      <ul className="chat-attachment-cards" data-align={align} aria-label={origin?.kind === "familiar" ? `Files from ${origin.name}` : "Attached files"}>
        {attachments.map((attachment, index) => (
          <li key={`${attachment.name}-${index}`}>
            <AttachmentCard attachment={attachment} onOpen={() => setSelected(attachment)} />
          </li>
        ))}
      </ul>
      {selected ? <AttachmentLightbox attachment={selected} origin={origin} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

/**
 * True when the attachment is an image we can actually show — either we still
 * hold the payload (the turn you just sent) or the server kept a durable copy
 * (a reopened transcript). An image with neither stays a chip.
 */
export function isInlineImageAttachment(attachment: ChatAttachment): boolean {
  return Boolean(
    (attachment.mimeType ?? attachment.type)?.startsWith("image/") &&
      chatAttachmentSrc(attachment),
  );
}

/**
 * True when the attachment is playable media we can actually mount — an
 * allowlisted audio/video mime with either an in-memory payload (the turn you
 * just sent) or a durable stored copy. Anything else stays a chip.
 */
export function isInlineMediaAttachment(attachment: ChatAttachment): boolean {
  return Boolean(attachmentMediaKind(attachment) && chatAttachmentSrc(attachment));
}

/**
 * One inline player. The stored copy lives behind `/api/chat/attachment`,
 * which the packaged sidecar gates on a header only the patched
 * `window.fetch` carries — a native `<video src="/api/…">` would 401
 * (cave-wgc2). So the bytes come through the shared authed fetch→blob cache;
 * a `blob:` source also gives WebKit free seeking, which the whole-file
 * serving route does not. Native controls only — no autoplay, no motion
 * until the user asks for it.
 */
function InlineMediaPlayer({ attachment }: { attachment: ChatAttachment }) {
  const kind = attachmentMediaKind(attachment);
  const { url, status } = useAuthedImageState(chatAttachmentSrc(attachment));
  if (!kind) return null;
  if (status === "error") return null;
  if (!url) {
    return (
      <div
        className="flex h-12 w-72 max-w-full items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/40 px-3 text-[length:var(--text-xs)] text-[var(--text-muted)]"
        role="status"
        aria-label={`Loading ${attachment.name}`}
      >
        <Icon name={attachmentIcon(attachment)} width={13} className="shrink-0" />
        <span className="truncate">{attachment.name}</span>
      </div>
    );
  }
  if (kind === "audio") {
    return (
      <figure className="max-w-full">
        <figcaption className="mb-1 flex items-center gap-1.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
          <Icon name="ph:waveform" width={12} className="shrink-0" />
          <span className="truncate">{attachment.name}</span>
        </figcaption>
        <audio controls preload="metadata" src={url} className="block w-80 max-w-full" aria-label={attachment.name} />
      </figure>
    );
  }
  return (
    <figure className="max-w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/40">
      <video controls preload="metadata" src={url} className="block max-h-80 max-w-full" aria-label={attachment.name} />
      <figcaption className="flex items-center gap-1.5 px-3 py-1.5 text-[length:var(--text-xs)] text-[var(--text-muted)]">
        <Icon name="ph:video" width={12} className="shrink-0" />
        <span className="truncate">{attachment.name}</span>
        <span className="ml-auto shrink-0">{formatAttachmentBytes(attachment.size)}</span>
      </figcaption>
    </figure>
  );
}

/**
 * Full-bleed inline players for audio/video attachments — a familiar's
 * generated teaser mp4, a user's voice memo — mirroring how
 * {@link InlineImageAttachments} mounts pictures. Attachments that fail the
 * media allowlist (or hold no payload) stay in the chip list instead.
 */
export function InlineMediaAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const media = attachments.filter(isInlineMediaAttachment);
  if (media.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      {media.map((attachment, index) => (
        <InlineMediaPlayer key={`${attachment.name}-${index}`} attachment={attachment} />
      ))}
    </div>
  );
}

/**
 * Chip-sized preview of a staged attachment: the picture itself for an image
 * we hold pixels for, the mime glyph otherwise. Used by the composer so an
 * attached image is recognizable before it is sent, rather than a filename.
 */
export function AttachmentThumb({ attachment }: { attachment: ChatAttachment }) {
  const glyph = <Icon name={attachmentIcon(attachment)} width={12} className="shrink-0" />;
  if (!isInlineImageAttachment(attachment)) return glyph;
  return (
    <AuthedImage
      src={chatAttachmentSrc(attachment)}
      alt=""
      aria-hidden
      fallback={glyph}
      className="h-5 w-5 shrink-0 rounded-sm border border-[var(--border-hairline)] object-cover"
    />
  );
}

/**
 * Full-bleed inline rendering for image attachments (a familiar's /image
 * generations, a user's pasted screenshots). One picture renders bounded in
 * place; TWO OR MORE route through the shared {@link ImageCarousel} so a batch
 * is browsable instead of a ragged wrap of thumbnails — the same deck
 * `<coven:image>` markers mount.
 */
export function InlineImageAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const [selected, setSelected] = useState<ChatAttachment | null>(null);
  const images = attachments.filter(isInlineImageAttachment);
  if (images.length === 0) return null;
  if (images.length > 1) {
    return (
      <ImageCarousel
        images={images.map((attachment) => ({
          // isInlineImageAttachment already proved there are pixels here.
          src: chatAttachmentSrc(attachment) as string,
          alt: attachment.name,
        }))}
        label={`${images.length} images`}
      />
    );
  }
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-2">
        {images.map((attachment, index) => (
          <button
            type="button"
            key={`${attachment.name}-${index}`}
            className="block max-w-full cursor-zoom-in overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)]/40 p-0 transition-colors hover:border-[var(--accent-presence)]/40"
            title={`View ${attachment.name}`}
            onClick={() => setSelected(attachment)}
          >
            <AuthedImage
              src={chatAttachmentSrc(attachment)}
              alt={attachment.name}
              loading="lazy"
              className="block max-h-80 max-w-full object-contain"
            />
          </button>
        ))}
      </div>
      {selected ? <AttachmentLightbox attachment={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}
