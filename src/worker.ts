import http from "node:http";
import { env } from "./config/env.js";
import { connectDb, disconnectDb } from "./db/connect.js";
import { logger } from "./lib/logger.js";
import { startWorker } from "./worker-loop.js";

/** The always-on worker: messages, reminders, schedules, backups. */
async function main() {
  await connectDb();
  const stop = startWorker();
  // Tiny health endpoint so hosts that expect a port (Render) see the process as up.
  if (process.env.WORKER_PORT || process.env.PORT) {
    const port = Number(process.env.WORKER_PORT ?? env.PORT);
    http.createServer((_q, r) => r.end("ok")).listen(port);
  }
  const shutdown = async () => {
    await stop();
    await disconnectDb();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, "worker failed to start");
  process.exit(1);
});
