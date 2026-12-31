import { useRef, useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import { RefreshCw } from "lucide-react";
import type { OwnerReview } from "@/lib/schedule-agreement";
import {
  ReviewDrafts,
  sessionKey,
  emptyDraft,
  statuses,
  type PersistDraft,
  type Exceptions,
} from "@/lib/schedule-review-mobile";
import {
  ownerResponse,
  ownerRows,
  outstanding,
  recipient,
  type OwnerResponse,
} from "@/lib/schedule-owner-review";
import { ReviewAction, ScheduleDaySheet, ScheduleMonth } from "./ScheduleMonthEditor";
import { DraftStatus } from "./CaregiverScheduleReview";
import { Button } from "./ui/button";

export function OwnerScheduleReview({
  view: v,
  user,
  drafts,
  saveDraft,
  send,
  retry,
  refresh,
}: {
  view: OwnerReview;
  user: string;
  drafts: ReviewDrafts;
  saveDraft?: PersistDraft;
  send: (cmd: OwnerResponse) => Promise<void>;
  retry: () => Promise<void>;
  refresh: () => void;
}) {
  const key = sessionKey(user, v);
  const session = useSyncExternalStore(
    drafts.subscribe,
    () => drafts.get(key, v.recovery),
    () => drafts.get(key, v.recovery),
  );
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const lock = useRef(false);
  const request = useRef<OwnerResponse | null>(null);
  const active = v.status === "awaiting_owner" && !v.readOnly && !sent;
  const draft = active ? session.draft : emptyDraft();
  const rows = ownerRows(v, draft);
  const pending = outstanding(v);
  const changed =
    Object.keys(draft.edits).length > 0 || Object.values(draft.comments).some((t) => t.trim());
  const name = (id: string) => v.names?.[id] ?? "Caregiver";
  const notes = v.comments.map((c) => ({
    ...c,
    current: c.version === v.version,
    author: c.author === "owner" ? "Family to " + name(c.memberId) : name(c.memberId),
  }));
  function edit(d: Exceptions) {
    request.current = null;
    setError("");
    drafts.edit(key, d);
    if (saveDraft) void drafts.persist(key, v, saveDraft);
  }
  async function submit() {
    if (lock.current || sent) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (v.status === "publication_failed") await retry();
      else {
        request.current ??= {
          ...ownerResponse(v, draft, crypto.randomUUID()),
          recoveryRevision: session.revision ?? 0,
        };
        await send(request.current);
        setSent(true);
      }
    } catch {
      setError(
        "Couldn’t confirm this action. Refresh and check the latest schedule before retrying.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }
  return (
    <section className="schedule-review space-y-1">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold lg:text-2xl">{format(parseISO(v.month + "-01"), "MMMM yyyy")}</h2>
        <Button variant="ghost" size="icon" aria-label="Refresh review" onClick={refresh}>
          <RefreshCw />
        </Button>
      </div>
      {active ? (
        <p role="status" className="text-xs text-muted-foreground [@media(max-height:720px)]:sr-only lg:not-sr-only lg:rounded-lg lg:bg-accent lg:px-3 lg:py-2 lg:text-sm lg:font-semibold lg:text-foreground">
          <span className="hidden lg:inline">Awaiting your approval · </span>
          {v.counter && <strong>{name(v.counter.memberId)} · </strong>}<span className="lg:hidden">Tap</span><span className="hidden lg:inline">Select</span> a day to edit shifts or
          comment.
        </p>
      ) : (
        <p role="status" className="rounded-lg bg-accent px-2 py-1 text-sm font-semibold">
          {v.readOnly && v.status === "awaiting_owner"
            ? "Waiting for the Schedule Manager to respond."
            : sent && v.status === "awaiting_owner"
              ? "Response saved. Refreshing…"
              : v.status === "awaiting_caregivers"
                ? v.required.length === 1
                  ? "Schedule sent. Waiting for " + name(v.required[0]!) + " to respond."
                  : "Schedule sent for caregiver approval."
                : statuses[v.status]}
        </p>
      )}
      {v.required.length > 1 && (active || v.status === "awaiting_caregivers") && (
        <p className="break-words text-sm text-muted-foreground" role="status">
          <strong className="text-foreground">
            {v.accepted.length} of {v.required.length} approved
          </strong>
          {pending.length > 0 && <> · Waiting for {pending.map(name).join(", ")}</>}
        </p>
      )}
      <ScheduleMonth
        month={v.month}
        rows={rows}
        notes={[
          ...notes,
          ...Object.entries(draft.comments).map(([date, text]) => ({
            date,
            text,
            current: true,
            author: "You",
          })),
        ]}
        onDay={setDay}
      />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {active && (
        <ReviewAction>
          <DraftStatus sync={session.sync} />
          <Button
            className="h-12 w-full rounded-xl text-base font-bold"
            onClick={submit}
            disabled={busy || !!day || session.sync === "saving" || session.sync === "conflict"}
          >
            {busy ? "Sending…" : changed ? "Send Revised Schedule" : "Accept Revised Schedule"}
          </Button>
          <p className="text-center text-xs text-muted-foreground [@media(max-height:700px)]:sr-only">
            {changed
              ? "All caregivers will review your changes."
              : pending.length
                ? "Publishes once all caregivers approve."
                : "Accepting publishes this schedule."}
          </p>
        </ReviewAction>
      )}
      {!v.readOnly && v.status === "publication_failed" && (
        <ReviewAction>
          <Button className="w-full" onClick={submit} disabled={busy}>
            Retry publication
          </Button>
        </ReviewAction>
      )}
      {day && (
        <ScheduleDaySheet
          date={day}
          rows={rows}
          notes={notes}
          draft={draft}
          change={edit}
          close={() => setDay("")}
          canEdit={active && !busy}
          recipientPicker={
            v.required.length > 1 && (
              <label className="block text-sm font-bold">
                New shifts and comment for
                <select
                  className="mt-1 h-11 w-full rounded-xl border bg-card px-3"
                  value={recipient(v, draft, day)}
                  onChange={(e) =>
                    edit({ ...draft, recipients: { ...draft.recipients, [day]: e.target.value } })
                  }
                >
                  {v.required.map((id) => (
                    <option key={id} value={id}>
                      {name(id)}
                    </option>
                  ))}
                </select>
              </label>
            )
          }
        />
      )}
    </section>
  );
}
