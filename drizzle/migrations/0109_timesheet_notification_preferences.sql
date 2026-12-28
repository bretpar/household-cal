-- Each person's own Email/Push choice per timesheet event in one household.
-- No row = not chosen yet: the app keeps using the earlier household and caregiver email switches,
-- so nothing is turned on by this change. Rows are written only by server code after authorization.
CREATE TABLE public.timesheet_notification_preferences (
  user_id uuid NOT NULL,
  family_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('submitted', 'resubmitted', 'ready', 'reminder', 'correction', 'approved')),
  email boolean NOT NULL,
  push boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, user_id, event),
  -- Choices disappear with the household membership (leaving, removal or account deletion).
  FOREIGN KEY (family_id, user_id) REFERENCES public.family_users (family_id, user_id) ON DELETE CASCADE
);
CREATE INDEX timesheet_notification_preferences_user_idx ON public.timesheet_notification_preferences (user_id);

GRANT SELECT ON public.timesheet_notification_preferences TO authenticated;
GRANT ALL ON public.timesheet_notification_preferences TO service_role;

ALTER TABLE public.timesheet_notification_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read their own timesheet notification preferences" ON public.timesheet_notification_preferences
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY trusted_session_required ON public.timesheet_notification_preferences AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.session_trusted())) WITH CHECK ((SELECT public.session_trusted()));
