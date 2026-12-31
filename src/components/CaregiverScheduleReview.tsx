import { useState, useSyncExternalStore, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import {
  Check,
  Send,
  CalendarDays,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from "lucide-react";
import type { CaregiverReview } from "@/lib/schedule-agreement";
import {
  editable,
  emptyDraft,
  sessionKey,
  ReviewDrafts,
  scheduleRows,
  statuses,
  type Response,
  type PersistDraft,
} from "@/lib/schedule-review-mobile";
import { Button } from "./ui/button";
import { ReviewAction, ScheduleMonth, ScheduleDaySheet } from "./ScheduleMonthEditor";
import { cn } from "@/lib/utils";

function WorkCount({ count }: { count: number }) {
  return count > 0 ? (
    <span
      className="rounded-full bg-destructive px-1.5 text-[10px] font-bold text-destructive-foreground"
      aria-label={count + " pending"}
    >
      {count}
    </span>
  ) : null;
}

export function WorkHub({
  schedule,
  timesheets,
  guides,
  initial = "home",
  onBack,
  scheduleCount = 0,
  timesheetCount = 0,
}: {
  schedule: ReactNode;
  timesheets: ReactNode;
  guides: ReactNode;
  initial?: "home" | "schedule" | "timesheets";
  onBack?: () => void;
  scheduleCount?: number;
  timesheetCount?: number;
}) {
  const [panel, setPanel] = useState(initial);
  return (
    <div className={cn("mx-auto max-w-2xl", panel === "schedule" ? "space-y-1 lg:max-w-none lg:space-y-3" : "space-y-3")}>
      <header className="flex items-center gap-2">
        {panel !== "home" && (
          <Button
            variant="ghost"
            size="icon"
            className="-ml-2"
            aria-label="Back to Work"
            onClick={() => {
              setPanel("home");
              onBack?.();
            }}
          >
            <ChevronLeft />
          </Button>
        )}
        <h1
          className={panel === "schedule" ? "text-lg font-bold lg:text-2xl" : "text-2xl font-bold sm:text-3xl"}
        >
          {panel === "home" ? "Work" : panel === "timesheets" ? "Timesheets" : "Schedules"}
        </h1>
      </header>
      {panel === "timesheets" ? (
        timesheets
      ) : panel === "schedule" ? (
        schedule
      ) : (
        <>
          <Button
            variant="secondary"
            onClick={() => setPanel("timesheets")}
            className="flex h-auto w-full justify-start gap-3 whitespace-normal rounded-xl border border-border-soft p-3.5 text-left shadow-soft"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-card">
              <ClipboardCheck aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-base font-bold">
                Timesheets <WorkCount count={timesheetCount} />
              </span>
              <span className="block text-sm text-muted-foreground">Hours and time cards</span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          </Button>
          <div className="grid grid-cols-2 gap-3 [&>button]:aspect-square [&>button]:w-full">
            <Button
              variant="ghost"
              onClick={() => setPanel("schedule")}
              className="flex h-auto min-h-28 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-xl border border-border-soft bg-card p-3.5 text-left"
            >
              <span className="flex w-full items-center justify-between">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted">
                  <CalendarDays aria-hidden />
                </span>
                <WorkCount count={scheduleCount} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">Schedules</span>
                <span className="block text-xs text-muted-foreground">Review shifts</span>
              </span>
            </Button>
            {guides}
          </div>
        </>
      )}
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
    current: c.version === view.version,
    author: c.author === "owner" ? "Family" : "You",
  }));
  const comments = Object.entries(draft.comments)
    .filter(([, text]) => text.trim())
    .map(([date, text]) => ({ date, text, current: true, author: "Draft" }));
  const changed = Object.keys(draft.edits).length + comments.length;
  async function send() {
    setError("");
    try {
      await drafts.send(key, view, onSend);
    } catch {
      setError("Couldn’t confirm your response. Check shift times and refresh before retrying.");
    }
  }
  return (
    <section className="schedule-review space-y-1">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold lg:text-2xl">{format(parseISO(view.month + "-01"), "MMMM yyyy")}</h2>
        </div>
        <Button aria-label="Refresh schedule" variant="ghost" size="icon" onClick={refresh}>
          <RefreshCw />
        </Button>
      </div>
      {active ? (
        <p role="status" className="text-xs text-muted-foreground [@media(max-height:720px)]:sr-only lg:not-sr-only lg:rounded-lg lg:bg-accent lg:px-3 lg:py-2 lg:text-sm lg:font-semibold lg:text-foreground">
          <span className="hidden lg:inline">Awaiting your approval · Select a day to edit shifts or comment.</span>
          <span className="lg:hidden">Tap a day to edit shifts or comment.</span>
        </p>
      ) : (
        <p role="status" className="rounded-lg bg-accent px-2 py-1 text-sm font-semibold">
          {editable(view) ? "Response saved. Refreshing schedule…" : statuses[view.status]}
        </p>
      )}
      <ScheduleMonth
        caregiver
        month={view.month}
        rows={rows}
        notes={[...notes, ...comments]}
        onDay={setDay}
      />
      {active && (
        <ReviewAction>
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
        </ReviewAction>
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
