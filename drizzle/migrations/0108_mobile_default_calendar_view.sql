ALTER TABLE public.user_preferences
  ADD COLUMN default_calendar_view_mobile text
  CONSTRAINT user_preferences_default_calendar_view_mobile_check
  CHECK (default_calendar_view_mobile IS NULL OR default_calendar_view_mobile IN ('day', 'week', 'month'));

COMMENT ON COLUMN public.user_preferences.default_calendar_view_mobile IS
  'Phone-sized default calendar view. NULL = not chosen separately yet; the phone uses default_calendar_view.';
