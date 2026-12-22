# DAS SITARE: website and full system

> **Owner decisions that override this file (22 Dec 2026):**
> 1. **No Telegram.** Owner alerts are email plus the notices inside admin.
> 2. **Keep it simple.** No Docker, no VPS. Two repos: this API on Render, the Next.js site on Vercel, MongoDB Atlas. The worker runs inside the API process.
> 3. The system must be simple but work perfectly. When this file asks for something elaborate, build the simplest version that does the job.

You are the lead designer and lead engineer for **Das Sitare** (written **دس Sitare**: "ten stars"), a new women's brand in Pakistan. It launches with **luxury custom press-on nails** and will later add other products for women, starting with jewellery. Build the complete store, admin and automation described here, ready for real customers.

This file replaces every earlier spec, including anything named Taraposh. Save it in the repo as `SPEC.md` and re-read the relevant section before each phase.

**Deadline:** working on staging by 28 December 2026, tested by 31 December, public launch 7 or 8 January 2027.

**The goal in one line:** a customer orders ready-made or custom nails, everything happens by itself, and the owner only makes or packs the set and hands it over.

---

## 0. How to work

1. Build in the phases in section 13, in order. A phase is finished only when its checks pass.
2. After each phase run typecheck, lint, tests and a production build. Fix every failure, commit, then tell me briefly what works, what is mocked and what you need from me.
3. No dead buttons, empty pages, `TODO`s or features that only look finished. If a key is missing, build against the mock and list the key in `SETUP.md`.
4. Read a provider's current official documentation before writing code against it. Never guess fields or endpoints.
5. Never show customers invented facts: no fake reviews, sales counts, stock warnings, countdowns, "No. 1 in Pakistan", "tarnish-proof" or "hypoallergenic". Demo products must be marked as demo and removable with one command.
6. Decide small details yourself. Ask before anything that costs money, messages real customers or deletes data.

## 1. The business

- **Launch product:** hand-designed press-on nail sets. 10 ready-made designs at launch, more added every month, plus **custom orders** made to the customer's idea.
- **Later:** jewellery, then other products for women. Categories, attributes, menus and the home page must take a new product type with no code change. Nothing in the code, URLs or data model may assume every product is nails.
- Pakistan only. Prices in whole rupees, shown as `Rs 2,450`. Timezone Asia/Karachi, dates stored in UTC.
- Most visitors come from Instagram, TikTok and Facebook ads, on mid-range Android phones. Ready-made sets can be COD; custom sets need advance payment.
- One person runs everything, mostly from a phone.
- Refused COD parcels are the biggest money risk. Every COD order is confirmed by the customer before it is packed.
- **Designs must be original.** Collections may be named after moods and ideas ("Midnight Vigilante", "Ruby Storm"), never after real characters, films, comics, games or brands. No character names, logos or official artwork anywhere on the site, in product data, feeds, alt text or emails. Custom requests that ask for a protected logo or character are reviewed by the owner before being accepted. Add this rule to the custom-order terms.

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

The site must stop people mid-scroll and feel like a fashion house, while staying fast and easy to buy from. It must not resemble a purchased theme. Avoid the usual looks: black with gold, cream with a thin serif, pastel pink "nail salon" templates, glitter everywhere and crowded stores full of red sale badges.

### The idea
Das Sitare means "ten stars": ten nails, ten stars. Each nail is a tiny night sky, and a woman wearing a set carries ten stars on her hands. When the brand grows into jewellery and more, the line becomes "the stars you wear". Use this one idea everywhere, quietly, so the brand feels like one thought. The number ten is a quiet signature: ten points of light, ten steps, ten designs per drop.

### The home banner: the first thing anyone sees
It must be impossible to look away from, and it must work at 360px on a mid-range phone.

**What happens, in order (about 2.5 seconds, once):**
1. The screen opens on deep night (Raat). A few points of light appear.
2. A woman rises into the frame from below, in profile, softly lit from one side. She wears Das Sitare nails and a few pieces of jewellery.
3. Her hands come up towards her face, and the nails light up **one by one, ten in all**, like stars switching on. A tiny counter in Urdu numerals (۱ to ۱۰) ticks with them, then fades.
4. As the tenth nail lights, the wordmark **دس Sitare** forms beside her: the ten lights fly from her nails and become the stars in the logo. Then the line "Ten stars. Yours to wear." and two buttons: **Shop the sets** and **Design your own**.

**Then it stays alive, quietly:**
- On desktop, the picture shifts a few pixels with the pointer (three depth layers: sky, woman, hand). On phones, a very slow drift instead. Never with motion sensors.
- Small dots of light sit on each nail. Tapping one shows that set's name and price, with "Add to bag". Admin chooses which set appears and places the dots.
- Every few seconds, or when a visitor taps the arrows, her nails change to the next featured set with a soft light sweep across them. At most four sets.

**How to build it so it is fast:**
- Layers are separate cut-out images (sky, woman, hand, and one hand image per featured set) in AVIF/WebP with a JPEG fallback, sized for 360, 768 and 1440 widths. Animate only `transform` and `opacity`, with CSS or a small library such as Motion. No video, no WebGL.
- The first frame (night sky with the woman already in place) must be the LCP image and paint within 2.5s on 4G. The animation plays on top; nothing waits for it.
- With `prefers-reduced-motion`, or if the images are slow, show the finished final frame immediately.
- Until I supply photography, build it with clearly labelled placeholder silhouettes so the motion can be judged. **Never** use stock photos of real people, celebrities or other brands' images. `SETUP.md` must explain exactly which photos to shoot (or generate) for each layer: framing, light direction, background, size and file names.

### Where the idea appears elsewhere
| Place | How |
|---|---|
| **Product page** | A large close-up of the hand; tapping a nail zooms into its detail. "Complete the look" links matching sets and, later, jewellery. |
| **Design your own** | Each step lights one more nail on a drawn hand |
| **Order tracking** | The order's stages are stars on a line that light up as the parcel moves |
| **Emails and packing slip** | The same fine star line and the دس Sitare wordmark |
| **Empty, loading and 404 pages** | An unlit hand with one clear next step |

The banner is the only loud moment. Elsewhere the idea is a whisper. Never scatter random sparkles or glitter as decoration.

### Colour
| Name | Hex | Use |
|---|---|---|
| Raat (night) | `#14213A` | banner, text, footer, night sections |
| Chaandi (silver) | `#EEF1F6` | page background |
| White | `#FFFFFF` | product surfaces |
| Rani (pink) | `#B4235A` | primary buttons and active states only |
| Sona (gold) | `#C8963E` | points of light and tiny marks, never body text |

Put these in one token file used by the store, admin, emails and packing slip. Product photos supply all other colour.

### Type
- Marcellus for display, large and confident, never bold
- Figtree for body, buttons and admin, with tabular figures for prices
- Noto Nastaliq Urdu for دس in the wordmark, Urdu numerals and Urdu phrases, right-to-left with generous line height
- Self-host all fonts and preload only what the first screen needs

### Logo: the most important single asset
The brand name is always written **دس Sitare**: "Das" in Urdu, "Sitare" in English letters. The logo must make that mix look intentional, striking and premium, never like two fonts placed side by side.

- **دس** in hand-refined Nastaliq, larger and slightly heavier, as the emotional heart of the mark. Redraw it as clean vector paths; do not just type it in a font.
- **Sitare** in a refined high-contrast display style (start from Marcellus or an open-licensed alternative, then customise letters such as the S and the dot of the i).
- **The tie:** one element joins the two scripts. Explore at least these three and show them to me side by side before choosing:
  1. The dot (nuqta) under the ب-like stroke of دس and the tittle of the i in Sitare become the same small four-point star.
  2. The tail of دس sweeps under and becomes the baseline of Sitare.
  3. Ten tiny stars arc over the word, the tenth sitting on the i.
- Baselines and sizes balanced optically so Urdu and Latin feel like one word, at 16px and at billboard size.
- Deliver: horizontal lockup, stacked lockup, the دس monogram alone (favicon, app icon, Instagram picture, packaging sticker), light, dark, gold-foil and single-colour versions, and a share image, all as SVG plus PNG.
- Include an animated version of the logo (the ten lights forming the stars) for the banner and the loading state.
- Alt text and page titles use "Das Sitare". The domain is dassitare.com.

### Layout and motion
- Design at 360px first, then 768 and 1440. At desktop size compose the page properly; do not stretch the phone layout.
- Photography leads. Product images are 4:5, close-up hands on a consistent background. Listing pages may break the grid with one large editorial image.
- Motion outside the banner: soft image transitions, the bag drawer, and a point of light travelling to the bag on "Add to bag". Everything respects `prefers-reduced-motion`.
- Tap targets at least 44px, AA contrast, visible focus, full keyboard use.
- Every component needs designed hover, pressed, focus, loading, empty, error, sold-out and long-text states.

### Voice
Short, confident, a little playful, with an occasional Urdu word. Buttons say what happens: "Add to bag", "Design your own", "Confirm my order". Errors say how to fix the problem.

### Design review: required
After building the banner and home, listing, product, Design your own, bag, checkout, tracking and admin order pages, screenshot each at 360, 768 and 1440px, and record the banner animation. Critique them honestly, as a strict creative director would, and fix the weakest three things on each. Repeat once. Show me the final screenshots and recording.

---

## 4. Store

**Home:** the banner, featured sets, shop by vibe (bold, soft, bridal, everyday, party), new drops, how sizing works in three steps, Design your own, brand story, delivery and exchange promises, real reviews and customer photos when they exist. I choose and reorder these sections in admin.

**Listing:** filters for collection, shape (almond, coffin, stiletto, square, oval), length (short, medium, long), finish (glossy, matte, chrome, 3D art), colour, price and availability; sorting; filters kept in the URL; crawlable pages.

**Search:** instant suggestions with image and price, tolerant of spelling mistakes ("nail", "nails", "press on", "pressons").

**Product (nail set):**
- several close-up images and a short video, swipe on mobile, zoom
- options: shape, length and **size**. Size is either a standard size (XS, S, M, L) or "Send my measurements": ten numbers, one per nail, with a picture guide. Each sellable combination has its own SKU, stock and price.
- what's in the box (nails per set, glue, adhesive tabs, file, cuticle stick, prep pad), how long they last, how to apply and remove, and that they can be reused with care
- made-to-order sets show their making time ("Ready to ship in 3 days")
- low-stock note only when true; sold out: "Tell me when it's back"
- sticky "Add to bag" on mobile, "Buy now", and "Ask on WhatsApp" with the product link filled in

**Sizing helper:** a page and pop-up explaining how to measure each nail with tape or a ruler, plus a printable sizing card. Customers can save their measurements on this device for next time. Admin can buy a **sizing kit** as a cheap product that comes with a coupon for the full set.

**Design your own (custom order):** a guided form, not a blank box.
1. Pick shape, length and finish.
2. Describe the idea, pick up to three colours, choose a vibe, and upload up to five reference images.
3. Size: standard size or ten measurements.
4. Needed-by date, with the earliest possible date shown.
5. Contact details and the custom-order terms (original designs only; no refunds once making starts).
It creates a **custom request**, not an order. I review it in admin, set the price and making time and optionally send a sketch, and the customer gets a quote by email and WhatsApp with **Accept and pay**. Accepting creates an order that requires advance payment (full, or a deposit I set). Quotes expire after a time I set.

**Bag:** drawer and page, free-delivery progress, coupon. Always re-check price and stock on the server.

**Checkout:** one page, no account, under a minute.
- Name, mobile, city (searchable list I control in admin), address, nearest landmark, email, optional note
- Email is optional but encouraged: "Get your receipt and tracking by email"
- Accept `03XXXXXXXXX`, `+923XXXXXXXXX`, `923XXXXXXXXX`; store as E.164
- Ready-made sets: COD, or advance payment by bank transfer, Easypaisa or JazzCash with a discount I set. Custom sets: advance only. For advance payment, show account details from settings, take a transaction ID and screenshot, and wait for my approval.
- Show the full total, including delivery, before "Place order"

**After ordering:** thank-you page, then `/track` using order number plus phone. Signed links in messages let the customer confirm, correct the address, cancel before making or packing, and request an exchange after delivery. Custom orders show their making stage.

**Other pages:** about, contact, FAQ, how to apply, sizing guide, care, custom-order terms, delivery, exchange and returns (made-to-measure and custom sets are not returnable unless faulty; say so clearly at checkout), privacy, terms. Draft them, make them editable in admin, and list what I must review.

---

## 5. Admin (`/admin`)

Same brand, calmer: light, fast, clear, and comfortable on a phone. Installable as an app.

**Home:** opens with "What needs you now": custom requests to quote, custom sets to make (with due dates), orders to pack, payments to check, orders to call, returns to inspect, low stock. Then sales, orders, average order, confirmation, delivery and return rates by date.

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
- a product is either **in stock** or **made to order** (with making time); made-to-order products have no stock limit but can have a daily capacity
- **upload many images at once**, from phone or computer: drag to reorder, choose the main image, crop to 4:5, alt text, assign to variants, replace, delete, with progress and retry
- variants generator, unit cost, vendor, vendor SKU, compare-at price only if it was genuinely charged before
- bulk edit of price, stock, category and status; CSV import with preview and clear errors
- live preview before publishing

**Custom requests**
- a queue: new, quoted, accepted, paid, making, ready, dispatched, declined, expired
- view the customer's description, colours, sizes and reference images (private; never public)
- set price, deposit, making time and expiry; attach a sketch or mock-up image; send the quote with one tap
- decline with a reason, including requests for protected characters or logos
- a making board with due dates, sorted by what is most urgent, with a "Ready to pack" button
- a customer's saved measurements are visible on every order

**Stock**
- quick update screen: search, type the new quantity, save, designed for a phone
- on hand, reserved and available; low-stock level per variant
- every change recorded with reason, person and time
- receive stock from a supplier, with cost (nail tips, glue, packaging), and see materials running low

**Categories and options:** add, rename, reorder, nest, hide and add images to categories; manage shapes, lengths, finishes, vibes, colours, sizes and any new attribute, so jewellery attributes (plating, stone) can be added later without code; build collections by hand or by rule. A category with products cannot be deleted until they are moved. Changed web addresses redirect automatically.

**Banner:** upload each layer (sky, woman, hand, and one hand image per featured set), tap to place the dots of light on each nail, link each set to its product, set the order and timing, and preview at phone and desktop size before publishing.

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
- An idempotency key stops double orders. Order numbers look like `DS-7K4M2Q` and cannot be guessed in sequence.

**Custom orders** follow the same state service, with extra stages `awaiting_quote → quoted → accepted → paid → making → ready → packed`. Making cannot start until payment is approved.

**Stock:** for in-stock items, reserved when ordered, deducted when dispatched, released when cancelled. Returned items go back on sale only after I inspect them; used nail sets never do. Available stock can never go below zero.

---

## 7. Automation

| When | Customer gets | I get |
|---|---|---|
| Order placed (COD) | Order received, with a **Confirm my order** button | **Instant new-order alert** |
| No reply, 3 hours | Reminder, only 9am to 9pm | Nothing |
| No reply, 20 hours | Second reminder | Added to "Call these" |
| No reply, 48 hours | Order cancelled, with a link to reorder; stock released | Included in daily summary |
| Customer confirms | Confirmed, with what happens next | **"Pack this" alert** with items and address |
| Custom request sent | Request received, with what happens next | **Alert** with images and a link to quote |
| I send a quote | Quote with **Accept and pay** | Nothing |
| Quote not accepted, 24 hours | Reminder | Nothing |
| Quote expires | Quote expired, with a link to ask again | Included in daily summary |
| Custom set paid | Making has started, with ready date | **"Make this" alert** with due date |
| Custom set due in 1 day, not ready | Nothing | Reminder |
| Custom set marked ready | Your set is ready and on its way soon | "Pack this" alert |
| Advance payment sent | Payment being checked | Alert with approve link |
| Payment approved or rejected | Payment received, or what to fix | "Pack this" if approved |
| I tap Dispatched | Tracking number and COD amount to keep ready | Nothing |
| Out for delivery | Reminder with amount | Nothing |
| Delivered | Thank you, how to apply and care tips; review request after 5 days | Included in daily summary |
| Cancelled or returned | Clear next steps | Alert; inspection task for returns |
| Exchange requested | Request received | Alert |
| Back in stock | Notice to those who asked | Nothing |
| Low stock | Nothing | Alert with vendor |
| Every day, 9am | Nothing | Summary: orders, to pack, to call, dispatched, returned, sales, problems |
| Anything fails | Nothing | Alert explaining what to do |

**Customer channels:** email whenever an address is given, plus WhatsApp once connected. Until WhatsApp is connected, or if a message fails, the order gets a one-tap button in admin that opens WhatsApp with the right message already written. The system must never silently lose a message.

**My channels:** email and Telegram, both instant, with order number, name, city, items, total, payment method and a link that opens the order. I can add recipients and switch each alert on or off.

**WhatsApp:** build the Cloud API integration now behind the adapter; it goes live when I add keys. Use approved templates outside the 24-hour window, verify webhook signatures on the raw body, and ignore repeated webhooks. Write every template in English and Roman Urdu in `WHATSAPP_TEMPLATES.md`, ready to submit.

**Job rules:** repeat-safe, retried with growing delays, locked against double running, moved to a failed list at the end. Each job re-reads the order first, so a cancelled order never gets a reminder.

**Marketing** messages need separate opt-in and an unsubscribe link. Order messages do not count as marketing.

## 8. Email

Build with React Email in the brand style. Each has a plain-text version, works in Gmail on Android, Apple Mail and Outlook, and in dark mode.

**Customer:** custom request received, quote, quote reminder, quote expired, making started, set ready, order received with confirm button, reminder, final reminder, confirmed, payment being checked, payment received, payment problem, dispatched, out for delivery, delivered with care tips, review request, cancelled, return or exchange update, refund, back in stock.

**Owner:** new custom request, quote accepted, make this, custom set due soon, new order, pack this, check payment, cancelled, return to inspect, exchange request, low stock, daily summary, system problem, new admin login.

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
21. Custom request with 5 reference images → quote → accept → pay → making → ready → dispatched, with every message sent once
22. An expired quote cannot be accepted; a custom order cannot start making before payment is approved
23. Made-to-order products never show "sold out" from stock, but respect daily capacity
24. Saved measurements reach the order and the packing slip correctly
25. The banner shows its final frame immediately with reduced motion and still meets the speed targets
15. Renaming a category redirects the old address; a category with products cannot be deleted
16. Every admin route refuses a visitor without login
17. One customer cannot open another's order
18. A worker crash mid-job loses nothing and sends nothing twice
19. Full journey: ad link → product → checkout → confirm → pack → dispatch → delivered → review request
20. Full journey: refused parcel → returned → inspected → back in stock

## 13. Phases

1. **Base:** repo, environment checks, database, admin login with two-factor, job queue and worker, mocks, design tokens, logo
2. **Catalogue and admin:** products, multi-image upload, categories, options, stock
3. **Store design:** the banner first, then home, listing, product, sizing, search; first design review
4. **Orders:** bag, checkout, order service, Design your own, custom requests and quotes, tracking, admin orders, making board and pack flow
5. **Automation:** every email, Telegram alerts, reminders, daily summary, WhatsApp adapter
6. **Growth:** pixel, Conversions API, feed, search optimisation, coupons, reviews, reports
7. **Hardening:** all tests, second design review, security, speed, backups, staging deployment

If time runs short, cut from phase 6 (reviews, reports, collections by rule, the banner's set-switching). Never cut the banner's first animation, custom orders, order safety, email, alerts, security or tests.

## 14. Files to deliver

- `README.md`: run it locally in a few commands
- `SETUP.md`: every account, key, DNS record and bot, step by step
- `TESTING.md`: a checklist I can follow by hand on my phone
- `WHATSAPP_TEMPLATES.md`: ready to submit
- `RUNBOOK.md`: my daily routine, and what to do when something breaks
- `.env.example`: every variable, explained in one line

## Start now

Read this whole file. Reply with (1) contradictions or risks you see, (2) the folder structure and data models, (3) a description of the home banner frame by frame and how you will keep it fast, and (4) only the questions that truly block phase 1. Then build phase 1.
