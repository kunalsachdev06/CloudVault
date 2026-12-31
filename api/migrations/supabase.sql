-- Run once on a fresh dedicated project via the SQL editor. Abort on name collisions.
BEGIN;
CREATE SCHEMA cloudvault;
REVOKE ALL ON SCHEMA cloudvault FROM PUBLIC, anon, authenticated;
SET LOCAL search_path = cloudvault;

CREATE TABLE IF NOT EXISTS cloudvault_lock (id integer PRIMARY KEY CHECK(id=1));
INSERT INTO cloudvault_lock(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS cv_users (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_folders (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id), owner_id text GENERATED ALWAYS AS (body->>'ownerId') STORED REFERENCES cv_users(id));
CREATE TABLE IF NOT EXISTS cv_files (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id), owner_id text GENERATED ALWAYS AS (body->>'ownerId') STORED REFERENCES cv_users(id));
CREATE TABLE IF NOT EXISTS cv_activity (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_shares (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id), owner_id text GENERATED ALWAYS AS (body->>'ownerId') STORED REFERENCES cv_users(id), file_id text GENERATED ALWAYS AS (body->>'fileId') STORED REFERENCES cv_files(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS cv_permissions (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id), file_id text GENERATED ALWAYS AS (body->>'fileId') STORED REFERENCES cv_files(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS cv_notifications (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_uploads (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_access (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_resets (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_backups (id text PRIMARY KEY, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE UNIQUE INDEX IF NOT EXISTS cv_users_email ON cv_users (lower(body->>'email'));
CREATE TABLE IF NOT EXISTS cv_versions (id text PRIMARY KEY, file_id text NOT NULL REFERENCES cv_files(id) ON DELETE CASCADE, body jsonb NOT NULL CHECK(body->>'id'=id));
CREATE TABLE IF NOT EXISTS cv_processed (id text PRIMARY KEY);
CREATE INDEX IF NOT EXISTS cv_files_owner ON cv_files ((body->>'ownerId'));
CREATE INDEX IF NOT EXISTS cv_folders_owner ON cv_folders ((body->>'ownerId'));
CREATE INDEX IF NOT EXISTS cv_permissions_recipient ON cv_permissions ((body->>'recipientId'));
CREATE INDEX IF NOT EXISTS cv_notifications_user ON cv_notifications ((body->>'userId'));
CREATE INDEX IF NOT EXISTS cv_versions_file ON cv_versions(file_id);

REVOKE ALL ON ALL TABLES IN SCHEMA cloudvault FROM PUBLIC, anon, authenticated;
DO $$
DECLARE tab record;
BEGIN
  FOR tab IN SELECT tablename FROM pg_tables WHERE schemaname = 'cloudvault' LOOP
    EXECUTE format('ALTER TABLE cloudvault.%I ENABLE ROW LEVEL SECURITY', tab.tablename);
  END LOOP;
END $$;
INSERT INTO storage.buckets(id,name,public,file_size_limit)
VALUES ('cloudvault','cloudvault',false,26214400);
COMMIT;
