-- Stage after 0114. Publish only a refresh hint, never events, Google IDs or credentials.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
-- Create outside public to avoid inheriting default application table grants.
CREATE SCHEMA ofc_import_staging;
--> statement-breakpoint
CREATE TABLE ofc_import_staging.google_import_signals (
  -- DELETE replication keys must not identify the deleted household.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL UNIQUE REFERENCES public.families(id) ON DELETE CASCADE,
  import_id uuid NOT NULL,
  completed_at timestamptz NOT NULL
);
--> statement-breakpoint
ALTER TABLE ofc_import_staging.google_import_signals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON ofc_import_staging.google_import_signals FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE ofc_import_staging.google_import_signals SET SCHEMA public;
--> statement-breakpoint
DROP SCHEMA ofc_import_staging;
--> statement-breakpoint
GRANT SELECT ON public.google_import_signals TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.google_import_signals TO service_role;
--> statement-breakpoint
CREATE POLICY google_import_member ON public.google_import_signals FOR SELECT TO authenticated
USING ((SELECT public.session_trusted()) AND EXISTS (
  SELECT FROM public.family_users u
  WHERE u.user_id = (SELECT auth.uid()) AND u.family_id = google_import_signals.family_id
    AND (u.role IN ('owner','editor') OR (u.role = 'viewer' AND EXISTS (
      SELECT FROM public.babysitter_access_profiles p
      JOIN public.family_members m ON m.family_id = p.family_id AND m.id = u.family_member_id
      WHERE p.family_user_id = u.id AND p.family_id = u.family_id AND m.active
        AND m.role = 'caregiver' AND m.removed_at IS NULL
    )))
));
--> statement-breakpoint
ALTER PUBLICATION supabase_realtime ADD TABLE public.google_import_signals;
