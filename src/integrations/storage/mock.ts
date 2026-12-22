import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../../config/env.js";
import { randomToken } from "../../lib/crypto.js";
import type { StorageProvider } from "./types.js";

/** Local disk storage for development. Public files are served from /media. */
export const STORAGE_ROOT = path.resolve(process.cwd(), "storage");
const PUBLIC_DIR = path.join(STORAGE_ROOT, "public");
const PRIVATE_DIR = path.join(STORAGE_ROOT, "private");

function safeKey(key: string): string {
  if (!/^[a-z0-9/_-]+\.[a-z0-9]+$/i.test(key) || key.includes("..")) throw new Error("Bad storage key");
  return key;
}

export const mockStorage: StorageProvider = {
  name: "mock",
  isMock: true,
  async putPublic(buf, opts) {
    const key = `${opts.folder}/${Date.now().toString(36)}-${randomToken(6).replace(/[^a-z0-9]/gi, "")}.${opts.ext}`;
    const file = path.join(PUBLIC_DIR, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buf);
    return { key, url: `${env.PUBLIC_API_URL}/media/${key}`, width: opts.width, height: opts.height, bytes: buf.length };
  },
  async putPublicVideo(buf, opts) {
    const key = `${opts.folder}/${Date.now().toString(36)}-${randomToken(6).replace(/[^a-z0-9]/gi, "")}.${opts.ext}`;
    const file = path.join(PUBLIC_DIR, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buf);
    return { key, url: `${env.PUBLIC_API_URL}/media/${key}`, bytes: buf.length };
  },
  async putPrivate(buf, opts) {
    const key = `${opts.folder}/${Date.now().toString(36)}-${randomToken(8).replace(/[^a-z0-9]/gi, "")}.${opts.ext}`;
    const file = path.join(PRIVATE_DIR, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buf);
    return { key, url: "", bytes: buf.length };
  },
  async getPrivate(key) {
    try {
      const buf = await fs.readFile(path.join(PRIVATE_DIR, safeKey(key)));
      const ext = key.split(".").pop();
      return { buf, contentType: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg" };
    } catch {
      return null;
    }
  },
  async remove(key, opts) {
    await fs.rm(path.join(opts?.private ? PRIVATE_DIR : PUBLIC_DIR, safeKey(key)), { force: true });
  },
};
