import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { connectDb, disconnectDb } from "./db/connect.js";
import { logger } from "./lib/logger.js";
import { startWorker } from "./worker-loop.js";
import { seedBase } from "./scripts/lib-seed.js";

async function main() {
  await connectDb();
  // Idempotent: adds missing cities, categories and policy page drafts; never overwrites edits.
  await seedBase();
  const app = createApp();
  const server = app.listen(env.PORT, () => logger.info(`API listening on :${env.PORT} (${env.NODE_ENV})`));
  const stopWorker = env.RUN_WORKER_IN_WEB ? startWorker() : null;

  const shutdown = async (sig: string) => {
    logger.info(`${sig}: shutting down`);
    server.close();
    if (stopWorker) await stopWorker();
    await disconnectDb();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, "failed to start");
  process.exit(1);
});
