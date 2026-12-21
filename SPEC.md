# TARAPOSH: website and full system

You are the lead designer and lead engineer for **Taraposh** (تاراپوش, "dressed in stars"), a new artificial jewellery brand in Pakistan. Build the complete store, admin and automation described here, ready for real customers.

This file replaces any earlier Taraposh spec. Save it in the repo as `SPEC.md` and re-read the relevant section before each phase.

**Deadline:** working on staging by 27 December 2026, tested by 30 December, public launch 7 or 8 January 2027.

**The goal in one line:** a customer orders, everything happens by itself, and the owner only packs the parcel and hands it over.

---

## 0. How to work

1. Build in the phases in section 13, in order. A phase is finished only when its checks pass.
2. After each phase run typecheck, lint, tests and a production build. Fix every failure, commit, then tell me briefly what works, what is mocked and what you need from me.
3. No dead buttons, empty pages, `TODO`s or features that only look finished. If a key is missing, build against the mock and list the key in `SETUP.md`.
4. Read a provider's current official documentation before writing code against it. Never guess fields or endpoints.
5. Never show customers invented facts: no fake reviews, sales counts, stock warnings, countdowns, "No. 1 in Pakistan", "tarnish-proof" or "hypoallergenic". Demo products must be marked as demo and removable with one command.
6. Decide small details yourself. Ask before anything that costs money, messages real customers or deletes data.

## 1. The business

- Women's artificial jewellery now, men's accessories later. Adding "Men" must need no code.
- Pakistan only. Prices in whole rupees, shown as `Rs 1,450`. Timezone Asia/Karachi, dates stored in UTC.
- Most visitors come from Instagram and Facebook ads, on mid-range Android phones, and pay Cash on Delivery (COD).
- One person runs everything, mostly from a phone.
- Refused COD parcels are the biggest money risk. Every COD order is confirmed by the customer before it is packed.

## 2. Stack

- Next.js (current stable, App Router), TypeScript strict, Tailwind CSS, accessible headless components
- MongoDB Atlas with Mongoose, using transactions for orders and stock
- Zod validation on every form, route, webhook and environment variable
- Cloudinary for images, Resend + React Email for email
- WhatsApp Business Cloud API for customer messages, Telegram Bot API for instant owner alerts
- A separate always-on worker process in the same repo, with a MongoDB-backed job queue for messages, reminders and schedules
- Vitest and Playwright
- Docker Compose (web, worker, reverse proxy with automatic HTTPS) for a small VPS

Thin routes; business logic in `/services`; each outside provider in `/integrations/<name>` with a `live` and a `mock` version chosen by environment variable. The whole system must run locally with no keys. A development-only page shows every mocked email and message, and lets me simulate customer replies. It must not exist in production.

---

## 3. Design: the most important section after correctness

The site must be memorable and feel expensive, while staying fast and easy to buy from. It must not resemble a purchased theme. Avoid the three usual looks: black with gold, cream with a thin serif, and crowded stores full of red sale badges.

### The idea

Jewellery as a night sky. Each piece is a star. An outfit is a constellation. Use this one idea everywhere, quietly, so the whole brand feels like one thought.

### Where the idea appears

| Place                            | How                                                                                                                                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Home hero**                    | One full-height model photograph. Small points of light sit on each piece she wears, joined by a fine line that draws itself once. Tapping a point opens that piece with its price; "Add the whole look" adds them all. |
| **Product page**                 | "Complete the look" as a small constellation linking matching pieces                                                                                                                                                    |
| **Order tracking**               | The order's stages are stars on a line. Each lights up as the parcel moves.                                                                                                                                             |
| **Emails**                       | The same star line shows progress in the header                                                                                                                                                                         |
| **Bag**                          | Pieces that belong to one look are joined by the line                                                                                                                                                                   |
| **Empty, loading and 404 pages** | An unfinished constellation with one clear next step                                                                                                                                                                    |
| **Packing slip**                 | One fine constellation and the Urdu wordmark                                                                                                                                                                            |

The hero is the only loud moment. Everywhere else the idea is a whisper. Never scatter random stars, sparkles or glitter as decoration.

### Colour

| Name             | Hex       | Use                                             |
| ---------------- | --------- | ----------------------------------------------- |
| Raat (night)     | `#14213A` | text, footer, night sections                    |
| Chaandi (silver) | `#EEF1F6` | page background                                 |
| White            | `#FFFFFF` | product surfaces                                |
| Rani (pink)      | `#B4235A` | primary buttons and active states only          |
| Sona (gold)      | `#C8963E` | points of light and tiny marks, never body text |

Put these in one token file used by the store, admin, emails and packing slip. No other colours except clear success, warning and error tones that match.

### Type

- Marcellus for display, large and confident, never bold
- Figtree for body, buttons and admin, with tabular figures for prices and tables
- Noto Nastaliq Urdu for the wordmark تاراپوش and Urdu phrases, right-to-left with generous line height
- Self-host all fonts and preload only what the first screen needs

### Logo

Draw an original SVG wordmark "Taraposh" with a small star mark that works alone at 16px. Supply light, dark and Urdu versions, a favicon, app icons, an Instagram profile picture and a share image.

### Layout and motion

- Design at 360px first, then 768 and 1440. At desktop size compose the page properly; do not stretch the phone layout.
- Photography leads. Product images are 4:5. Listing pages may break the grid with one large editorial image, but filters and prices stay predictable.
- Motion: the line drawing itself, soft image transitions, the bag drawer, and a point of light travelling from the product to the bag on "Add to bag". Nothing else moves by itself. Everything respects `prefers-reduced-motion`.
- Tap targets at least 44px, AA contrast, visible focus, full keyboard use.
- Every component needs designed hover, pressed, focus, loading, empty, error, sold-out and long-text states.
- Until I supply photos, use neutral labelled placeholders. Never use other brands' products or photos of real people.

### Voice

Short, warm, plain English with an occasional Urdu word. Buttons say what happens: "Add to bag", "Place order", "Confirm my order". Errors say how to fix the problem.

### Design review: required

After building the home, listing, product, bag, checkout, tracking and admin order pages, screenshot each at 360, 768 and 1440px. Critique them honestly against this section, as a strict creative director would, and fix the weakest three things on each. Repeat once. Show me the final screenshots.

---

## 4. Store

**Home:** constellation hero, shop by category, new arrivals, shop by occasion (everyday, Eid, mehndi, barat, office), a price-led collection, brand story, delivery and exchange promises, real reviews when they exist. I choose and reorder these sections in admin.

**Listing:** filters for category, price, colour, plating, occasion and availability; sorting; filters kept in the URL; crawlable pages.

**Search:** instant suggestions with image and price, tolerant of spelling mistakes ("jhumka", "jhumki", "earings").

**Product:**

- several images and video, swipe on mobile, zoom
- variants (colour, ring or bangle size), each with its own SKU, price, stock and images
- material, plating, stones, weight, size, box contents, care
- a clear line saying the piece is artificial jewellery
- size guide with measuring steps
- delivery fee and estimate by city, exchange policy, COD note
- low-stock note only when true
- sold out: "Tell me when it's back" by email or WhatsApp
- sticky "Add to bag" on mobile, "Buy now", and "Ask on WhatsApp" with the product link filled in

**Bag:** drawer and page, free-delivery progress, coupon. Always re-check price and stock on the server.

**Checkout:** one page, no account, under a minute.

- Name, mobile, city (searchable list I control in admin), address, nearest landmark, email, optional note
- Email is optional but encouraged: "Get your receipt and tracking by email"
- Accept `03XXXXXXXXX`, `+923XXXXXXXXX`, `923XXXXXXXXX`; store as E.164
- COD, or advance payment by bank transfer, Easypaisa or JazzCash with a discount I set. For advance payment, show account details from settings, take a transaction ID and screenshot, and wait for my approval.
- Show the full total, including delivery, before "Place order"

**After ordering:** thank-you page, then `/track` using order number plus phone. Signed links in messages let the customer confirm, correct the address, cancel before packing, and request an exchange after delivery.

**Other pages:** about, contact, FAQ, care, size guide, delivery, exchange and returns, privacy, terms. Draft them, make them editable in admin, and list what I must review.

---

## 5. Admin (`/admin`)

Same brand, calmer: light, fast, clear, and comfortable on a phone. Installable as an app.

**Home:** opens with "What needs you now": orders to pack, payments to check, orders to call, returns to inspect, low stock. Then sales, orders, average order, confirmation, delivery and return rates by date.

**Orders**

- search by order number, phone or name; filters; full timeline; every message sent, with its status
- edit items or address before dispatch, with totals and stock corrected automatically
- print packing slip and address label
- **Pack flow:** open the order, tick items, enter courier and tracking number, tap "Dispatched". Everything after that is automatic.
- until the courier is connected, buttons for Out for delivery, Delivered and Returned
- create an order by hand for Instagram and WhatsApp sales; notes; bulk actions; CSV export
- "Call these" list with tap-to-call, tap-to-WhatsApp and one-tap outcome

**Products**

- add, edit, duplicate, draft, publish, schedule, archive
- **upload many images at once**, from phone or computer: drag to reorder, choose the main image, crop to 4:5, alt text, assign to variants, replace, delete, with progress and retry
- variants generator, unit cost, vendor, vendor SKU, compare-at price only if it was genuinely charged before
- bulk edit of price, stock, category and status; CSV import with preview and clear errors
- live preview before publishing

**Stock**

- quick update screen: search, type the new quantity, save, designed for a phone
- on hand, reserved and available; low-stock level per variant
- every change recorded with reason, person and time
- receive stock from a vendor, with cost

**Categories and options:** add, rename, reorder, nest, hide and add images to categories; manage occasions, colours, platings, sizes and any new attribute; build collections by hand or by rule. A category with products cannot be deleted until they are moved. Changed web addresses redirect automatically.

**Looks:** upload a photo, tap to place each point of light, link it to a product, choose the look for the home page.

**Content:** home sections, announcement bar, all policy pages, FAQ, menu.

**Marketing:** coupons (percentage, fixed, free delivery, minimum spend, limits per phone and in total, dates), review approval. I may remove spam or abuse, but genuine negative reviews stay.

**Customers:** history, delivery success, notes, block list, export and delete on request.

**Reports:** sales, best sellers, returns, cities, coupons, campaigns, and profit after product cost, delivery, returns and ad spend. Count revenue when delivered.

**Settings:** delivery fees by city, free-delivery level, payment accounts, message text and timing, alert recipients, business details, pixel, maintenance mode.

**System health:** failed jobs with a retry button, email and message status, last backup.

---

## 6. Orders and stock: must be exact

Separate fields:

- `orderStatus`: `pending_confirmation → confirmed → packed → dispatched → out_for_delivery → delivered`, or `cancelled`, `returning`, `returned`
- `paymentStatus`: `cod_due`, `awaiting_verification`, `paid`, `cod_collected`, `refund_due`, `refunded`

Every change goes through one `transitionOrder()` service. It checks the move is allowed, runs in a transaction, writes a permanent event and queues messages. No other code changes a status.

**Placing an order**

- The browser sends products, quantities, coupon and contact details only. The server works out all money.
- One transaction checks stock, reserves it with an atomic conditional update, uses the coupon, saves the order with a snapshot of each item, and writes messages to an outbox.
- An idempotency key stops double orders. Order numbers look like `TP-7K4M2Q` and cannot be guessed in sequence.

**Stock:** reserved when ordered, deducted when dispatched, released when cancelled. Returned pieces go back on sale only after I inspect them. Available stock can never go below zero.

---

## 7. Automation

| When                         | Customer gets                                           | I get                                                                    |
| ---------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| Order placed (COD)           | Order received, with a **Confirm my order** button      | **Instant new-order alert**                                              |
| No reply, 3 hours            | Reminder, only 9am to 9pm                               | Nothing                                                                  |
| No reply, 20 hours           | Second reminder                                         | Added to "Call these"                                                    |
| No reply, 48 hours           | Order cancelled, with a link to reorder; stock released | Included in daily summary                                                |
| Customer confirms            | Confirmed, with what happens next                       | **"Pack this" alert** with items and address                             |
| Advance payment sent         | Payment being checked                                   | Alert with approve link                                                  |
| Payment approved or rejected | Payment received, or what to fix                        | "Pack this" if approved                                                  |
| I tap Dispatched             | Tracking number and COD amount to keep ready            | Nothing                                                                  |
| Out for delivery             | Reminder with amount                                    | Nothing                                                                  |
| Delivered                    | Thank you and care tips; review request after 5 days    | Included in daily summary                                                |
| Cancelled or returned        | Clear next steps                                        | Alert; inspection task for returns                                       |
| Exchange requested           | Request received                                        | Alert                                                                    |
| Back in stock                | Notice to those who asked                               | Nothing                                                                  |
| Low stock                    | Nothing                                                 | Alert with vendor                                                        |
| Every day, 9am               | Nothing                                                 | Summary: orders, to pack, to call, dispatched, returned, sales, problems |
| Anything fails               | Nothing                                                 | Alert explaining what to do                                              |

**Customer channels:** email whenever an address is given, plus WhatsApp once connected. Until WhatsApp is connected, or if a message fails, the order gets a one-tap button in admin that opens WhatsApp with the right message already written. The system must never silently lose a message.

**My channels:** email and Telegram, both instant, with order number, name, city, items, total, payment method and a link that opens the order. I can add recipients and switch each alert on or off.

**WhatsApp:** build the Cloud API integration now behind the adapter; it goes live when I add keys. Use approved templates outside the 24-hour window, verify webhook signatures on the raw body, and ignore repeated webhooks. Write every template in English and Roman Urdu in `WHATSAPP_TEMPLATES.md`, ready to submit.

**Job rules:** repeat-safe, retried with growing delays, locked against double running, moved to a failed list at the end. Each job re-reads the order first, so a cancelled order never gets a reminder.

**Marketing** messages need separate opt-in and an unsubscribe link. Order messages do not count as marketing.

## 8. Email

Build with React Email in the brand style. Each has a plain-text version, works in Gmail on Android, Apple Mail and Outlook, and in dark mode.

**Customer:** order received with confirm button, reminder, final reminder, confirmed, payment being checked, payment received, payment problem, dispatched, out for delivery, delivered with care tips, review request, cancelled, return or exchange update, refund, back in stock.

**Owner:** new order, pack this, check payment, cancelled, return to inspect, exchange request, low stock, daily summary, system problem, new admin login.

Send from `orders@` the brand domain with a reply-to I actually read. `SETUP.md` must explain SPF, DKIM and DMARC step by step. Handle bounces and complaints. Add an admin button that sends me a test of every email. Email is optional for customers, so no step may depend on it.

## 9. Courier: later

Do not integrate PostEx now. Build a `CourierAdapter` (cities, create, track, cancel, label) with a **manual** version in use, so I enter the courier and tracking number by hand. When PostEx is added, no order logic should need changing.

---

## 10. Security

- No default password and no public admin sign-up. Create the owner with a command-line script.
- Argon2id passwords, required two-factor for the owner, recovery codes, secure server-side sessions, lockout after repeated failures.
- Check session and role inside **every** admin action and route, not only in middleware.
- Rate limits on checkout, tracking, coupons, login, uploads and forms; bot protection only when behaviour is suspicious.
- Block NoSQL injection, XSS, CSRF and open redirects; strict content security policy.
- Tracking never reveals whether an order exists, and masks phone and address. Signed links expire.
- Check real file type and size on upload, re-encode images, and keep payment screenshots private.
- Secrets only in environment variables; personal data hidden in logs.
- Daily database backups stored off the server, with a restore you have actually tested.
- `/admin` is `noindex`.

## 11. Ads, search and speed

- Meta Pixel plus Conversions API: `ViewContent`, `Search`, `AddToCart`, `InitiateCheckout`, `Purchase`, sharing one `event_id` so nothing is counted twice. Add server events `OrderConfirmed` and `OrderDelivered`. Refreshing the thank-you page must not record a second purchase.
- Save UTM values and click IDs on each order, and show delivered orders by campaign in admin.
- Product feed at `/feeds/meta.xml` with live price and stock, using the same IDs as the pixel.
- Unique titles and descriptions, canonical URLs, sitemap, robots, product structured data.
- On a mid-range Android on 4G: LCP under 2.5s, CLS under 0.1, INP under 200ms. Mobile Lighthouse 90+ for performance, 95+ for accessibility and SEO on home, listing and product. Report the real measured numbers. The hero must meet these too.

---

## 12. Tests that must exist and pass

1. Two people buy the last piece at once: one succeeds
2. Double tap on "Place order" makes one order
3. A changed price sent from the browser is ignored
4. Expired and used-up coupons are refused, also when used at the same moment
5. A new order sends the customer email and both owner alerts once each
6. No email address: the order still works from start to finish
7. A failed email retries, then appears in System health and alerts me on Telegram
8. A confirmed or cancelled order gets no more reminders
9. No reply for 48 hours cancels the order and releases stock
10. Confirm and cancel pressed at the same moment gives one clear result
11. Editing an order keeps total, stock and COD amount correct
12. Dispatch needs a tracking number and cannot be repeated by accident
13. A returned piece is not sellable until inspected
14. Uploading 10 images from a phone, reordering, and deleting one works
15. Renaming a category redirects the old address; a category with products cannot be deleted
16. Every admin route refuses a visitor without login
17. One customer cannot open another's order
18. A worker crash mid-job loses nothing and sends nothing twice
19. Full journey: ad link → product → checkout → confirm → pack → dispatch → delivered → review request
20. Full journey: refused parcel → returned → inspected → back in stock

## 13. Phases

1. **Base:** repo, environment checks, database, admin login with two-factor, job queue and worker, mocks, design tokens, logo
2. **Catalogue and admin:** products, multi-image upload, categories, options, stock
3. **Store design:** home, listing, product, search, looks; first design review
4. **Orders:** bag, checkout, order service, tracking, admin orders and pack flow
5. **Automation:** every email, Telegram alerts, reminders, daily summary, WhatsApp adapter
6. **Growth:** pixel, Conversions API, feed, search optimisation, coupons, reviews, reports
7. **Hardening:** all tests, second design review, security, speed, backups, staging deployment

If time runs short, cut from phase 6 (reviews, reports, collections by rule). Never cut order safety, email, alerts, security or tests.

## 14. Files to deliver

- `README.md`: run it locally in a few commands
- `SETUP.md`: every account, key, DNS record and bot, step by step
- `TESTING.md`: a checklist I can follow by hand on my phone
- `WHATSAPP_TEMPLATES.md`: ready to submit
- `RUNBOOK.md`: my daily routine, and what to do when something breaks
- `.env.example`: every variable, explained in one line

## Start now

Read this whole file. Reply with (1) contradictions or risks you see, (2) the folder structure and data models, (3) a one-paragraph description of how the home page will look and feel, and (4) only the questions that truly block phase 1. Then build phase 1.
