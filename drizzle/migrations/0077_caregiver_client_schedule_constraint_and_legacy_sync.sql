ALTER TABLE public.caregiver_clients
  ADD COLUMN timesheet_schedule_customized boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.caregiver_clients.timesheet_schedule_customized IS 'TRANSITIONAL: true once the per-family editor saved this schedule; legacy workspace saves never overwrite it.';

-- Re-sync uncustomized contacts with any legacy workspace save made after the 0076 backfill.
UPDATE public.caregiver_clients c
SET timesheet_frequency = w.timesheet_frequency,
    timesheet_anchor = CASE WHEN w.timesheet_frequency = 'monthly' THEN NULL ELSE w.timesheet_anchor END
FROM public.caregiver_workspaces w
WHERE w.user_id = c.user_id
  AND NOT c.timesheet_schedule_customized
  AND w.timesheet_frequency IN ('weekly','biweekly','monthly')
  AND (w.timesheet_frequency = 'monthly' OR w.timesheet_anchor IS NOT NULL);

UPDATE public.caregiver_clients SET timesheet_anchor = NULL
WHERE timesheet_anchor IS NOT NULL AND (timesheet_frequency IS NULL OR timesheet_frequency = 'monthly');

ALTER TABLE public.caregiver_clients DROP CONSTRAINT caregiver_clients_timesheet_schedule_valid;
ALTER TABLE public.caregiver_clients
  ADD CONSTRAINT caregiver_clients_timesheet_schedule_valid CHECK (
    COALESCE(
      (timesheet_frequency IS NULL AND timesheet_anchor IS NULL)
      OR (timesheet_frequency = 'monthly' AND timesheet_anchor IS NULL)
      OR (timesheet_frequency IN ('weekly','biweekly') AND timesheet_anchor IS NOT NULL),
      false)
  );

-- TRANSITIONAL: legacy frontends save the schedule on the workspace; copy it to uncustomized contacts only.
CREATE OR REPLACE FUNCTION public.caregiver_legacy_schedule_to_clients()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.timesheet_frequency IN ('weekly','biweekly','monthly')
     AND (NEW.timesheet_frequency = 'monthly' OR NEW.timesheet_anchor IS NOT NULL) THEN
    UPDATE public.caregiver_clients
    SET timesheet_frequency = NEW.timesheet_frequency,
        timesheet_anchor = CASE WHEN NEW.timesheet_frequency = 'monthly' THEN NULL ELSE NEW.timesheet_anchor END
    WHERE user_id = NEW.user_id AND NOT timesheet_schedule_customized;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.caregiver_legacy_schedule_to_clients() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER caregiver_legacy_schedule_to_clients
AFTER UPDATE OF timesheet_frequency, timesheet_anchor ON public.caregiver_workspaces
FOR EACH ROW
WHEN (OLD.timesheet_frequency IS DISTINCT FROM NEW.timesheet_frequency OR OLD.timesheet_anchor IS DISTINCT FROM NEW.timesheet_anchor)
EXECUTE FUNCTION public.caregiver_legacy_schedule_to_clients();