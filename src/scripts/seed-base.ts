import { connectDb, disconnectDb } from "../db/connect.js";
import { seedBase } from "./lib-seed.js";

await connectDb();
const r = await seedBase();
console.log(`Base data ready: ${r.cities} cities, ${r.categories} categories, ${r.pages} pages.`);
await disconnectDb();
