ALTER TABLE public.caregiver_clients
  ADD COLUMN timesheet_frequency text,
  ADD COLUMN timesheet_anchor date;
ALTER TABLE public.caregiver_clients
  ADD CONSTRAINT caregiver_clients_timesheet_schedule_valid CHECK (
    timesheet_frequency IS NULL
    OR timesheet_frequency = 'monthly'
    OR (timesheet_frequency IN ('weekly','biweekly') AND timesheet_anchor IS NOT NULL)
  );
UPDATE public.caregiver_clients c
SET timesheet_frequency = w.timesheet_frequency,
    timesheet_anchor = CASE WHEN w.timesheet_frequency = 'monthly' THEN NULL ELSE w.timesheet_anchor END
FROM public.caregiver_workspaces w
WHERE w.user_id = c.user_id
  AND c.timesheet_frequency IS NULL
  AND w.timesheet_frequency IN ('weekly','biweekly','monthly');