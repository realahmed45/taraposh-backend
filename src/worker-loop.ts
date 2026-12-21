import { ensureRecurringJobs, registerAllHandlers } from "./jobs/handlers.js";
import { logger } from "./lib/logger.js";
import { SystemState } from "./models/index.js";
import { startQueueLoop } from "./services/queue.js";

/** Starts the job loop and the recurring scheduler. Returns a stop function. */
export function startWorker() {
  registerAllHandlers();
  const stopLoop = startQueueLoop({ concurrency: 3 });
  const tick = async () => {
    try {
      await ensureRecurringJobs();
      await SystemState.updateOne({ key: "workerHeartbeat" }, { $set: { value: { at: new Date() } } }, { upsert: true });
    } catch (e) {
      logger.error({ err: String(e) }, "scheduler tick failed");
    }
  };
  void tick();
  const timer = setInterval(tick, 30_000);
  logger.info("worker started");
  return async () => {
    clearInterval(timer);
    await stopLoop();
  };
}
