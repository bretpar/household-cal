-- Enroll once on first eligibility. The public table remains the only gate.
-- Keep a private marker so later membership changes cannot undo a pause.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE schedule_private.enrollments (
  family_id uuid PRIMARY KEY REFERENCES public.families(id) ON DELETE CASCADE,
  pilot boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
ALTER TABLE schedule_private.enrollments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON schedule_private.enrollments FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION schedule_private.enroll_schedule_household()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO schedule_private.enrollments (family_id)
  VALUES (NEW.family_id) ON CONFLICT (family_id) DO NOTHING;
  IF FOUND THEN
    INSERT INTO public.schedule_agreement_households (family_id)
    VALUES (NEW.family_id) ON CONFLICT (family_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION schedule_private.enroll_schedule_household() FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE TRIGGER schedule_enroll_household
AFTER INSERT OR UPDATE OF role, family_id, user_id ON public.family_users
FOR EACH ROW WHEN (NEW.role IN ('owner','editor') AND NEW.user_id IS NOT NULL)
EXECUTE FUNCTION schedule_private.enroll_schedule_household();
--> statement-breakpoint
INSERT INTO schedule_private.enrollments (family_id, pilot)
SELECT family_id, true FROM public.schedule_agreement_households;
--> statement-breakpoint
WITH enrolled AS (
  INSERT INTO schedule_private.enrollments (family_id)
  SELECT DISTINCT family_id FROM public.family_users
  WHERE role IN ('owner','editor') AND user_id IS NOT NULL
  ON CONFLICT (family_id) DO NOTHING RETURNING family_id
)
INSERT INTO public.schedule_agreement_households (family_id)
SELECT family_id FROM enrolled ON CONFLICT (family_id) DO NOTHING;
