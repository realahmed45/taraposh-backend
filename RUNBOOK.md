# Runbook

What to do when something goes wrong. Start at **Admin → System**: it shows the worker heartbeat, failed jobs, the last backup and each integration's mode.

## Never missing an order

Every new order is announced two ways: an email, and a **notice inside admin** (the bell at the top). The notice is saved in the database together with the order, so it appears even if the email fails, is switched off, or the worker is down. If you ever suspect alerts aren't arriving, open admin: the bell and "What needs you now" are always right.

## Messages aren't going out

1. Admin → System. Is the worker heartbeat older than a few minutes?
   - Yes: the worker isn't running. On Render, check the service is up and `RUN_WORKER_IN_WEB=true` (or the worker service is running). On the free plan, the service sleeps; open the site to wake it.
2. Any failed jobs? Read the error, fix the cause (usually a wrong or expired key), then press **Retry**.
3. Is the integration in mock mode? Then messages are recorded, not sent. See SETUP.md.
4. A single WhatsApp message stuck as "send by hand": open the order and tap **Send on WhatsApp**, then **Mark sent**.

Nothing is lost while the worker is down. Jobs wait in the database and run when it comes back. A message is never sent twice.

## An email bounced

The order page shows "bounced" on that message, and the owner gets an alert. Call or WhatsApp the customer instead; fix the address in the order if they give a new one.

## A customer says they paid but the order says unpaid

Open the order → payment section. Check the transaction ID and screenshot against your account. **Approve** or **Reject with a reason**; the customer is told either way.

## Custom orders ("Design your own")

How it flows: a customer sends a request (it is **not** an order yet) → you open **Custom requests**, set the price, making days and optionally a deposit and a sketch, and tap **Send quote** → the customer taps **Accept and pay** on their link, which creates a normal order waiting for advance payment → you approve the payment on the order → the set appears on the **making board** → **Start making**, then **Ready to pack** → pack and dispatch the order as usual.

- **No quote reached the customer.** Open the request: its messages are listed at the bottom. WhatsApp messages wait there as one-tap buttons until WhatsApp is connected. A customer who gave no email only gets WhatsApp.
- **The quote expired.** Open the request, check the price and tap **Send quote** again. The customer gets a fresh link and a new expiry. Quotes stay open for the number of days set under **Custom order settings** on the Custom requests page (or the number you type on the quote).
- **"Making can't start until the payment is approved."** The customer has accepted but the payment isn't approved yet. Open the order from the request and approve (or reject) the payment first.
- **"This custom set isn't marked ready yet"** when packing or dispatching. Tap **Ready to pack** on the making board first.
- **Deposit.** If you set a deposit smaller than the total, the customer pays the deposit in advance and the courier collects the rest on delivery: the order shows it as the amount to collect. Leave the deposit empty for full payment in advance.
- **A request asks for a character, logo or brand.** Tap **Decline** and pick the ready-made reason. The customer is told why and invited to send a different idea.
- **The customer wants to cancel.** Before the payment is approved they can cancel from their order link. After that, cancel the order in admin yourself (the request closes with it) and refund by hand if you agree to; the order then shows "Refund due".
- **Changing the price after acceptance.** A custom order's items can't be edited. Cancel the order and send a new quote from a new request.
- **Reference images and sketches** are stored privately. They only open inside admin, and the sketch through the customer's own signed link.
- **To pause custom orders**, switch them off under **Custom order settings**. The Design your own page then says so.

## Stock looks wrong

Admin → Stock → open the piece → **History** shows every change with who and why. Correct it with **Set stock** and a reason. Never edit the database by hand; the history is the record.

## An order is in the wrong state

Order states only move along allowed paths. Use the buttons on the order page. If a parcel marked delivered actually came back, use **Mark as returning**, then inspect the pieces when they arrive.

## Locked out of admin

- Wrong password five times: wait 15 minutes.
- Lost the authenticator: use a recovery code in place of the 6-digit code.
- Lost both, staff member: the owner removes and re-adds them in Settings → Team.
- Lost both, owner: this needs database access. Delete the owner's document in the `adminusers` collection in Atlas, then run `npm run create-owner` again.

## Backups and restore

Backups run nightly at 3am Pakistan time and on **Back up now**. Each is one compressed file with every collection.

**Restore drill (do it once before launch, on a test database, never on live):**

```bash
# .env: MONGODB_URI pointing at an EMPTY test database, BACKUP_* set as in production
npm run backup                 # or use a file already in the bucket
npm run restore -- <file-name>
```

`npm run restore` **replaces everything** in the database named by `MONGODB_URI`. Read the address twice before pressing Enter. To restore live, stop the Render service first, restore, then start it.

Images are in Cloudinary, not in the backup.

## The site is up but shows no products

The frontend can't reach the API. Check `BACKEND_URL` in Vercel and that `https://<render-address>/health` answers.

## Deploying a change

Push to `main`; Render and Vercel deploy by themselves. Run `npm run check` first. If a deploy breaks the site, use "Rollback" in Render or "Promote" an older deployment in Vercel.

## Rotating a secret

- `LINK_SIGNING_SECRET`: changing it makes every link already sent to customers stop working. Only rotate if it leaked.
- `DATA_ENCRYPTION_KEY`: changing it breaks everyone's two-factor setup. Don't rotate without a plan to re-enrol all admins.
- Provider keys (Resend, WhatsApp, Cloudinary…): create the new key, update Render, redeploy, delete the old key.

## Logs

Render → service → Logs. Phone numbers, emails and addresses are removed from logs on purpose; search by order number.
