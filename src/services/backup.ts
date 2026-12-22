import zlib from "node:zlib";
import mongoose from "mongoose";
import { getBackupStore } from "../integrations/backup/index.js";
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

/** Restores a backup, replacing the contents of every collection in it. */
export async function restoreBackup(nameOrBuffer: string | Buffer): Promise<{ collections: number; documents: number }> {
  const buf = typeof nameOrBuffer === "string" ? await getBackupStore().get(nameOrBuffer) : nameOrBuffer;
  const parsed = EJSON.parse(zlib.gunzipSync(buf).toString("utf8"), { relaxed: false }) as {
    collections: Record<string, any[]>;
  };
  const db = mongoose.connection.db!;
  let documents = 0;
  for (const [name, docs] of Object.entries(parsed.collections)) {
    const col = db.collection(name);
    await col.deleteMany({});
    if (docs.length) await col.insertMany(docs, { ordered: false });
    documents += docs.length;
  }
  return { collections: Object.keys(parsed.collections).length, documents };
}
