BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('pos13-vendor-documents', 'pos13-vendor-documents', false, 150000000, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION pos13.vendor_document_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT FROM pos13.members
        WHERE user_id = auth.uid() AND active AND role = 'admin'
    );
$$;
REVOKE ALL ON FUNCTION pos13.vendor_document_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pos13.vendor_document_admin() TO authenticated;

-- Restrictive policy also protects this bucket from broad permissive policies.
CREATE POLICY pos13_vendor_documents_isolate ON storage.objects AS RESTRICTIVE
FOR ALL TO PUBLIC
USING (
    CASE WHEN bucket_id <> 'pos13-vendor-documents' THEN true
         WHEN auth.role() = 'authenticated' THEN pos13.vendor_document_admin()
         ELSE false END
)
WITH CHECK (
    CASE WHEN bucket_id <> 'pos13-vendor-documents' THEN true
         WHEN auth.role() = 'authenticated' THEN pos13.vendor_document_admin()
         ELSE false END
);

CREATE POLICY pos13_vendor_documents_read ON storage.objects
FOR SELECT TO authenticated
USING (bucket_id = 'pos13-vendor-documents');

CREATE POLICY pos13_vendor_documents_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'pos13-vendor-documents'
    AND name ~ '^[0-9a-f-]{36}\.pdf$'
);

-- Keep originals immutable even if another permissive policy allows edits.
CREATE POLICY pos13_vendor_documents_no_update ON storage.objects AS RESTRICTIVE
FOR UPDATE TO PUBLIC
USING (bucket_id <> 'pos13-vendor-documents')
WITH CHECK (bucket_id <> 'pos13-vendor-documents');

CREATE POLICY pos13_vendor_documents_no_delete ON storage.objects AS RESTRICTIVE
FOR DELETE TO PUBLIC USING (bucket_id <> 'pos13-vendor-documents');


-- A rename keeps the existing vendor row key so this guard sees the change.
CREATE OR REPLACE FUNCTION pos13.guard_vendor_code_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    IF OLD.data->>'code' IS DISTINCT FROM NEW.data->>'code'
       AND auth.role() = 'authenticated' AND NOT pos13.vendor_document_admin() THEN
        RAISE EXCEPTION 'Only an active administrator can change a vendor code'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION pos13.guard_vendor_code_change() FROM PUBLIC;
DROP TRIGGER IF EXISTS pos13_guard_vendor_code_change ON pos13.vendors;
CREATE TRIGGER pos13_guard_vendor_code_change
BEFORE UPDATE ON pos13.vendors FOR EACH ROW EXECUTE FUNCTION pos13.guard_vendor_code_change();

COMMIT;
