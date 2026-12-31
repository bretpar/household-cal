import type {
  AgreementCommand,
  OwnerReview,
  Recovery,
  RecoveryInput,
  AgreementStatus,
  CaregiverCounter,
  CaregiverReview,
  ReviewSlot,
} from "./schedule-agreement";

export type Edit = CaregiverCounter["edits"][number];
export type Exceptions = Recovery["draft"];
export type PersistDraft = (input: RecoveryInput) => Promise<number>;
export type Response = Extract<AgreementCommand, { action: "accept" | "counter" }>;
export type DraftSession = {
  draft: Exceptions;
  revision?: number;
  sync?: "saving" | "saved" | "conflict" | "restored";
  request?: Response;
  pending?: boolean;
  completed?: boolean;
};
export const emptyDraft = (): Exceptions => ({ edits: {}, comments: {} });
export const statuses: Record<AgreementStatus, string> = {
  awaiting_owner: "Changes sent. Waiting for the Schedule Manager to respond.",
  awaiting_caregivers: "Waiting for the other caregivers to respond.",
  agreed: "Schedule agreed. Publication is queued.",
  publishing: "Publishing the agreed schedule…",
  publication_failed: "Publication failed. Your response is saved. The Schedule Manager can retry.",
  published: "Published to your calendar.",
};
// A notification may point to the version just answered. While the fresh
// read is in flight allow the old view, then only the acknowledged revision.
export function replacedReview(target: number | undefined, current: number, submitted?: number) {
  return target !== undefined && current !== target && current !== submitted;
}

export function editable(view: CaregiverReview) {
  return view.status === "awaiting_caregivers" && !view.accepted;
}
export function sessionKey(user: string, v: CaregiverReview | OwnerReview) {
  return [user, v.familyId, v.month, v.agreementId, v.version].join("/");
}
export function responseFor(view: CaregiverReview, draft: Exceptions, requestId: string): Response {
  if (!editable(view)) throw Error("This schedule is no longer available for review.");
  const { familyId, month, agreementId, version } = view;
  const scope = { familyId, month, agreementId, version, requestId };
  const comments = Object.entries(draft.comments)
    .filter(([, text]) => text.trim())
    .map(([date, text]) => ({ date, text: text.trim() }));
  const edits = Object.values(draft.edits);
  if (!edits.length && !comments.length) return { ...scope, action: "accept" };
  for (const edit of edits) {
    if (
      edit.kind !== "add" &&
      !view.changes.some(
        (c) => c.editable && c.id === edit.id && (edit.kind !== "remove" || !!c.after),
      )
    )
      throw Error("Refresh the schedule to review this shift.");
    if (
      edit.kind !== "remove" &&
      (!edit.start ||
        !edit.end ||
        edit.end <= edit.start ||
        !edit.title.trim() ||
        !edit.date.startsWith(month + "-"))
    )
      throw Error("Check the shift title and times. End must be after start.");
  }
  return { ...scope, action: "counter", edits, comments };
}
export type DayRow = {
  id: string;
  slot: ReviewSlot;
  kind: "confirmed" | "added" | "modified" | "removed";
  // The offered value allows a draft edit to be reverted without rendering a second shift.
  offered?: ReviewSlot;
  caption?: string;
  editable: boolean;
};

function sameReviewSlot(a: ReviewSlot, b: ReviewSlot) {
  return a.date === b.date && a.start === b.start && a.end === b.end && a.title === b.title;
}

export function scheduleRows(
  v: Pick<CaregiverReview, "status" | "confirmed" | "changes"> & { role?: "owner" | "caregiver" },
  draft: Exceptions,
): DayRow[] {
  const published = v.status === "published";
  const legacyFeed = v.confirmed?.every((slot) => slot.coveredByProposal === undefined);
  const legacyCopies = new Set<string>();
  const rows: DayRow[] = (v.confirmed ?? []).flatMap((slot, i): DayRow[] => {
    if (published && slot.agreedOccurrence === undefined) legacyCopies.add("live-" + i);
    return (published ? v.role !== "owner" && slot.agreedOccurrence : slot.coveredByProposal)
      ? []
      : [
          {
            ...(slot.caption ? { caption: slot.caption } : {}),
            id: "live-" + i,
            slot,
            kind: "confirmed",
            editable: false,
          },
        ];
  });
  if (published && v.role === "owner" && v.confirmed) return rows;
  for (const { id, before, after, editable } of v.changes) {
    if (published) {
      // Only the authenticated participant's agreed terms survive publication.
      // Older feeds lack journal matching. Consume at most one live copy per
      // agreed shift, never another snapshot with identical hours.
      if (!after) continue;
      const copy = rows.findIndex((r) => legacyCopies.has(r.id) && sameReviewSlot(r.slot, after));
      if (copy >= 0) rows.splice(copy, 1);
      rows.push({ id, slot: after, kind: "confirmed", editable: false });
      continue;
    }
    // Legacy previews lack server-side occurrence matching.
    if (legacyFeed && before) {
      const index = rows.findIndex(
        (r) => r.id.startsWith("live-") && sameReviewSlot(r.slot, before),
      );
      if (index >= 0) rows.splice(index, 1);
    }
    const edit = draft.edits[id];
    const slot = edit?.kind === "change" ? edit : (after ?? before);
    if (!slot) continue;
    // Compare an unsent edit with the shift that was offered. Otherwise
    // compare the two sides supplied for the current review.
    const baseline = edit ? after : before;
    let kind: DayRow["kind"] = "confirmed";
    if (edit?.kind === "remove" || (!after && !edit)) kind = "removed";
    else if (!baseline) kind = "added";
    else if (!sameReviewSlot(baseline, slot)) kind = "modified";
    rows.push({ id, slot, kind, editable, ...(after ? { offered: after } : {}) });
  }
  if (!published)
    for (const [id, edit] of Object.entries(draft.edits)) {
      if (edit.kind === "add") rows.push({ id, slot: edit, kind: "added", editable: true });
    }
  return rows.sort(
    (a, b) => a.slot.date.localeCompare(b.slot.date) || a.slot.start.localeCompare(b.slot.start),
  );
}

// Volatile workspace cache. Recovery is only supplied by an authenticated read.
export class ReviewDrafts {
  family = "";
  selection = new Map<string, string>();
  private sessions = new Map<string, DraftSession>();
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get(key: string, recovery?: Recovery) {
    let session = this.sessions.get(key);
    if (!session) {
      session = recovery ? { ...recovery, sync: "restored" } : { draft: emptyDraft() };
      this.sessions.set(key, session);
    }
    return session;
  }
  private set(key: string, session: DraftSession) {
    this.sessions.set(key, session);
    this.listeners.forEach((fn) => fn());
  }
  async persist(key: string, view: CaregiverReview | OwnerReview, save: PersistDraft) {
    const { familyId, month, agreementId, version } = view;
    let current = this.get(key);
    if (current.sync === "saving" || current.sync === "conflict") return;
    this.set(key, { ...current, sync: "saving" });
    // Serialize writes, coalescing edits made during a save. Never overwrite
    // another tab's revision or send after a failed compare-and-swap.
    try {
      for (;;) {
        const revision = await save({
          familyId,
          month,
          agreementId,
          version,
          draft: current.draft,
          revision: current.revision ?? 0,
        });
        const latest = this.get(key);
        const done = latest.draft === current.draft;
        current = { ...latest, revision, sync: done ? "saved" : "saving" };
        this.set(key, current);
        if (done) return;
      }
    } catch {
      this.set(key, { ...this.get(key), sync: "conflict" });
    }
  }
  edit(key: string, draft: Exceptions) {
    const old = this.get(key);
    if (!old.pending && !old.completed) {
      const { request, ...rest } = old;
      this.set(key, { ...rest, draft });
    }
  }
  async send(key: string, view: CaregiverReview, submit: (command: Response) => Promise<void>) {
    const current = this.get(key);
    if (
      current.pending ||
      current.completed ||
      current.sync === "saving" ||
      current.sync === "conflict"
    )
      return;
    const request = current.request ?? {
      ...responseFor(view, current.draft, crypto.randomUUID()),
      recoveryRevision: current.revision ?? 0,
    };
    this.set(key, { ...current, request, pending: true });
    try {
      await submit(request);
      this.set(key, { draft: emptyDraft(), completed: true });
    } catch (e) {
      this.set(key, { ...current, request, pending: false });
      throw e;
    }
  }
}

export function shortShiftTime(time: string) {
  if (!time) return "—";
  const hour = Number(time.slice(0, 2));
  return (
    String(hour % 12 || 12) + (time.endsWith(":00") ? "" : time.slice(2)) + (hour >= 12 ? "p" : "a")
  );
}
