import os from "node:os";
import type { ClientSession } from "mongoose";
import { Job } from "../models/index.js";
import { logger } from "../lib/logger.js";

export interface EnqueueOptions {
  runAt?: Date;
  /** Same key = same job. Enqueueing twice is a no-op (repeat-safe). */
  uniqueKey?: string;
  maxAttempts?: number;
  session?: ClientSession;
}

/**
 * Add a job. Pass `session` to save it in the same transaction as the change
 * that caused it (outbox): either both are saved or neither is.
 */
export async function enqueue(type: string, payload: Record<string, unknown>, opts: EnqueueOptions = {}): Promise<void> {
  const doc = {
    type,
    payload,
    runAt: opts.runAt ?? new Date(),
    status: "queued",
    attempts: 0,
    maxAttempts: opts.maxAttempts ?? 6,
  };
  if (opts.uniqueKey) {
    // Upsert instead of insert: a duplicate key error would abort the surrounding transaction.
    await Job.updateOne(
      { uniqueKey: opts.uniqueKey },
      { $setOnInsert: { ...doc, uniqueKey: opts.uniqueKey } },
      { upsert: true, session: opts.session },
    );
  } else {
    await Job.create([doc], { session: opts.session });
  }
}

export async function cancelJobs(filter: { type: string; "payload.orderId"?: string }, session?: ClientSession) {
  await Job.updateMany({ ...filter, status: "queued" }, { $set: { status: "cancelled", finishedAt: new Date() } }, { session });
}

/** Error that should not be retried. */
export class PermanentJobError extends Error {}

export type JobHandler = (payload: any, ctx: { jobId: string; attempt: number }) => Promise<void>;
const handlers = new Map<string, JobHandler>();

export function registerHandler(type: string, handler: JobHandler) {
  handlers.set(type, handler);
}

export function backoffMs(attempt: number): number {
  // 30s, 2m, 8m, 32m, ~2h, capped at 6h
  return Math.min(30_000 * 4 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

const LOCK_MS = 5 * 60_000;
const workerId = `${os.hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;

/** Hook used when a job gives up for good (wired to the owner "system problem" alert). */
let onFinalFailure: ((job: { id: string; type: string; error: string; payload: unknown }) => Promise<void>) | null = null;
export function setFinalFailureHook(fn: typeof onFinalFailure) {
  onFinalFailure = fn;
}

/**
 * Claim one due job. A job is locked to one worker; if that worker crashes,
 * the lock expires and another worker picks it up again (nothing is lost).
 */
export async function claimJob(now = new Date()) {
  return Job.findOneAndUpdate(
    {
      $or: [
        { status: "queued", runAt: { $lte: now } },
        { status: "running", lockedUntil: { $lt: now } },
      ],
    },
    {
      $set: { status: "running", lockedBy: workerId, lockedUntil: new Date(now.getTime() + LOCK_MS) },
      $inc: { attempts: 1 },
    },
    { sort: { runAt: 1 }, returnDocument: "after" },
  );
}

/** Run one job if one is due. Returns false when the queue is empty. */
export async function runOneJob(now = new Date()): Promise<boolean> {
  const job = await claimJob(now);
  if (!job) return false;
  const handler = handlers.get(job.type);
  const id = String(job._id);
  try {
    if (!handler) throw new PermanentJobError(`No handler registered for job type "${job.type}"`);
    await handler(job.payload, { jobId: id, attempt: job.attempts });
    await Job.updateOne(
      { _id: job._id, lockedBy: workerId },
      { $set: { status: "done", finishedAt: new Date(), lockedBy: null, lockedUntil: null, lastError: "" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof PermanentJobError;
    const giveUp = permanent || job.attempts >= job.maxAttempts;
    logger.warn({ jobId: id, type: job.type, attempt: job.attempts, err: message }, "job failed");
    await Job.updateOne(
      { _id: job._id, lockedBy: workerId },
      giveUp
        ? { $set: { status: "failed", finishedAt: new Date(), lastError: message, lockedBy: null, lockedUntil: null } }
        : {
            $set: {
              status: "queued",
              runAt: new Date(Date.now() + backoffMs(job.attempts)),
              lastError: message,
              lockedBy: null,
              lockedUntil: null,
            },
          },
    );
    if (giveUp && onFinalFailure) {
      try {
        await onFinalFailure({ id, type: job.type, error: message, payload: job.payload });
      } catch (hookErr) {
        logger.error({ err: String(hookErr) }, "final failure hook failed");
      }
    }
  }
  return true;
}

/** Drain everything that's due now (used by tests and the dev outbox). */
export async function drainQueue(now?: Date, max = 500): Promise<number> {
  let n = 0;
  // With no fixed time, "now" is re-read each step so jobs queued by other jobs run too.
  while (n < max && (await runOneJob(now ?? new Date()))) n++;
  return n;
}

export async function retryJob(id: string) {
  return Job.updateOne(
    { _id: id, status: "failed" },
    { $set: { status: "queued", runAt: new Date(), attempts: 0, lastError: "", finishedAt: null } },
  );
}

/** Long-running poll loop used by the worker process. */
export function startQueueLoop({ concurrency = 3, idleMs = 1500 } = {}) {
  let stopped = false;
  const loops: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    loops.push(
      (async () => {
        while (!stopped) {
          try {
            const did = await runOneJob();
            if (!did) await new Promise((r) => setTimeout(r, idleMs));
          } catch (err) {
            logger.error({ err: String(err) }, "queue loop error");
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
      })(),
    );
  }
  return async () => {
    stopped = true;
    await Promise.all(loops);
  };
}
