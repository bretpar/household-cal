-- PROPOSED, NOT APPLIED. Guest (anonymous) account restrictions, Phase 1 (reviewed for Phase 2 conversion).
-- Apply only after separate approval (one Cloud database serves preview and production).
-- Guest status is read from auth.users.is_anonymous (written only by Auth), not profiles,
-- email_confirmed_at or the authenticated role. Service-role handlers are guarded in app code
-- (requireVerifiedAccount / assertGuestMayCreateHousehold).

CREATE OR REPLACE FUNCTION public.is_guest_account(_uid uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Guest = anonymous, or a former guest whose server verification is not recorded yet.
  -- Matches guestStateOf() in src/lib/account-verification.server.ts. Existing accounts have
  -- neither marker, so they are unaffected.
  SELECT COALESCE((SELECT u.is_anonymous
      OR (COALESCE(u.raw_app_meta_data->>'ofc_guest', '') = 'true' AND u.raw_app_meta_data->>'ofc_verified_at' IS NULL)
    FROM auth.users u WHERE u.id = _uid), true)
$$;
REVOKE ALL ON FUNCTION public.is_guest_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_guest_account(uuid) TO authenticated, service_role;

-- Restrictive policies: guests can never write these directly, whatever other policies allow.
CREATE POLICY guest_no_invitations ON public.family_invitations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_guest_account());
CREATE POLICY guest_no_join ON public.family_users AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_guest_account());
CREATE POLICY guest_no_google ON public.google_connections AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_guest_account()) WITH CHECK (NOT public.is_guest_account());
CREATE POLICY guest_no_external_sources ON public.calendar_sources AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (provider = 'local' OR NOT public.is_guest_account());
CREATE POLICY guest_no_email_schedules ON public.email_schedules AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_guest_account()) WITH CHECK (NOT public.is_guest_account());
CREATE POLICY guest_no_timesheets ON public.timesheets AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_guest_account()) WITH CHECK (NOT public.is_guest_account());
CREATE POLICY guest_no_timesheet_entries ON public.timesheet_entries AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_guest_account()) WITH CHECK (NOT public.is_guest_account());

-- Service-role-safe backstops (triggers run for every writer).
CREATE OR REPLACE FUNCTION public.guard_guest_membership() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_guest_account(NEW.user_id) THEN
    -- One private household, as its owner; never joining another household.
    IF NEW.role <> 'owner' OR EXISTS (SELECT 1 FROM public.family_users WHERE user_id = NEW.user_id AND id <> NEW.id)
       OR EXISTS (SELECT 1 FROM public.family_users WHERE family_id = NEW.family_id AND user_id <> NEW.user_id) THEN
      RAISE EXCEPTION 'Guest accounts can have one private household';
    END IF;
  END IF;
  -- Nobody can be added to a guest's household.
  IF EXISTS (SELECT 1 FROM public.family_users f WHERE f.family_id = NEW.family_id AND f.user_id <> NEW.user_id AND public.is_guest_account(f.user_id)) THEN
    RAISE EXCEPTION 'This household belongs to an unverified account';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_guest_membership BEFORE INSERT OR UPDATE OF family_id, user_id, role ON public.family_users
  FOR EACH ROW EXECUTE FUNCTION public.guard_guest_membership();

-- Guest quota: bounded private events per guest household (abuse protection).
CREATE OR REPLACE FUNCTION public.guard_guest_event_quota() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.family_users f WHERE f.family_id = NEW.family_id AND public.is_guest_account(f.user_id))
     AND (SELECT count(*) FROM public.events e WHERE e.family_id = NEW.family_id) >= 2000 THEN
    RAISE EXCEPTION 'Guest households are limited to 2000 events. Secure your account to add more.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_guest_event_quota BEFORE INSERT ON public.events FOR EACH ROW EXECUTE FUNCTION public.guard_guest_event_quota();
