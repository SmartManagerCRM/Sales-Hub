-- SmartManager Marketplace Hub — initial schema (D1 / SQLite)
-- All timestamps are UTC ISO-8601 strings. All ids are random UUIDs (text).
PRAGMA foreign_keys = ON;

-- ───────────── identity ─────────────
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT,                       -- PBKDF2 (null for Google-only / pending invite)
  google_sub TEXT UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  locale TEXT NOT NULL DEFAULT 'en',
  is_platform_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','invited')),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                      -- SHA-256 of the cookie token (token itself is never stored)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE auth_tokens (                  -- e-mail verification, password reset, member invitations
  id TEXT PRIMARY KEY,                      -- SHA-256 of token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify','reset','invite')),
  business_id TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- ───────────── tenancy ─────────────
CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'SA',
  city TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  cr_number TEXT,
  vat_number TEXT,
  address TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Riyadh',
  currency TEXT NOT NULL DEFAULT 'SAR',
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE roles (
  id TEXT PRIMARY KEY,                      -- owner | manager | staff | driver
  name TEXT NOT NULL,
  description TEXT NOT NULL
);
INSERT INTO roles (id, name, description) VALUES
 ('owner','Business Owner','Full access'),
 ('manager','Manager','Orders, assigned branches, drivers, operational reports'),
 ('staff','Order Staff','Process incoming orders'),
 ('driver','Driver','Assigned deliveries only');

CREATE TABLE business_members (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  branch_ids_json TEXT,                     -- null = all branches
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','invited')),
  created_at TEXT NOT NULL,
  UNIQUE (business_id, user_id)
);
CREATE INDEX idx_members_user ON business_members(user_id);

-- Permanent, one-time licence. Only the SHA-256 of the key is stored.
CREATE TABLE licenses (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  key_hint TEXT NOT NULL,                   -- last 4 chars, for display
  business_id TEXT UNIQUE REFERENCES businesses(id),
  status TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused','active','revoked')),
  max_branches INTEGER NOT NULL DEFAULT 3,
  max_users INTEGER NOT NULL DEFAULT 10,
  max_devices INTEGER NOT NULL DEFAULT 10,
  issued_to_email TEXT,
  notes TEXT,
  activated_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  lat REAL, lng REAL,
  phone TEXT,
  hours_json TEXT NOT NULL DEFAULT '{}',    -- {"mon":{"open":"09:00","close":"23:00"} ...}
  delivery_zones_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_branches_business ON branches(business_id);

-- ───────────── marketplace integration hub ─────────────
CREATE TABLE marketplace_definitions (
  id TEXT PRIMARY KEY,                      -- hungerstation | keeta | mrsool | the-chefz | custom ...
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#16845B',
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',   -- admin-supplied endpoint specs & field mapping (from official docs)
  sort INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE marketplace_connections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  marketplace_id TEXT NOT NULL REFERENCES marketplace_definitions(id),
  method TEXT NOT NULL CHECK (method IN ('api','client_credentials','smart_connector','manual')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','active','paused','error','expired')),
  settings_json TEXT NOT NULL DEFAULT '{}', -- non-secret: base URL, merchant id, token url ...
  webhook_secret_enc TEXT,                  -- AES-GCM encrypted; shown once at creation
  polling_enabled INTEGER NOT NULL DEFAULT 0,
  poll_interval_sec INTEGER NOT NULL DEFAULT 300,
  next_sync_at TEXT,
  last_sync_at TEXT,
  last_success_at TEXT,
  last_tested_at TEXT,
  test_ok INTEGER NOT NULL DEFAULT 0,       -- only set to 1 by a real successful test
  error_count INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_conn_business ON marketplace_connections(business_id);
CREATE INDEX idx_conn_due ON marketplace_connections(status, polling_enabled, next_sync_at);

CREATE TABLE marketplace_credentials (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL UNIQUE REFERENCES marketplace_connections(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,                 -- AES-256-GCM, base64
  iv TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE marketplace_branches (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES marketplace_connections(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  external_branch_id TEXT,                  -- the marketplace's own Branch ID (an identifier, NOT a credential)
  external_merchant_id TEXT,
  UNIQUE (connection_id, branch_id)
);
CREATE INDEX idx_mpb_branch ON marketplace_branches(branch_id);

-- ───────────── orders ─────────────
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT,
  phone TEXT,
  phone_key TEXT NOT NULL,                  -- normalised digits, used for dedupe
  anonymized_at TEXT,                       -- order statistics are computed from orders, never duplicated here
  UNIQUE (business_id, phone_key)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES marketplace_connections(id),
  marketplace_id TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  external_order_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','preparing','ready','assigned','out_for_delivery','completed','cancelled')),
  delivery_method TEXT NOT NULL DEFAULT 'marketplace' CHECK (delivery_method IN ('marketplace','own_driver','supplier','pickup')),
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT,
  customer_phone TEXT,
  delivery_address TEXT,
  delivery_notes TEXT,
  currency TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  commission REAL,                          -- null = not provided by marketplace
  delivery_fee REAL,
  discount REAL,
  other_fees REAL,
  payment_status TEXT NOT NULL DEFAULT 'unknown' CHECK (payment_status IN ('paid','unpaid','refunded','unknown')),
  payment_method TEXT,
  placed_at TEXT NOT NULL,
  expected_ready_at TEXT,
  completed_at TEXT,
  cancelled_reason TEXT,
  source TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('webhook','poll','manual','import')),
  sync_state TEXT NOT NULL DEFAULT 'not_applicable' CHECK (sync_state IN ('not_applicable','synced','pending','failed','not_supported')),
  sync_error TEXT,
  delay_notified INTEGER NOT NULL DEFAULT 0,
  raw_json TEXT,                            -- original payload (PII-stripped on retention sweep)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (connection_id, external_order_id, branch_id)   -- idempotent ingestion key
);
CREATE INDEX idx_orders_biz_status ON orders(business_id, status, placed_at);
CREATE INDEX idx_orders_biz_placed ON orders(business_id, placed_at);
CREATE INDEX idx_orders_branch ON orders(business_id, branch_id, placed_at);
CREATE INDEX idx_orders_customer ON orders(customer_id);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sku TEXT,
  external_product_id TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  options_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT
);
CREATE INDEX idx_items_order ON order_items(order_id);
CREATE INDEX idx_items_biz_name ON order_items(business_id, name);

CREATE TABLE order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT,
  source TEXT NOT NULL,                     -- user | marketplace | system | driver | supplier
  note TEXT,
  sync_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (sync_status IN ('not_applicable','synced','pending','failed','not_supported')),
  sync_error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_hist_order ON order_status_history(order_id, created_at);

-- ───────────── catalog ─────────────
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  sku TEXT,
  category TEXT,
  price REAL NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_products_biz ON products(business_id);

CREATE TABLE product_mappings (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES marketplace_connections(id) ON DELETE CASCADE,
  external_product_id TEXT NOT NULL,
  external_price REAL,
  sync_state TEXT NOT NULL DEFAULT 'not_supported' CHECK (sync_state IN ('not_supported','synced','pending','failed')),
  sync_error TEXT,
  UNIQUE (product_id, connection_id)
);

-- ───────────── delivery ─────────────
CREATE TABLE drivers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  vehicle TEXT,
  availability TEXT NOT NULL DEFAULT 'offline' CHECK (availability IN ('available','busy','offline')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_drivers_biz ON drivers(business_id);
CREATE INDEX idx_drivers_user ON drivers(user_id);

CREATE TABLE driver_assignments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','accepted','picked_up','out_for_delivery','delivered','declined','cancelled')),
  assigned_at TEXT NOT NULL,
  accepted_at TEXT, picked_up_at TEXT, out_at TEXT, delivered_at TEXT,
  note TEXT
);
CREATE INDEX idx_assign_driver ON driver_assignments(driver_id, status);
CREATE INDEX idx_assign_order ON driver_assignments(order_id);

CREATE TABLE delivery_suppliers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','rest_api')),
  contact_phone TEXT,
  notes TEXT,
  preferred_branch_ids_json TEXT NOT NULL DEFAULT '[]',
  zones_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at TEXT NOT NULL
);

CREATE TABLE delivery_connections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL UNIQUE REFERENCES delivery_suppliers(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL DEFAULT '{}', -- base URL + endpoint paths taken from the supplier's documentation
  ciphertext TEXT, iv TEXT,
  last_tested_at TEXT,
  test_ok INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  supplier_id TEXT NOT NULL REFERENCES delivery_suppliers(id),
  external_delivery_id TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','accepted','picked_up','delivered','failed','cancelled')),
  fee REAL,
  tracking_url TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_deliveries_order ON deliveries(order_id);
CREATE INDEX idx_deliveries_supplier ON deliveries(business_id, supplier_id);

-- ───────────── operations ─────────────
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT,                             -- null = every member with access
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  params_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE notification_reads (
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (notification_id, user_id)
);
CREATE INDEX idx_notif_biz ON notifications(business_id, created_at);

CREATE TABLE synchronization_jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES marketplace_connections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('poll','push_status','manual')),
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  run_at TEXT NOT NULL,
  started_at TEXT, finished_at TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_jobs_due ON synchronization_jobs(status, run_at);

CREATE TABLE integration_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT,
  connection_id TEXT,
  level TEXT NOT NULL CHECK (level IN ('info','warn','error')),
  event TEXT NOT NULL,
  message TEXT NOT NULL,                    -- never contains secrets
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ilogs_conn ON integration_logs(connection_id, created_at);
CREATE INDEX idx_ilogs_level ON integration_logs(level, created_at);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT,
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_biz ON audit_logs(business_id, created_at);

CREATE TABLE user_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, business_id)
);

CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);
INSERT INTO platform_settings (key, value_json) VALUES
 ('countries', '[{"code":"SA","name":"Saudi Arabia","enabled":true}]'),
 ('currencies', '[{"code":"SAR","name":"Saudi Riyal","enabled":true}]');

CREATE TABLE usage_counters (               -- coarse daily counters for the admin "usage indicators"
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);
