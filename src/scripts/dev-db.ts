/**
 * Local MongoDB for development with nothing to install:  npm run dev:db
 * Starts a single-node replica set on 127.0.0.1:27017 with data kept in ./.data
 * (the default MONGODB_URI points here). Leave it running in its own terminal.
 */
import fs from "node:fs";
import path from "node:path";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const dbPath = path.resolve(".data", "mongo");
fs.mkdirSync(dbPath, { recursive: true });
const rs = await MongoMemoryReplSet.create({
  replSet: { count: 1, name: "rs0", storageEngine: "wiredTiger" },
  instanceOpts: [{ port: 27017, dbPath }],
});
console.log(`Local MongoDB ready: ${rs.getUri("dassitare")}\nData folder: ${dbPath}\nPress Ctrl+C to stop.`);
// Keep this process alive: the database child alone does not hold it open.
setInterval(() => {}, 1 << 30);
const stop = async () => {
  await rs.stop({ doCleanup: false });
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
