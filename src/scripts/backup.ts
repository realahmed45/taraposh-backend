import { connectDb, disconnectDb } from "../db/connect.js";
import { createBackup } from "../services/backup.js";

await connectDb();
const r = await createBackup();
console.log(`Backup saved: ${r.name} (${(r.bytes / 1024).toFixed(1)} KB, ${r.collections} collections)`);
await disconnectDb();
