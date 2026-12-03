# SmartManager Marketplace Hub

One place for Saudi retailers and restaurants to manage orders and deliveries that arrive from HungerStation, Mrsool, Keeta, The Chefz and other marketplaces — with their own drivers and external delivery suppliers.

It is **not** an e-commerce store. It is a **one-time-purchase** product: one license = one business, with limits on branches, users and devices. No subscriptions.

* **Runtime:** Cloudflare Workers (API + cron) · D1 (SQLite) · static assets · Workers Secrets — designed to run on the free tier.
* **Frontend:** React + Vite + TypeScript + Tailwind, installable PWA, English + Arabic (RTL), French prepared.
* **Languages/RTL:** logical CSS properties throughout; `src/web/i18n/{en,ar,fr}.ts`.

> **Honesty rule.** No marketplace API is assumed. A connector does only what its official partner documentation allows, and the UI shows exactly what is supported. Where an operation is not configured/supported the order stays a local record and is labelled so. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

---

## Quick start (local)

Requirements: Node 20+.

```bash
npm install
cp .dev.vars.example .dev.vars        # then edit it (see below)
openssl rand -base64 32               # paste as CREDENTIAL_ENCRYPTION_KEY in .dev.vars
npm run db:migrate:local              # create the local D1 schema
npm run dev                           # builds the UI in watch mode and starts wrangler dev on :8787
```

In `.dev.vars` set `PLATFORM_ADMIN_EMAIL` to your e-mail. **The account registered with that e-mail becomes the platform administrator** (`/admin`), who issues license keys.

Optional demo data (local only — the script refuses non-localhost):

```bash
npm run db:seed:demo
# demo owner:      demo@smartmanager.test / Demo-passw0rd!
# platform admin:  owner@smartmanager.test / S3cure-passw0rd!   (when PLATFORM_ADMIN_EMAIL=owner@smartmanager.test)
```

### Tests

```bash
npm run typecheck
npm test               # 41 unit tests (vault, passwords, SSRF guard, connectors, backoff, permissions…)
npm run test:e2e       # 126 end-to-end checks against a running `npm run dev` (auth, CSRF, license gate,
                       # tenant isolation, signed webhooks, idempotency, honest sync states, delivery, analytics, cron)
```

## Deploy to Cloudflare (free tier)

```bash
npx wrangler login
npx wrangler d1 create smartmanager-hub          # copy the database_id into wrangler.jsonc
npm run db:migrate:remote

openssl rand -base64 32 | npx wrangler secret put CREDENTIAL_ENCRYPTION_KEY
echo "you@yourdomain.com" | npx wrangler secret put PLATFORM_ADMIN_EMAIL
# optional
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY            # transactional e-mail (set EMAIL_FROM in wrangler.jsonc vars)

npm run deploy
```

> If the Workers Assets upload is blocked in your environment (e.g. a proxy that replaces the upload token), use `npm run deploy:embedded`: it bundles the built UI into the Worker itself (`wrangler.embedded.jsonc`). Same behaviour; static files then count as Worker requests.

1. Register in the deployed app with `PLATFORM_ADMIN_EMAIL` → open **/admin → Licenses → Issue** to create keys. Keys are shown **once**; only a SHA-256 hash is stored.
2. Hand a key to the customer. They register, create the business profile, and activate the key (**License & Account**).
3. Lost access? **License → Restore** re-attaches a license to a verified account whose e-mail matches the holder; the admin can also unbind/revoke.

**Never put `CREDENTIAL_ENCRYPTION_KEY` in `wrangler.jsonc` or commit `.dev.vars`.** Rotating the key makes stored marketplace credentials unreadable (customers must re-enter them), so back it up.

### Google sign-in (optional)
Create an OAuth client (Web). Authorized redirect URI: `https://<your-domain>/api/auth/google/callback`. Set the two secrets above. Without them, the Google button is shown as unavailable.

### E-mail (optional)
With `RESEND_API_KEY` (and a verified sender in `EMAIL_FROM`) verification/reset/invite e-mails are sent. Without it: in development links are returned in the UI; in production invite links are still shown to the owner and the platform admin can generate password-reset links.
`REQUIRE_EMAIL_VERIFICATION` (`"true"`/`"false"`) controls whether unverified users can use the app.

## Architecture

```
Browser (React PWA) ──► Worker  /api/*  ──► D1
        ▲                  │  └─ cron (*/5) → sync engine: polling, status-push retries, delay detection, nightly housekeeping
        └── static assets served free by Workers Assets (SPA fallback)
```

| Area | Where |
|---|---|
| Router, CSRF, security headers, sessions | `src/worker/{index,router}.ts`, `lib/session.ts` |
| Credential vault (AES-256-GCM, per-record AAD) | `integrations/core/credential-vault.ts` |
| Connector interface + spec-driven REST connector | `integrations/core/{types,rest-connector}.ts` |
| Per-marketplace connectors | `integrations/{hungerstation,keeta,mrsool,the-chefz,generic}/` |
| Idempotent ingestion, status push, sync engine | `integrations/core/{order-store,status-sync,synchronization-engine}.ts` |
| Delivery (own drivers + supplier adapters) | `routes/delivery.ts`, `delivery/` |
| Schema | `migrations/0001_init.sql`, `0002_marketplaces.sql` |
| UI | `src/web/` (`pages/`, `components/`, `i18n/`) |

Key properties: tenant-scoped every query by `business_id`; roles owner/manager/staff/driver with a permission matrix (`src/shared/constants.ts`); orders are unique per `(connection, external_order_id, branch)`; timestamps are UTC in the database and rendered in the business time zone; no secret is ever returned to the browser (only the names of stored fields).

## Free-tier budget (Cloudflare, as of writing — verify on the pricing pages)

| Resource | Free allowance | This app |
|---|---|---|
| Worker requests | 100k/day | static assets don't count; API only |
| D1 | 5 GB, 5M reads / 100k writes per day | small indexed queries; polling is opt-in |
| Cron triggers | 5 | uses 1 (every 5 min ≈ 8,640 invocations/month) |
| Queues | not required | background work uses a D1 jobs table + cron |

`/admin → Overview` shows database size and activity counters; exact request/D1 usage is only in the Cloudflare dashboard. Keep polling intervals long (≥ 5 min) and prefer webhooks.

## Operations

* **Cron** runs every 5 minutes: up to 10 polls and 10 status-push retries per tick with exponential backoff (`interval × 2^failures`, capped at 6 h). 401/403 from a marketplace marks the connection *expired* and notifies the owner.
* **Nightly housekeeping (03:00 UTC):** log retention and anonymization of customers past the retention window (default 90 days, configurable).
* **Backups:** `npx wrangler d1 export smartmanager-hub --remote --output backup.sql` (Time Travel is also available on D1).
* **Logs:** secrets, tokens and passwords are scrubbed before anything is written to `integration_logs`.

## Security summary

See [docs/SECURITY.md](docs/SECURITY.md): PBKDF2 passwords, hashed session tokens (HttpOnly, SameSite=Lax), CSRF origin + header checks, rate limits and lockout, SSRF guard on every outbound call, signed webhooks (HMAC-SHA256), encrypted credential vault, strict tenant isolation, security headers and an API cache that is wiped on logout.

## License model

Keys look like `SMH-XXXX-XXXX-XXXX-XXXX`. A license holds `max_branches`, `max_users`, `max_devices` (device = active session, 10 per user max). Without an active license every business endpoint returns `402 license_required`; the UI routes the owner to **License & Account**.
