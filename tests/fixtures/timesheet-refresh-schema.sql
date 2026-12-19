-- Minimal stand-in schema for exercising refresh_timesheet_atomic in tests.
-- Tables carry only the columns the timesheet functions read; helper functions
-- and the entry write guard are copied from the live definitions.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE public.families (id uuid PRIMARY KEY, timezone text);
CREATE TABLE public.timesheet_settings (family_id uuid PRIMARY KEY, frequency text, anchor_date date, semimonthly_first_end integer);
CREATE TABLE public.family_members (id uuid PRIMARY KEY, family_id uuid, name text, timesheet_start_date date, timesheets_enabled boolean DEFAULT true, role text DEFAULT 'caregiver');
CREATE TABLE public.family_users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid, user_id uuid, role text, family_member_id uuid);
CREATE TABLE public.events (id uuid PRIMARY KEY, start_at timestamptz, recurrence_rule text, recurrence_until date, excluded_dates date[] DEFAULT '{}',
  split_from_event_id uuid, split_from_date date, created_at timestamptz DEFAULT now());
CREATE TABLE public.timesheets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), family_id uuid, family_member_id uuid, caregiver_name text,
  period_start date, period_end date, status text NOT NULL DEFAULT 'draft', submitted_at timestamptz, reviewed_at timestamptz, closed_at timestamptz, reviewed_by uuid, parent_note text, snapshot jsonb, submitted_snapshot jsonb, owner_edited_at timestamptz, owner_edited_by uuid, updated_at timestamptz DEFAULT now());
CREATE TABLE public.timesheet_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), timesheet_id uuid REFERENCES public.timesheets(id) ON DELETE CASCADE,
  family_id uuid, event_id uuid REFERENCES public.events(id) ON DELETE SET NULL, occurrence_key text, work_date date, scheduled_title text,
  scheduled_start timestamptz, scheduled_end timestamptz, actual_start timestamptz, actual_end timestamptz, is_manual boolean NOT NULL DEFAULT false,
  note text, caregiver_actual_start timestamptz, caregiver_actual_end timestamptz, caregiver_note text, owner_edited_at timestamptz, owner_edited_by uuid, actual_time_confirmed boolean NOT NULL DEFAULT false, paid_hours numeric, paid_note text,
  schedule_conflict_at timestamptz, schedule_conflict_reason text, CHECK (actual_end > actual_start), UNIQUE (timesheet_id, occurrence_key));

CREATE FUNCTION public.lock_timesheet_household(_family uuid) RETURNS void LANGUAGE sql SET search_path TO 'public' AS $f$
  SELECT pg_advisory_xact_lock(hashtextextended('timesheets:' || _family::text, 0));
$f$;

CREATE FUNCTION public.timesheet_lineage_keys(_event uuid, _work_date date, _tz text) RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE ev record; d date := _work_date; cur uuid := _event; keys text[] := '{}'; guard integer := 0;
BEGIN
  LOOP
    SELECT id, split_from_event_id, split_from_date, (start_at AT TIME ZONE _tz)::date AS sd INTO ev FROM public.events WHERE id = cur;
    EXIT WHEN ev.id IS NULL OR ev.split_from_event_id IS NULL OR ev.split_from_date IS NULL OR guard >= 25;
    d := d - (ev.sd - ev.split_from_date);
    cur := ev.split_from_event_id;
    keys := keys || (cur::text || ':' || d::text);
    guard := guard + 1;
  END LOOP;
  RETURN keys;
END $f$;

CREATE FUNCTION public.timesheet_entry_duplicate_classification(_entry uuid, _tz text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE y public.timesheet_entries; t public.timesheets; ev public.events; keys text[];
BEGIN
  SELECT * INTO y FROM public.timesheet_entries WHERE id=_entry;
  IF y.id IS NULL OR y.is_manual OR y.event_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.timesheets WHERE id=y.timesheet_id;
  SELECT * INTO ev FROM public.events WHERE id=y.event_id;
  keys := public.timesheet_lineage_keys(y.event_id,y.work_date,_tz);
  IF EXISTS (SELECT 1 FROM public.timesheet_entries f JOIN public.timesheets ft ON ft.id=f.timesheet_id
    WHERE ft.family_id=t.family_id AND ft.family_member_id=t.family_member_id AND ft.id<>t.id AND ft.status NOT IN ('draft','needs_correction')
      AND ((f.event_id=y.event_id AND ev.recurrence_rule IS NULL) OR f.occurrence_key=ANY(keys))) THEN RETURN 'proven'; END IF;
  IF EXISTS (SELECT 1 FROM public.timesheet_entries f JOIN public.timesheets ft ON ft.id=f.timesheet_id LEFT JOIN public.events fe ON fe.id=f.event_id
    WHERE ft.family_id=t.family_id AND ft.family_member_id=t.family_member_id AND ft.id<>t.id AND ft.status NOT IN ('draft','needs_correction')
      AND f.occurrence_key IS DISTINCT FROM y.occurrence_key
      AND ((coalesce(f.scheduled_start,f.actual_start) IS NOT NULL AND coalesce(f.scheduled_end,f.actual_end) IS NOT NULL AND y.scheduled_start IS NOT NULL AND y.scheduled_end IS NOT NULL AND tstzrange(coalesce(f.scheduled_start,f.actual_start),coalesce(f.scheduled_end,f.actual_end)) && tstzrange(y.scheduled_start,y.scheduled_end))
        OR (ev.split_from_event_id IS NULL AND f.event_id IS DISTINCT FROM y.event_id AND abs(f.work_date-y.work_date)<=7
          AND ev.created_at>coalesce(ft.submitted_at,ft.reviewed_at,ft.closed_at,ft.updated_at)
          AND (fe.id IS NULL OR f.work_date::text=ANY(fe.excluded_dates::text[]) OR (fe.recurrence_rule IS NOT NULL AND fe.recurrence_until IS NOT NULL AND fe.recurrence_until<f.work_date))))) THEN RETURN 'suspected'; END IF;
  RETURN NULL;
END $f$;

CREATE FUNCTION public.guard_timesheet_entry_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t public.timesheets; sid uuid; fam uuid;
BEGIN
  sid:=CASE WHEN TG_OP='DELETE' THEN OLD.timesheet_id ELSE NEW.timesheet_id END;
  fam:=CASE WHEN TG_OP='DELETE' THEN OLD.family_id ELSE NEW.family_id END;
  PERFORM public.lock_timesheet_household(fam);
  SELECT * INTO t FROM public.timesheets WHERE id=sid FOR UPDATE;
  IF t.id IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Timesheet not found';
  END IF;
  IF TG_OP<>'DELETE' AND NEW.family_id<>t.family_id THEN RAISE EXCEPTION 'Entry must belong to the timesheet household'; END IF;
  IF TG_OP='UPDATE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=extract(epoch FROM (OLD.actual_end-OLD.actual_start))/3600
     AND NOT (NEW.timesheet_id=OLD.timesheet_id AND NEW.actual_start IS NOT DISTINCT FROM OLD.actual_start AND NEW.actual_end IS NOT DISTINCT FROM OLD.actual_end
       AND NEW.note IS NOT DISTINCT FROM OLD.note AND NEW.paid_hours IS NOT DISTINCT FROM OLD.paid_hours AND NEW.paid_note IS NOT DISTINCT FROM OLD.paid_note
       AND NEW.actual_time_confirmed IS NOT DISTINCT FROM OLD.actual_time_confirmed)
     AND NOT (NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at
       AND NEW.owner_edited_by IS NOT NULL AND EXISTS(SELECT 1 FROM public.family_users WHERE family_id=t.family_id AND user_id=NEW.owner_edited_by AND role='owner')
       AND NEW.timesheet_id=OLD.timesheet_id AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
       AND NEW.occurrence_key IS NOT DISTINCT FROM OLD.occurrence_key AND NEW.work_date=OLD.work_date
       AND NEW.scheduled_title IS NOT DISTINCT FROM OLD.scheduled_title AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end) THEN
    RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
  END IF;
  IF TG_OP='DELETE' AND coalesce(OLD.paid_hours,0)>0 AND OLD.paid_hours+0.005>=extract(epoch FROM (OLD.actual_end-OLD.actual_start))/3600 THEN
    RAISE EXCEPTION 'Fully paid entries can''t be changed by caregivers';
  END IF;
  IF t.status NOT IN ('draft','needs_correction') THEN
    IF TG_OP='UPDATE' AND t.status IN ('submitted','approved') AND NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at
       AND NEW.owner_edited_by IS NOT NULL AND EXISTS(SELECT 1 FROM public.family_users WHERE family_id=t.family_id AND user_id=NEW.owner_edited_by AND role='owner')
       AND NEW.timesheet_id=OLD.timesheet_id AND NEW.event_id IS NOT DISTINCT FROM OLD.event_id
       AND NEW.occurrence_key IS NOT DISTINCT FROM OLD.occurrence_key AND NEW.work_date=OLD.work_date
       AND NEW.scheduled_title IS NOT DISTINCT FROM OLD.scheduled_title AND NEW.scheduled_start IS NOT DISTINCT FROM OLD.scheduled_start AND NEW.scheduled_end IS NOT DISTINCT FROM OLD.scheduled_end THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Finalized timesheet entries cannot be refreshed or deleted';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER timesheet_entries_guard_write BEFORE INSERT OR DELETE OR UPDATE ON public.timesheet_entries FOR EACH ROW EXECUTE FUNCTION public.guard_timesheet_entry_write();
