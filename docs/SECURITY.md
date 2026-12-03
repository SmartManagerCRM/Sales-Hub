# Security notes

| Control | Implementation |
|---|---|
| Passwords | PBKDF2-SHA256 (100k iterations, per-user salt), 10+ chars; 5 failed logins lock the account temporarily |
| Sessions | random 256-bit token in an `HttpOnly; Secure; SameSite=Lax` cookie; only its SHA-256 is stored; revocable per device; password change signs out other devices |
| CSRF | every mutating request needs a same-origin `Origin` and `X-Requested-With: smh` (webhooks and the Google callback are exempt and authenticated differently) |
| One-time tokens | verify / reset / invite tokens stored hashed, single-use, expiring |
| Rate limiting | D1-backed counters on login, registration, reset and webhooks |
| Tenant isolation | all queries scoped by `business_id`; branch-restricted members are additionally filtered by branch; covered by e2e tests |
| Credential vault | AES-256-GCM via WebCrypto; key in a Worker Secret; AAD binds each record to its business and connection; the browser only receives field *names* |
| SSRF | outbound calls: https only, no IP literals, no localhost/`.internal`, redirects not followed |
| Webhooks | HMAC-SHA256 over the raw body, constant-time compare, idempotent ingestion |
| Logging | secrets, tokens, authorization headers and passwords are scrubbed before storage |
| Privacy | drivers see customer details only while a delivery is active; automatic anonymization after the retention period; customers can be anonymized on request |
| Headers | CSP (static shell via `public/_headers`, API via the Worker), X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy on every response |
| PWA cache | service worker never caches order/customer/account/license data; the small API allowlist is wiped on logout |
| CSV export | formula-injection neutralised |

Known limits: single-region D1 (no multi-region failover), PBKDF2 chosen for WebCrypto availability on Workers, and the e-mail provider is optional (links fall back to in-app delivery for owners/admin).
