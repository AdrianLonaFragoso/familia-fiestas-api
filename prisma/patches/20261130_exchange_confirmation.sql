DO $confirmation$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='exchange_draws' AND column_name='mail_started_at') THEN
  ALTER TABLE exchange_draws ADD COLUMN mail_started_at timestamptz;
  -- Antes de separar los pasos, locked_at solo se fijaba al iniciar el envío.
  UPDATE exchange_draws SET mail_started_at=locked_at WHERE locked_at IS NOT NULL;
 END IF;
END $confirmation$;
