import sharp from "sharp";
import { fileTypeFromBuffer } from "file-type";
import { badRequest } from "../lib/errors.js";
import { getStorage } from "../integrations/storage/index.js";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif"]);
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm" };
export const MAX_VIDEO_BYTES = 30 * 1024 * 1024;

/**
 * A short product video. The real file type is checked (magic bytes, not the
 * name); only MP4 and WebM are kept because every phone browser can play them.
 * Unlike photos, a video is stored as it was uploaded.
 */
export async function storeProductVideo(buf: Buffer) {
  if (buf.length > MAX_VIDEO_BYTES) throw badRequest("too_large", "That video is over 30 MB. Trim it or choose a shorter one.");
  const type = await fileTypeFromBuffer(buf);
  const ext = type ? VIDEO_TYPES[type.mime] : undefined;
  if (!type || !ext) throw badRequest("bad_type", "That file isn't a video we can show. Use an MP4 or WebM file.");
  return getStorage().putPublicVideo(buf, { folder: "products/video", contentType: type.mime, ext });
}

export interface Crop {
  /** Fractions 0..1 of the original image. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Checks the real file type (magic bytes, not the name), re-encodes the image
 * (which strips EXIF/GPS and any hidden payload), applies an optional crop,
 * resizes to at most 2000px and stores it.
 */
export async function processAndStoreImage(
  buf: Buffer,
  opts: { folder: string; crop?: Crop | null; private?: boolean; aspect45?: boolean },
) {
  if (buf.length > MAX_UPLOAD_BYTES) throw badRequest("too_large", "That image is over 15 MB. Choose a smaller one.");
  const type = await fileTypeFromBuffer(buf);
  if (!type || !ALLOWED.has(type.mime))
    throw badRequest("bad_type", "That file isn't a supported image. Use JPG, PNG, WebP or HEIC.");

  let img = sharp(buf, { failOn: "error", limitInputPixels: 80_000_000 }).rotate();
  const meta = await img.metadata();
  const w0 = meta.autoOrient?.width ?? meta.width ?? 0;
  const h0 = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!w0 || !h0) throw badRequest("bad_image", "We couldn't read that image. Try another file.");

  if (opts.crop) {
    const c = opts.crop;
    const left = Math.max(0, Math.round(c.x * w0));
    const top = Math.max(0, Math.round(c.y * h0));
    const width = Math.min(w0 - left, Math.round(c.width * w0));
    const height = Math.min(h0 - top, Math.round(c.height * h0));
    if (width < 50 || height < 50) throw badRequest("bad_crop", "That crop is too small.");
    img = sharp(await img.toBuffer()).extract({ left, top, width, height });
  } else if (opts.aspect45) {
    // Default centre crop to 4:5 so the grid stays even.
    const target = 4 / 5;
    let width = w0;
    let height = h0;
    if (w0 / h0 > target) width = Math.round(h0 * target);
    else height = Math.round(w0 / target);
    img = sharp(await img.toBuffer()).extract({ left: Math.round((w0 - width) / 2), top: Math.round((h0 - height) / 2), width, height });
  }

  const out = await img
    .resize({ width: 2000, height: 2500, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });

  const storage = getStorage();
  if (opts.private) {
    return storage.putPrivate(out.data, { folder: opts.folder, contentType: "image/webp", ext: "webp" });
  }
  return storage.putPublic(out.data, {
    folder: opts.folder,
    contentType: "image/webp",
    ext: "webp",
    width: out.info.width,
    height: out.info.height,
  });
}
