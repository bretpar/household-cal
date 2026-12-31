import {
  deleteDraftShift,
  draftSchema,
  type Assignment,
  type ScheduleDraft,
} from "./schedule-builder";
import type { PublishPlanOp } from "./schedule-publish";
import type { loadPublishPlan } from "./schedule-publish.server";
import type {
  AgreementCommand,
  AgreementReceipt,
  CaregiverCounter,
  CaregiverReview,
  OwnerReview,
  ReviewSlot,
} from "./schedule-agreement";

export type Snapshot = Awaited<ReturnType<typeof loadPublishPlan>>;
export type Actor = { userId: string; memberId: string | null }; // null only for a verified owner
export type State = OwnerReview & {
  // Only the last submitted terms. Approvals on the same version retain this baseline.
  previousTerms?: Record<
    string,
    {
      offered: ReviewSlot | null;
      memberId: string | null;
      original: ReviewSlot | null;
      originalMemberId: string | null;
      occurrenceKey?: string;
    }
  >;
  ownerId: string;
  source: string;
  versions: Record<string, string>;
  roster: Record<string, string>;
};
export function check(value: unknown, message = "Agreement unavailable"): asserts value {
  if (!value) throw new Error(message);
}
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

function member(a?: Assignment) {
  if (!a) return null;
  check(a.kind === "caregiver", "A linked caregiver is required");
  return a.family_member_id;
}
function slot({ date, start, end, title }: ReviewSlot) {
  return { date, start, end, title };
}
function sides(s: State, op: PublishPlanOp) {
  const before = op.original;
  const after = s.draft.shifts.find((p) => p.id === op.shiftId);
  return { before, after, from: member(before?.assignment), to: member(after?.assignment) };
}
export function receipt(s: State): AgreementReceipt {
  const { familyId, month, agreementId, version, status } = s;
  return { familyId, month, agreementId, version, status };
}
export function review(s: State, actor: Actor, readOnly = false): OwnerReview | CaregiverReview {
  const id = actor.memberId;
  const { timeZone, draft, draftId, draftRevision, required, accepted, comments } = s;
  if (!id) {
    check(readOnly || actor.userId === s.ownerId);
    return {
      ...receipt(s),
      role: "owner",
      timeZone,
      draft,
      ops: s.ops,
      ...(s.counter ? { counter: s.counter } : {}),
      ...(s.previousTerms && !s.counter
        ? {
            // Owner revisions are compared with the caregiver's last submission.
            // Reverting an update can remove the op from the publication plan.
            previousChanges: Object.entries(s.previousTerms).map(([id, term]) => {
              const shift = draft.shifts.find((item) => item.id === id);
              return {
                id,
                before: term.offered,
                after: shift
                  ? slot(shift)
                  : s.ops.some((op) => op.shiftId === id)
                    ? null
                    : term.original,
              };
            }),
          }
        : {}),
      draftId,
      draftRevision,
      required,
      accepted,
      comments,
    };
  }
  check(s.roster[id] === actor.userId);
  return {
    ...receipt(s),
    role: "caregiver",
    timeZone,
    accepted: accepted.includes(id),
    comments: comments.filter((c) => c.memberId === id).map(({ memberId, ...c }) => c),
    changes: caregiverChanges(s, id),
  };
}

function submittedTerms(s: State): NonNullable<State["previousTerms"]> {
  return Object.fromEntries(
    s.ops.map((op) => {
      const { before, after, from, to } = sides(s, op);
      return [
        op.shiftId,
        {
          offered: after ? slot(after) : null,
          memberId: to,
          original: before ? slot(before) : null,
          originalMemberId: from,
          ...(before ? { occurrenceKey: before.occurrenceKey } : {}),
        },
      ];
    }),
  );
}

function caregiverChanges(s: State, memberId: string): CaregiverReview["changes"] {
  const current = new Map(s.ops.map((op) => [op.shiftId, op]));
  const ids = new Set([...current.keys(), ...Object.keys(s.previousTerms ?? {})]);
  return [...ids].flatMap((id) => {
    const prior = s.previousTerms?.[id];
    const op = current.get(id);
    // A withdrawn create disappears from the plan. A reverted update returns
    // to its original calendar slot. Neither is an editable publication op.
    const original = op?.original;
    const proposed = s.draft.shifts.find((shift) => shift.id === id);
    const from = prior ? prior.memberId : member(original?.assignment);
    const to = proposed ? member(proposed.assignment) : op ? null : prior?.originalMemberId;
    const before = prior ? prior.offered : original;
    const after = proposed ?? (op ? null : prior?.original);
    if (from !== memberId && to !== memberId) return [];
    const liveMember = member(original?.assignment);
    return [
      {
        id,
        before: from === memberId && before ? slot(before) : null,
        after: to === memberId && after ? slot(after) : null,
        editable: !!op && [liveMember, from, to].every((who) => !who || who === memberId),
      },
    ];
  });
}

function counterDraft(s: State, actor: Actor, cmd: CaregiverCounter) {
  const view = review(s, actor);
  check(view.role === "caregiver" && actor.memberId);
  let draft = s.draft;
  const seen = new Set<string>();
  for (const edit of cmd.edits) {
    if (edit.kind === "add") {
      draft = {
        ...draft,
        shifts: [
          ...draft.shifts,
          {
            ...slot(edit),
            id: crypto.randomUUID(),
            assignment: { kind: "caregiver", family_member_id: actor.memberId },
          },
        ],
      };
      continue;
    }
    check(!seen.has(edit.id) && view.changes.some((c) => c.id === edit.id && c.editable));
    seen.add(edit.id);
    const shift = [...draft.shifts, ...(draft.removals ?? [])].find((p) => p.id === edit.id);
    check(shift);
    const published = s.ops.some((op) => op.shiftId === edit.id && op.original);
    if (edit.kind === "remove") {
      check(draft.shifts.includes(shift));
      draft = deleteDraftShift(draft, shift, published);
    } else {
      const { confirmation, restoreProposal, ...base } = shift;
      draft = {
        ...draft,
        shifts: [
          ...draft.shifts.filter((p) => p.id !== edit.id),
          {
            ...base,
            ...slot(edit),
            assignment: { kind: "caregiver", family_member_id: actor.memberId },
          },
        ],
        removals: (draft.removals ?? []).filter((p) => p.id !== edit.id),
      };
    }
  }
  return draftSchema.parse(draft);
}

export function checkedPlan(snapshot: Snapshot) {
  const { plan, eventVersions: versions, babysitterSourceId: source, timeZone } = snapshot;
  check(source && !plan.ops.some((o) => o.kind === "conflict"), "Schedule requires review");
  const ops = plan.ops.filter((o) => o.kind !== "unchanged");
  const keys = new Set<string>();
  for (const op of ops) {
    if (op.kind === "create") continue;
    const o = op.original;
    check(
      o && o.eventVersion && o.eventVersion === versions[o.eventId] && !keys.has(o.occurrenceKey),
    );
    keys.add(o.occurrenceKey);
  }
  return { ops, versions, source, timeZone };
}

export async function transition(
  previous: State | null,
  actor: Actor,
  cmd: AgreementCommand,
  plan: (owner: string, candidate?: ScheduleDraft) => Promise<Snapshot>,
  resolve: (ids: string[]) => Promise<Record<string, string>>,
): Promise<State> {
  const { agreementId, month, familyId } = cmd;
  const id = actor.memberId;
  const ownerId = previous?.ownerId ?? actor.userId;
  if (cmd.action === "propose") {
    check(!previous && !id);
  } else {
    check(
      previous &&
        previous.agreementId === agreementId &&
        previous.familyId === familyId &&
        previous.month === month &&
        previous.version === cmd.version &&
        (previous.status === "awaiting_owner" || previous.status === "awaiting_caregivers"),
      "Stale agreement",
    );
    review(previous, actor);
    check(
      id
        ? previous.status === "awaiting_caregivers" &&
            !previous.accepted.includes(id) &&
            cmd.action !== "revise"
        : previous.status === "awaiting_owner" && cmd.action !== "counter",
    );
  }
  const current = await plan(ownerId, previous?.draft);
  const { id: draftId, revision: draftRevision, content } = current.draft;
  const live = checkedPlan(current);
  const base = cmd.action === "propose" ? cmd : previous;
  check(base && base.draftId === draftId && base.draftRevision === draftRevision, "Stale draft");
  if (previous) {
    const { ops, versions, source, timeZone } = previous;
    check(canonical(live) === canonical({ ops, versions, source, timeZone }), "Stale calendar");
  }
  const draft =
    cmd.action === "counter" && previous
      ? counterDraft(previous, actor, cmd)
      : cmd.action === "revise" && cmd.draft
        ? cmd.draft
        : content;
  check([...draft.shifts, ...(draft.removals ?? [])].every((p) => p.date.startsWith(month + "-")));
  const changed = canonical(draft) !== canonical(content);
  const evaluated = changed ? await plan(ownerId, draft) : current;
  check(evaluated.draft.id === draftId && evaluated.draft.revision === draftRevision);
  const next = checkedPlan(evaluated);
  check(next.source === live.source && next.timeZone === live.timeZone);
  for (const [event, version] of Object.entries(next.versions)) {
    if (live.versions[event]) check(live.versions[event] === version, "Stale calendar");
  }
  const accepting = cmd.action === "accept";
  const version = (previous?.version ?? 0) + (accepting ? 0 : 1);
  const state: State = {
    role: "owner",
    familyId,
    month,
    agreementId,
    version,
    ownerId,
    draftId,
    draftRevision,
    draft,
    ...next,
    status: "awaiting_caregivers",
    required: [...(previous?.required ?? [])],
    roster: {},
    accepted: accepting ? [...(previous?.accepted ?? [])] : [],
    comments: [...(previous?.comments ?? [])],
  };
  if (previous) {
    if (!accepting) state.previousTerms = submittedTerms(previous);
    else if (previous.previousTerms) state.previousTerms = previous.previousTerms;
  }
  // Compare to the previous offer, not the live calendar. Dropping an
  // unpublished addition must also appear as a removal for the owner.
  if (cmd.action === "counter" && previous && id) {
    const before = new Map(previous.draft.shifts.map((s) => [s.id, slot(s)]));
    const after = new Map(draft.shifts.map((s) => [s.id, slot(s)]));
    state.counter = {
      memberId: id,
      changes: [...new Set([...before.keys(), ...after.keys()])].flatMap((key) => {
        const old = before.get(key) ?? null,
          next = after.get(key) ?? null;
        return canonical(old) === canonical(next) ? [] : [{ id: key, before: old, after: next }];
      }),
    };
  } else if (accepting && previous?.counter) state.counter = previous.counter;
  // Keep prior participants through withdrawals, including the last proposed addition.
  for (const op of state.ops) {
    const { from, to } = sides(state, op);
    for (const who of [from, to])
      if (who && !state.required.includes(who)) state.required.push(who);
  }
  check(state.required.length, "No changes to review");
  state.roster = await resolve(state.required);
  for (const who of state.required) {
    check(
      state.roster[who] && (!previous?.roster[who] || previous.roster[who] === state.roster[who]),
    );
  }
  if (!accepting) {
    // Reordering rows or changing hidden draft metadata is not a new offer.
    if (previous && !cmd.comments.length) {
      const terms = (s: State) =>
        s.ops
          .map((op) => {
            const { before, after } = sides(s, op);
            return canonical([
              before ?? null,
              after && { ...slot(after), assignment: after.assignment },
            ]);
          })
          .sort();
      check(canonical(terms(previous)) !== canonical(terms(state)), "Empty revision");
    }
    for (const c of cmd.comments) {
      const memberId = "memberId" in c ? c.memberId : id;
      check(memberId && state.required.includes(memberId) && c.date.startsWith(month + "-"));
      state.comments.push({
        memberId,
        author: id ? "caregiver" : "owner",
        version,
        date: c.date,
        text: c.text,
      });
    }
  }
  if (id) state.accepted.push(id);
  if (cmd.action === "counter") state.status = "awaiting_owner";
  else if (state.required.every((who) => state.accepted.includes(who))) state.status = "agreed";
  return state;
}
