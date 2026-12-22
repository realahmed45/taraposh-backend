import { v2 as cloudinary } from "cloudinary";
import { env } from "../../config/env.js";
import type { StorageProvider, StoredFile } from "./types.js";

let configured = false;
function setup() {
  if (configured) return;
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  configured = true;
}

function upload(buf: Buffer, opts: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(opts, (err, res) => (err ? reject(err) : resolve(res))).end(buf);
  });
}

/** Cloudinary: public images are type "upload"; payment screenshots are type "authenticated" (private). */
export function cloudinaryStorage(): StorageProvider {
  setup();
  return {
    name: "cloudinary",
    isMock: false,
    async putPublic(buf, opts): Promise<StoredFile> {
      const r = await upload(buf, {
        folder: `${env.CLOUDINARY_FOLDER}/${opts.folder}`,
        resource_type: "image",
        type: "upload",
      });
      return { key: r.public_id, url: r.secure_url, width: r.width, height: r.height, bytes: r.bytes };
    },
    async putPublicVideo(buf, opts): Promise<StoredFile> {
      const r = await upload(buf, {
        folder: `${env.CLOUDINARY_FOLDER}/${opts.folder}`,
        resource_type: "video",
        type: "upload",
      });
      return { key: r.public_id, url: r.secure_url, width: r.width, height: r.height, bytes: r.bytes };
    },
    async putPrivate(buf, opts) {
      const r = await upload(buf, {
        folder: `${env.CLOUDINARY_FOLDER}/private/${opts.folder}`,
        resource_type: "image",
        type: "authenticated",
      });
      return { key: r.public_id, url: "", bytes: r.bytes };
    },
    async getPrivate(key) {
      const url = cloudinary.utils.private_download_url(key, "jpg", {
        resource_type: "image",
        type: "authenticated",
        expires_at: Math.floor(Date.now() / 1000) + 300,
      });
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return null;
      return { buf: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "image/jpeg" };
    },
    async remove(key, o) {
      await cloudinary.uploader.destroy(key, { resource_type: o?.video ? "video" : "image", type: o?.private ? "authenticated" : "upload", invalidate: true });
    },
  };
}
