import zlib from "node:zlib";
import mongoose from "mongoose";
import { getBackupStore } from "../integrations/backup/index.js";
import { badRequest, notFound } from "../lib/errors.js";
import { SystemState } from "../models/index.js";

const { EJSON } = mongoose.mongo.BSON;

/** Collections not worth backing up (short-lived). */
const SKIP = new Set(["sessions", "ratelimithits", "webhookevents"]);

/**
 * Full logical backup: every collection as Extended JSON, gzipped, stored off
 * the server. Restores exactly (ObjectIds, dates) with restoreBackup().
 */
export async function createBackup(): Promise<{ name: string; bytes: number; collections: number }> {
  const db = mongoose.connection.db!;
  const cols = await db.listCollections().toArray();
  const out: Record<string, unknown[]> = {};
  for (const c of cols) {
    if (SKIP.has(c.name) || c.name.startsWith("system.")) continue;
    out[c.name] = await db.collection(c.name).find({}).toArray();
  }
  const json = EJSON.stringify({ version: 1, createdAt: new Date(), collections: out }, { relaxed: false });
  const gz = zlib.gzipSync(Buffer.from(json));
  const name = `dassitare-${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`;
  const store = getBackupStore();
  await store.put(name, gz);
  await SystemState.updateOne(
    { key: "lastBackup" },
    { $set: { value: { name, bytes: gz.length, at: new Date(), store: store.name } } },
    { upsert: true },
  );
  return { name, bytes: gz.length, collections: Object.keys(out).length };
}

/** Opens a backup archive. Throws a clear error, before anything is changed, when it can't be read. */
function readBackup(buf: Buffer): Record<string, any[]> {
  try {
    const parsed = EJSON.parse(zlib.gunzipSync(buf).toString("utf8"), { relaxed: false }) as { collections?: unknown };
    const cols = parsed?.collections;
    if (!cols || typeof cols !== "object" || Array.isArray(cols) || !Object.values(cols).every(Array.isArray)) throw new Error("no collections");
    return cols as Record<string, any[]>;
  } catch {
    throw badRequest("bad_backup", "That backup file can't be read. Nothing was changed.");
  }
}

/** Restores a backup, replacing the contents of every collection in it. */
export async function restoreBackup(nameOrBuffer: string | Buffer): Promise<{ collections: number; documents: number }> {
  const buf = typeof nameOrBuffer === "string" ? await getBackupStore().get(nameOrBuffer) : nameOrBuffer;
  const collections = readBackup(buf);
  const db = mongoose.connection.db!;
  let documents = 0;
  for (const [name, docs] of Object.entries(collections)) {
    if (SKIP.has(name) || name.startsWith("system.")) continue;
    const col = db.collection(name);
    await col.deleteMany({});
    if (docs.length) await col.insertMany(docs, { ordered: false });
    documents += docs.length;
  }
  return { collections: Object.keys(collections).length, documents };
}

/**
 * Restore from the admin screen. Checks that the backup exists and can be read,
 * saves a fresh backup of the data as it is now (so the restore itself can be
 * undone), and only then replaces the data.
 */
export async function restoreSafely(name: string): Promise<{ collections: number; documents: number; safetyBackup: string }> {
  const store = getBackupStore();
  const known = await store.list();
  if (!known.some((b) => b.name === name)) throw notFound("That backup isn't in the list any more. Nothing was changed.");
  const buf = await store.get(name);
  readBackup(buf);
  const safety = await createBackup();
  const r = await restoreBackup(buf);
  // The restore brought back the old "last backup" note: point it at the copy just made.
  await SystemState.updateOne(
    { key: "lastBackup" },
    { $set: { value: { name: safety.name, bytes: safety.bytes, at: new Date(), store: store.name } } },
    { upsert: true },
  );
  return { ...r, safetyBackup: safety.name };
}
