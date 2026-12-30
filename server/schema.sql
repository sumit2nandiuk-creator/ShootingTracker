-- ============================================================
-- ShootingTracker schema (PostgreSQL)
-- Idempotent: safe to run repeatedly (including in the Aiven
-- web console — just paste this whole file and run).
-- The trailing "convergence" section also upgrades databases
-- created before per-user data existed.
-- ============================================================

-- ---------- coordinators ----------
CREATE TABLE IF NOT EXISTS coordinators (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT,
  phone       TEXT,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS coordinators_name_uq
  ON coordinators (lower(name));

CREATE INDEX IF NOT EXISTS coordinators_name_idx
  ON coordinators (lower(name));

-- ---------- app users (who may sign in) ----------
-- Sign-in is Google or email + password. Any Google account may sign in: an
-- account already in this table signs straight in, and a new one gets a row
-- created (as a member) after it accepts the consent form. A password is set
-- from the app's Profile page and stored only as a salted scrypt hash. Access
-- is managed in the database (or from the app's "People with access" screen)
-- instead of in code.
CREATE TABLE IF NOT EXISTS app_users (
  id          SERIAL PRIMARY KEY,
  email       TEXT NOT NULL,
  name        TEXT,
  role        TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  tour_completed BOOLEAN NOT NULL DEFAULT FALSE,  -- the first-login tour was seen
  password_hash TEXT,                             -- scrypt$…, NULL until the account sets one
  password_updated_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_uq ON app_users (lower(email));

-- ---------- shoots ----------
CREATE TABLE IF NOT EXISTS shoots (
  id             SERIAL PRIMARY KEY,
  title          TEXT NOT NULL,
  client_name    TEXT,
  shoot_type     TEXT,                -- wedding, pre-wedding, fashion, commercial, ...
  shoot_date     DATE NOT NULL,
  end_date       DATE,                -- set for multi-day shoots
  start_time     TIME,
  end_time       TIME,
  venue          TEXT,                -- hall / studio name
  location       TEXT,                -- city / area
  coordinator_id INTEGER REFERENCES coordinators(id) ON DELETE SET NULL,
  fee            NUMERIC(14,2) NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'planned'
                 -- only two states: a shoot is either still to come or closed out.
                 -- (existing databases keep their wider CHECK; nothing rewrites rows)
                 CHECK (status IN ('planned','completed')),
  contact_name   TEXT,
  contact_phone  TEXT,
  notes          TEXT,
  owner_id       INTEGER REFERENCES app_users(id) ON DELETE SET NULL,  -- whose data this is
  extra          JSONB NOT NULL DEFAULT '{}'::jsonb,  -- unmapped columns from imports
  dedupe_hash    TEXT,                -- md5 used to keep re-imports idempotent
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT shoots_dates_check CHECK (end_date IS NULL OR end_date >= shoot_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS shoots_dedupe_hash_uq ON shoots (dedupe_hash);
CREATE INDEX IF NOT EXISTS shoots_date_idx      ON shoots (shoot_date);
-- (the owner index is created in the convergence section, where the column
--  is guaranteed to exist on older databases)
CREATE INDEX IF NOT EXISTS shoots_coordinator_idx ON shoots (coordinator_id);
CREATE INDEX IF NOT EXISTS shoots_client_idx    ON shoots (lower(client_name));
CREATE INDEX IF NOT EXISTS shoots_status_idx    ON shoots (status);
CREATE INDEX IF NOT EXISTS shoots_type_idx      ON shoots (lower(shoot_type));
CREATE INDEX IF NOT EXISTS shoots_extra_idx     ON shoots USING gin (extra);

-- ---------- payments (earnings ledger) ----------
CREATE TABLE IF NOT EXISTS payments (
  id         SERIAL PRIMARY KEY,
  shoot_id   INTEGER NOT NULL REFERENCES shoots(id) ON DELETE CASCADE,
  amount     NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  paid_on    DATE NOT NULL DEFAULT CURRENT_DATE,
  method     TEXT,                    -- cash, bank, UPI, ...
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payments_shoot_idx   ON payments (shoot_id);
CREATE INDEX IF NOT EXISTS payments_paid_on_idx ON payments (paid_on);

-- ---------- expenses (simple outgoings, not tied to a shoot) ----------
CREATE TABLE IF NOT EXISTS expenses (
  id           SERIAL PRIMARY KEY,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  details      TEXT NOT NULL,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  owner_id     INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expenses_date_idx  ON expenses (expense_date);
CREATE INDEX IF NOT EXISTS expenses_owner_idx ON expenses (owner_id);

-- ---------- media (photos / deliverables per shoot) ----------
CREATE TABLE IF NOT EXISTS media (
  id         SERIAL PRIMARY KEY,
  shoot_id   INTEGER NOT NULL REFERENCES shoots(id) ON DELETE CASCADE,
  file_url   TEXT NOT NULL,
  caption    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS media_shoot_idx ON media (shoot_id);

-- ---------- calendar feeds (live .ics subscription links) ----------
CREATE TABLE IF NOT EXISTS calendar_feeds (
  owner_id          INTEGER PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  token             TEXT NOT NULL,
  include_private   BOOLEAN NOT NULL DEFAULT FALSE,
  last_polled_at    TIMESTAMPTZ,
  last_polled_agent TEXT,
  poll_count        INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS calendar_feeds_token_uq
  ON calendar_feeds (token);

-- ---------- calendar imports (pull events from iCloud / Google .ics URL) ----------
CREATE TABLE IF NOT EXISTS calendar_imports (
  owner_id       INTEGER PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  source_url     TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ,
  last_summary   JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- convergence: databases created before per-user data ----------
-- Everything above is skipped on a database that already has the tables;
-- these idempotent statements bring an older database up to the same shape.
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS tour_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS password_updated_at TIMESTAMPTZ;

ALTER TABLE calendar_feeds
  ADD COLUMN IF NOT EXISTS last_polled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_polled_agent TEXT,
  ADD COLUMN IF NOT EXISTS poll_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exclude_imported BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE shoots
  ADD COLUMN IF NOT EXISTS owner_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shoots_owner_id_fkey') THEN
    ALTER TABLE shoots
      ADD CONSTRAINT shoots_owner_id_fkey
      FOREIGN KEY (owner_id) REFERENCES app_users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS shoots_owner_idx ON shoots (owner_id);

-- one-time seed: the accounts that used to be hard-coded in server/auth.js.
-- Safe to re-run; afterwards manage rows in the table (or from the app).
-- tour_completed is TRUE because these are pre-existing accounts, not new
-- sign-ups — the tour is only for accounts created after they first arrive.
-- (After the convergence section, so the column exists on older databases too.)
INSERT INTO app_users (email, name, role, tour_completed) VALUES
  ('sumit2nandi@gmail.com', 'Sumit Nandi', 'owner', TRUE),
  ('sushmitaghosh0099@gmail.com', 'Sushmita Ghosh', 'member', TRUE)
ON CONFLICT (lower(email)) DO NOTHING;

-- ---------- updated_at trigger ----------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS shoots_set_updated_at ON shoots;
CREATE TRIGGER shoots_set_updated_at
  BEFORE UPDATE ON shoots
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS expenses_set_updated_at ON expenses;
CREATE TRIGGER expenses_set_updated_at
  BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
