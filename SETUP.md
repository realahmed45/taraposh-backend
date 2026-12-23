# Setup

Everything you need to take Das Sitare from a laptop to live. Do the steps in order. Nothing here costs money until you choose a paid plan; each step says so.

Until a key is added, that part runs in **mock mode**: the store works, and messages are recorded instead of sent.

## What is mocked until you add keys

| Part | Without keys | Needs |
|---|---|---|
| Database | local dev database | MongoDB Atlas connection string |
| Email | recorded, not sent | Resend key + verified domain |
| WhatsApp | one-tap "Send on WhatsApp" buttons in admin | Meta WhatsApp Cloud API + approved templates |
| Images | stored on the server's disk (lost on Render redeploys) | Cloudinary keys |
| Backups | saved to the server's disk (lost on Render redeploys) | S3-compatible bucket |
| Meta Conversions API | recorded, not sent | Pixel ID + token |
| Courier | tracking number typed by hand | (built this way; a courier API can be added later) |

**Images and backups must not stay in mock mode in production**, because Render's disk is wiped on every deploy.

## 1. Database: MongoDB Atlas

1. Create a free cluster at mongodb.com/atlas (M0 is free; region closest to your Render region).
2. Database Access → add a user with a long password.
3. Network Access → allow `0.0.0.0/0` (Render's addresses change).
4. Connect → Drivers → copy the string, put `/dassitare` before the `?`. This is `MONGODB_URI`.

## 2. Backend on Render

1. Render → New → Blueprint → pick the `taraposh-backend` repo. `render.yaml` sets it up.
   - The blueprint uses the **Starter** plan (paid). The free plan sleeps after 15 minutes without visitors, and while asleep no reminders, alerts or backups run. Choose free only for a trial.
2. Fill in the environment variables it asks for:
   - `MONGODB_URI`: from step 1
   - `PUBLIC_SITE_URL`: your store address, e.g. `https://dassitare.com` (the Vercel address until the domain is ready)
   - `PUBLIC_API_URL`: the Render address, e.g. `https://taraposh-backend.onrender.com`
   - `CORS_ORIGINS`: same as `PUBLIC_SITE_URL`
   - `LINK_SIGNING_SECRET` and `DATA_ENCRYPTION_KEY` are generated for you. **Save a copy of `DATA_ENCRYPTION_KEY` somewhere safe.** Without it, two-factor sign-in stops working after a restore.
3. `TRUST_PROXY_HOPS` is `2` (Vercel, then Render). If customers ever call the API address directly, use `1`.
4. Deploy. `https://<your-render-address>/health` should show `{"ok":true}`.

To run the worker as its own service instead, set `RUN_WORKER_IN_WEB=false` and add a Render "Background Worker" with start command `npm run start:worker` and the same variables.

## 3. Frontend on Vercel

1. Vercel → Add New → Project → pick `taraposh-frontend`.
2. Environment variables:
   - `BACKEND_URL`: the Render address (no trailing slash)
   - `NEXT_PUBLIC_SITE_URL`: the store address
   - `NEXT_PUBLIC_META_PIXEL_ID`: optional, from step 8
3. Deploy. Add your domain under Settings → Domains.

## 4. Create the owner account

There is no default password. From your own computer, in the backend folder:

```bash
# .env must have the Atlas MONGODB_URI and the same DATA_ENCRYPTION_KEY as Render
npm install
npm run create-owner -- --email you@example.com --name "Your Name"
```

Sign in at `/admin`. On first sign-in you scan a QR code with an authenticator app (Google Authenticator, Authy) and get recovery codes. Keep the codes.

## 5. Email: Resend

### The simple way: every alert to your own inbox, no domain needed

1. Sign up at resend.com **with the same email address you want the alerts in**.
2. API Keys → Create API key → copy it.
3. On Render set:
   - `EMAIL_PROVIDER=resend`
   - `RESEND_API_KEY=` the key
   - `EMAIL_FROM=Das Sitare <onboarding@resend.dev>`
   - `OWNER_EMAIL=` your address (the one you signed up with)
   - `EMAIL_REPLY_TO=` your address
   - `EMAIL_CUSTOMERS=off`
4. Admin → System → Send test emails. They arrive in your inbox.

Without a verified domain Resend delivers only to the address of your own Resend account. That is why customer emails are switched off here: customers confirm on the thank-you page, and each order in admin has a one-tap WhatsApp button with the message written for you. Orders, reminders and cancellations do not depend on email.

### Later: emails to customers too

Do the domain steps below, then set `EMAIL_FROM=Das Sitare <orders@your-domain>` and `EMAIL_CUSTOMERS=on`.


1. Create an account at resend.com (free plan: 3,000 emails a month, 100 a day).
2. Domains → add your domain → add the DNS records it shows at your domain registrar:
   - **SPF**: a TXT record on `send.<domain>` containing `v=spf1 include:amazonses.com ~all`
   - **DKIM**: a TXT record on `resend._domainkey.<domain>` with the value Resend shows
   - **MX** on `send.<domain>` as shown (for bounce handling)
   - **DMARC**: add a TXT record on `_dmarc.<domain>`: `v=DMARC1; p=none; rua=mailto:you@<domain>`. After two weeks without problems change `p=none` to `p=quarantine`.
3. API Keys → create one. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `Das Sitare <orders@dassitare.com>`), `EMAIL_REPLY_TO`.
4. Webhooks → add `https://<render-address>/api/webhooks/resend` for delivered, bounced and complained. Copy the signing secret to `RESEND_WEBHOOK_SECRET`.
5. Admin → System → "Send test emails" sends one of every email to you.
6. Admin → Settings → Alerts: add the email address of everyone who should get owner alerts (new order, pack this, low stock, daily summary). Every alert also appears as a notice inside admin.

## 6. Images: Cloudinary

1. Create an account at cloudinary.com (free plan is enough to start).
2. Dashboard → copy cloud name, API key, API secret. Set `STORAGE_PROVIDER=cloudinary` and the three `CLOUDINARY_*` variables.

Payment screenshots are stored as private files and can only be opened by a signed-in admin.

## 7. WhatsApp Cloud API

This takes the longest (Meta business verification and template approval), so the store is built to work without it.

1. developers.facebook.com → create a Business app → add the WhatsApp product.
2. Add and verify your business phone number. It must not be in use on the normal WhatsApp app.
3. Create a System User in Business Settings and generate a permanent token with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Set `WHATSAPP_PROVIDER=cloud`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` (App settings → Basic), and `WHATSAPP_VERIFY_TOKEN` (any random text).
5. WhatsApp → Configuration → Webhook: URL `https://<render-address>/api/webhooks/whatsapp`, verify token as above, subscribe to `messages`.
6. Submit every template in [WHATSAPP_TEMPLATES.md](WHATSAPP_TEMPLATES.md).

Meta charges per template message. Check current Pakistan rates before switching it on.

## 8. Meta Pixel and Conversions API

1. Events Manager → create a Pixel. Put the ID in Vercel as `NEXT_PUBLIC_META_PIXEL_ID` and in Render as `META_PIXEL_ID`.
2. Pixel settings → Conversions API → generate an access token. Set `META_CAPI_PROVIDER=live`, `META_CAPI_TOKEN`.
3. To test, set `META_TEST_EVENT_CODE` from the "Test events" tab, place a test order, then remove it.
4. Catalogue feed for Meta shops and ads: `https://<store-address>/feeds/meta.xml`.

## 9. Backups

1. Create a bucket in any S3-compatible store (Cloudflare R2 has a free allowance; Backblaze B2 and AWS S3 also work).
2. Set `BACKUP_PROVIDER=s3` and the `BACKUP_S3_*` variables.
3. A backup runs every night at 3am Pakistan time. Admin → System shows the last one and has "Back up now".
4. Do a restore drill once: see [RUNBOOK.md](RUNBOOK.md).

## 10. Before opening the shop

- [ ] Admin → Settings: business name, WhatsApp number, payment account details, delivery fees, exchange period.
- [ ] Admin → Content → Pages: every policy page is a **draft with `[brackets]`** where your decision is needed. Read and edit each one. They are not legal advice.
- [ ] Admin → Cities: check delivery fees and days.
- [ ] Add real products with real photos, then run `npm run remove:demo`.
- [ ] Admin → Banner: upload your own sky, woman and hand pictures and publish (section 11). Until then the home page shows a placeholder drawing.
- [ ] Place one real order yourself, from a phone, and follow it to delivered.
- [ ] Send the test emails and check them in Gmail on a phone.

## 11. Home banner photographs

The banner at the top of the home page is built from separate pictures that sit on top of each other and move slightly apart, which gives it depth. Until you publish your own, the shop draws a placeholder (a drawn woman and hands, labelled "Placeholder drawing"). You upload and arrange everything in **Admin → Banner**.

Use only your own photographs or pictures you generated yourself. Never stock photos of people, celebrities or another brand's images.

### The one rule that makes it work

Every picture is exported from the **same canvas: portrait 4:5, 1440 × 1800 px**. Do not crop or trim the cut-outs; keep the empty see-through space around them. That way the woman, the hands and the dots line up by themselves.

### The pictures

| Layer | What is in it | Background | File type | Name it |
|---|---|---|---|---|
| Sky | Deep night sky only. No person. Dark navy close to `#14213A`, a little lighter towards the upper right. Keep it calm: the points of light are added by the site. | Fills the whole canvas | JPG | `banner-sky.jpg` |
| Woman | Head, neck and shoulders in profile, **without her hands**. | See-through (cut out) | PNG or WebP with transparency | `banner-woman.png` |
| Hand, one per featured set (up to 4) | Both hands and forearms wearing that set, all ten nails visible. | See-through (cut out) | PNG or WebP with transparency | `banner-hand-1-<set-name>.png`, `banner-hand-2-<set-name>.png` … |

The file names are only for you to keep order: the shop renames files when you upload them. JPG cannot be see-through, so never use it for the woman or the hands. Each file must be under 15 MB.

### Framing (on the 1440 × 1800 canvas)

- **Woman:** in profile, **facing right** (on a computer the words appear to her right). Top of her head about a quarter of the way down. Shoulders run off the bottom edge. Keep her in the left and middle of the canvas.
- **Hands:** raised towards her chin and cheek, fingers pointing up, forearms entering from the **bottom edge** so they never look cut off. Every nail facing the camera.
- **Keep the nails inside the safe area:** at least 300 px away from the right edge and 400 px above the bottom edge. On phones the bottom of the picture fades into the words; on computers the right side does.
- **Keep everything important 80 px away from every edge.** The layers are shown very slightly enlarged so that the movement never shows an edge.
- **Keep the top right corner empty** (about 500 × 200 px): the arrows for changing sets sit there.

### Light

One soft light from **camera right** (the side she faces), slightly above her eye line, so her face and the nails are lit and the back of her head falls into shadow. Use exactly the same light for the woman and for every hand picture. No hard shadows and no coloured light. Shoot against a plain dark background: it makes the cut-out edges clean against the night sky.

### How to shoot it simply

1. Put the camera on a tripod and do not move it or zoom between pictures.
2. Photograph her with her hands down, out of the picture. This becomes the **woman** layer.
3. Without moving her head, she raises her hands wearing the first set. Photograph. Change the set, same pose, photograph again, for each featured set.
4. On a computer, place every photograph on the same 1440 × 1800 canvas in the same position. Cut out the woman from picture 2. From each of the other pictures cut out **only the hands and forearms**. Export each layer at the full canvas size.

### Sizes for phones, tablets and computers

You upload **one** file per layer at 1440 × 1800. You do not make smaller copies yourself.

| Screen | The picture is shown at | What is sent |
|---|---|---|
| Phone, 360 wide | 360 × 450 | 720 to 1280 px wide, depending on the phone's screen |
| Tablet, 768 wide | 384 × 480 | 480 to 960 px wide |
| Computer, 1440 wide | up to 688 × 860 | 720 to 1600 px wide |

With Cloudinary switched on (section 6) each visitor automatically gets the right size in the smallest format their browser understands (AVIF or WebP, with JPG or PNG for old browsers). Without Cloudinary the single stored WebP file is sent to everyone, which works but is heavier on phones, so switch Cloudinary on before launch.

### In Admin → Banner

1. Upload the sky and the woman.
2. Press **Add set**, upload that set's hand picture, and choose the product it opens.
3. Tap each of the ten nails on the picture to place its dot of light. Drag a dot to adjust it.
4. Repeat for up to four sets. **Show earlier / Show later** changes their order. Set how many seconds each set stays.
5. Check the preview at Phone, Tablet and Desktop size (**Play again** replays the opening), then press **Publish to the shop**. **Save draft** keeps your work without changing the shop.
