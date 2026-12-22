import fs from "node:fs";
import path from "node:path";
import { MongoMemoryReplSet } from "mongodb-memory-server";

/**
 * One in-memory replica set for the whole run (transactions need a replica set).
 * Data lives in ./.tmp inside the project so tests don't depend on space in the system temp folder.
 */
export default async function setup() {
  const dbPath = path.resolve(".tmp", `mongo-${process.pid}`);
  fs.mkdirSync(dbPath, { recursive: true });
  const rs = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
    instanceOpts: [{ dbPath }],
  });
  process.env.MONGODB_URI = rs.getUri("dassitare_test");
  process.env.NODE_ENV = "test";
  return async () => {
    await rs.stop({ doCleanup: true, force: true });
    fs.rmSync(path.resolve(".tmp"), { recursive: true, force: true });
  };
}
