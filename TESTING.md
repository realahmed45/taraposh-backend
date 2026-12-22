# Testing

## Automated tests

```bash
npm test          # all tests
npm run check     # typecheck + lint + tests + build
```

Tests run against a real MongoDB replica set started in memory (downloaded once into `node_modules/.cache`). All integrations use their mocks; nothing leaves the machine.

### The 20 required tests and where they are

| # | Test | File |
|---|---|---|
| 1 | Two people buy the last piece at once: one succeeds | `tests/orders.test.ts` |
| 2 | Double tap on Place order makes one order (service and HTTP) | `tests/orders.test.ts` |
| 3 | A changed price sent from the browser is ignored | `tests/orders.test.ts` |
| 4 | Expired and used-up coupons are refused, including at the same moment | `tests/orders.test.ts` |
| 5 | A new order sends the customer email and the owner alert email once each | `tests/orders.test.ts` |
| 6 | No email address: the order still works start to finish | `tests/orders.test.ts` |
| 7 | A failed email retries, then shows in System health and leaves a notice in admin | `tests/orders.test.ts` |
| 8 | A confirmed or cancelled order gets no more reminders | `tests/orders.test.ts` |
| 9 | No reply for 48 hours cancels the order and releases stock | `tests/orders.test.ts` |
| 10 | Confirm and cancel pressed together gives one clear result | `tests/orders.test.ts` |
| 11 | Editing an order keeps total, stock and COD amount correct | `tests/orders.test.ts` |
| 12 | Dispatch needs a tracking number and can't be repeated | `tests/orders.test.ts` |
| 13 | A returned piece is not sellable until inspected | `tests/orders.test.ts` |
| 14 | Uploading 10 images, reordering and deleting one | `tests/admin.test.ts` (through the upload API; the on-screen flow is in the frontend's manual checklist) |
| 15 | Renaming a category redirects the old address; a category with products can't be deleted | `tests/admin.test.ts` |
| 16 | Every admin route refuses a visitor without login | `tests/admin.test.ts` (walks every registered admin route) |
| 17 | One customer cannot open another's order | `tests/journeys.test.ts` |
| 18 | A worker crash mid-job loses nothing and sends nothing twice | `tests/journeys.test.ts` |
| 19 | Full journey: ad link → product → checkout → confirm → pack → dispatch → delivered → review request | `tests/journeys.test.ts` (through the HTTP API) |
| 20 | Full journey: refused parcel → returned → inspected → back in stock | `tests/journeys.test.ts` |
| 21 | Custom request with 5 reference images → quote (with sketch and deposit) → accept → pay → approve → making → ready → dispatched, with every customer and owner message sent exactly once; the quote reminder and expiry; the due-soon reminder | `tests/custom.test.ts` (through the HTTP API) |
| 22 | An expired or declined quote cannot be accepted; making cannot start before the payment is approved; a custom order cannot be packed or dispatched before it is ready; reference images are not reachable without an admin session; a request without the terms tick (or with a file that isn't an image) is refused; request links and order links can't be swapped | `tests/custom.test.ts` |
| 23 | Made-to-order products never show sold out from stock, but respect daily capacity (two simultaneous orders for the last slot: one succeeds) | `tests/made-to-order.test.ts` |
| 24 | Saved measurements reach the order, the packing-slip data and the owner's email; missing or invalid measurements are refused | `tests/made-to-order.test.ts` |

`tests/misc.test.ts` adds: spelling-tolerant search (jhumka / jhumki / earings), listing filters, backup → wipe → restore, the daily summary, the "send test emails" button (every email has a plain-text version), WhatsApp webhook signatures and duplicates, Conversions API hashing, the product feed, private payment screenshots, CSV import preview, and stock history.

### What the automated tests do not cover

- Real providers. Resend, WhatsApp, Cloudinary, S3 and Meta are written from their current documentation but are only exercised through mocks. Test each once after adding its keys (below).
- A real phone browser.

## Testing by hand, locally

1. `npm run dev:db`, `npm run dev`, `npm run seed:demo`, and start the frontend.
2. Place an order on the store. Open `/dev/outbox` on the frontend: you should see the customer email and the owner alert email. The bell in admin shows the new-order notice.
3. From the outbox, press **Simulate: customer confirms** (or open the link in the email). The "Pack this" alert appears.
4. In admin: tick the items, enter courier and tracking, **Dispatched**; then **Delivered**.
   Custom orders: send a request from `/design-your-own`, open **Custom requests** in admin, **Send quote**, open the quote link from the outbox, **Accept and pay**, share a payment, approve it on the order, then **Start making** and **Ready to pack** on the making board, and dispatch the order as usual.
5. `POST /api/dev/run-jobs?all=1` runs every scheduled job now (reminders, review request) without waiting days.
6. `POST /api/dev/fail-next` with `{"channel":"email"}` makes the next email fail, to see retries and the System page.

## After adding each key

| Key | Check |
|---|---|
| Resend | Admin → System → Send test emails. Open several in Gmail on a phone. Check dark mode. |
| Cloudinary | Upload a product photo; it should load from `res.cloudinary.com`. |
| WhatsApp | Place an order with your own number; the template should arrive. Reply YES. |
| Backups | Admin → System → Back up now; the file appears in the bucket. Then do the restore drill in RUNBOOK.md. |
| Meta | Set `META_TEST_EVENT_CODE`, place an order, and see Purchase once (browser and server merged) in Test events. |
