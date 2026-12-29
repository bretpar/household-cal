import { useRef, useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import {
  Check,
  Clock3,
  MessageCircle,
  Plus,
  Minus,
  ArrowRight,
  RefreshCw,
  ChevronRight,
} from "lucide-react";
import type { OwnerReview } from "@/lib/schedule-agreement";
import {
  ReviewDrafts,
  sessionKey,
  emptyDraft,
  range,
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
import { ScheduleDaySheet, ScheduleMonth } from "./ScheduleMonthEditor";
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
  const dateLabel = (date: string) => format(parseISO(date), "EEE, MMM d");
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">{format(parseISO(v.month + "-01"), "MMMM yyyy")}</h2>
          <p className="text-xs text-muted-foreground">
            Version {v.version} · {v.timeZone.replaceAll("_", " ")}
          </p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Refresh review" onClick={refresh}>
          <RefreshCw />
        </Button>
      </div>
      {active && v.counter ? (
        <div className="overflow-hidden rounded-2xl border border-border-soft bg-card">
          <h3 className="bg-member-sky-soft px-4 py-3 font-bold text-member-sky-ink">
            {name(v.counter.memberId)} requested changes
          </h3>
          {v.counter.changes.map(({ id, before, after }) => {
            const slot = after ?? before!;
            const Icon = !before ? Plus : !after ? Minus : Clock3;
            return (
              <button
                key={id}
                className="flex w-full items-center gap-3 border-b border-border-soft px-4 py-3 text-left text-sm"
                onClick={() => setDay(slot.date)}
              >
                <Icon className="size-5 shrink-0 text-primary" />
                <span className="flex-1">
                  <strong>{!before ? "Add shift" : !after ? "Remove shift" : "Change time"}</strong>{" "}
                  · {dateLabel(slot.date)}
                  <span className="mt-1 flex items-center gap-2 text-muted-foreground">
                    {before && (
                      <s>
                        {before.date !== slot.date ? dateLabel(before.date) + " " : ""}
                        {range(before)}
                      </s>
                    )}
                    {before && after && <ArrowRight className="size-4" />}
                    {after && <b className="text-foreground">{range(after)}</b>}
                  </span>
                </span>
                <ChevronRight className="size-4" />
              </button>
            );
          })}
          {newNotes.map((n, i) => (
            <button
              key={i}
              className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm"
              onClick={() => setDay(n.date)}
            >
              <MessageCircle className="size-5 shrink-0 text-primary" />
              <span className="min-w-0 break-words">
                <strong>{dateLabel(n.date)}</strong>
                <br />
                {n.text}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p role="status" className="rounded-xl bg-accent p-3 text-sm font-semibold">
          {sent && v.status === "awaiting_owner"
            ? "Response saved. Refreshing…"
            : v.status === "awaiting_caregivers"
              ? "Waiting for caregiver approval."
              : statuses[v.status]}
        </p>
      )}
      <div className="space-y-2 rounded-xl border border-border-soft bg-card p-3 text-sm">
        <h3 className="font-bold">
          Caregiver approvals · {v.accepted.length} of {v.required.length}
        </h3>
        {v.required.map((id) => (
          <div key={id} className="flex items-center justify-between gap-2">
            <span className="break-words">{name(id)}</span>
            {pending.includes(id) ? (
              <span className="rounded-lg bg-member-amber-soft px-2 py-1 text-xs font-bold text-member-amber-ink">
                Outstanding
              </span>
            ) : (
              <span className="flex gap-1 text-xs font-bold text-member-teal-ink">
                <Check className="size-4" />
                Approved
              </span>
            )}
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {active && (
        <>
          <p className="text-sm">
            {changed
              ? "Sending edits starts a new version for all caregivers."
              : pending.length
                ? "After you accept, the remaining caregivers must approve before publication."
                : "Accepting publishes the entire revised schedule automatically."}
          </p>
          <DraftStatus sync={session.sync} />
          <Button
            className="h-12 w-full rounded-xl font-bold"
            onClick={submit}
            disabled={busy || !!day || session.sync === "saving" || session.sync === "conflict"}
          >
            {busy ? "Sending…" : changed ? "Send Revised Schedule" : "Accept Revised Schedule"}
          </Button>
          <p className="text-sm text-muted-foreground">
            Tap a day to adjust a shift or leave a comment.
          </p>
        </>
      )}
      {v.status === "publication_failed" && (
        <Button className="w-full" onClick={submit} disabled={busy}>
          Retry publication
        </Button>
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
          }
        />
      )}
    </section>
  );
}
