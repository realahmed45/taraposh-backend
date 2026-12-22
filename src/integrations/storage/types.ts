export interface StoredFile {
  key: string;
  url: string;
  width?: number;
  height?: number;
  bytes?: number;
}

export interface StorageProvider {
  name: string;
  isMock: boolean;
  /** Public image (product, category, look). Buffer is already re-encoded. */
  putPublic(buf: Buffer, opts: { folder: string; contentType: string; ext: string; width?: number; height?: number }): Promise<StoredFile>;
  /** Public product video, stored as uploaded (its real type is checked first). */
  putPublicVideo(buf: Buffer, opts: { folder: string; contentType: string; ext: string }): Promise<StoredFile>;
  /** Private file (payment screenshots). Never publicly listed. */
  putPrivate(buf: Buffer, opts: { folder: string; contentType: string; ext: string }): Promise<StoredFile>;
  /** Read a private file (admin only). */
  getPrivate(key: string): Promise<{ buf: Buffer; contentType: string } | null>;
  /** Delete a stored file. Say `video` for a product video (Cloudinary keeps videos apart from images). */
  remove(key: string, opts?: { private?: boolean; video?: boolean }): Promise<void>;
}
