import { useRef, useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import { MessageCircle, RefreshCw } from "lucide-react";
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
  const active = v.status === "awaiting_owner" && !sent;
  const draft = active ? session.draft : emptyDraft();
  const rows = ownerRows(v, draft);
  const pending = outstanding(v);
  const changed =
    Object.keys(draft.edits).length > 0 || Object.values(draft.comments).some((t) => t.trim());
  const name = (id: string) => v.names?.[id] ?? "Caregiver";
  const notes = v.comments.map((c) => ({
    ...c,
    author: c.author === "owner" ? "You to " + name(c.memberId) : name(c.memberId),
  }));
  const newNotes = notes.filter((n) => n.version === v.version && v.status === "awaiting_owner");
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
  const changes = v.counter?.changes ?? [];
  const summary = [
    [changes.filter((c) => c.before && c.after).length, "changed"],
    [changes.filter((c) => !c.before).length, "added"],
    [changes.filter((c) => !c.after).length, "removed"],
  ]
    .filter(([count]) => count)
    .map((pair) => pair.join(" "))
    .join(" · ");
  return (
    <section className="schedule-review space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">{format(parseISO(v.month + "-01"), "MMMM yyyy")}</h2>
        <Button variant="ghost" size="icon" aria-label="Refresh review" onClick={refresh}>
          <RefreshCw />
        </Button>
      </div>
      {active ? (
        <p className="text-sm [@media(max-height:600px)]:sr-only">
          Tap a day to edit shifts or comment.
        </p>
      ) : (
        <p role="status" className="rounded-xl bg-accent p-3 text-sm font-semibold">
          {sent && v.status === "awaiting_owner"
            ? "Response saved. Refreshing…"
            : v.status === "awaiting_caregivers"
              ? "Waiting for caregiver approval."
              : statuses[v.status]}
        </p>
      )}
      <ScheduleMonth
        month={v.month}
        rows={rows}
        notes={[
          ...notes,
          ...Object.entries(draft.comments).map(([date, text]) => ({ date, text, author: "You" })),
        ]}
        onDay={setDay}
      />

      {active && v.counter && (
        <div className="space-y-1 text-sm">
          <p className="break-words">
            <strong>{name(v.counter.memberId)}</strong> · {summary || "Commented on your schedule"}
          </p>
          {newNotes.map((note, i) => (
            <button
              key={i}
              onClick={() => setDay(note.date)}
              className="flex w-full items-center gap-2 rounded-xl bg-accent px-3 py-2 text-left text-sm"
            >
              <MessageCircle className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 line-clamp-2 break-words">
                <strong>{format(parseISO(note.date), "MMM d")}</strong> · {note.text}
              </span>
            </button>
          ))}
        </div>
      )}
      {(active || v.status === "awaiting_caregivers") && (
        <p className="break-words text-sm text-muted-foreground" role="status">
          <strong className="text-foreground">
            {v.accepted.length} of {v.required.length} approved
          </strong>
          {pending.length > 0 && <> · Waiting for {pending.map(name).join(", ")}</>}
        </p>
      )}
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
          <p className="text-center text-xs text-muted-foreground">
            {changed
              ? "All caregivers will review your changes."
              : pending.length
                ? "Publishes once all caregivers approve."
                : "Accepting publishes this schedule."}
          </p>
        </ReviewAction>
      )}
      {v.status === "publication_failed" && (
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
