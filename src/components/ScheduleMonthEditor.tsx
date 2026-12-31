import { useEffect, useRef } from "react";
import { format, parseISO } from "date-fns";
import { MessageCircle, Plus, Undo2, X } from "lucide-react";
import { calendarMonthGrid } from "@/lib/calendar-month-grid";
import { CalendarWeekdays } from "./CalendarMonthGrid";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "./ui/sheet";
import { Textarea } from "./ui/textarea";
import { Button } from "./ui/button";
import { TimeField, formatTimeValue } from "./TimeField";
import { cn } from "@/lib/utils";
import type { DayRow, Exceptions } from "@/lib/schedule-review-mobile";
import { shortShiftTime } from "@/lib/schedule-review-mobile";

const tones = {
  confirmed: "bg-member-sage text-member-sage-ink",
  added: "bg-member-amber text-member-amber-ink",
  modified: "bg-member-amber text-member-amber-ink",
  removed: "bg-member-coral text-member-coral-ink line-through",
};
const labels = { confirmed: "Confirmed", added: "Added", modified: "Modified", removed: "Removed" };
function shiftLabel(row: DayRow) {
  return row.kind === "confirmed" && row.offered ? "Unchanged" : labels[row.kind];
}

// The shell's mobile navigation floats above the safe area. Keep the action
// in flow at the end of short reviews and pinned above that bar on long ones.
export function ReviewAction({ children }: { children: React.ReactNode }) {
  return <div className="sticky bottom-0 z-20 space-y-1 bg-background py-1 lg:static lg:ml-auto lg:max-w-sm compact-schedule:[&>button]:h-10">{children}</div>;
}

function fullRange(slot: DayRow["slot"]) {
  if ("allDay" in slot && slot.allDay) return "All day";
  return (
    formatTimeValue(slot.start) +
    " – " +
    formatTimeValue(slot.end) +
    ("endDate" in slot && slot.endDate !== slot.date ? " (next day)" : "")
  );
}

function ShiftRange({ row, caregiver }: { row: DayRow; caregiver: boolean }) {
  const { slot, kind } = row;
  const overnight = "endDate" in slot && slot.endDate !== slot.date;
  return (
    <span
      className={cn(
        "flex w-full flex-wrap justify-center rounded-md py-px text-[10px] font-bold leading-[12px] tracking-tight sm:text-xs compact-schedule:py-0 compact-schedule:leading-[11px] lg:justify-start lg:px-2 lg:py-1 lg:text-left lg:tracking-normal",
        tones[kind],
      )}
    >
      <span className="hidden w-full break-words text-sm font-semibold lg:block">
        {row.caption ?? (caregiver ? "You" : slot.title)}
      </span>
      <span className="hidden font-medium tabular-nums lg:block">
        {kind === "added" && "+ "}{fullRange(slot)}
      </span>
      <span className="flex flex-wrap justify-center lg:hidden">
        {"allDay" in slot && slot.allDay ? (
          "All day"
        ) : (
          <>
            <span className="whitespace-nowrap">
              {kind === "added" && <span>+</span>}
              {shortShiftTime(slot.start)}
              {overnight && "–"}
            </span>
            <span className="whitespace-nowrap">
              {!overnight && "–"}
              {shortShiftTime(slot.end)}
              {overnight && <sup>+1</sup>}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

export type ScheduleNote = { date: string; author: string; text: string; current?: boolean };
export function ScheduleMonth({
  month,
  caregiver = false,
  rows,
  notes,
  onDay,
}: {
  month: string;
  caregiver?: boolean;
  rows: DayRow[];
  notes: ScheduleNote[];
  onDay: (date: string) => void;
}) {
  const { days, WEEKDAYS, weeks } = calendarMonthGrid(parseISO(month + "-01"), 1);
  const grid = useRef<HTMLDivElement>(null);
  // The shell already reserves both safe areas and navigation. Divide only
  // the remaining space between real weeks, allowing dense days to grow.
  useEffect(() => {
    const el = grid.current;
    const shell = el?.closest<HTMLElement>(".app-shell-main");
    const review = el?.closest<HTMLElement>(".schedule-review");
    // History, cancellation and creation follow the review in the same panel.
    const panel = review?.parentElement;
    if (!el || !shell || !review || !panel) return;
    const phone = window.matchMedia("(max-width: 767px)");
    const resize = () => {
      if (!phone.matches) {
        el.style.removeProperty("min-height");
        return;
      }
      const bounds = el.getBoundingClientRect();
      const above = bounds.top - shell.getBoundingClientRect().top + shell.scrollTop;
      const below = panel.getBoundingClientRect().bottom - bounds.bottom;
      const height = Math.floor(shell.clientHeight - above - below - 4);
      el.style.minHeight = Math.min(weeks * 64, Math.max(0, height)) + "px";
    };
    const observer = new ResizeObserver(resize);
    observer.observe(shell);
    observer.observe(review);
    observer.observe(panel);
    phone.addEventListener("change", resize);
    resize();
    return () => {
      observer.disconnect();
      phone.removeEventListener("change", resize);
    };
  }, [month, weeks]);
  return (
    <div className="overflow-hidden rounded-2xl border border-border-soft bg-card lg:rounded-xl lg:border-border lg:[&>div:first-child>div]:py-2 lg:[&>div:first-child>div]:text-xs">
      <CalendarWeekdays compact WEEKDAYS={WEEKDAYS} />
      <div ref={grid} className="grid grid-cols-7">
        {days.map((day) => {
          const date = format(day, "yyyy-MM-dd");
          if (!date.startsWith(month)) return <div key={date} className="bg-surface-muted/50" />;
          const entries = rows.filter((r) => r.slot.date === date);
          const comments = notes.filter((n) => n.date === date && n.text.trim());
          const hasNote = comments.length > 0;
          const newNote = comments.some((n) => n.current);

          return (
            <button
              key={date}
              type="button"
              onClick={() => onDay(date)}
              aria-label={[
                format(day, "EEEE, MMMM d"),
                ...entries.map((r) =>
                  [shiftLabel(r), r.caption, r.slot.title, fullRange(r.slot)]
                    .filter(Boolean)
                    .join(" "),
                ),
                newNote ? "New comment" : hasNote ? "Comment" : "",
              ].join(" ")}
              className={cn(
                newNote && "bg-member-amber-soft",
                "flex min-h-11 min-w-0 max-md:min-h-8 [@media(min-width:768px)_and_(min-height:611px)_and_(max-height:720px)]:min-h-9 compact-schedule:min-h-7 compact-schedule:gap-0 compact-schedule:leading-[13px] lg:min-h-28 lg:items-stretch lg:gap-1 lg:border-border lg:px-1.5 lg:pb-1.5 lg:pt-1 lg:text-left md:scroll-mt-20 md:scroll-mb-28 flex-col items-center gap-0.5 border-r border-t border-border-soft px-px py-px text-xs leading-4 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset",
              )}
            >
              <span className="flex flex-wrap items-center justify-center gap-0.5 font-semibold lg:justify-between lg:px-1.5 lg:text-base">
                {day.getDate()}
                {hasNote && (
                  <MessageCircle
                    className={cn(
                      "size-3",
                      newNote ? "fill-member-amber text-member-amber-ink" : "text-muted-foreground",
                    )}
                  />
                )}
              </span>
              {entries.map((row) => (
                <ShiftRange key={row.id} row={row} caregiver={caregiver} />
              ))}
              {comments.map((note, i) => (
                <span key={i} className="hidden break-words text-xs text-muted-foreground lg:line-clamp-2">
                  <strong>{note.author}</strong> · {note.text}
                </span>
              ))}
            </button>
          );
        })}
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
  // Keep the active inputs in submitted order even when edited times cross.
  const day = rows
    .filter((r) => r.slot.date === date)
    .sort((a, b) => (a.offered ?? a.slot).start.localeCompare((b.offered ?? b.slot).start));
  const edits = { ...draft.edits };
  function setTime(row: DayRow, field: "start" | "end", value: string) {
    const { id, slot } = row;
    const times = { date, title: slot.title, start: slot.start, end: slot.end, [field]: value };
    const original = row.offered;
    if (original?.start === times.start && original.end === times.end) delete edits[id];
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
      !!edits[r.id] &&
      r.kind !== "removed" &&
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
        className="mx-auto max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] flex max-w-lg flex-col gap-3 overflow-hidden rounded-t-3xl px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetTitle>{format(parseISO(date), "EEEE, MMMM d")}</SheetTitle>
        <SheetDescription className="sr-only">
          {canEdit ? "Changes stay in your draft until you send them." : "Schedule details"}
        </SheetDescription>
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-0.5 py-1">
          {day.map((row, index) => {
            const { id, slot, kind } = row;
            const removed = kind === "removed";
            const edit = canEdit && row.editable;
            return (
              <div
                key={id}
                role="group"
                aria-labelledby={id + "-shift"}
                className="space-y-2 border-t border-border-soft pt-2"
              >
                <strong id={id + "-shift"} className="block break-words text-sm">
                  {day.length > 1 && <span>Shift {index + 1} · </span>}
                  {row.caption && <span className="text-primary">{row.caption} · </span>}
                  {slot.title}
                  <span className="sr-only"> {shiftLabel(row)}</span>
                </strong>
                {edit && !removed ? (
                  <div className="grid grid-cols-2 gap-2 max-[350px]:[&_svg]:hidden">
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
                  <p className={cn("text-sm", removed && "text-destructive line-through")}>
                    {fullRange(slot)}
                  </p>
                )}
                {edit && (
                  <div className="flex flex-wrap gap-1">
                    {edits[id]?.kind === "change" && row.offered && (
                      <Button variant="ghost" onClick={() => undo(id)}>
                        <Undo2 />
                        Undo edit
                      </Button>
                    )}
                    {removed ? (
                      <Button
                        variant="outline"
                        onClick={() => (row.offered ? undo(id) : setTime(row, "start", slot.start))}
                      >
                        <Undo2 /> Restore shift
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        onClick={() => {
                          if (!row.offered) undo(id);
                          else
                            change({ ...draft, edits: { ...edits, [id]: { kind: "remove", id } } });
                        }}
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
                      title: "Babysitter",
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
              <Textarea
                className="mt-1 rounded-xl bg-card font-normal"
                maxLength={1000}
                placeholder="Optional"
                value={draft.comments[date] ?? ""}
                onChange={(e) =>
                  change({ ...draft, comments: { ...draft.comments, [date]: e.target.value } })
                }
              />
            </label>
          )}
        </div>
        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            End must be after start.
          </p>
        )}
        <Button className="h-12 w-full shrink-0 rounded-xl" disabled={invalid} onClick={close}>
          Done
        </Button>
      </SheetContent>
    </Sheet>
  );
}
