export const AVATAR_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
export const MAX_AVATAR_IMAGE_DATA_URL_BYTES = Math.floor(2 * 1024 * 1024 * 4 / 3) + 100;

const allowedTypes = new Set<string>(AVATAR_IMAGE_MIME_TYPES);

export function avatarImageRejection(image: { dataUrl: string; mime: string }): string | null {
  if (!allowedTypes.has(image.mime)) return "Unsupported format. Use PNG, JPEG, WebP, or SVG.";
  if (image.dataUrl.length > MAX_AVATAR_IMAGE_DATA_URL_BYTES) return "Image too large (max 2MB).";
  return null;
}
