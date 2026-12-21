import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach } from "vitest";

process.env.NODE_ENV = "test";
process.env.WHATSAPP_PROVIDER ??= "mock";

beforeAll(async () => {
  const { connectDb } = await import("../src/db/connect.js");
  await connectDb(process.env.MONGODB_URI);
  const { registerAllHandlers } = await import("../src/jobs/handlers.js");
  registerAllHandlers();
  // Build indexes (unique keys matter for the concurrency tests).
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});

beforeEach(async () => {
  const cols = await mongoose.connection.db!.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
  const { invalidateSettings } = await import("../src/services/settings.js");
  invalidateSettings();
  const { mockControl } = await import("../src/integrations/mock-control.js");
  mockControl.reset();
});

afterAll(async () => {
  await mongoose.disconnect();
});
