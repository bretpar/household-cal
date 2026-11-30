UPDATE public.caregiver_clients SET timesheet_frequency = NULL, timesheet_anchor = NULL
WHERE timesheet_anchor IS NOT NULL AND NOT (timesheet_anchor BETWEEN DATE '2000-01-01' AND DATE '2099-12-31');

ALTER TABLE public.caregiver_clients DROP CONSTRAINT caregiver_clients_timesheet_schedule_valid;
ALTER TABLE public.caregiver_clients
  ADD CONSTRAINT caregiver_clients_timesheet_schedule_valid CHECK (
    COALESCE(
      (timesheet_frequency IS NULL AND timesheet_anchor IS NULL)
      OR (timesheet_frequency = 'monthly' AND timesheet_anchor IS NULL)
      OR (timesheet_frequency IN ('weekly','biweekly') AND timesheet_anchor BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'),
      false)
  );

ALTER TABLE public.caregiver_workspaces
  ADD CONSTRAINT caregiver_workspaces_timesheet_anchor_range CHECK (
    COALESCE(timesheet_anchor BETWEEN DATE '2000-01-01' AND DATE '2099-12-31', false)
  ) NOT VALID;

CREATE OR REPLACE FUNCTION public.caregiver_legacy_schedule_to_clients()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.timesheet_frequency = 'monthly'
     OR (NEW.timesheet_frequency IN ('weekly','biweekly')
         AND COALESCE(NEW.timesheet_anchor BETWEEN DATE '2000-01-01' AND DATE '2099-12-31', false)) THEN
    UPDATE public.caregiver_clients
    SET timesheet_frequency = NEW.timesheet_frequency,
        timesheet_anchor = CASE WHEN NEW.timesheet_frequency = 'monthly' THEN NULL ELSE NEW.timesheet_anchor END
    WHERE user_id = NEW.user_id AND NOT timesheet_schedule_customized;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.caregiver_legacy_schedule_to_clients() FROM PUBLIC, anon, authenticated;