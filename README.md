# Taraposh backend

The API and always-on worker for the Taraposh jewellery store. The storefront and admin live in a separate repo (`taraposh-frontend`, deployed to Vercel) and talk to this API.

- **API**: Express 5 + TypeScript, MongoDB (Mongoose), Zod validation.
- **Worker**: a job queue kept in MongoDB. It sends every email, WhatsApp message and owner alert, runs confirmation reminders, the daily summary, nightly backups and scheduled publishing. It can run inside the API process (`RUN_WORKER_IN_WEB=true`) or as its own process (`npm run start:worker`).
- **Integrations**: email (Resend), WhatsApp Cloud API, Telegram, Cloudinary, S3-compatible backups, Meta Conversions API, courier. Each has a mock, so the whole system runs locally with no keys.

## Run it locally

Needs Node 20.11+ (22 recommended). No Docker and no MongoDB install needed.

```bash
npm install
cp .env.example .env
npm run dev:db        # terminal 1: local MongoDB (data in .data/mongo)
npm run dev           # terminal 2: API on http://localhost:4000 (worker included via .env)
npm run seed:demo     # optional: 12 clearly labelled demo products and a demo look
npm run create-owner -- --email you@example.com --name "Your Name"
```

Then start the frontend repo and open http://localhost:3000.

Sent messages (mock mode) are listed at `GET /api/dev/outbox`, and shown as a page in the frontend at `/dev/outbox`. Those dev routes do not exist when `NODE_ENV=production`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` / `npm run dev:worker` | API / worker with reload |
| `npm run check` | typecheck, lint, tests and build, in that order |
| `npm test` | all tests against an in-memory MongoDB replica set |
| `npm run build` / `npm start` | compile to `dist/` / run the compiled API |
| `npm run create-owner` | create the one owner account (no default password exists) |
| `npm run seed:demo` / `npm run remove:demo` | add / remove every demo product and look |
| `npm run seed:base` | cities, categories, attributes, policy page drafts, FAQ (also runs on every start; never overwrites edits) |
| `npm run backup` / `npm run restore -- <file>` | manual backup / restore |

## How it is organised

```
src/
  config/        env validation, brand tokens
  models/        Mongoose models
  services/      business rules (orders, stock, pricing, notify, catalog, reports…)
  integrations/  one folder per provider: types, mock, live
  routes/        public, admin, webhooks, dev
  jobs/          job handlers and schedules
  emails/        React Email layout
  scripts/       seed, owner, backup, restore
tests/           Vitest + Supertest
```

Rules the code keeps:

- `transitionOrder()` in `services/orders.ts` is the only code that changes an order's status or payment status. It runs in a transaction, writes a permanent event and queues messages.
- Stock changes only through `services/stock.ts`, with conditional atomic updates, so the last piece can't be sold twice.
- Every message has a unique key, so a repeated job or webhook can't send it twice.
- Every new order writes a notice for admin in the same transaction as the order: the backup when email or Telegram fail.
- Every admin route checks the session itself; nothing relies only on the frontend.

## Other documents

- [SETUP.md](SETUP.md): accounts, keys, DNS, deploying to Render and Vercel
- [TESTING.md](TESTING.md): how to test, and what the tests cover
- [WHATSAPP_TEMPLATES.md](WHATSAPP_TEMPLATES.md): templates to submit to Meta
- [RUNBOOK.md](RUNBOOK.md): what to do when something goes wrong
- [SPEC.md](SPEC.md): the original specification
