import { env } from "../../config/env.js";
import { cloudinaryStorage } from "./cloudinary.js";
import { mockStorage } from "./mock.js";
import type { StorageProvider } from "./types.js";

export type { StorageProvider, StoredFile } from "./types.js";

export function getStorage(): StorageProvider {
  return env.STORAGE_PROVIDER === "cloudinary" ? cloudinaryStorage() : mockStorage;
}
