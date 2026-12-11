CREATE TABLE IF NOT EXISTS public.apple_authorization_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  apple_sub text NOT NULL,
  encrypted_code text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.apple_authorization_codes TO service_role;
ALTER TABLE public.apple_authorization_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY trusted_session_required ON public.apple_authorization_codes AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.session_trusted()));
REVOKE ALL ON public.apple_authorization_codes FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_account_data(_user_id uuid, _email text, _transfers jsonb, _delete_households uuid[], _attempt_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m record;
  other_owners int;
  other_members int;
  target uuid;
  em text := nullif(lower(trim(coalesce(_email, ''))), '');
  actions jsonb := '[]'::jsonb;
  a jsonb;
  job_status text;
  job_attempt_id uuid;
BEGIN
  IF _user_id IS NULL OR _attempt_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'attempt_id_required');
  END IF;

  SELECT status, attempt_id INTO job_status, job_attempt_id
   FROM public.account_deletion_jobs WHERE user_id = _user_id FOR UPDATE;
  IF job_status IS NULL OR job_status NOT IN ('pending','data_removed') OR job_attempt_id IS DISTINCT FROM _attempt_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'attempt_mismatch');
  END IF;

  PERFORM 1 FROM public.families f
   WHERE f.id IN (SELECT family_id FROM public.family_users WHERE user_id = _user_id)
   ORDER BY f.id FOR UPDATE;
  PERFORM 1 FROM public.family_users
   WHERE family_id IN (SELECT family_id FROM public.family_users WHERE user_id = _user_id)
   ORDER BY id FOR UPDATE;

  FOR m IN SELECT family_id, role FROM public.family_users WHERE user_id = _user_id ORDER BY family_id LOOP
    SELECT count(*) FILTER (WHERE role = 'owner'), count(*) INTO other_owners, other_members
      FROM public.family_users WHERE family_id = m.family_id AND user_id <> _user_id;

    IF m.role <> 'owner' OR other_owners > 0 THEN
      actions := actions || jsonb_build_object('family_id', m.family_id, 'kind', 'leave');
    ELSIF other_members = 0 THEN
      IF NOT (m.family_id = ANY(coalesce(_delete_households, '{}'))) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'needs_delete_confirmation', 'family_id', m.family_id);
      END IF;
      actions := actions || jsonb_build_object('family_id', m.family_id, 'kind', 'delete');
    ELSE
      BEGIN
        target := nullif(_transfers ->> m.family_id::text, '')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN target := NULL;
      END;
      IF target IS NULL OR target = _user_id OR NOT EXISTS (
        SELECT 1 FROM public.family_users WHERE family_id = m.family_id AND user_id = target
      ) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'needs_transfer', 'family_id', m.family_id);
      END IF;
      actions := actions || jsonb_build_object('family_id', m.family_id, 'kind', 'transfer', 'to', target);
    END IF;
  END LOOP;

  FOR a IN SELECT * FROM jsonb_array_elements(actions) LOOP
    IF a->>'kind' = 'delete' THEN
      DELETE FROM public.families WHERE id = (a->>'family_id')::uuid;
    ELSE
      IF a->>'kind' = 'transfer' THEN
        UPDATE public.family_users SET role = 'owner'
         WHERE family_id = (a->>'family_id')::uuid AND user_id = (a->>'to')::uuid;
      END IF;
      DELETE FROM public.family_users WHERE family_id = (a->>'family_id')::uuid AND user_id = _user_id;
    END IF;
  END LOOP;

  UPDATE public.email_schedules SET created_by = NULL WHERE created_by = _user_id;
  UPDATE public.events SET created_by = NULL WHERE created_by = _user_id;
  UPDATE public.families SET created_by = NULL WHERE created_by = _user_id;
  UPDATE public.google_connections SET connected_by = NULL WHERE connected_by = _user_id;
  UPDATE public.family_invitations SET invited_by = NULL WHERE invited_by = _user_id;
  DELETE FROM public.family_invitations WHERE accepted_by = _user_id OR (em IS NOT NULL AND lower(email) = em);
  DELETE FROM public.email_schedule_recipients WHERE user_id = _user_id OR (em IS NOT NULL AND lower(email) = em);
  DELETE FROM public.native_auth_handoffs WHERE user_id = _user_id;
  DELETE FROM public.user_preferences WHERE user_id = _user_id;
  DELETE FROM public.profiles WHERE id = _user_id;

  UPDATE public.account_deletion_jobs SET status = 'data_removed', lease_expires_at = NULL
   WHERE user_id = _user_id AND status IN ('pending','data_removed') AND attempt_id = _attempt_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'attempt_mismatch'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.delete_account_data(uuid,text,jsonb,uuid[],uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account_data(uuid,text,jsonb,uuid[],uuid) TO service_role;

-- Rollout compatibility for the currently published candidate. New code always
-- supplies its own attempt id to the five-argument function above.
CREATE OR REPLACE FUNCTION public.delete_account_data(_user_id uuid, _email text, _transfers jsonb, _delete_households uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_attempt uuid;
BEGIN
  SELECT attempt_id INTO current_attempt FROM public.account_deletion_jobs WHERE user_id = _user_id;
  RETURN public.delete_account_data(_user_id, _email, _transfers, _delete_households, current_attempt);
END $$;
REVOKE ALL ON FUNCTION public.delete_account_data(uuid,text,jsonb,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account_data(uuid,text,jsonb,uuid[]) TO service_role;
COMMENT ON FUNCTION public.delete_account_data(uuid,text,jsonb,uuid[]) IS 'DEPRECATED: rollout compatibility only; callers must supply the five-argument attempt fence.';