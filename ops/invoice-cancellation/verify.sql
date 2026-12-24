-- Run in the project SQL Editor after install.sql. All fixture writes roll back.
BEGIN;

DO $$
DECLARE
    invoice_key text := 'QA-INVOICE-' || pg_catalog.gen_random_uuid()::text;
    admin_id uuid;
    staff_id uuid;
    admin_name text;
    actual jsonb;
    started_at timestamptz := clock_timestamp();
BEGIN
    SELECT user_id, coalesce(nullif(btrim(display_name), ''), user_id::text)
      INTO admin_id, admin_name
      FROM pos13.members WHERE active AND role = 'admin' LIMIT 1;
    SELECT user_id INTO staff_id
      FROM pos13.members WHERE active AND role <> 'admin' LIMIT 1;

    IF admin_id IS NULL OR staff_id IS NULL THEN
        RAISE EXCEPTION 'Verification requires an active admin and an active non-admin member';
    END IF;

    INSERT INTO pos13.invoices (key, data)
    VALUES (invoice_key, jsonb_build_object('id', invoice_key));

    PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', staff_id, 'role', 'authenticated')::text, true);
    BEGIN
        UPDATE pos13.invoices SET data = data || '{"voided":{"reason":"QA"}}'::jsonb WHERE key = invoice_key;
        RAISE EXCEPTION 'Non-admin cancellation was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    BEGIN
        UPDATE pos13.invoices SET data = data || '{"voided":{"reason":"   "}}'::jsonb WHERE key = invoice_key;
        RAISE EXCEPTION 'Blank cancellation reason was accepted';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    UPDATE pos13.invoices
       SET data = data || '{"voided":{"reason":" QA cancellation ","by":"Client value","at":"2000-01-01"}}'::jsonb
     WHERE key = invoice_key
     RETURNING data->'voided' INTO actual;

    IF actual->>'reason' IS DISTINCT FROM 'QA cancellation'
       OR actual->>'byId' IS DISTINCT FROM admin_id::text
       OR actual->>'by' IS DISTINCT FROM admin_name
       OR (actual->>'at')::timestamptz IS NULL
       OR (actual->>'at')::timestamptz NOT BETWEEN started_at AND clock_timestamp() THEN
        RAISE EXCEPTION 'Cancellation metadata did not match the database actor and clock';
    END IF;

    BEGIN
        UPDATE pos13.invoices SET data = data - 'voided' WHERE key = invoice_key;
        RAISE EXCEPTION 'Removing cancellation history was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END;
$$;

ROLLBACK;
SELECT 'PASS: admin only, reason required, actor and time recorded, fixture rolled back' AS result;
