import { Router } from "express";
import { z } from "zod";
import { h, requireAdmin } from "../../middleware/auth.js";
import { bannerContentSchema, getAdminBanner, saveBanner } from "../../services/banner.js";

/** The home banner: one saved draft, published when the owner says so. */
export const adminBannerRouter = Router();
adminBannerRouter.use(requireAdmin());

adminBannerRouter.get(
  "/",
  h(async (_req, res) => {
    res.json(await getAdminBanner());
  }),
);

adminBannerRouter.put(
  "/",
  h(async (req, res) => {
    const b = z.object({ content: bannerContentSchema, publish: z.boolean().default(false) }).parse(req.body);
    res.json(await saveBanner(b.content, b.publish));
  }),
);
