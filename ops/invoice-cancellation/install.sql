BEGIN;

CREATE OR REPLACE FUNCTION pos13.guard_invoice_cancellation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    actor_id uuid;
    actor_name text;
    reason_text text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        -- Run after INSERT so normal PostgREST upserts can reach UPDATE.
        IF NEW.data->'voided' IS NOT NULL
           AND NEW.data->'voided' <> 'null'::jsonb THEN
            RAISE EXCEPTION 'An invoice must exist before it can be cancelled'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Invoices must be retained and cancelled instead of deleted'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.key IS DISTINCT FROM OLD.key THEN
        RAISE EXCEPTION 'An invoice key cannot be changed'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.data->'voided' IS NOT DISTINCT FROM OLD.data->'voided' THEN
        IF OLD.data->'voided' IS NOT NULL AND OLD.data->'voided' <> 'null'::jsonb
           AND NEW.data IS DISTINCT FROM OLD.data THEN
            RAISE EXCEPTION 'A cancelled invoice cannot be edited' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.data->'voided' IS NOT NULL AND OLD.data->'voided' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'Invoice cancellation is immutable'
            USING ERRCODE = '42501';
    END IF;

    actor_id := auth.uid();
    SELECT coalesce(nullif(btrim(display_name), ''), user_id::text) INTO actor_name
    FROM pos13.members
    WHERE user_id = actor_id AND active AND role = 'admin';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only an active administrator can cancel an invoice'
            USING ERRCODE = '42501';
    END IF;

    reason_text := regexp_replace(NEW.data->'voided'->>'reason', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF jsonb_typeof(NEW.data->'voided'->'reason') IS DISTINCT FROM 'string'
       OR reason_text IS NULL OR char_length(reason_text) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'A cancellation reason of 1 to 500 characters is required'
            USING ERRCODE = '23514';
    END IF;

    IF (NEW.data - 'voided') IS DISTINCT FROM (OLD.data - 'voided') THEN
        RAISE EXCEPTION 'Do not edit invoice data during cancellation' USING ERRCODE = '42501';
    END IF;

    NEW.data := jsonb_set(NEW.data, '{voided}', jsonb_build_object(
        'reason', reason_text,
        'by', actor_name,
        'byId', actor_id,
        'at', clock_timestamp()
    ));
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION pos13.guard_invoice_cancellation() FROM PUBLIC;

DROP TRIGGER IF EXISTS pos13_invoice_cancel_guard ON pos13.invoices;
CREATE TRIGGER pos13_invoice_cancel_guard
BEFORE UPDATE OR DELETE ON pos13.invoices
FOR EACH ROW EXECUTE FUNCTION pos13.guard_invoice_cancellation();

DROP TRIGGER IF EXISTS pos13_invoice_insert_guard ON pos13.invoices;
CREATE TRIGGER pos13_invoice_insert_guard
AFTER INSERT ON pos13.invoices
FOR EACH ROW
EXECUTE FUNCTION pos13.guard_invoice_cancellation();

COMMIT;
