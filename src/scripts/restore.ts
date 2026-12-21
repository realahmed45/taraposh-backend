/**
 * Restores a backup INTO THE DATABASE IN MONGODB_URI, replacing its contents.
 *   npm run restore -- <backup-name> --yes
 * Point MONGODB_URI at a scratch database first to test a restore safely.
 */
import { connectDb, disconnectDb } from "../db/connect.js";
import { getBackupStore } from "../integrations/backup/index.js";
import { restoreBackup } from "../services/backup.js";

const name = process.argv[2];
if (!name || name.startsWith("--")) {
  const list = await getBackupStore().list();
  console.log("Usage: npm run restore -- <backup-name> --yes\n\nAvailable backups:");
  for (const b of list.sort((a, b) => +(b.at ?? 0) - +(a.at ?? 0)).slice(0, 20)) console.log(`  ${b.name}  (${(b.size / 1024).toFixed(1)} KB)`);
  process.exit(1);
}
if (!process.argv.includes("--yes")) {
  console.error("This REPLACES everything in the database. Re-run with --yes to continue.");
  process.exit(1);
}
await connectDb();
const r = await restoreBackup(name);
console.log(`Restored ${r.documents} documents in ${r.collections} collections from ${name}.`);
await disconnectDb();
