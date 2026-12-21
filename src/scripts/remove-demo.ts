/** Removes every demo product, variant, look, image and demo order in one command. */
import { connectDb, disconnectDb } from "../db/connect.js";
import { getStorage } from "../integrations/storage/index.js";
import { BackInStockRequest, Look, Order, OrderEvent, Message, Product, Review, StockMovement, Variant } from "../models/index.js";

await connectDb();
const products = await Product.find({ isDemo: true }).lean();
const ids = products.map((p) => p._id);
const variants = await Variant.find({ productId: { $in: ids } }).select("_id").lean();
const vids = variants.map((v) => v._id);
const looks = await Look.find({ isDemo: true }).lean();
const storage = getStorage();
for (const key of [...products.flatMap((p) => p.images.map((i: any) => i.key)), ...looks.map((l) => l.image.key)]) {
  await storage.remove(key).catch(() => undefined);
}
const open = await Order.countDocuments({ "items.productId": { $in: ids }, isDemo: { $ne: true }, orderStatus: { $in: ["pending_confirmation", "confirmed", "packed", "dispatched", "out_for_delivery"] } });
if (open) console.warn(`Note: ${open} open order(s) contain demo products. They keep their item snapshots; cancel them in admin if they were tests.`);
const demoOrders = await Order.find({ isDemo: true }).select("_id").lean();
await OrderEvent.deleteMany({ orderId: { $in: demoOrders.map((o) => o._id) } });
await Message.deleteMany({ orderId: { $in: demoOrders.map((o) => o._id) } });
await Order.deleteMany({ isDemo: true });
await StockMovement.deleteMany({ variantId: { $in: vids } });
await BackInStockRequest.deleteMany({ productId: { $in: ids } });
await Review.deleteMany({ productId: { $in: ids } });
await Variant.deleteMany({ productId: { $in: ids } });
await Look.deleteMany({ isDemo: true });
await Look.updateMany({}, { $pull: { points: { productId: { $in: ids } } } });
const r = await Product.deleteMany({ isDemo: true });
console.log(`Removed ${r.deletedCount} demo products, ${vids.length} variants and ${looks.length} demo look(s).`);
await disconnectDb();
