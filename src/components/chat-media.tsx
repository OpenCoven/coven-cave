"use client";

/**
 * Pictures, video and audio in a chat (#7307).
 *
 * Every kind has three states that never look alike: loading (a shimmer that
 * names what is coming), ready, and failed (what went wrong and what to do).
 * A video keeps one frame from loading to playing, so the transcript never
 * jumps when it arrives.
 *
 * Bytes come through `useAuthedImageState`: the packaged sidecar refuses a
 * native `<video src="/api/…">`, and a `blob:` source seeks freely.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Skeleton } from "@/components/ui/skeleton";
import { isAuthedSourceMissing, needsAuthedImageFetch, useAuthedImageState } from "@/lib/authed-image";
import { attachmentMediaKind, chatAttachmentSrc, formatAttachmentBytes, type ChatAttachment } from "@/lib/chat-attachments";
import { coverTime, formatMediaTime } from "@/lib/chat-media";
import { Icon, type IconName } from "@/lib/icon";
import "@/styles/chat-media.css";

export type MediaNoun = "picture" | "video" | "audio";

const NOUN_ICON: Record<MediaNoun, IconName> = {
  picture: "ph:image",
  video: "ph:video",
  audio: "ph:waveform",
};

/** What a failed file needs from the person: nothing can bring a deleted one
 *  back, and another try can't make Cave understand a format it can't play. */
type MediaFault = "gone" | "unreachable" | "unplayable";

export type MediaSource = {
  /** Something a native element can show, or null. */
  url: string | null;
  /** The file itself, still there to save when it can't be shown. */
  saveUrl: string | null;
  fault: MediaFault | null;
  /** Changes with each retry; key the native element by it. */
  attempt: number;
  retry: () => void;
  /** Hand to the native element's `onError`. */
  onDecodeError: () => void;
};

/** A link on another site can't be saved from here; it would only open. */
function canSaveMedia(src: string): boolean {
  return src.startsWith("data:") || src.startsWith("blob:") || needsAuthedImageFetch(src);
}

/** One media source with its failure and retry. Pass null to hold the fetch. */
export function useMediaSource(src: string | null): MediaSource {
  const [attempt, setAttempt] = useState(0);
  const [undecodable, setUndecodable] = useState<string | null>(null);
  const { url, status } = useAuthedImageState(src, attempt);
  const broken = src !== null && undecodable === src;
  const fault = status === "error"
    ? isAuthedSourceMissing(src) ? "gone" : "unreachable"
    // A remote picture that errors may only be offline; bytes Cave already
    // holds that won't decode never will.
    : broken ? (src.startsWith("https:") && !needsAuthedImageFetch(src) ? "unreachable" : "unplayable") : null;
  return {
    url: broken ? null : url,
    saveUrl: src !== null && canSaveMedia(src) ? url : null,
    fault,
    attempt,
    retry: () => {
      setUndecodable(null);
      setAttempt((current) => current + 1);
    },
    onDecodeError: () => setUndecodable(src),
  };
}

export function MediaLoading({ noun }: { noun: MediaNoun }) {
  return (
    <span className="chat-media__loading" role="status">
      <Skeleton className="chat-media__shimmer" />
      <span className="chat-media__loading-label">
        <Icon name={NOUN_ICON[noun]} width={16} aria-hidden />
        Loading {noun}…
      </span>
    </span>
  );
}

export function MediaFailure({ noun, name, fault, onRetry, children }: {
  noun: MediaNoun;
  name: string;
  fault: MediaFault;
  onRetry: () => void;
  children?: ReactNode;
}) {
  const verb = fault === "unplayable" && noun !== "picture" ? "play" : fault === "unplayable" ? "show" : "load";
  const detail = fault === "gone"
    ? "The file is no longer in Cave."
    : fault === "unplayable"
      ? "Cave can’t open this file. Download it to open it in another app."
      : null;
  return (
    <div className="chat-media__failure" role="status">
      <Icon name="ph:warning-circle" width={16} aria-hidden className="chat-media__failure-icon" />
      <div className="chat-media__failure-text">
        <p>Couldn’t {verb} this {noun}</p>
        <p className="chat-media__name" title={name}>{name}</p>
        {detail ? <p>{detail}</p> : null}
      </div>
      {fault === "unreachable" ? (
        <Button type="button" size="sm" variant="secondary" className="focus-ring" onClick={onRetry} aria-label={`Retry ${name}`}>Retry</Button>
      ) : null}
      {children}
    </div>
  );
}

/** Save the bytes behind a picture, video or audio file. The confirmation is
 *  local, so this works wherever a picture can be opened. */
export function SaveMediaButton({ url, name, size = "sm" }: { url: string; name: string; size?: "sm" | "lg" }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  return (
    <>
      <IconButton
        icon={saved ? "ph:check" : "ph:download-simple"}
        size={size}
        className="focus-ring chat-media__save"
        aria-label={`Download ${name}`}
        title="Download"
        onClick={() => {
          const link = document.createElement("a");
          link.href = url;
          link.download = name;
          link.click();
          setSaved(true);
        }}
      />
      <span className="sr-only" role="status">{saved ? `Downloaded ${name}.` : ""}</span>
    </>
  );
}

/**
 * A picture that says when it is loading and when it can't be shown. The
 * caller sizes the frame; `children` wraps the ready picture (for example in
 * the button that enlarges it).
 */
export function MediaPicture({ source, alt, name, className, lazy, children }: {
  source: MediaSource;
  alt: string;
  name: string;
  className?: string;
  lazy?: boolean;
  children?: (picture: ReactNode, loaded: boolean) => ReactNode;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  if (source.fault) {
    return (
      <MediaFailure noun="picture" name={name} fault={source.fault} onRetry={source.retry}>
        {source.fault === "unplayable" && source.saveUrl ? <SaveMediaButton url={source.saveUrl} name={name} /> : null}
      </MediaFailure>
    );
  }
  const loaded = source.url !== null && loadedUrl === source.url;
  const picture = (
    <>
      {loaded ? null : <MediaLoading noun="picture" />}
      {source.url ? (
        <img
          key={source.attempt}
          src={source.url}
          alt={alt}
          loading={lazy ? "lazy" : undefined}
          data-loaded={loaded || undefined}
          className={className}
          onLoad={() => setLoadedUrl(source.url)}
          onError={source.onDecodeError}
        />
      ) : null}
    </>
  );
  return <>{children ? children(picture, loaded) : picture}</>;
}

/** True once the element has come into view, and from then on. A chat can hold
 *  many clips of up to 50 MB; only the ones someone reaches are fetched. */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/** One clip plays at a time, as people expect of a page. */
let playing: HTMLMediaElement | null = null;
function takeOverPlayback(element: HTMLMediaElement) {
  if (playing && playing !== element) playing.pause();
  playing = element;
}

function VideoStage({ url, name, onError }: {
  url: string;
  name: string;
  onError: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [started, setStarted] = useState(false);
  const [covered, setCovered] = useState(false);
  const [length, setLength] = useState<string | null>(null);

  const start = () => {
    const video = videoRef.current;
    if (!video) return;
    // The resting frame is a cover, not a place in the video.
    video.currentTime = 0;
    setStarted(true);
    void video.play().catch(() => {
      // Refused playback leaves the native controls to press.
    });
    video.focus();
  };

  return (
    <>
      <video
        ref={videoRef}
        src={url}
        className="chat-media__video focus-ring"
        data-shown={covered || started || undefined}
        controls={started}
        tabIndex={started ? 0 : -1}
        aria-hidden={started ? undefined : true}
        aria-label={name}
        preload="metadata"
        playsInline
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          setLength(formatMediaTime(video.duration));
          if (!started) video.currentTime = coverTime(video.duration);
        }}
        onLoadedData={(event) => {
          if (event.currentTarget.currentTime === 0) setCovered(true);
        }}
        onSeeked={() => setCovered(true)}
        onPlay={(event) => takeOverPlayback(event.currentTarget)}
        onError={onError}
      />
      {started ? null : (
        <button type="button" className="chat-media__play focus-ring" aria-label={length ? `Play ${name}, ${length}` : `Play ${name}`} onClick={start}>
          <span className="chat-media__play-disc" aria-hidden><Icon name="ph:play-fill" width={22} /></span>
          {length ? <span className="chat-media__length" aria-hidden>{length}</span> : null}
        </button>
      )}
    </>
  );
}

/** One video or audio file under a reply. */
export function ChatMediaPlayer({ attachment }: { attachment: ChatAttachment }) {
  const kind = attachmentMediaKind(attachment);
  const figureRef = useRef<HTMLElement | null>(null);
  const seen = useSeen(figureRef);
  const source = useMediaSource(seen ? chatAttachmentSrc(attachment) : null);
  if (!kind) return null;
  const { name } = attachment;
  const facts = [
    kind === "video" ? "Video" : "Audio",
    attachment.size == null ? null : formatAttachmentBytes(attachment.size),
  ].filter(Boolean).join(" · ");

  if (source.fault) {
    return (
      <figure ref={figureRef} className="chat-media" data-kind={kind}>
        <MediaFailure noun={kind} name={name} fault={source.fault} onRetry={source.retry}>
          {source.saveUrl ? <SaveMediaButton url={source.saveUrl} name={name} /> : null}
        </MediaFailure>
      </figure>
    );
  }
  return (
    <figure ref={figureRef} className="chat-media" data-kind={kind}>
      {kind === "video" ? (
        <div className="chat-media__stage">
          {source.url
            ? <VideoStage key={source.attempt} url={source.url} name={name} onError={source.onDecodeError} />
            : <MediaLoading noun="video" />}
        </div>
      ) : null}
      <figcaption className="chat-media__caption">
        <Icon name={NOUN_ICON[kind]} width={14} aria-hidden className="chat-media__caption-icon" />
        <span className="chat-media__name" title={name}>{name}</span>
        <span className="chat-media__facts">{facts}</span>
        {source.saveUrl ? <SaveMediaButton url={source.saveUrl} name={name} /> : null}
      </figcaption>
      {kind === "audio" ? (
        <div className="chat-media__audio">
          {source.url
            ? (
              <audio
                key={source.attempt}
                controls
                preload="metadata"
                src={source.url}
                aria-label={name}
                onPlay={(event) => takeOverPlayback(event.currentTarget)}
                onError={source.onDecodeError}
              />
            )
            : <MediaLoading noun="audio" />}
        </div>
      ) : null}
    </figure>
  );
}
