import { format, parseISO } from "date-fns";
import { MessageCircle, Plus, Undo2, X } from "lucide-react";
import { calendarMonthGrid } from "@/lib/calendar-month-grid";
import { CalendarWeekdays } from "./CalendarMonthGrid";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "./ui/sheet";
import { Button } from "./ui/button";
import { TimeField, formatTimeValue } from "./TimeField";
import { cn } from "@/lib/utils";
import type { DayRow, Exceptions } from "@/lib/schedule-review-mobile";
import { range } from "@/lib/schedule-review-mobile";

const tones = {
  confirmed: "bg-member-teal text-member-teal-ink",
  proposed: "bg-member-sky text-member-sky-ink",
  requested: "bg-member-amber text-member-amber-ink",
};
const labels = { confirmed: "Confirmed", proposed: "Proposed", requested: "Requested" };
export type ScheduleNote = { date: string; author: string; text: string };
export function ScheduleMonth({
  month,
  rows,
  notes,
  onDay,
}: {
  month: string;
  rows: DayRow[];
  notes: ScheduleNote[];
  onDay: (date: string) => void;
}) {
  const { days, WEEKDAYS } = calendarMonthGrid(parseISO(month + "-01"), 1);
  return (
    <div className="overflow-hidden rounded-2xl border border-border-soft bg-card">
      <CalendarWeekdays WEEKDAYS={WEEKDAYS} />
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const date = format(day, "yyyy-MM-dd");
          if (!date.startsWith(month)) return <div key={date} className="bg-surface-muted/50" />;
          const entries = rows.filter((r) => r.slot.date === date);
          const hasNote = notes.some((n) => n.date === date && n.text.trim());
          const visible = entries.slice(-2);
          return (
            <button
              key={date}
              type="button"
              onClick={() => onDay(date)}
              aria-label={[
                format(day, "EEEE, MMMM d"),
                ...entries.map(
                  (r) => labels[r.kind] + " " + (r.removed ? "removal " : "") + range(r.slot),
                ),
                hasNote ? "Comment" : "",
              ].join(" ")}
              className="flex min-h-[4.1rem] min-w-0 flex-col items-center gap-0.5 border-r border-t border-border-soft px-px py-1 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
            >
              <span className="flex flex-wrap items-center justify-center gap-0.5 font-semibold">
                {day.getDate()}
                {hasNote && <MessageCircle className="size-3 fill-primary text-primary" />}
                {entries.length > 2 && <small>+{entries.length - 2}</small>}
              </span>
              {visible.map((r) => (
                <span
                  key={r.kind + r.id}
                  className={cn(
                    "w-full truncate rounded-md py-0.5 text-[clamp(9px,2.65vw,12px)] font-bold leading-tight tracking-tight",
                    tones[r.kind],
                    r.removed && "line-through",
                  )}
                >
                  {range(r.slot)}
                </span>
              ))}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-center gap-2 border-t border-border-soft py-3 text-xs font-semibold">
        {(["confirmed", "proposed", "requested"] as const).map((kind) => (
          <span key={kind} className={cn("rounded-md px-2 py-1", tones[kind])}>
            {labels[kind]}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ScheduleDaySheet({
  date,
  rows,
  notes,
  draft,
  change,
  close,
  canEdit,
  recipientPicker,
}: {
  date: string;
  rows: DayRow[];
  notes: ScheduleNote[];
  draft: Exceptions;
  change: (draft: Exceptions) => void;
  close: () => void;
  canEdit: boolean;
  recipientPicker?: React.ReactNode;
}) {
  const day = rows.filter((r) => r.slot.date === date);
  const edits = { ...draft.edits };
  function setTime(row: DayRow, field: "start" | "end", value: string) {
    const { id, slot } = row;
    const times = { date, title: slot.title, start: slot.start, end: slot.end, [field]: value };
    const original = day.find((r) => r.id === id && r.kind === "proposed");
    if (
      original?.slot.start === times.start &&
      original.slot.end === times.end &&
      !original.removed
    )
      delete edits[id];
    else
      edits[id] =
        edits[id]?.kind === "add" ? { kind: "add", ...times } : { kind: "change", id, ...times };
    change({ ...draft, edits });
  }
  function undo(id: string) {
    delete edits[id];
    change({ ...draft, edits });
  }
  const invalid = day.some(
    (r) =>
      r.kind === "requested" &&
      !r.removed &&
      (!r.slot.start || !r.slot.end || r.slot.end <= r.slot.start),
  );
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[90dvh] max-w-lg space-y-4 overflow-y-auto overscroll-contain rounded-t-3xl px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetTitle>{format(parseISO(date), "EEEE, MMMM d")}</SheetTitle>
        <SheetDescription>
          {canEdit ? "Changes stay in your draft until you send them." : "Schedule details"}
        </SheetDescription>
        {day.map((row) => {
          const { id, slot, kind, removed } = row;
          const edit = canEdit && row.editable;
          return (
            <div key={kind + id} className="space-y-2 rounded-xl border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="min-w-0 break-words text-sm">
                  {row.caption && <span className="block text-xs text-primary">{row.caption}</span>}
                  {slot.title}
                </strong>
                <span className={cn("rounded-md px-2 py-1 text-xs font-bold", tones[kind])}>
                  {labels[kind]}
                  {removed ? " removal" : ""}
                </span>
              </div>
              {edit && !removed ? (
                <div className="grid grid-cols-2 gap-2">
                  {(["start", "end"] as const).map((field) => (
                    <div key={field} className="min-w-0">
                      <label htmlFor={id + field} className="text-xs font-semibold">
                        {field === "start" ? "Start" : "End"}
                      </label>
                      <TimeField
                        id={id + field}
                        value={slot[field]}
                        onChange={(v) => setTime(row, field, v)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <p className={cn("text-sm", removed && "line-through")}>
                  {"allDay" in slot && slot.allDay
                    ? "All day"
                    : formatTimeValue(slot.start) +
                      " – " +
                      formatTimeValue(slot.end) +
                      ("endDate" in slot && slot.endDate !== slot.date ? " (next day)" : "")}
                </p>
              )}
              {edit && (
                <div className="flex flex-wrap gap-1">
                  {kind === "requested" && (
                    <Button variant="ghost" onClick={() => undo(id)}>
                      <Undo2 />
                      Undo
                    </Button>
                  )}
                  {kind === "proposed" && removed && (
                    <Button variant="outline" onClick={() => setTime(row, "start", slot.start)}>
                      Keep shift
                    </Button>
                  )}
                  {!removed &&
                    edits[id]?.kind !== "add" &&
                    !day.some((r) => r.id === id && r.kind === "proposed" && r.removed) && (
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        onClick={() =>
                          change({ ...draft, edits: { ...edits, [id]: { kind: "remove", id } } })
                        }
                      >
                        <X />
                        Remove shift
                      </Button>
                    )}
                </div>
              )}
            </div>
          );
        })}
        {canEdit && recipientPicker}
        {!day.length && <p className="text-sm text-muted-foreground">No shifts on this day.</p>}
        {canEdit && (
          <Button
            variant="outline"
            className="h-11 w-full"
            onClick={() =>
              change({
                ...draft,
                edits: {
                  ...edits,
                  [crypto.randomUUID()]: {
                    kind: "add",
                    date,
                    start: "09:00",
                    end: "17:00",
                    title: "Caregiver shift",
                  },
                },
              })
            }
          >
            <Plus />
            Add shift
          </Button>
        )}
        {notes
          .filter((n) => n.date === date)
          .map((note, i) => (
            <p key={i} className="break-words rounded-xl bg-muted p-3 text-sm">
              <strong>{note.author}</strong>
              <br />
              {note.text}
            </p>
          ))}
        {canEdit && (
          <label className="block text-sm font-semibold">
            Day comment
            <textarea
              className="mt-1 block min-h-20 w-full rounded-xl border bg-card p-3 text-base font-normal"
              maxLength={1000}
              placeholder="Add a note for this day"
              value={draft.comments[date] ?? ""}
              onChange={(e) =>
                change({ ...draft, comments: { ...draft.comments, [date]: e.target.value } })
              }
            />
          </label>
        )}
        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            End must be after start.
          </p>
        )}
        <Button className="h-12 w-full rounded-xl" disabled={invalid} onClick={close}>
          Done
        </Button>
      </SheetContent>
    </Sheet>
  );
}
