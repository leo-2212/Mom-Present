-- ============================================================================
-- Daybloom — plain PostgreSQL schema (no Supabase-specific features).
-- Applied automatically by server.js on boot (CREATE TABLE IF NOT EXISTS),
-- or manually with:  psql "$DATABASE_URL" -f schema.sql
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  avatar        text NOT NULL DEFAULT '🌿',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_data (
  user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- activities, tasks, lists, routines, moods, …
  prefs      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- theme, accent, notification & calendar preferences
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_logs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid REFERENCES users (id) ON DELETE CASCADE,
  mode       text NOT NULL DEFAULT 'plan',
  created_at timestamptz NOT NULL DEFAULT now()
);
