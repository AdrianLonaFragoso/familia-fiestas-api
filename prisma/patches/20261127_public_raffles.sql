BEGIN;
CREATE TABLE IF NOT EXISTS raffle_organizers (
 id uuid PRIMARY KEY, name varchar(120) NOT NULL, email varchar(160) NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS raffle_credentials (
 id uuid PRIMARY KEY, organizer_id uuid REFERENCES raffle_organizers(id) ON DELETE CASCADE,
 email varchar(160) NOT NULL, name varchar(120), kind varchar(20) NOT NULL,
 token_hash varchar(64) NOT NULL UNIQUE, attempts integer NOT NULL DEFAULT 0,
 expires_at timestamptz NOT NULL, used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(kind IN ('otp','session','recovery')), CHECK(attempts>=0)
);
CREATE INDEX IF NOT EXISTS raffle_credentials_email_kind_idx ON raffle_credentials(email,kind);
CREATE INDEX IF NOT EXISTS raffle_credentials_expires_at_idx ON raffle_credentials(expires_at);
CREATE TABLE IF NOT EXISTS raffle_rate_buckets (
 id varchar(160) PRIMARY KEY, count integer NOT NULL DEFAULT 0 CHECK(count>=0), expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS raffle_rate_buckets_expires_at_idx ON raffle_rate_buckets(expires_at);
CREATE TABLE IF NOT EXISTS raffle_mail_operations (
 id uuid PRIMARY KEY, request_id uuid NOT NULL UNIQUE, organizer_id uuid REFERENCES raffle_organizers(id) ON DELETE RESTRICT,
 kind varchar(20) NOT NULL, payload_hash varchar(64) NOT NULL, payload jsonb NOT NULL,
 status varchar(20) NOT NULL DEFAULT 'sending', last_error varchar(500),
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 CHECK(kind IN ('test','retry')), CHECK(status IN ('sending','sent','failed','uncertain'))
);
ALTER TABLE exchange_draws ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE exchange_draws ALTER COLUMN event_date DROP NOT NULL;
ALTER TABLE exchange_draws ADD COLUMN IF NOT EXISTS organizer_id uuid REFERENCES raffle_organizers(id) ON DELETE RESTRICT;
ALTER TABLE exchange_draws ADD COLUMN IF NOT EXISTS manual_participants jsonb;
ALTER TABLE exchange_draws ADD COLUMN IF NOT EXISTS quota_charged_at timestamptz;
ALTER TABLE exchange_assignments ADD COLUMN IF NOT EXISTS giver_ref uuid;
ALTER TABLE exchange_assignments ADD COLUMN IF NOT EXISTS recipient_ref uuid;
CREATE UNIQUE INDEX IF NOT EXISTS exchange_assignments_draw_id_giver_ref_key ON exchange_assignments(draw_id,giver_ref);
CREATE UNIQUE INDEX IF NOT EXISTS exchange_assignments_draw_id_recipient_ref_key ON exchange_assignments(draw_id,recipient_ref);
DO $constraint$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='exchange_assignments_manual_no_self') THEN
  ALTER TABLE exchange_assignments ADD CONSTRAINT exchange_assignments_manual_no_self
    CHECK(giver_ref IS NULL OR giver_ref IS DISTINCT FROM recipient_ref);
 END IF;
END $constraint$;
COMMIT;
