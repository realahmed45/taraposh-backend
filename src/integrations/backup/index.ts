import fs from "node:fs/promises";
import path from "node:path";
import { PutObjectCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { env } from "../../config/env.js";

/**
 * Off-server backup storage. "s3" works with any S3-compatible bucket
 * (Cloudflare R2, Backblaze B2, AWS S3). "mock" writes to ./backups locally.
 */
export interface BackupStore {
  name: string;
  put(name: string, buf: Buffer): Promise<void>;
  get(name: string): Promise<Buffer>;
  list(): Promise<{ name: string; size: number; at: Date | null }[]>;
}

const LOCAL = path.resolve(process.cwd(), "backups");

const localStore: BackupStore = {
  name: "mock (local ./backups)",
  async put(name, buf) {
    await fs.mkdir(LOCAL, { recursive: true });
    await fs.writeFile(path.join(LOCAL, path.basename(name)), buf);
  },
  async get(name) {
    return fs.readFile(path.join(LOCAL, path.basename(name)));
  },
  async list() {
    try {
      const files = await fs.readdir(LOCAL);
      return Promise.all(
        files.map(async (f) => {
          const st = await fs.stat(path.join(LOCAL, f));
          return { name: f, size: st.size, at: st.mtime };
        }),
      );
    } catch {
      return [];
    }
  },
};

function s3Store(): BackupStore {
  const client = new S3Client({
    region: env.BACKUP_S3_REGION,
    endpoint: env.BACKUP_S3_ENDPOINT || undefined,
    credentials: { accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID!, secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY! },
  });
  const Bucket = env.BACKUP_S3_BUCKET!;
  return {
    name: `s3 (${Bucket})`,
    async put(name, buf) {
      await client.send(new PutObjectCommand({ Bucket, Key: `dassitare/${name}`, Body: buf, ContentType: "application/gzip" }));
    },
    async get(name) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: `dassitare/${name}` }));
      return Buffer.from(await r.Body!.transformToByteArray());
    },
    async list() {
      const r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: "dassitare/" }));
      return (r.Contents ?? []).map((o) => ({ name: o.Key!.replace("dassitare/", ""), size: o.Size ?? 0, at: o.LastModified ?? null }));
    },
  };
}

export function getBackupStore(): BackupStore {
  return env.BACKUP_PROVIDER === "s3" ? s3Store() : localStore;
}
