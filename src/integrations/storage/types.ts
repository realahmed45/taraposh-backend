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
  /** Private file (payment screenshots). Never publicly listed. */
  putPrivate(buf: Buffer, opts: { folder: string; contentType: string; ext: string }): Promise<StoredFile>;
  /** Read a private file (admin only). */
  getPrivate(key: string): Promise<{ buf: Buffer; contentType: string } | null>;
  /** Upload a raw backup archive. */
  remove(key: string, opts?: { private?: boolean }): Promise<void>;
}
