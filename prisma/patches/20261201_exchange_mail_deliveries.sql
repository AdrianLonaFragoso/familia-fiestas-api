DO $deliveries$ BEGIN
 ALTER TABLE exchange_assignments ADD COLUMN IF NOT EXISTS delivery_email varchar(160);
 ALTER TABLE raffle_mail_operations DROP CONSTRAINT IF EXISTS raffle_mail_operations_kind_check;
 ALTER TABLE raffle_mail_operations ADD CONSTRAINT raffle_mail_operations_kind_check CHECK(kind IN ('test','retry','resend'));
 IF to_regclass('public.exchange_mail_deliveries') IS NULL THEN
  CREATE TABLE exchange_mail_deliveries (
   id uuid PRIMARY KEY, assignment_id uuid NOT NULL REFERENCES exchange_assignments(id) ON DELETE CASCADE,
   operation_id uuid UNIQUE REFERENCES raffle_mail_operations(id) ON DELETE RESTRICT,
   attempt integer NOT NULL CHECK(attempt>0), kind varchar(20) NOT NULL,
   email varchar(160) NOT NULL, status varchar(20) NOT NULL DEFAULT 'sending',
   requested_by varchar(120) NOT NULL, profile_updated boolean NOT NULL DEFAULT false,
   previous_checked boolean NOT NULL DEFAULT false, message_id varchar(255) NOT NULL,
   last_error varchar(500), created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
   UNIQUE(assignment_id,attempt),
   CHECK(status IN ('pending','sending','sent','failed','uncertain')),
   CHECK(kind IN ('initial','retry','resend','legacy'))
  );
  -- Solo el último estado conocido: los intentos antiguos no tenían historial individual.
  INSERT INTO exchange_mail_deliveries(id,assignment_id,attempt,kind,email,status,requested_by,message_id,last_error,created_at,completed_at)
   SELECT md5(id::text||':legacy')::uuid,id,attempts,'legacy',giver_email,status,'Registro anterior',
    COALESCE(message_id,'<eventos-love.'||id::text||'@gmail.com>'),last_error,COALESCE(attempted_at,sent_at,now()),sent_at
   FROM exchange_assignments WHERE attempts>0;
 END IF;
END $deliveries$;
