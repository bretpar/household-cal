import { useEffect, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, format } from "date-fns";
import { Baby, CalendarDays, ChevronDown, Repeat2 } from "lucide-react";


import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LocationAutocomplete } from "@/components/LocationAutocomplete";
import { TimeField } from "@/components/TimeField";
import { CreateEventCategoryDialog } from "@/components/EventCategoryEditor";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import {
  SelectGroup,
  SelectLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { groupCaregivers } from "@/lib/caregiver-groups";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { endAfterStartChange } from "@/lib/event-duration";
import { workInput, workInputInstant, workInputInstants, workOffset } from "@/lib/caregiver-timezone";
import type { EventDraft } from "@/lib/calendar-store";
import type { EventClipboard } from "@/lib/event-clipboard";
import {
  categoryAppearance,
  eventTypeForCategoryName,
  UNCATEGORIZED_APPEARANCE,
  UNCATEGORIZED_LABEL,
  resolvedCategoryId,
  UNCATEGORIZED_VALUE,
  canAddCategory,
  type EventCategory,
} from "@/lib/event-categories";

/** Select needs a non-empty value for the system Uncategorized state. */
import { useCalendar } from "@/lib/calendar-store";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getShiftSettings } from "@/lib/babysitter-shifts.functions";
import type { ShiftAssignment } from "@/lib/calendar-ops";
import {
  RECURRENCE_OPTIONS,
  WEEKDAY_CODES,
  parseRecurrenceRule,
  withRecurrenceCount,
  type CalendarSource,
  canManageBabysitterNeeded,
  type EventType,
  type MemberId,
  type Occurrence,
  type WeekdayCode,
  isWritableDestination,
} from "@/lib/family-data";

export type RecurrenceEndMode = "on" | "count" | "never";

export interface EventFormState {
  timezone?: string;
  title: string;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  startInstant?: string;
  endInstant?: string;
  allDay: boolean;
  members: MemberId[];
  eventType: EventType;
  /** household category id, or null for the system Uncategorized state */
  categoryId: string | null;
  recurrence: string;
  /** How the series stops. Defaults to an explicit end date. */
  recurrenceEnd: RecurrenceEndMode;
  /** yyyy-MM-dd, used when recurrenceEnd is "on". */
  recurrenceUntil: string;
  /** Occurrence count, used when recurrenceEnd is "count". */
  recurrenceCount: number;
  /**
   * Weekdays the Weekly frequency repeats on. Empty = the event's own weekday.
   * Event-level only: it never touches per-member attendance rules.
   */
  weeklyDays: WeekdayCode[];

  /** when on, each selected member gets their own weekdays inside the series */
  customizeDays: boolean;
  /** member id -> weekdays they take part in. Missing/empty = every occurrence. */
  memberWeekdays: Record<MemberId, WeekdayCode[]>;
  location: string;
  notes: string;
  babysitterNeeded: boolean;
  /** Which connected calendar the event lives on. null = the main calendar. */
  calendarSourceId: string | null;
  /**
   * Babysitter-calendar shift assignment. undefined = not a shift (field
   * hidden); null = shown but not chosen yet (blocks saving).
   */
  babysitter?: ShiftAssignment | null | undefined;
}

/** Sensible default end date: three months of repeats from the event day. */
export function defaultUntil(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const base = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  base.setMonth(base.getMonth() + 3);
  return format(base, "yyyy-MM-dd");
}

/** Weekday code (MO…SU) for a yyyy-MM-dd string. */
export function weekdayCodeFor(date: string): WeekdayCode | null {
  if (!date) return null;
  const day = new Date(`${date}T00:00`);
  if (Number.isNaN(day.getTime())) return null;
  return ORDERED_WEEKDAYS[(day.getDay() + 6) % 7] ?? null;
}

/** The weekdays a Weekly series lands on — defaults to the event's own weekday. */
export function effectiveWeeklyDays(state: EventFormState): WeekdayCode[] {
  if (state.weeklyDays.length > 0) {
    return ORDERED_WEEKDAYS.filter((d) => state.weeklyDays.includes(d));
  }
  const code = weekdayCodeFor(state.date);
  return code ? [code] : [];
}

/**
 * A blank form. When `useDateTime` is true the pressed time is carried over as
 * the start time (used by press-and-hold creation in Week/Day views).
 */
export function emptyFormState(defaultDate?: Date, useDateTime = false): EventFormState {
  const base = defaultDate ?? new Date();
  const date = format(base, "yyyy-MM-dd");
  const startTime = useDateTime ? format(base, "HH:mm") : "16:00";
  const end = useDateTime ? new Date(base.getTime() + 60 * 60 * 1000) : base;
  const endTime = useDateTime ? format(end, "HH:mm") : "17:00";
  return {
    title: "",
    date,
    endDate: useDateTime ? format(end, "yyyy-MM-dd") : date,
    startTime,
    endTime,
    allDay: false,
    members: [],
    eventType: "activity",
    categoryId: null,
    recurrence: "none",
    recurrenceEnd: "on",
    recurrenceUntil: defaultUntil(date),
    recurrenceCount: 10,
    weeklyDays: [],
    customizeDays: false,
    memberWeekdays: {},
    location: "",
    notes: "",
    babysitterNeeded: false,
    calendarSourceId: null,
  };
}

export function formStateFromOccurrence(occurrence: Occurrence): EventFormState {
  const { event, start, end } = occurrence;
  const baseRule = withRecurrenceCount(event.recurrence_rule, null);
  const match = RECURRENCE_OPTIONS.find((r) => r.rule === baseRule);
  const parsed = parseRecurrenceRule(event.recurrence_rule);
  const date = format(start, "yyyy-MM-dd");
  const memberWeekdays: Record<MemberId, WeekdayCode[]> = {};
  for (const p of event.participants) {
    if (p.weekdays && p.weekdays.length > 0) memberWeekdays[p.member_id] = [...p.weekdays];
  }
  const perPerson = Object.keys(memberWeekdays).length > 0;
  const end_mode: RecurrenceEndMode = event.recurrence_until
    ? "on"
    : parsed?.count
      ? "count"
      : "never";
  // A plain weekly rule with BYDAY is the simple multi-weekday case; only
  // per-person weekday rules mean the advanced Custom schedule.
  const weeklyByDay =
    !perPerson && !match && parsed?.freq === "WEEKLY" && parsed.interval === 1 && parsed.byDay
      ? (parsed.byDay.filter((d) => ORDERED_WEEKDAYS.includes(d as WeekdayCode)) as WeekdayCode[])
      : [];
  const recurrence = match?.id
    ? match.id
    : weeklyByDay.length > 0
      ? "weekly"
      : event.recurrence_rule
        ? "custom"
        : "none";
  return {
    ...(event.work_timezone ? { timezone: event.work_timezone } : {}),
    title: event.title,
    date,
    endDate: format(end, "yyyy-MM-dd"),
    startTime: format(start, "HH:mm"),
    endTime: format(end, "HH:mm"),
    startInstant: start.toISOString(),
    endInstant: end.toISOString(),
    allDay: event.all_day,
    members: [...event.member_ids],
    eventType: event.event_type,
    categoryId: event.category_id ?? null,
    recurrence,
    recurrenceEnd: end_mode,
    recurrenceUntil: event.recurrence_until ?? defaultUntil(date),
    recurrenceCount: parsed?.count ?? 10,
    weeklyDays: weeklyByDay,
    customizeDays: perPerson,
    memberWeekdays,
    location: event.location ?? "",
    notes: event.notes ?? "",
    babysitterNeeded: event.babysitter_needed === true,
    calendarSourceId: event.calendar_source_id ?? null,
    // Editing never re-applies the household default caregiver. Legacy unassigned
    // childcare stays explicitly unassigned instead of looking like a new empty choice.
    babysitter: event.shift_assignment ?? { kind: "none" },
  };
}


/** Copied details + the newly chosen day. Never a recurring series by default. */
export function formStateFromClipboard(clip: EventClipboard, date: Date): EventFormState {
  const day = format(date, "yyyy-MM-dd");
  return {
    title: clip.title,
    date: day,
    endDate: format(addDays(new Date(`${day}T00:00`), clip.endDayOffset), "yyyy-MM-dd"),
    startTime: clip.startTime,
    endTime: clip.endTime,
    allDay: clip.allDay,
    members: [...clip.members],
    eventType: clip.eventType,
    categoryId: clip.categoryId ?? null,
    recurrence: "none",
    recurrenceEnd: "on",
    recurrenceUntil: defaultUntil(day),
    recurrenceCount: 10,
    weeklyDays: [],
    customizeDays: false,

    memberWeekdays: {},
    location: clip.location,
    notes: clip.notes,
    babysitterNeeded: clip.babysitterNeeded,
    calendarSourceId: clip.calendar_source_id ?? null,
  };
}

function combine(date: string, time: string) {
  return new Date(`${date}T${time || "00:00"}`).toISOString();
}
function formInstant(state: EventFormState, endpoint: "start" | "end") {
  const date = endpoint === "start" ? state.date : state.endDate;
  const time = endpoint === "start" ? state.startTime : state.endTime;
  const original = endpoint === "start" ? state.startInstant : state.endInstant;
  if (state.timezone) return workInputInstant(`${date}T${time}`, state.timezone, original);
  if (original && format(new Date(original), "yyyy-MM-dd'T'HH:mm") === `${date}T${time}`) return original;
  return combine(date, time);
}

/**
 * Whole-series edits must keep the parent series' original start date: the
 * form prefills the clicked occurrence's date, and saving that verbatim would
 * re-anchor (and effectively truncate) the series. Only a date the user
 * explicitly changed (different from the occurrence's day) becomes the new
 * series anchor. Times, title, etc. still come from the form.
 */
export function stateForSeriesScope(
  state: EventFormState,
  occurrence: Occurrence,
): EventFormState {
  if (!occurrence.event.recurrence_rule) return state;
  const occurrenceDay = format(occurrence.start, "yyyy-MM-dd");
  // A date different from the occurrence's own day is an explicit series-start change.
  if (state.date !== occurrenceDay) return state;
  const parentDay = format(new Date(occurrence.event.start_at), "yyyy-MM-dd");
  if (parentDay === occurrenceDay) return state;
  const daySpan = differenceInCalendarDays(
    new Date(`${state.endDate}T00:00`),
    new Date(`${state.date}T00:00`),
  );
  return {
    ...state,
    date: parentDay,
    endDate: format(addDays(new Date(`${parentDay}T00:00`), daySpan), "yyyy-MM-dd"),
  };
}

function formattedPickerValue(type: "date" | "time", value: string): string {
  if (!value) return type === "date" ? "Choose date" : "Choose time";
  if (type === "date") {
    return format(new Date(`${value}T00:00`), "MMM d, yyyy");
  }
  const [hours = 0, minutes = 0] = value.split(":").map(Number);
  return format(new Date(2000, 0, 1, hours, minutes), "h:mm a");
}

/** Short on phones (so date + time share a row), full on larger screens. */
function formattedDateLabel(value: string): { short: string; long: string } {
  if (!value) return { short: "Choose date", long: "Choose date" };
  const day = new Date(`${value}T00:00`);
  return { short: format(day, "MMM d"), long: format(day, "MMM d, yyyy") };
}

function PickerDateLabel({ value }: { value: string }) {
  const { short, long } = formattedDateLabel(value);
  return (
    <span className="min-w-0 truncate">
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{long}</span>
    </span>
  );
}

function NativePickerField({
  id,
  type,
  value,
  onChange,
}: {
  id: string;
  type: "date" | "time";
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="group relative h-10 w-full min-w-0 max-w-full sm:h-11">
      <div
        aria-hidden="true"
        className="flex h-10 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border border-input bg-card px-3 text-base shadow-sm transition-colors group-focus-within:ring-1 group-focus-within:ring-ring sm:h-11 md:text-sm"
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-primary" />
        {type === "date" ? (
          <PickerDateLabel value={value} />
        ) : (
          <span className="min-w-0 truncate">{formattedPickerValue(type, value)}</span>
        )}
      </div>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 z-10 block h-full w-full cursor-pointer opacity-0"
      />
    </div>
  );
}

function useCoarsePointer() {
  const [coarse, setCoarse] = useState<boolean | null>(null);
  useEffect(() => {
    setCoarse(window.matchMedia("(pointer: coarse)").matches);
  }, []);
  return coarse;
}

/** Native date input on touch devices; an explicit calendar popover on desktop. */
function DatePickerField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const coarse = useCoarsePointer();
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(`${value}T00:00`) : undefined;

  if (coarse !== false) {
    return <NativePickerField id={id} type="date" value={value} onChange={onChange} />;
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className="h-10 w-full min-w-0 justify-start gap-2.5 rounded-xl bg-card px-3 text-left text-sm font-normal shadow-sm sm:h-11"
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <PickerDateLabel value={value} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="pointer-events-auto z-[70] w-auto p-0"
      >
        <Calendar
          mode="single"
          {...(selected ? { selected, defaultMonth: selected } : {})}
          onSelect={(date) => {
            if (!date) return;
            onChange(format(date, "yyyy-MM-dd"));
            setOpen(false);
          }}
          initialFocus
          className="pointer-events-auto p-3"
        />
      </PopoverContent>
    </Popover>
  );
}

/** null = every occurrence of the series, so an untouched person keeps the simple behavior. */
function allWeekdays(days: WeekdayCode[] | undefined): WeekdayCode[] | null {
  return days && days.length > 0 ? days : null;
}

const ORDERED_WEEKDAYS = WEEKDAY_CODES.map((w) => w.code);

/** Frequencies offered in the dropdown; others are legacy-only. */
const PRIMARY_RECURRENCE_IDS: string[] = ["daily", "weekly", "custom"];


/** Per-person days are always in play for the Custom schedule. */
export function usesPerPersonDays(state: EventFormState): boolean {
  return state.customizeDays || state.recurrence === "custom";
}

/**
 * The stored RRULE for a form state.
 *
 * "Custom" is a real weekly rule whose BYDAY is the union of the days people
 * were given, so School (B Mon–Thu, E Tue–Thu) stores
 * FREQ=WEEKLY;BYDAY=MO,TU,WE,TH and never the old "CUSTOM" placeholder — that
 * placeholder produced no local occurrences and an invalid Google RRULE.
 */
export function ruleForFormState(state: EventFormState): string | null {
  // per-person days are the source of truth for the weekday set, so a removed or
  // added person never leaves a weekday nobody attends in the stored rule.
  // The chosen frequency still wins: "Every 2 weeks" stays biweekly and
  // "Monthly" stays monthly — per-person days only refine weekly patterns.
  if (usesPerPersonDays(state)) {
    const union = new Set<WeekdayCode>();
    for (const id of state.members) {
      for (const day of state.memberWeekdays[id] ?? []) union.add(day);
    }
    const days = ORDERED_WEEKDAYS.filter((d) => union.has(d));
    if (days.length > 0) {
      const optionRule = RECURRENCE_OPTIONS.find((r) => r.id === state.recurrence)?.rule ?? null;
      if (state.recurrence === "custom" || state.recurrence === "weekly" || !optionRule) {
        return `FREQ=WEEKLY;BYDAY=${days.join(",")}`;
      }
      if (optionRule.includes("FREQ=WEEKLY")) {
        const base = optionRule.replace(/;BYDAY=[^;]*/, "");
        return `${base};BYDAY=${days.join(",")}`;
      }
      // non-weekly frequencies (monthly, yearly, daily) keep their own rule
      return optionRule;
    }
  }

  if (state.recurrence === "custom") {
    const days: WeekdayCode[] = [];
    if (state.date) {
      const code = ORDERED_WEEKDAYS[(new Date(`${state.date}T00:00`).getDay() + 6) % 7];
      if (code) days.push(code);
    }
    if (days.length === 0) return null;
    return `FREQ=WEEKLY;BYDAY=${days.join(",")}`;
  }
  if (state.recurrence === "weekly") {
    const days = effectiveWeeklyDays(state);
    return days.length > 0 ? `FREQ=WEEKLY;BYDAY=${days.join(",")}` : "FREQ=WEEKLY";
  }
  const rule = RECURRENCE_OPTIONS.find((r) => r.id === state.recurrence)?.rule ?? null;
  return rule;
}


/**
 * The calendar new events land on when the user never opens the picker.
 * Mirrors exactly what the form shows: the main active Google calendar, else the
 * first active Google calendar, else null (local Family source resolved server-side).
 */
export function defaultCalendarSourceId(
  sources: Pick<CalendarSource, "id" | "provider" | "active" | "is_main">[],
): string | null {
  const google = sources.filter((s) => s.provider === "google" && s.active);
  return google.find((s) => s.is_main)?.id ?? google[0]?.id ?? null;
}

export function draftFromFormState(
  state: EventFormState,
  calendarSourceId: string | null = null,
  babysitterCalendarSourceId: string | null = null,
): EventDraft {
  const baseRule = ruleForFormState(state);
  const repeats = Boolean(baseRule);
  const rule = repeats
    ? withRecurrenceCount(
        baseRule,
        state.recurrenceEnd === "count" ? Math.max(1, Math.floor(state.recurrenceCount)) : null,
      )
    : null;
  return {
    title: state.title.trim(),
    // All-day entries are date-only: stored at UTC midnight (start) / UTC
    // 23:59:59 on the inclusive last day, matching the Google/ICS convention so
    // the calendar date never shifts through the viewer's timezone.
    start_at: state.allDay ? `${state.date}T00:00:00.000Z` : formInstant(state, "start"),
    end_at: state.allDay
      ? `${state.endDate < state.date ? state.date : state.endDate}T23:59:59.000Z`
      : formInstant(state, "end"),
    all_day: state.allDay,
    location: state.location.trim() || null,
    notes: state.notes.trim() || null,
    event_type: state.eventType,
    babysitter_needed: state.babysitterNeeded === true,
    category_id: state.categoryId,
    recurrence_rule: rule,
    recurrence_until:
      repeats && state.recurrenceEnd === "on" ? state.recurrenceUntil || null : null,
    calendar_source_id: state.calendarSourceId ?? calendarSourceId,
    ...(state.babysitter && babysitterCalendarSourceId &&
    eventDestinationId(state, calendarSourceId) === babysitterCalendarSourceId
      ? { babysitter_assignment: state.babysitter }
      : {}),
    member_ids: state.members,
    member_weekdays:
      repeats && usesPerPersonDays(state)
        ? Object.fromEntries(
            state.members.map((id) => [id, allWeekdays(state.memberWeekdays[id])]),
          )
        : {},
  };
}


/**
 * Where a save is actually heading, plus the household Babysitter calendar, so
 * the same member rule can be applied when creating and when editing.
 */
export interface EventValidationContext {
  /** The household Babysitter calendar id, when the family has one. */
  babysitterCalendarSourceId?: string | null;
  /** Destination used when the form itself hasn't picked one. */
  fallbackCalendarSourceId?: string | null;
  /** Existing Babysitter-calendar events may retain their legacy unassigned state. */
  allowUnassigned?: boolean;
}

/** The calendar a save is heading to: the form's own choice wins over the caller's default. */
export function eventDestinationId(
  state: EventFormState,
  fallbackCalendarSourceId?: string | null,
): string | null {
  return state.calendarSourceId ?? fallbackCalendarSourceId ?? null;
}

/**
 * True when the form already names who is covering — a caregiver record or a
 * typed-in name. On the Babysitter calendar that is the answer to "Who?", so a
 * household member is not also required.
 */
export function hasAssignedCaregiver(state: EventFormState): boolean {
  const assignment = state.babysitter;
  if (assignment?.kind === "caregiver") return assignment.family_member_id.trim().length > 0;
  if (assignment?.kind === "other") return assignment.name.trim().length > 0;
  return false;
}

export function validateFormState(
  state: EventFormState,
  context: EventValidationContext = {},
): string | null {
  if (!state.title.trim()) return "Please add an event name";
  const destination = eventDestinationId(state, context.fallbackCalendarSourceId);
  const onBabysitterCalendar =
    !!context.babysitterCalendarSourceId &&
    destination === context.babysitterCalendarSourceId;
  if (onBabysitterCalendar && !hasAssignedCaregiver(state) && !(context.allowUnassigned && state.babysitter?.kind === "none")) {
    return state.babysitter?.kind === "other"
      ? "Enter the babysitter's name"
      : "Choose the assigned babysitter";
  }
  if (!state.date || !state.endDate) return "Choose a start and end date";
  if (state.endDate < state.date) return "The end date can't be before the start date";
  if (!state.allDay) {
    try { if (Date.parse(formInstant(state, "end")) <= Date.parse(formInstant(state, "start"))) return "The event must end after it starts"; }
    catch (error) { return error instanceof Error ? error.message : "Choose valid event times"; }
  }
  // Childcare names the caregiver, so family members stay optional. So does a
  // Babysitter calendar event once a caregiver is assigned: the caregiver — not
  // a household member — is who that day belongs to.
  const membersOptional =
    state.eventType === "childcare" || onBabysitterCalendar;
  if (!membersOptional && state.members.length === 0) {
    return "Choose at least one family member";
  }
  const repeats =
    state.recurrence === "custom" ||
    (RECURRENCE_OPTIONS.find((r) => r.id === state.recurrence)?.rule ?? null) !== null;
  if (repeats && state.recurrenceEnd === "on") {
    if (!state.recurrenceUntil) return "Choose the date the repeat should end";
    if (state.recurrenceUntil < state.date) return "The repeat end date can't be before the event";
  }
  if (repeats && state.recurrenceEnd === "count" && state.recurrenceCount < 1) {
    return "A repeating event needs at least 1 occurrence";
  }
  if (repeats && usesPerPersonDays(state)) {
    const missing = state.members.filter((id) => (state.memberWeekdays[id] ?? []).length === 0);
    if (missing.length > 0) {
      return "Choose at least one day for each person, or turn off Customize days by person";
    }
  }


  return null;
}


const END_MODES: { id: RecurrenceEndMode; label: string }[] = [
  { id: "on", label: "On date" },
  { id: "count", label: "After occurrences" },
  { id: "never", label: "Never" },
];

/**
 * Short human-readable recurrence summary shown while the repeat panel is
 * collapsed. Display only — the stored rule comes from ruleForFormState().
 */
export function recurrenceSummary(state: EventFormState): string {
  const option = RECURRENCE_OPTIONS.find((r) => r.id === state.recurrence);
  const day = state.date ? new Date(`${state.date}T00:00`) : null;
  const weekday = day ? format(day, "EEEE") : "";
  const shortDays = (codes: WeekdayCode[]) =>
    ORDERED_WEEKDAYS.filter((d) => codes.includes(d))
      .map((d) => WEEKDAY_CODES.find((w) => w.code === d)?.short ?? d)
      .join("/");

  let base: string;
  if (state.recurrence === "custom") {
    const union = new Set<WeekdayCode>();
    for (const id of state.members) {
      for (const d of state.memberWeekdays[id] ?? []) union.add(d);
    }
    const days = shortDays([...union]);
    base = days ? `Weekly · ${days}` : "Custom days by person";
  } else if (state.recurrence === "weekly") {
    const days = effectiveWeeklyDays(state);
    base = days.length > 0 ? `Weekly · ${shortDays(days)}` : "Weekly";


  } else if (state.recurrence === "biweekly") {
    base = weekday ? `Every 2 weeks · ${format(day!, "EEE")}` : "Every 2 weeks";
  } else if (state.recurrence === "monthly") {
    base = day ? `Monthly on the ${format(day, "do")}` : "Monthly";
  } else {
    base = option?.label ?? "Repeats";
  }

  if (state.recurrenceEnd === "on" && state.recurrenceUntil) {
    return `${base} · until ${format(new Date(`${state.recurrenceUntil}T00:00`), "MMM d, yyyy")}`;
  }
  if (state.recurrenceEnd === "count") {
    return `${base} · ${Math.max(1, Math.floor(state.recurrenceCount))} times`;
  }
  return base;
}

/** Shared fields for both the add and edit flows. Large touch targets for iPad/phone. */
export function EventFormFields({
  state,
  onChange,
  idPrefix = "event",
}: {
  state: EventFormState;
  onChange: (next: EventFormState, hydration?: boolean) => void;
  idPrefix?: string;
}) {
  const { members, styleFor, sources, categories: savedCategories, family, role, caregiverShiftSettings } = useCalendar();
  const canCreateCategory = !!family && (role === "owner" || role === "editor");
  const showBabysitterNeeded = !!family && canManageBabysitterNeeded(role);
  const [categoryEditorOpen, setCategoryEditorOpen] = useState(false);
  const [createdCategories, setCreatedCategories] = useState<EventCategory[]>([]);
  // Keep a freshly saved selection available while the household list refreshes.
  const categories = [...savedCategories, ...createdCategories.filter((c) => c.family_id === family?.id && !savedCategories.some((saved) => saved.id === c.id))];
  const latestDraft = useRef({ state, onChange, familyId: family?.id });
  latestDraft.current = { state, onChange, familyId: family?.id };
  useEffect(() => {
    setCreatedCategories((rows) => {
      const remaining = rows.filter((c) => c.family_id === family?.id && !savedCategories.some((saved) => saved.id === c.id));
      return remaining.length === rows.length ? rows : remaining;
    });
  }, [savedCategories, family?.id]);
  // Advanced recurrence controls stay tucked away until the user asks for them.
  const [repeatOpen, setRepeatOpen] = useState(false);
  // Caregivers are family-member records internally but are not household
  // members: they appear via the Assigned babysitter control, not Who?.
  const activeMembers = members.filter((m) => m.active && m.role !== "caregiver");
  // Destination calendars: active Family/user-created OFC calendars and Google.
  const destinations = sources.filter(isWritableDestination);
  const familyCalendarId =
    destinations.find((s) => s.provider === "local" && s.calendar_kind === "household_default")
      ?.id ?? null;
  const shownCalendarSourceId =
    state.calendarSourceId ?? defaultCalendarSourceId(sources) ?? familyCalendarId;
  // Use the household calendar identity, never its display name.
  const onBabysitterCalendar =
    !!family?.babysitter_calendar_source_id &&
    shownCalendarSourceId === family.babysitter_calendar_source_id;
  // An existing event may live on a calendar that no longer accepts new events
  // (archived or legacy); show it so the destination is always visible.
  const currentSource = shownCalendarSourceId
    ? sources.find((s) => s.id === shownCalendarSourceId)
    : undefined;
  const pickerOptions =
    currentSource && !destinations.some((s) => s.id === currentSource.id)
      ? [currentSource, ...destinations]
      : destinations;
  const { canEdit } = useCalendar();
  const fetchShiftSettings = useServerFn(getShiftSettings);
  const shiftSettings = useQuery({
    queryKey: ["shift-settings", ...(caregiverShiftSettings ? [family?.id] : [])],
    queryFn: () => fetchShiftSettings(),
    enabled: canEdit && !caregiverShiftSettings,
    staleTime: 5 * 60_000,
  }).data;
  const effectiveShiftSettings = caregiverShiftSettings ?? shiftSettings;
  const showShift = onBabysitterCalendar;
  // Initialize new shifts from the household default, preserving the selection
  // when the user switches away and back.
  useEffect(() => {
    if (!effectiveShiftSettings) return;
    if (showShift && state.babysitter === undefined) {
      const def = effectiveShiftSettings.default_member_id;
      const ok = def && effectiveShiftSettings.caregivers.some((c) => c.family_member_id === def);
      onChange({
        ...state,
        babysitter: ok ? { kind: "caregiver", family_member_id: def } : null,
      }, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showShift, effectiveShiftSettings, state.babysitter]);
  const shiftValue =
    state.babysitter?.kind === "caregiver"
      ? state.babysitter.family_member_id
      : state.babysitter?.kind ?? "";
  const providerLabel = (s: (typeof sources)[number]) =>
    s.provider === "google" ? "Google" : s.provider === "ics" ? "Apple" : "OFC";

  const set = <K extends keyof EventFormState>(key: K, value: EventFormState[K]) =>
    onChange({ ...state, [key]: value });
  const changeStart = (date: string, startTime: string) => {
    if (state.allDay) {
      const days = differenceInCalendarDays(new Date(`${state.endDate}T00:00`), new Date(`${state.date}T00:00`));
      onChange({ ...state, date, startTime, endDate: format(addDays(new Date(`${date}T00:00`), Math.max(0, days)), "yyyy-MM-dd") });
      return;
    }
    try {
      const start = state.timezone ? workInputInstant(`${date}T${startTime}`, state.timezone, state.startInstant) : combine(date, startTime);
      const end = endAfterStartChange(formInstant(state, "start"), formInstant(state, "end"), start);
      const wallEnd = end && state.timezone ? workInput(end, state.timezone) : null;
      onChange({ ...state, date, startTime, startInstant: start, ...(end ? { endDate: wallEnd?.slice(0, 10) ?? format(new Date(end), "yyyy-MM-dd"), endTime: wallEnd?.slice(11) ?? format(new Date(end), "HH:mm"), endInstant: end } : {}) });
    } catch { onChange({ ...state, date, startTime }); }
  };

  /**
   * Category is the user-facing choice; event_type is derived from its name so
   * childcare/coverage behaviour keeps working without a second dropdown.
   */
  const setCategory = (categoryId: string | null, hydration = false) => {
    const category = categoryId ? (categories.find((c) => c.id === categoryId) ?? null) : null;
    onChange({
      ...state,
      categoryId,
      eventType: eventTypeForCategoryName(category?.name ?? null),
    }, hydration);
  };

  /**
   * Older events (and Google imports) may carry a stale/missing category_id
   * while still holding a legacy event_type. Resolve them against the current
   * household list so the dropdown preselects the right category, and fall
   * back to Uncategorized when the category no longer exists.
   */
  const resolvedCategoryValue = resolvedCategoryId(categories, {
    category_id: state.categoryId,
    event_type: state.eventType,
  });

  // Heal the draft once categories are loaded so saving writes the resolved
  // category id (or clears a dangling one) instead of the stale value.
  useEffect(() => {
    // Babysitter-calendar events never carry a category: they wear the
    // calendar's own colour, so a category picked on another calendar must
    // not follow them when the destination switches.
    if (onBabysitterCalendar) {
      if (state.categoryId !== null || state.eventType !== "childcare") {
        onChange({ ...state, categoryId: null, eventType: "childcare" }, true);
      }
      return;
    }
    if (categories.length === 0) return;
    if (resolvedCategoryValue === state.categoryId) return;
    setCategory(resolvedCategoryValue, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onBabysitterCalendar, resolvedCategoryValue, state.categoryId, state.eventType, categories.length]);



  const recurrenceOption = RECURRENCE_OPTIONS.find((r) => r.id === state.recurrence);
  const repeats = state.recurrence === "custom" || Boolean(recurrenceOption?.rule);
  const perPersonDays = usesPerPersonDays(state);
  const weeklyDays = effectiveWeeklyDays(state);
  const frequencyLabel = recurrenceOption?.label ?? "";


  const startsLabel = state.date
    ? format(new Date(`${state.date}T00:00`), "EEEE, MMM d, yyyy")
    : "the event date";


  return (
    <div className="w-full min-w-0 space-y-4.5 sm:space-y-4">
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-name`}>Event name</Label>
        <Input
          id={`${idPrefix}-name`}
          value={state.title}
          onChange={(e) => set("title", e.target.value)}
          placeholder={state.eventType === "childcare" ? "Michelle" : "Soccer practice"}
          className="h-10 rounded-xl sm:h-11"
        />
      </div>

      <div className="space-y-3 sm:space-y-3">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-date`}>Start</Label>
          <div
            className={cn(
              "date-row grid min-w-0 gap-2",
              state.allDay ? "grid-cols-1" : "grid-cols-2",
            )}
          >
          <DatePickerField
            id={`${idPrefix}-date`}
            value={state.date}
            onChange={(date) => changeStart(date, state.startTime)}
          />
            {!state.allDay ? (
              <TimeField
                id={`${idPrefix}-start`}
                value={state.startTime}
                onChange={(value) => changeStart(state.date, value)}
              />
            ) : null}
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-end-date`}>End</Label>
          <div
            className={cn(
              "date-row grid min-w-0 gap-2",
              state.allDay ? "grid-cols-1" : "grid-cols-2",
            )}
          >
            <DatePickerField
              id={`${idPrefix}-end-date`}
              value={state.endDate}
              onChange={(endDate) => set("endDate", endDate)}
            />
            {!state.allDay ? (
              <TimeField
                id={`${idPrefix}-end`}
                value={state.endTime}
                onChange={(value) => {
                  const endDate =
                    state.endDate === state.date && value < state.startTime
                      ? format(addDays(new Date(`${state.date}T00:00`), 1), "yyyy-MM-dd")
                      : state.endDate;
                  onChange({ ...state, endTime: value, endDate });
                }}
              />
            ) : null}
          </div>
        </div>
      </div>

      {/* Secondary options share one quiet row beneath the prominent dates. */}
      {state.timezone && !state.allDay && (["start", "end"] as const).map(endpoint => {
        const wall = `${endpoint === "start" ? state.date : state.endDate}T${endpoint === "start" ? state.startTime : state.endTime}`;
        const choices = workInputInstants(wall, state.timezone ?? "UTC");
        if (choices.length < 2) return null;
        return <div key={endpoint} className="flex flex-wrap items-center gap-2 text-sm"><span>{endpoint === "start" ? "Start" : "End"} time</span>{choices.map((instant, index) => <Button key={instant} variant={(endpoint === "start" ? state.startInstant : state.endInstant) === instant ? "secondary" : "outline"} size="sm" onClick={() => onChange({ ...state, [endpoint === "start" ? "startInstant" : "endInstant"]: instant })}>{index === 0 ? "First" : "Second"} · {workOffset(instant, state.timezone ?? "UTC")}</Button>)}</div>;
      })}
      <div className="space-y-3 sm:space-y-3">
        <div className="grid min-h-12 grid-cols-2 divide-x divide-border-soft rounded-xl bg-surface-muted">
          <div className="flex min-w-0 items-center justify-between gap-2 px-3.5">
            <Label htmlFor={`${idPrefix}-all-day`} className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              <span>All day</span>
            </Label>
            <Switch
              id={`${idPrefix}-all-day`}
              checked={state.allDay}
              onCheckedChange={(v) => set("allDay", v)}
              className="scale-90"
            />
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 px-3.5">
            <Label htmlFor={`${idPrefix}-repeats`} className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Repeat2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              <span>Repeats</span>
            </Label>
            <Switch
              id={`${idPrefix}-repeats`}
              checked={repeats}
              onCheckedChange={(v) => set("recurrence", v ? "weekly" : "none")}
              className="scale-90"
            />
          </div>
        </div>


        {repeats ? (
          <>
            <Select value={state.recurrence} onValueChange={(v) => set("recurrence", v)}>
              <SelectTrigger className="h-10 rounded-xl sm:h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RECURRENCE_OPTIONS.filter(
                  (r) =>
                    r.id !== "none" &&
                    // Legacy frequencies stay available for events that already use them.
                    (PRIMARY_RECURRENCE_IDS.includes(r.id) || state.recurrence === r.id),
                ).map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.id === "custom" ? "Custom" : r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Weekly multi-day picker: the simple "Mon/Wed/Thu" case, kept
                entirely separate from per-person attendance rules. */}
            {state.recurrence === "weekly" ? (
              <div className="space-y-1.5 rounded-xl bg-surface-muted p-3">
                <Label>Repeats on</Label>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_CODES.map((day) => {
                    const on = weeklyDays.includes(day.code);
                    return (
                      <button
                        key={day.code}
                        type="button"
                        aria-pressed={on}
                        aria-label={day.label}
                        onClick={() => {
                          const next = on
                            ? weeklyDays.filter((d) => d !== day.code)
                            : [...weeklyDays, day.code];
                          // Never leave the series with no day at all.
                          if (next.length === 0) return;
                          set("weeklyDays", ORDERED_WEEKDAYS.filter((d) => next.includes(d)));
                        }}
                        className={cn(
                          "h-10 w-10 rounded-full text-xs font-bold transition-colors",
                          on
                            ? "bg-primary text-primary-foreground"
                            : "bg-card text-muted-foreground",
                        )}
                      >
                        {day.short[0]}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  Tap more days to repeat several times a week.
                </p>
              </div>
            ) : null}



            {state.members.length > 0 ? (
              <div className="space-y-3 rounded-xl bg-surface-muted p-3">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor={`${idPrefix}-custom-days`} className="font-semibold">
                    Customize days by person
                  </Label>
                  <Switch
                    id={`${idPrefix}-custom-days`}
                    checked={perPersonDays}
                    disabled={state.recurrence === "custom"}
                    onCheckedChange={(v) => set("customizeDays", v)}
                  />
                </div>
                {perPersonDays ? (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Pick each person's days. The event only appears on days someone is scheduled.
                    </p>
                    {state.members.map((memberId) => {
                      const member = activeMembers.find((m) => m.id === memberId);
                      if (!member) return null;
                      const selectedDays = state.memberWeekdays[memberId] ?? [];
                      return (
                        <div key={memberId} className="space-y-1.5">
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            <span
                              className={cn(
                                "flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold",
                                styleFor(memberId).badge,
                              )}
                            >
                              {member.initial}
                            </span>
                            {member.name}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_CODES.map((day) => {
                              const on = selectedDays.includes(day.code);
                              return (
                                <button
                                  key={day.code}
                                  type="button"
                                  aria-pressed={on}
                                  aria-label={`${member.name} ${day.label}`}
                                  onClick={() =>
                                    onChange({
                                      ...state,
                                      memberWeekdays: {
                                        ...state.memberWeekdays,
                                        [memberId]: on
                                          ? selectedDays.filter((d) => d !== day.code)
                                          : [...selectedDays, day.code],
                                      },
                                    })
                                  }
                                  className={cn(
                                    "h-9 min-w-11 rounded-lg px-2 text-xs font-semibold transition-colors",
                                    on
                                      ? cn(styleFor(memberId).soft, "ring-2", styleFor(memberId).ring)
                                      : "bg-background text-muted-foreground",
                                  )}
                                >
                                  {day.short}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="rounded-2xl bg-surface-muted p-3">
              <button
                type="button"
                aria-expanded={repeatOpen}
                onClick={() => setRepeatOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-bold">Repeat settings</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {recurrenceSummary(state)}
                  </span>
                </span>
                <ChevronDown
                  className={cn(
                    "h-5 w-5 shrink-0 text-muted-foreground transition-transform",
                    repeatOpen && "rotate-180",
                  )}
                  aria-hidden
                />
              </button>

              {repeatOpen ? (
                <div className="mt-3 space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Starts {startsLabel} ·{" "}
                    {state.recurrence === "custom" ? "custom schedule" : frequencyLabel}
                  </p>

                  <div className="space-y-2">
                    <Label>Ends</Label>
                    <div className="flex flex-wrap gap-2">
                      {END_MODES.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={state.recurrenceEnd === option.id}
                          onClick={() => set("recurrenceEnd", option.id)}
                          className={cn(
                            "h-10 min-w-0 shrink rounded-full px-4 text-sm font-semibold transition-all sm:h-11",
                            state.recurrenceEnd === option.id
                              ? "bg-secondary font-bold ring-2 ring-primary"
                              : "bg-card text-muted-foreground",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {state.recurrenceEnd === "on" ? (
                    <div className="space-y-1">
                      <Label htmlFor={`${idPrefix}-until`}>Repeat until</Label>
                      <Input
                        id={`${idPrefix}-until`}
                        type="date"
                        min={state.date}
                        value={state.recurrenceUntil}
                        onChange={(e) => set("recurrenceUntil", e.target.value)}
                        className="h-10 rounded-xl bg-card sm:h-11"
                      />
                      <p className="text-xs text-muted-foreground">
                        Includes the last repeat on or before this date.
                      </p>
                    </div>
                  ) : null}

                  {state.recurrenceEnd === "count" ? (
                    <div className="space-y-1">
                      <Label htmlFor={`${idPrefix}-count`}>Number of occurrences</Label>
                      <Input
                        id={`${idPrefix}-count`}
                        type="number"
                        min={1}
                        step={1}
                        value={state.recurrenceCount}
                        onChange={(e) =>
                          set("recurrenceCount", Math.max(1, Number(e.target.value) || 1))
                        }
                        className="h-10 rounded-xl bg-card sm:h-11"
                      />
                    </div>
                  ) : null}

                  {state.recurrenceEnd === "never" ? (
                    <p className="text-xs text-muted-foreground">
                      This event will keep repeating until you change or delete it.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      {pickerOptions.length > 0 ? (
        <div className="space-y-1">
          <Label>Calendar</Label>
          <Select
            value={shownCalendarSourceId ?? ""}
            onValueChange={(v) => set("calendarSourceId", v)}
          >
            <SelectTrigger className="h-10 rounded-xl sm:h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pickerOptions.map((s) => (
                <SelectItem
                  key={s.id}
                  value={s.id}
                  disabled={!destinations.some((d) => d.id === s.id)}
                >
                  {s.name} · {providerLabel(s)}
                  {s.provider === "google" && s.is_main ? " · Main" : ""}
                  {!s.active ? " · Archived" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {showShift ? (
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-babysitter`}>Assigned babysitter</Label>
          <Select
            value={shiftValue}
            onValueChange={(v) =>
              onChange({
                ...state,
                babysitter:
                  v === "none"
                    ? { kind: "none" }
                    : v === "other"
                      ? { kind: "other", name: "" }
                      : { kind: "caregiver", family_member_id: v },
              })
            }
          >
            <SelectTrigger id={`${idPrefix}-babysitter`} className="h-10 rounded-xl sm:h-11">
              <SelectValue placeholder="Choose a babysitter" />
            </SelectTrigger>
            <SelectContent>
              {groupCaregivers(
                [...(effectiveShiftSettings?.caregivers ?? [])].sort((a, b) =>
                  a.family_member_id === effectiveShiftSettings?.default_member_id
                    ? -1
                    : b.family_member_id === effectiveShiftSettings?.default_member_id
                      ? 1
                      : 0,
                ),
                (c) => c.caregiver_payment_type,
              ).map((g) => (
                <SelectGroup key={g.key}>
                  <SelectLabel>{g.label}</SelectLabel>
                  {g.items.map((c) => (
                    <SelectItem key={c.family_member_id} value={c.family_member_id}>
                      {c.name}
                      {c.family_member_id === effectiveShiftSettings?.default_member_id ? " · Default" : ""}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
              {state.babysitter?.kind === "caregiver" &&
              !effectiveShiftSettings?.caregivers.some(
                (c) => c.family_member_id === shiftValue,
              ) ? (
                // Legacy assignment to a caregiver no longer active: show it, never offer it.
                <SelectItem value={shiftValue} disabled>
                  Archived caregiver
                </SelectItem>
              ) : null}
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>
          {state.babysitter?.kind === "other" ? (
            <Input
              aria-label="Babysitter's name"
              value={state.babysitter.name}
              maxLength={120}
              onChange={(e) =>
                onChange({ ...state, babysitter: { kind: "other", name: e.target.value } })
              }
              placeholder="Babysitter's name"
              className="h-10 rounded-xl sm:h-11"
            />
          ) : null}
        </div>
      ) : null}

      {!onBabysitterCalendar ? (
        <>
      <div className="space-y-1.5">
        <Label>
          Who?
          {state.eventType === "childcare" ||
          (onBabysitterCalendar && hasAssignedCaregiver(state)) ? (
            <span className="ml-1 font-semibold text-muted-foreground">(optional)</span>
          ) : null}
        </Label>
        <div className="flex flex-wrap gap-2">
          {activeMembers.map((member) => {
            const on = state.members.includes(member.id);
            return (
              <button
                key={member.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  set(
                    "members",
                    on
                      ? state.members.filter((m) => m !== member.id)
                      : [...state.members, member.id],
                  )
                }
                className={cn(
                  "flex h-10 max-w-full min-w-0 items-center gap-2 rounded-full pr-4 pl-1.5 text-sm font-semibold transition-all sm:h-11",
                  on
                    ? cn(styleFor(member.id).soft, "ring-2", styleFor(member.id).ring)
                    : "bg-surface-muted text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold",
                    styleFor(member.id).badge,
                    !on && "opacity-60",
                  )}
                >
                  {member.initial}
                </span>
                <span className="min-w-0 truncate">{member.name}</span>
              </button>
            );
          })}
        </div>
      </div>


      {/* Household Event Categories (Settings → Event Categories) are the only
          source of truth here. event_type is derived from the chosen category
          so behaviour like childcare coverage keeps working. */}
      <div className="min-w-0 space-y-1">
        <Label>Category</Label>
        <Select
          value={resolvedCategoryValue ?? UNCATEGORIZED_VALUE}
          onValueChange={(v) => {
            if (v === "__create_category__") setCategoryEditorOpen(true);
            else setCategory(v === UNCATEGORIZED_VALUE ? null : v);
          }}
        >
          <SelectTrigger className="h-10 rounded-xl sm:h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent onCloseAutoFocus={(event) => { if (categoryEditorOpen) event.preventDefault(); }}>
            {categories.map((category) => (
              <SelectItem key={category.id} value={category.id}>
                <span className="flex items-center gap-2">
                  <span
                    className={cn("h-3 w-3 rounded-full", categoryAppearance(category).swatch)}
                    aria-hidden
                  />
                  {category.name}
                </span>
              </SelectItem>
            ))}
            <SelectItem value={UNCATEGORIZED_VALUE}>
              <span className="flex items-center gap-2">
                <span
                  className={cn("h-3 w-3 rounded-full", UNCATEGORIZED_APPEARANCE.swatch)}
                  aria-hidden
                />
                {UNCATEGORIZED_LABEL}
              </span>
            </SelectItem>
            {canCreateCategory ? (
              <SelectItem value="__create_category__" disabled={!canAddCategory(categories)}>
                + Create category
              </SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        {categoryEditorOpen ? (
          <CreateEventCategoryDialog idPrefix={idPrefix} onClose={() => setCategoryEditorOpen(false)} onCreated={(category) => {
            const current = latestDraft.current;
            if (current.familyId !== category.family_id) return;
            setCreatedCategories((rows) => [...rows, category]);
            current.onChange({ ...current.state, categoryId: category.id, eventType: eventTypeForCategoryName(category.name) });
          }} />
        ) : null}
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-location`}>Location</Label>
        <LocationAutocomplete
          id={`${idPrefix}-location`}
          value={state.location}
          onChange={(next) => set("location", next)}
        />

      </div>

        </>
      ) : null}

      {showBabysitterNeeded ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-babysitter-needed`}
            checked={state.babysitterNeeded === true}
            onCheckedChange={(checked) => set("babysitterNeeded", checked === true)}
          />
          <Label htmlFor={`${idPrefix}-babysitter-needed`} className="flex cursor-pointer items-center gap-1.5">
            <Baby className="h-4 w-4 text-warning" aria-hidden />
            Babysitter Needed
          </Label>
        </div>
      ) : null}

      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-notes`}>Notes</Label>
        <Textarea
          id={`${idPrefix}-notes`}
          value={state.notes}
          onChange={(e) => set("notes", e.target.value)}
          placeholder="Anything else the family should know"
          className="min-h-16 rounded-xl sm:min-h-20"
        />
      </div>
    </div>
  );
}
