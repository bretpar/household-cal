-- Disposable PostgreSQL only. Reproduce public defaults and 0109's live exposure.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE sandbox_exec BYPASSRLS;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT current_setting('fixture.uid',true)::uuid $$;
CREATE FUNCTION public.session_trusted() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT current_setting('fixture.trusted',true)::boolean $$;
CREATE TABLE public.family_users(id uuid PRIMARY KEY, family_id uuid, user_id uuid, role text,
  family_member_id uuid, UNIQUE(family_id,user_id));
CREATE TABLE public.family_members(id uuid PRIMARY KEY, family_id uuid, role text, active boolean,
  removed_at timestamptz, timesheets_enabled boolean);
CREATE TABLE public.babysitter_access_profiles(family_id uuid, family_user_id uuid);
GRANT SELECT,UPDATE ON public.family_users TO service_role;
GRANT SELECT ON public.family_members,public.babysitter_access_profiles TO service_role;
INSERT INTO public.family_users VALUES
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','owner',NULL),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','viewer','00000000-0000-4000-8000-000000000005'),
 ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','owner',NULL);
INSERT INTO public.family_members VALUES ('00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','caregiver',true,NULL,true);
INSERT INTO public.babysitter_access_profiles VALUES ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000012');
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT ON TABLES TO sandbox_exec;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated;
