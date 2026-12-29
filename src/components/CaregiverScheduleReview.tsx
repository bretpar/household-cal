import { useState, useSyncExternalStore, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { Check, Send, CalendarDays, ClipboardList, ChevronRight, RefreshCw } from "lucide-react";
import type { CaregiverReview } from "@/lib/schedule-agreement";
import {
  editable,
  emptyDraft,
  sessionKey,
  ReviewDrafts,
  scheduleRows,
  range,
  statuses,
  type Response,
  type PersistDraft,
} from "@/lib/schedule-review-mobile";
import { Button } from "./ui/button";
import { ScheduleMonth, ScheduleDaySheet } from "./ScheduleMonthEditor";
import { cn } from "@/lib/utils";

export function WorkHub({
  schedule,
  timesheets,
  openTimesheets = false,
}: {
  schedule: ReactNode;
  timesheets: ReactNode;
  openTimesheets?: boolean;
}) {
  const [times, setTimes] = useState(openTimesheets);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div role="group" aria-label="Work" className="flex rounded-2xl bg-muted p-1">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            aria-pressed={times === value}
            onClick={() => setTimes(value)}
            className={cn(
              "flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold text-muted-foreground",
              times === value && "bg-card text-primary shadow-sm",
            )}
          >
            {value ? <ClipboardList className="size-4" /> : <CalendarDays className="size-4" />}
            {value ? "Timesheets" : "Schedule"}
          </button>
        ))}
      </div>
      {times ? timesheets : schedule}
    </div>
  );
}
export function CaregiverScheduleReview({
  user,
  view,
  drafts,
  onSend,
  saveDraft,
  refresh,
}: {
  user: string;
  view: CaregiverReview;
  drafts: ReviewDrafts;
  saveDraft?: PersistDraft;
  onSend: (cmd: Response) => Promise<void>;
  refresh: () => void;
}) {
  const [day, setDay] = useState("");
  const [error, setError] = useState("");
  const key = sessionKey(user, view);
  const session = useSyncExternalStore(
    drafts.subscribe,
    () => drafts.get(key, view.recovery),
    () => drafts.get(key, view.recovery),
  );
  const active = editable(view) && !session.completed;
  const draft = active ? session.draft : emptyDraft();
  const rows = scheduleRows(view, draft);
  const notes = view.comments.map((c) => ({
    ...c,
    author: c.author === "owner" ? "Family" : "You",
  }));
  const comments = Object.entries(draft.comments)
    .filter(([, text]) => text.trim())
    .map(([date, text]) => ({ date, text, author: "Draft" }));
  const changed = Object.keys(draft.edits).length + comments.length;
  const actions = rows.filter((r) => r.kind === (changed ? "requested" : "proposed"));
  const dates = [
    ...new Set([...actions.map((r) => r.slot.date), ...comments.map((c) => c.date)]),
  ].sort();
  async function send() {
    setError("");
    try {
      await drafts.send(key, view, onSend);
    } catch {
      setError("Couldn’t confirm your response. Check shift times and refresh before retrying.");
    }
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-extrabold">
            {format(parseISO(view.month + "-01"), "MMMM yyyy")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {view.timeZone.replaceAll("_", " ")} · Version {view.version}
          </p>
        </div>
        <Button aria-label="Refresh schedule" variant="ghost" size="icon" onClick={refresh}>
          <RefreshCw />
        </Button>
      </div>
      {active ? (
        <p className="text-sm">Tap a day to request a change or leave a comment.</p>
      ) : (
        <p role="status" className="rounded-xl bg-accent p-3 text-sm font-semibold">
          {editable(view) ? "Response saved. Refreshing schedule…" : statuses[view.status]}
        </p>
      )}
      <ScheduleMonth
        month={view.month}
        rows={rows}
        notes={[...notes, ...comments]}
        onDay={setDay}
      />
      {active && (
        <div className="space-y-2">
          <DraftStatus sync={session.sync} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            className="h-12 w-full rounded-xl text-base font-bold"
            disabled={
              session.pending || !!day || session.sync === "saving" || session.sync === "conflict"
            }
            onClick={send}
          >
            {changed ? <Send /> : <Check />}
            {session.pending ? "Sending…" : changed ? "Send Proposed Changes" : "Accept Schedule"}
          </Button>
        </div>
      )}
      {dates.length > 0 && (
        <div className="space-y-1 pb-3">
          <h3 className="text-sm font-bold">{changed ? "Your draft" : "Proposed shifts"}</h3>
          {dates.map((date) => (
            <button
              key={date}
              className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-card px-3 py-2 text-left text-sm"
              onClick={() => setDay(date)}
            >
              <strong className="w-16 shrink-0">{format(parseISO(date), "EEE d")}</strong>
              <span className="min-w-0 flex-1">
                {actions
                  .filter((r) => r.slot.date === date)
                  .map((r) => (
                    <span key={r.id} className="block">
                      {r.removed ? "Remove " : ""}
                      {range(r.slot)}
                    </span>
                  ))}
                {comments
                  .filter((c) => c.date === date)
                  .map((c) => (
                    <span key={date} className="block truncate">
                      {c.text}
                    </span>
                  ))}
              </span>
              <ChevronRight className="size-4" />
            </button>
          ))}
        </div>
      )}
      {day && (
        <ScheduleDaySheet
          date={day}
          rows={rows}
          notes={notes}
          draft={draft}
          change={(d) => {
            setError("");
            drafts.edit(key, d);
            if (saveDraft) void drafts.persist(key, view, saveDraft);
          }}
          close={() => setDay("")}
          canEdit={active && !session.pending}
        />
      )}
    </section>
  );
}

export function DraftStatus({ sync }: { sync: string | undefined }) {
  if (!sync) return null;
  return (
    <p
      role="status"
      className={cn("text-xs", sync === "conflict" ? "text-destructive" : "text-muted-foreground")}
    >
      {sync === "conflict"
        ? "Draft not saved. Copy your changes and reload to check for a newer draft."
        : sync === "saving"
          ? "Saving your private draft…"
          : sync === "restored"
            ? "Private draft restored."
            : "Private draft saved."}
    </p>
  );
}
