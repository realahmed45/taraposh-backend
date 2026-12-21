# Setup

Everything you need to take Taraposh from a laptop to live. Do the steps in order. Nothing here costs money until you choose a paid plan; each step says so.

Until a key is added, that part runs in **mock mode**: the store works, and messages are recorded instead of sent.

## What is mocked until you add keys

| Part | Without keys | Needs |
|---|---|---|
| Database | local dev database | MongoDB Atlas connection string |
| Email | recorded, not sent | Resend key + verified domain |
| WhatsApp | one-tap "Send on WhatsApp" buttons in admin | Meta WhatsApp Cloud API + approved templates |
| Owner alerts on Telegram | recorded, not sent | Telegram bot token |
| Images | stored on the server's disk (lost on Render redeploys) | Cloudinary keys |
| Backups | saved to the server's disk (lost on Render redeploys) | S3-compatible bucket |
| Meta Conversions API | recorded, not sent | Pixel ID + token |
| Courier | tracking number typed by hand | (built this way; a courier API can be added later) |

**Images and backups must not stay in mock mode in production**, because Render's disk is wiped on every deploy.

## 1. Database: MongoDB Atlas

1. Create a free cluster at mongodb.com/atlas (M0 is free; region closest to your Render region).
2. Database Access → add a user with a long password.
3. Network Access → allow `0.0.0.0/0` (Render's addresses change).
4. Connect → Drivers → copy the string, put `/taraposh` before the `?`. This is `MONGODB_URI`.

## 2. Backend on Render

1. Render → New → Blueprint → pick the `taraposh-backend` repo. `render.yaml` sets it up.
   - The blueprint uses the **Starter** plan (paid). The free plan sleeps after 15 minutes without visitors, and while asleep no reminders, alerts or backups run. Choose free only for a trial.
2. Fill in the environment variables it asks for:
   - `MONGODB_URI`: from step 1
   - `PUBLIC_SITE_URL`: your store address, e.g. `https://taraposh.pk` (the Vercel address until the domain is ready)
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
   - `NEXT_PUBLIC_META_PIXEL_ID`: optional, from step 9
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

1. Create an account at resend.com (free plan: 3,000 emails a month, 100 a day).
2. Domains → add your domain → add the DNS records it shows at your domain registrar:
   - **SPF**: a TXT record on `send.<domain>` containing `v=spf1 include:amazonses.com ~all`
   - **DKIM**: a TXT record on `resend._domainkey.<domain>` with the value Resend shows
   - **MX** on `send.<domain>` as shown (for bounce handling)
   - **DMARC**: add a TXT record on `_dmarc.<domain>`: `v=DMARC1; p=none; rua=mailto:you@<domain>`. After two weeks without problems change `p=none` to `p=quarantine`.
3. API Keys → create one. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` (e.g. `Taraposh <orders@taraposh.pk>`), `EMAIL_REPLY_TO`.
4. Webhooks → add `https://<render-address>/api/webhooks/resend` for delivered, bounced and complained. Copy the signing secret to `RESEND_WEBHOOK_SECRET`.
5. Admin → System → "Send test emails" sends one of every email to you.

## 6. Owner alerts: Telegram

1. In Telegram, message **@BotFather** → `/newbot` → copy the token. Set `TELEGRAM_PROVIDER=live`, `TELEGRAM_BOT_TOKEN`.
2. Open your new bot and press Start.
3. Message **@userinfobot** to get your chat ID. Add it in Admin → Settings → Alerts. Add more people the same way.
4. Admin → System → "Send test alert".

## 7. Images: Cloudinary

1. Create an account at cloudinary.com (free plan is enough to start).
2. Dashboard → copy cloud name, API key, API secret. Set `STORAGE_PROVIDER=cloudinary` and the three `CLOUDINARY_*` variables.

Payment screenshots are stored as private files and can only be opened by a signed-in admin.

## 8. WhatsApp Cloud API

This takes the longest (Meta business verification and template approval), so the store is built to work without it.

1. developers.facebook.com → create a Business app → add the WhatsApp product.
2. Add and verify your business phone number. It must not be in use on the normal WhatsApp app.
3. Create a System User in Business Settings and generate a permanent token with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Set `WHATSAPP_PROVIDER=cloud`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` (App settings → Basic), and `WHATSAPP_VERIFY_TOKEN` (any random text).
5. WhatsApp → Configuration → Webhook: URL `https://<render-address>/api/webhooks/whatsapp`, verify token as above, subscribe to `messages`.
6. Submit every template in [WHATSAPP_TEMPLATES.md](WHATSAPP_TEMPLATES.md).

Meta charges per template message. Check current Pakistan rates before switching it on.

## 9. Meta Pixel and Conversions API

1. Events Manager → create a Pixel. Put the ID in Vercel as `NEXT_PUBLIC_META_PIXEL_ID` and in Render as `META_PIXEL_ID`.
2. Pixel settings → Conversions API → generate an access token. Set `META_CAPI_PROVIDER=live`, `META_CAPI_TOKEN`.
3. To test, set `META_TEST_EVENT_CODE` from the "Test events" tab, place a test order, then remove it.
4. Catalogue feed for Meta shops and ads: `https://<store-address>/feeds/meta.xml`.

## 10. Backups

1. Create a bucket in any S3-compatible store (Cloudflare R2 has a free allowance; Backblaze B2 and AWS S3 also work).
2. Set `BACKUP_PROVIDER=s3` and the `BACKUP_S3_*` variables.
3. A backup runs every night at 3am Pakistan time. Admin → System shows the last one and has "Back up now".
4. Do a restore drill once: see [RUNBOOK.md](RUNBOOK.md).

## 11. Before opening the shop

- [ ] Admin → Settings: business name, WhatsApp number, payment account details, delivery fees, exchange period.
- [ ] Admin → Content → Pages: every policy page is a **draft with `[brackets]`** where your decision is needed. Read and edit each one. They are not legal advice.
- [ ] Admin → Cities: check delivery fees and days.
- [ ] Add real products with real photos, then run `npm run remove:demo`.
- [ ] Place one real order yourself, from a phone, and follow it to delivered.
- [ ] Send the test emails and check them in Gmail on a phone.
