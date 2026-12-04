-- StreamSphere schema v1
-- Owner: Express API (system of record). FastAPI never writes to this database.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------- Identity & access ----------
CREATE TYPE user_role AS ENUM ('VIEWER', 'CONTENT_EDITOR', 'MEDIA_OPS', 'SUBSCRIPTION_SUPPORT', 'ADMIN');
CREATE TYPE user_status AS ENUM ('ACTIVE', 'DISABLED');

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  display_name   text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  role           user_role NOT NULL DEFAULT 'VIEWER',
  status         user_status NOT NULL DEFAULT 'ACTIVE',
  token_version  integer NOT NULL DEFAULT 0,
  avatar_color   text NOT NULL DEFAULT '#e5484d',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  family_id    uuid NOT NULL,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  replaced_by  uuid,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id);

-- ---------- Catalog ----------
CREATE TYPE content_type AS ENUM ('MOVIE', 'SERIES', 'EPISODE');
CREATE TYPE content_status AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE content_tier AS ENUM ('FREE', 'PREMIUM');

CREATE TABLE categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  description text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE genres (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE content (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type             content_type NOT NULL,
  parent_id        uuid REFERENCES content(id) ON DELETE CASCADE,
  season_number    integer CHECK (season_number > 0),
  episode_number   integer CHECK (episode_number > 0),
  title            text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  synopsis         text NOT NULL DEFAULT '',
  release_year     integer CHECK (release_year BETWEEN 1888 AND 2100),
  maturity_rating  text NOT NULL DEFAULT 'U/A 13+',
  tier             content_tier NOT NULL DEFAULT 'PREMIUM',
  status           content_status NOT NULL DEFAULT 'DRAFT',
  duration_sec     integer CHECK (duration_sec >= 0),
  poster_url       text,
  backdrop_url     text,
  cast_members     text[] NOT NULL DEFAULT '{}',
  director         text,
  category_id      uuid REFERENCES categories(id) ON DELETE SET NULL,
  featured         boolean NOT NULL DEFAULT false,
  asset_id         uuid,
  version          integer NOT NULL DEFAULT 1,
  published_at     timestamptz,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  search_vector    tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(director, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(synopsis, '')), 'C')
  ) STORED,
  CONSTRAINT episode_has_parent CHECK (
    (type = 'EPISODE' AND parent_id IS NOT NULL AND season_number IS NOT NULL AND episode_number IS NOT NULL)
    OR (type <> 'EPISODE' AND parent_id IS NULL)
  )
);
CREATE UNIQUE INDEX uq_episode_number ON content(parent_id, season_number, episode_number) WHERE type = 'EPISODE';
CREATE INDEX idx_content_listing ON content(status, type, published_at DESC);
CREATE INDEX idx_content_category ON content(category_id);
CREATE INDEX idx_content_parent ON content(parent_id);
CREATE INDEX idx_content_search ON content USING gin(search_vector);

CREATE TABLE content_genres (
  content_id uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  genre_id   uuid NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (content_id, genre_id)
);
CREATE INDEX idx_content_genres_genre ON content_genres(genre_id);

-- ---------- Media ----------
CREATE TYPE asset_status AS ENUM ('UPLOADING', 'UPLOADED', 'PROCESSING', 'READY', 'FAILED');

CREATE TABLE media_assets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id         uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  status             asset_status NOT NULL DEFAULT 'UPLOADING',
  storage_key        text NOT NULL,
  original_filename  text NOT NULL,
  mime_type          text NOT NULL,
  expected_size      bigint NOT NULL CHECK (expected_size > 0),
  size_bytes         bigint,
  checksum_sha256    text,
  duration_sec       numeric(10,2),
  width              integer,
  height             integer,
  video_codec        text,
  audio_codec        text,
  thumbnail_key      text,
  error              text,
  upload_expires_at  timestamptz NOT NULL,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_media_assets_content ON media_assets(content_id);
CREATE INDEX idx_media_assets_status ON media_assets(status);
ALTER TABLE content ADD CONSTRAINT fk_content_asset FOREIGN KEY (asset_id) REFERENCES media_assets(id) ON DELETE SET NULL;

CREATE TABLE renditions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id      uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  label         text NOT NULL CHECK (label ~ '^[0-9]{3,4}p$'),
  width         integer NOT NULL,
  height        integer NOT NULL,
  bitrate_kbps  integer,
  storage_key   text NOT NULL,
  mime_type     text NOT NULL DEFAULT 'video/mp4',
  size_bytes    bigint,
  is_passthrough boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, label)
);

CREATE TYPE job_status AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

CREATE TABLE processing_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id         uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  type             text NOT NULL DEFAULT 'PROCESS_MEDIA',
  status           job_status NOT NULL DEFAULT 'QUEUED',
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 3,
  idempotency_key  text NOT NULL UNIQUE,
  last_error       text,
  result           jsonb,
  requested_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at       timestamptz,
  finished_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
-- At most one active job per asset & type: duplicate requests cannot enqueue parallel work.
CREATE UNIQUE INDEX uq_active_job_per_asset ON processing_jobs(asset_id, type) WHERE status IN ('QUEUED', 'RUNNING');
CREATE INDEX idx_jobs_status ON processing_jobs(status, created_at DESC);

-- ---------- Subscriptions & payments ----------
CREATE TYPE subscription_status AS ENUM ('PENDING', 'ACTIVE', 'CANCELLED', 'EXPIRED', 'PAST_DUE');

CREATE TABLE plans (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code              text NOT NULL UNIQUE,
  name              text NOT NULL,
  description       text NOT NULL DEFAULT '',
  price_cents       integer NOT NULL CHECK (price_cents >= 0),
  currency          char(3) NOT NULL DEFAULT 'INR',
  interval_days     integer NOT NULL CHECK (interval_days > 0),
  max_streams       integer NOT NULL CHECK (max_streams BETWEEN 1 AND 10),
  includes_premium  boolean NOT NULL,
  max_quality       text NOT NULL DEFAULT '720p',
  active            boolean NOT NULL DEFAULT true,
  sort_order        integer NOT NULL DEFAULT 0
);

CREATE TABLE subscriptions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id               uuid NOT NULL REFERENCES plans(id),
  status                subscription_status NOT NULL,
  current_period_start  timestamptz NOT NULL,
  current_period_end    timestamptz NOT NULL,
  auto_renew            boolean NOT NULL DEFAULT true,
  payment_method        text, -- sandbox token only (e.g. pm_sandbox_success); never card data
  cancelled_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (current_period_end > current_period_start)
);
-- A user can hold at most one live (non-terminal) subscription.
CREATE UNIQUE INDEX uq_live_subscription ON subscriptions(user_id) WHERE status IN ('PENDING', 'ACTIVE', 'CANCELLED', 'PAST_DUE');
CREATE INDEX idx_subscriptions_expiry ON subscriptions(status, current_period_end);

CREATE TABLE subscription_events (
  id               bigserial PRIMARY KEY,
  subscription_id  uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type             text NOT NULL,
  from_status      subscription_status,
  to_status        subscription_status,
  details          jsonb NOT NULL DEFAULT '{}',
  actor_id         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sub_events_user ON subscription_events(user_id, created_at DESC);

CREATE TYPE payment_status AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED');

CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id  uuid REFERENCES subscriptions(id) ON DELETE SET NULL,
  plan_id          uuid NOT NULL REFERENCES plans(id),
  amount_cents     integer NOT NULL CHECK (amount_cents >= 0),
  currency         char(3) NOT NULL,
  status           payment_status NOT NULL DEFAULT 'PENDING',
  provider         text NOT NULL DEFAULT 'sandbox',
  provider_ref     text UNIQUE,
  idempotency_key  text NOT NULL,
  purpose          text NOT NULL DEFAULT 'NEW',
  failure_reason   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_payments_user ON payments(user_id, created_at DESC);

CREATE TABLE payment_webhook_events (
  event_id      text PRIMARY KEY,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Devices & playback ----------
CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_key    text NOT NULL CHECK (length(device_key) BETWEEN 8 AND 128),
  name          text NOT NULL DEFAULT 'Web browser',
  user_agent    text,
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, device_key)
);

CREATE TYPE playback_status AS ENUM ('ACTIVE', 'ENDED', 'REVOKED', 'EXPIRED');

CREATE TABLE playback_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id          uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  content_id         uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  asset_id           uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  subscription_id    uuid REFERENCES subscriptions(id) ON DELETE SET NULL,
  status             playback_status NOT NULL DEFAULT 'ACTIVE',
  started_at         timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at  timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  ended_at           timestamptz,
  revoke_reason      text,
  ip                 text
);
CREATE INDEX idx_sessions_active ON playback_sessions(user_id, status, last_heartbeat_at);
CREATE INDEX idx_sessions_content ON playback_sessions(content_id);

CREATE TABLE watch_progress (
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_id     uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  position_sec   numeric(10,2) NOT NULL CHECK (position_sec >= 0),
  duration_sec   numeric(10,2) NOT NULL CHECK (duration_sec >= 0),
  completed      boolean NOT NULL DEFAULT false,
  client_ts      timestamptz NOT NULL,
  device_id      uuid REFERENCES devices(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, content_id)
);
CREATE INDEX idx_progress_recent ON watch_progress(user_id, updated_at DESC);

CREATE TABLE watch_history (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_id   uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  session_id   uuid UNIQUE REFERENCES playback_sessions(id) ON DELETE SET NULL,
  watched_sec  integer NOT NULL DEFAULT 0 CHECK (watched_sec >= 0),
  started_at   timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_history_user ON watch_history(user_id, last_at DESC);
CREATE INDEX idx_history_content ON watch_history(content_id, last_at DESC);

-- ---------- Personal library ----------
CREATE TABLE favorites (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, content_id)
);

CREATE TABLE playlists (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE playlist_items (
  playlist_id  uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  content_id   uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, content_id)
);

-- ---------- Audit & notifications ----------
CREATE TABLE audit_logs (
  id           bigserial PRIMARY KEY,
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    text,
  severity     text NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARN', 'SECURITY')),
  ip           text,
  request_id   text,
  details      jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(action);

CREATE TABLE email_outbox (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email    text NOT NULL,
  template    text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  status      text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'LOGGED')),
  error       text,
  dedupe_key  text UNIQUE,
  sent_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
