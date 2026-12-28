-- Minimal stand-ins for the existing tables and helpers the staged push migration relies on.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE auth.sessions (id uuid PRIMARY KEY, not_after timestamptz, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
CREATE TABLE public.families (id uuid PRIMARY KEY, timesheets_enabled boolean NOT NULL DEFAULT true);
CREATE TABLE public.family_members (id uuid PRIMARY KEY, family_id uuid NOT NULL, role text NOT NULL DEFAULT 'caregiver', active boolean NOT NULL DEFAULT true, removed_at timestamptz, timesheets_enabled boolean NOT NULL DEFAULT true, timesheet_emails_enabled boolean NOT NULL DEFAULT true);
CREATE TABLE public.family_users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL, family_member_id uuid);
CREATE TABLE public.caregiver_workspaces (user_id uuid PRIMARY KEY);
CREATE TABLE public.timesheets (id uuid PRIMARY KEY, family_id uuid NOT NULL, family_member_id uuid NOT NULL, status text NOT NULL DEFAULT 'draft', submitted_at timestamptz, reviewed_at timestamptz);
CREATE TABLE public.timesheet_settings (family_id uuid PRIMARY KEY, notify_ready boolean NOT NULL DEFAULT true, notify_reminder boolean NOT NULL DEFAULT true, notify_owner_submit boolean NOT NULL DEFAULT true, notify_correction boolean NOT NULL DEFAULT true, notify_approved boolean NOT NULL DEFAULT true);
CREATE TABLE public.timesheet_notification_preferences (user_id uuid NOT NULL, family_id uuid NOT NULL, event text NOT NULL, email boolean NOT NULL, push boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (family_id, user_id, event));
CREATE TABLE public.deleting_accounts (user_id uuid PRIMARY KEY);
CREATE FUNCTION public.session_trusted() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public.account_deletion_blocked(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.deleting_accounts WHERE user_id = _user_id) $$;

CREATE TABLE public.babysitter_access_profiles (family_user_id uuid PRIMARY KEY, family_id uuid NOT NULL);
CREATE FUNCTION public.session_trusted_for(_user_id uuid, _session_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN EXISTS (SELECT 1 FROM auth.sessions WHERE user_id=_user_id AND id::text=_session_id) THEN 'trusted' ELSE 'revoked' END
$$;
