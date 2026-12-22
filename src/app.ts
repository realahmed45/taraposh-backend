import path from "node:path";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env, isProd } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { sanitizeBody } from "./middleware/sanitize.js";
import { adminAuthRouter } from "./routes/admin/auth.js";
import { adminBannerRouter } from "./routes/admin/banner.js";
import { adminCatalogRouter } from "./routes/admin/catalog.js";
import { adminCustomRouter } from "./routes/admin/custom.js";
import { adminManageRouter } from "./routes/admin/manage.js";
import { adminOrdersRouter } from "./routes/admin/orders.js";
import { customRouter } from "./routes/custom.js";
import { publicRouter } from "./routes/public.js";
import { webhookRouter } from "./routes/webhooks.js";
import { registerAllHandlers } from "./jobs/handlers.js";
import { STORAGE_ROOT } from "./integrations/storage/mock.js";

export function createApp() {
  registerAllHandlers();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY_HOPS);

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: "cross-origin" }, // images are shown on the store's domain
    }),
  );

  const origins = env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins, credentials: true, maxAge: 600 }));

  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Webhooks need the raw body for signature checks: mounted before the JSON parser.
  app.use("/api/webhooks", webhookRouter);

  app.use(express.json({ limit: "200kb" }));
  app.use(cookieParser());
  app.use(sanitizeBody);

  /**
   * CSRF defence in depth for cookie-authenticated routes: a state-changing
   * admin request must come from our own site (Origin check) AND carry the
   * per-session CSRF token (checked in requireAdmin).
   */
  app.use("/api/admin", (req, res, next) => {
    res.set("cache-control", "no-store");
    res.set("x-robots-tag", "noindex, nofollow");
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin && !origins.includes(origin) && origin !== env.PUBLIC_SITE_URL) {
      return res.status(403).json({ error: { code: "bad_origin", message: "This request didn't come from the Das Sitare site." } });
    }
    next();
  });

  // Locally stored images (mock storage only).
  if (env.STORAGE_PROVIDER === "mock") {
    app.use(
      "/media",
      express.static(path.join(STORAGE_ROOT, "public"), {
        maxAge: "365d",
        immutable: true,
        setHeaders: (res) => res.set("x-content-type-options", "nosniff"),
      }),
    );
  }

  app.use("/api/admin/auth", adminAuthRouter);
  app.use("/api/admin/orders", adminOrdersRouter);
  app.use("/api/admin/catalog", adminCatalogRouter);
  app.use("/api/admin/banner", adminBannerRouter);
  app.use("/api/admin/custom-requests", adminCustomRouter);
  app.use("/api/admin", adminManageRouter);

  // The dev outbox is not even loaded in production.
  if (!isProd) {
    app.use("/api/dev", async (req, res, next) => {
      const { devRouter } = await import("./routes/dev.js");
      devRouter(req, res, next);
    });
  }

  app.use("/api/custom", customRouter);
  app.use("/api", publicRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
