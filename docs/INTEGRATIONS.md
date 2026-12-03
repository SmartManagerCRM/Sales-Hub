# Integration requirements & honesty notes

SmartManager never guesses a marketplace's API. Each marketplace has a **definition** (`marketplace_definitions.config_json`) that the platform administrator fills in **only from the marketplace's official partner documentation** (Admin → Marketplaces → *Edit API details*). A definition contains: base documentation URL, auth header/prefix, endpoints (test, orders, orderDetail, accept, reject, status, menu, availability) with relative paths and methods, an order field mapping, and optional status-push templates. Anything not configured is reported as **unsupported** and no network call is made.

Result: the **capabilities** shown on a connection (fetch orders, accept, reject, update status, sync menu, sync availability, receive webhooks) are derived from what is actually configured — not from marketing names.

## Connection methods
| Method | Needs | Notes |
|---|---|---|
| API key | an API key issued by the marketplace + a configured definition | `test_ok` is set only on a real 2xx response |
| Client credentials | client id/secret (+ token URL in the definition) | token cached, one refresh on 401, basic or body auth |
| Smart connector | signed webhooks | available only where the marketplace/aggregator can POST signed webhooks; becomes *active* after the first HMAC-valid delivery |
| Manual | nothing | record orders by hand or import CSV; nothing is sent to the marketplace |

Webhook requests are verified with `x-smh-signature: sha256=<HMAC-SHA256(raw body, webhook secret)>` (or a token header if the definition says so). The secret is shown once and can be rotated.

## Marketplace-specific notes
* **HungerStation** — order access is for approved partners. A **Branch ID is not a credential** and grants no access; it is stored only as a branch mapping. The portal-scraping, e-mail-parsing and aggregator routes are **disabled** until you hold approved access and enter the documented details. Until then use **Manual** + CSV import. No unofficial access is attempted.
* **Mrsool, Keeta, The Chefz** — same rules: enter documented endpoints after obtaining partner credentials; otherwise Manual.
* **Other** — a generic connector for any aggregator that can send signed webhooks.

## What you must obtain from each marketplace
1. Partner/merchant API access (API key or client id/secret) and its documentation.
2. Webhook/callback configuration rights (to point the marketplace at the URL shown in the wizard).
3. Your marketplace branch/store IDs (to map to branches).
4. Any sandbox endpoint for testing, and rate-limit guidance (set the polling interval accordingly).

## Order status push-back
Statuses are pushed only when the connector supports it; the result is stored per history row as `synced | pending | failed | not_supported | not_applicable`, retried with backoff, and can be retried manually from the order. A cancel/complete reported by the marketplace is applied; local progress is never overwritten by stale data.

## Delivery suppliers
* **Manual** suppliers: you dispatch outside the app and update the status yourself.
* **API** suppliers: base URL + key + endpoint specification (JSON) taken from the supplier's docs; only configured operations are enabled (quote, create, status, cancel, track). A failed request records nothing as dispatched.
