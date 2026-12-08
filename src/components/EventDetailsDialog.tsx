import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Baby, CalendarDays, Copy, MapPin, NotebookPen, Pencil, Repeat, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { reportEventSaved } from "@/lib/google-sync-feedback";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MemberBadge, MemberBadgeRow } from "@/components/MemberBadge";
import { eventTypeIcons } from "@/components/EventCard";
import {
  EventFormFields,
  draftFromFormState,
  formStateFromOccurrence,
  stateForSeriesScope,
  validateFormState,
  type EventFormState,
} from "@/components/EventForm";
import { UNCATEGORIZED_LABEL } from "@/lib/event-categories";
import { runGuardedMutation } from "@/lib/async-submit";
import { useCalendar, type RecurrenceScope } from "@/lib/calendar-store";
import { useEditorDraftGuard } from "./EditorDraftGuard";

import {
  activityLabel,
  describeRecurrence,
  describeWeekdays,
  formatTimeRange,
  type Occurrence,
} from "@/lib/family-data";

/** Explicit save choices for a recurring series, asked only after "Save changes". */
const SAVE_OPTIONS: { id: RecurrenceScope; label: string; hint: string }[] = [
  {
    id: "this",
    label: "Apply to this event only",
    hint: "Updates only this occurrence. The rest of the series stays unchanged.",
  },
  {
    id: "future",
    label: "Apply to this and future events",
    hint: "Updates this occurrence and every later occurrence. Past occurrences stay unchanged.",
  },
  {
    id: "series",
    label: "Apply to entire series",
    hint: "Updates every occurrence in this repeating event.",
  },
];

/** Explicit delete choices for a recurring series. */
const DELETE_OPTIONS: { id: RecurrenceScope; label: string; hint: string }[] = [
  {
    id: "this",
    label: "Delete this event only",
    hint: "Removes only this occurrence. The rest of the series stays.",
  },
  {
    id: "future",
    label: "Delete this and future events",
    hint: "Removes this occurrence and every later one. Past occurrences stay.",
  },
  {
    id: "series",
    label: "Delete entire series",
    hint: "Removes every occurrence of this repeating event.",
  },
];

type Mode = "details" | "edit" | "delete" | "save-scope";

/**
 * Prefills a dragged occurrence's proposed time. The duration is preserved and
 * nothing is saved until the user submits, so recurrence scope still applies.
 */
function withProposedStart(
  state: EventFormState,
  occurrence: Occurrence,
  start: Date,
): EventFormState {
  const duration = occurrence.end.getTime() - occurrence.start.getTime();
  const end = new Date(start.getTime() + duration);
  return {
    ...state,
    date: format(start, "yyyy-MM-dd"),
    endDate: format(end, "yyyy-MM-dd"),
    startTime: format(start, "HH:mm"),
    endTime: format(end, "HH:mm"),
  };
}

function recurrenceLabel(occurrence: Occurrence) {
  return describeRecurrence(occurrence.event);
}

/** Single shared event-details surface, opened from every calendar view. */
export function EventDetailsDialog() {
  const {
    activeOccurrence,
    proposedStart,
    closeOccurrence,
    canEdit,
    updateEvent,
    deleteEvent,
    copyOccurrence,
    members,
    family,
    categoryAppearanceFor,
  } = useCalendar();

  const [mode, setMode] = useState<Mode>("details");
  const [state, setState] = useState<EventFormState | null>(null);
  const draftGuard = useEditorDraftGuard(state);
  const [busy, setBusy] = useState(false);
  // Inline copy of the validation message so a blocked save is never silent.
  const [formError, setFormError] = useState<string | null>(null);


  useEffect(() => {
    if (activeOccurrence) {
      // A touch drag lands straight in the edit form with the proposed time filled in.
      setMode(proposedStart ? "edit" : "details");
      const base = formStateFromOccurrence(activeOccurrence);
      const initial = proposedStart ? withProposedStart(base, activeOccurrence, proposedStart) : base;
      draftGuard.reset(base, initial);
      setState(initial);
    }
  }, [activeOccurrence, proposedStart]);

  if (!activeOccurrence) return null;

  const occurrence = activeOccurrence;
  const { event, start, end } = occurrence;
  const Icon = eventTypeIcons[event.event_type];
  const repeats = recurrenceLabel(occurrence);
  const typeLabel = activityLabel(event.event_type);
  const appearance = categoryAppearanceFor(event);
  const requestClose = () => draftGuard.requestClose(closeOccurrence, busy);
  const cancelEdit = () => draftGuard.requestClose(() => {
    const initial = formStateFromOccurrence(occurrence);
    draftGuard.reset(initial);
    setState(initial);
    setFormError(null);
    setMode("details");
  }, busy);

  const needsScope = Boolean(event.recurrence_rule);
  // Apple/iCloud subscriptions are mirrors: nothing about them can change here.
  const readOnly = event.read_only === true;
  const mayEdit = canEdit && !readOnly;
  // only shown when someone in the series has their own weekdays
  const perPersonDays = event.participants
    .filter((p) => p.weekdays && p.weekdays.length > 0)
    .map((p) => ({
      id: p.member_id,
      name: members.find((m) => m.id === p.member_id)?.name ?? "Member",
      days: describeWeekdays(p.weekdays),
    }));


  // Save tap: validate first; repeating events choose a scope in the follow-up
  // sheet instead of saving immediately, so a save can never silently detach
  // one occurrence.
  const requestSave = () => {
    if (!state) return;
    const error = validateFormState(state, {
      babysitterCalendarSourceId: family?.babysitter_calendar_source_id ?? null,
      fallbackCalendarSourceId: event.calendar_source_id,
      allowUnassigned: event.calendar_source_id === family?.babysitter_calendar_source_id &&
        (event.shift_assignment == null || event.shift_assignment.kind === "none"),
    });
    setFormError(error);
    if (error) {
      toast.error(error);
      return;
    }
    if (needsScope) {
      setMode("save-scope");
    } else {
      void saveEdit("this");
    }
  };

  const saveEdit = async (scope: RecurrenceScope) => {
    if (!state) return;
    await runGuardedMutation({
      busy,
      setBusy,
      perform: () =>
        updateEvent(
          occurrence,
          // Whole-series edits keep the parent's original start date; only an
          // explicitly changed date re-anchors the series.
          draftFromFormState(
            scope === "series" ? stateForSeriesScope(state, occurrence) : state,
            event.calendar_source_id,
            family?.babysitter_calendar_source_id ?? null,
          ),
          scope,
        ),
      onSuccess: (result) => {
        // Local persistence already succeeded; Google sync progress is shown
        // separately rather than blocking the edit.
        reportEventSaved(`${state.title.trim()} updated`, result?.google_sync);
        closeOccurrence();
      },
      onError: toast.error,
      errorFallback: "Could not save your changes. Please try again.",
    });
  };

  const confirmDelete = async (deleteScope: RecurrenceScope) => {
    await runGuardedMutation({
      busy,
      setBusy,
      perform: () => deleteEvent(occurrence, needsScope ? deleteScope : "series"),
      onSuccess: () => {
        toast.success(`${event.title} deleted`);
        closeOccurrence();
      },
      onError: toast.error,
      errorFallback: "Could not delete that event. Please try again.",
    });
  };



  return (
    <Dialog open onOpenChange={(next) => (next ? null : requestClose())}>
      <DialogContent
        className="rounded-3xl sm:max-w-lg"
        mobileViewportSafe
        {...(mode === "edit" ? { mobileEventSheetKey: `edit-${event.id}` } : {})}
        {...(mode !== "details" ? { onEditorClose: requestClose } : {})}
        hideClose={mode === "details"}
        {...(mode === "details" ? { onSwipeClose: closeOccurrence } : {})}
      >
        {mode === "details" ? (
          <>
            <DialogHeader className="max-sm:pr-8">
              <DialogTitle className="flex items-center gap-2 pr-24">
                <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 truncate">{event.title}</span>
              </DialogTitle>
              <DialogDescription className="flex items-center gap-1.5 pr-24">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${appearance.swatch}`}
                  aria-hidden
                />
                {/* One unified classification: never "Uncategorized · Activity". */}
                {appearance.label === UNCATEGORIZED_LABEL ||
                appearance.label.toLowerCase() === typeLabel.toLowerCase()
                  ? typeLabel
                  : `${appearance.label} · ${typeLabel}`}
              </DialogDescription>
              {mayEdit || occurrence.member_ids.length > 0 ? (
                // Upper-right: Copy/Edit (when allowed), member badges directly below.
                <div className="absolute top-3.5 right-4 flex max-w-[8rem] flex-col items-end gap-1 sm:top-5 sm:right-6">
                  {mayEdit ? (
                  <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label="Copy event"
                    title="Copy event"
                    className="h-9 w-9 rounded-full"
                    onClick={() => {
                      copyOccurrence(occurrence);
                      toast.success(`Copied ${event.title} — pick a day to paste it`);
                      closeOccurrence();
                    }}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label="Edit event"
                    title="Edit event"
                    className="h-9 w-9 rounded-full"
                    onClick={() => setMode("edit")}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  </div>
                  ) : null}
                  {occurrence.member_ids.length > 0 ? (
                    <MemberBadgeRow
                      ids={occurrence.member_ids}
                      size="md"
                      className="flex-wrap justify-end gap-1"
                    />
                  ) : null}
                </div>
              ) : null}
            </DialogHeader>


            <div className="-mx-5 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 text-sm sm:-mx-6 sm:px-6">
              <p className="flex items-center gap-2 font-semibold">
                <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                {format(start, "EEEE, MMM d")} · {formatTimeRange(start, end, event.all_day)}
              </p>
              {event.babysitter_needed ? (
                <p className="flex items-center gap-2 font-semibold text-warning">
                  <Baby className="h-4 w-4 shrink-0" aria-hidden />
                  Babysitter Needed
                </p>
              ) : null}
              {event.needs_family_assignment ? (
                <p className="rounded-xl bg-surface-muted px-3 py-2 text-xs font-semibold text-muted-foreground">
                  Came from Google · needs family assignment
                </p>
              ) : null}
              {perPersonDays.length > 0 ? (
                <div className="space-y-1 rounded-xl bg-surface-muted px-3 py-2 text-xs">
                  <span className="font-bold">Days by person</span>
                  {perPersonDays.map((row) => (
                    <div key={row.id} className="flex justify-between gap-3 text-muted-foreground">
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
                        <MemberBadge id={row.id} size="xs" />
                        <span className="truncate">{row.name}</span>
                      </span>
                      <span>{row.days}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {needsScope ? (
                <div className="flex items-start gap-2 rounded-xl bg-surface-muted px-3 py-2 text-xs">
                  <Repeat className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>
                    <span className="block font-bold">Part of a repeating series</span>
                    {repeats ? (
                      <span className="mt-0.5 block text-muted-foreground">{repeats}</span>
                    ) : null}
                  </span>
                </div>
              ) : null}
              {event.location ? (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <MapPin className="h-4 w-4 shrink-0" aria-hidden />
                  {event.location}
                </p>
              ) : null}
              {event.notes ? (
                <p className="flex items-start gap-2 text-muted-foreground">
                  <NotebookPen className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {event.notes}
                </p>
              ) : null}
            </div>

          </>
        ) : mode === "edit" ? (
          <>
            {/* Phone: stationary header row with Cancel / title / Save. */}
            <DialogHeader className="max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-1 max-sm:space-y-0 max-sm:border-b max-sm:border-border-soft max-sm:px-2 max-sm:py-2">
              <Button
                variant="ghost"
                type="button"
                className="hidden h-10 rounded-full px-3 max-sm:inline-flex"
                onClick={cancelEdit}
                disabled={busy}
              >
                Cancel
              </Button>
              <div className="min-w-0 max-sm:text-center">
                <DialogTitle className="max-sm:text-base">Edit event</DialogTitle>
                <DialogDescription className="max-sm:hidden">Update the details for {event.title}.</DialogDescription>
              </div>
              <Button
                type="button"
                className="hidden h-10 rounded-full px-4 font-bold max-sm:inline-flex"
                onClick={requestSave}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
            </DialogHeader>

            {state ? (
              <div data-event-form-scroll className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 pb-2 sm:-mx-6 sm:px-6">
                <EventFormFields
                  state={state}
                  onChange={(next, hydration) => {
                    draftGuard.change(next, hydration);
                    if (formError) setFormError(null);
                    setState(next);
                  }}
                  idPrefix="edit"
                />
                <div className="border-t pt-4">
                  <Button
                    variant="ghost"
                    type="button"
                    className="h-11 w-full rounded-full text-destructive"
                    onClick={() => setMode("delete")}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete event
                  </Button>
                </div>
              </div>
            ) : null}


            {formError ? (
              <p role="alert" className="shrink-0 px-5 text-sm font-semibold text-destructive sm:px-0">
                {formError}
              </p>
            ) : null}

            <DialogFooter className="border-t border-border-soft pt-3 max-sm:hidden">
              <Button
                variant="ghost"
                type="button"
                className="h-11 rounded-full"
                onClick={cancelEdit}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="h-11 rounded-full px-6 font-bold"
                onClick={requestSave}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save changes"}
              </Button>

            </DialogFooter>
          </>
        ) : mode === "save-scope" ? (
          <>
            <DialogHeader>
              <DialogTitle>Apply changes to {event.title}?</DialogTitle>
              <DialogDescription>
                This event repeats. Choose how much of the series to update.
              </DialogDescription>
            </DialogHeader>

            <div className="-mx-5 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-5 sm:-mx-6 sm:px-6">
              {SAVE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void saveEdit(option.id)}
                  className="rounded-2xl bg-surface-muted px-4 py-3 text-left transition-colors hover:bg-secondary disabled:opacity-60"
                >
                  <span className="block text-sm font-bold">{option.label}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {option.hint}
                  </span>
                </button>
              ))}
            </div>

            <DialogFooter>
              <Button
                variant="ghost"
                type="button"
                className="h-11 rounded-full"
                onClick={() => setMode("edit")}
              >
                Cancel
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Delete {event.title}?</DialogTitle>
              <DialogDescription>
                {needsScope
                  ? "This event repeats. Choose how much of the series to remove."
                  : "This event will be removed from the family calendar."}
              </DialogDescription>
            </DialogHeader>

            {needsScope ? (
              <div className="-mx-5 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-5 sm:-mx-6 sm:px-6">
                {DELETE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void confirmDelete(option.id)}
                    className="rounded-2xl bg-surface-muted px-4 py-3 text-left transition-colors hover:bg-secondary disabled:opacity-60"
                  >

                    <span className="block text-sm font-bold text-destructive">{option.label}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {option.hint}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}

            <DialogFooter>
              <Button
                variant="ghost"
                type="button"
                className="h-11 rounded-full"
                onClick={() => setMode("edit")}
              >
                Cancel
              </Button>
              {needsScope ? null : (
                <Button
                  type="button"
                  variant="destructive"
                  className="h-11 rounded-full px-6 font-bold"
                  onClick={() => void confirmDelete("series")}
                  disabled={busy}
                >
                  {busy ? "Deleting…" : "Delete"}
                </Button>

              )}
            </DialogFooter>
          </>
        )}
        {draftGuard.confirmation}
      </DialogContent>
    </Dialog>
  );
}
