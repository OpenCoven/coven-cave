/** Pure helpers for the chat's video, audio and pictures (#7307). */

/** "2:25" or "1:02:05"; null when the file doesn't say how long it is (a
 *  streamed recording reports Infinity). */
export function formatMediaTime(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.max(1, Math.round(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(total % 60)}`
    : `${minutes}:${pad(total % 60)}`;
}

/** The moment to rest on before Play. Clips often open on black or an empty
 *  title, so go a little way in, but never past a quarter of a short one. */
export function coverTime(seconds: number): number {
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(3, seconds / 4) : 0;
}

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};

/** A file name for a picture that only has a description. A name that already
 *  ends in a picture extension is kept as it is. */
export function pictureFileName(label: string, src: string): string {
  const base = label.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "picture";
  if (/\.(?:png|jpe?g|gif|webp|avif|svg|heic|bmp|tiff?)$/i.test(base)) return base;
  const inline = /^data:(image\/[a-z0-9.+-]+)[;,]/i.exec(src)?.[1]?.toLowerCase();
  const stored = /[?&]id=[0-9a-f-]{36}\.([a-z0-9]{1,8})(?:&|$)/i.exec(src)?.[1]?.toLowerCase();
  const extension = inline ? EXTENSION_BY_MIME[inline] : stored;
  return extension ? `${base}.${extension}` : base;
}
