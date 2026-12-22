BEGIN;

CREATE OR REPLACE FUNCTION pos13.guard_billing_note_cancellation()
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
        IF NEW.collection = 'billing30' AND NEW.data->'voided' IS NOT NULL
           AND NEW.data->'voided' <> 'null'::jsonb THEN
            RAISE EXCEPTION 'A billing note must exist before it can be cancelled'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.collection = 'billing30' THEN
            RAISE EXCEPTION 'Billing notes must be retained and cancelled instead of deleted'
                USING ERRCODE = '42501';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.collection IS DISTINCT FROM 'billing30'
       AND NEW.collection IS DISTINCT FROM 'billing30' THEN
        RETURN NEW;
    END IF;

    IF NEW.collection IS DISTINCT FROM OLD.collection OR NEW.key IS DISTINCT FROM OLD.key
       OR (NEW.data - 'voided') IS DISTINCT FROM (OLD.data - 'voided') THEN
        RAISE EXCEPTION 'Issued billing note data is immutable'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.data->'voided' IS NOT DISTINCT FROM OLD.data->'voided' THEN
        RETURN NEW;
    END IF;

    IF OLD.data->'voided' IS NOT NULL AND OLD.data->'voided' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'Billing note cancellation is immutable'
            USING ERRCODE = '42501';
    END IF;

    actor_id := auth.uid();
    SELECT coalesce(nullif(btrim(display_name), ''), user_id::text) INTO actor_name
    FROM pos13.members
    WHERE user_id = actor_id AND active AND role = 'admin';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only an active administrator can cancel a billing note'
            USING ERRCODE = '42501';
    END IF;

    reason_text := regexp_replace(NEW.data->'voided'->>'reason', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF jsonb_typeof(NEW.data->'voided'->'reason') IS DISTINCT FROM 'string'
       OR reason_text IS NULL OR char_length(reason_text) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'A cancellation reason of 1 to 500 characters is required'
            USING ERRCODE = '23514';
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

REVOKE ALL ON FUNCTION pos13.guard_billing_note_cancellation() FROM PUBLIC;

DROP TRIGGER IF EXISTS pos13_billing_note_cancel_guard ON pos13.other_records;
CREATE TRIGGER pos13_billing_note_cancel_guard
BEFORE UPDATE OR DELETE ON pos13.other_records
FOR EACH ROW EXECUTE FUNCTION pos13.guard_billing_note_cancellation();

DROP TRIGGER IF EXISTS pos13_billing_note_insert_guard ON pos13.other_records;
CREATE TRIGGER pos13_billing_note_insert_guard
AFTER INSERT ON pos13.other_records
FOR EACH ROW WHEN (NEW.collection = 'billing30')
EXECUTE FUNCTION pos13.guard_billing_note_cancellation();

COMMIT;
