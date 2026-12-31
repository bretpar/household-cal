import type { PublishPlanOp } from "./schedule-publish";
import { z } from "zod";
import { monthSchema, draftSchema, type ScheduleDraft } from "./schedule-builder";

export const agreementScope = z.strictObject({
  familyId: z.uuid(),
  month: monthSchema,
  agreementId: z.uuid(),
});
const request = agreementScope.extend({ requestId: z.uuid() });
const revision = request.extend({
  version: z.int().positive(),
  recoveryRevision: z.int().nonnegative().optional(),
});
const comment = z.strictObject({ date: z.iso.date(), text: z.string().trim().min(1).max(1000) });
const addressed = comment.extend({ memberId: z.uuid() });
const slot = z.strictObject({
  date: z.iso.date(),
  start: z.string().max(5),
  end: z.string().max(5),
  title: z.string().max(200),
});
// IDs for additions and assignment/occurrence identities are server controlled.
const edit = z.discriminatedUnion("kind", [
  slot.extend({ kind: z.literal("add") }),
  slot.extend({ kind: z.literal("change"), id: z.uuid() }),
  z.strictObject({ kind: z.literal("remove"), id: z.uuid() }),
]);
// Recovery stores only editable exceptions, never an identity, plan or approval.
export const exceptionSchema = z.strictObject({
  edits: z.record(z.uuid(), edit),
  comments: z.record(z.iso.date(), z.string().max(1000)),
  recipients: z.record(z.string().max(36), z.uuid()).optional(),
});
export const recoveryInput = agreementScope.extend({
  version: z.int().positive(),
  revision: z.int().nonnegative(),
  draft: exceptionSchema,
});
export type RecoveryInput = z.infer<typeof recoveryInput>;
export type Recovery = Pick<RecoveryInput, "revision" | "draft">;

export const agreementCommand = z.discriminatedUnion("action", [
  request.extend({
    action: z.literal("propose"),
    draftId: z.uuid(),
    previewId: z.uuid(),
    draftRevision: z.int().positive(),
    comments: z.array(addressed).max(100),
  }),
  revision.extend({
    action: z.literal("counter"),
    edits: z.array(edit).max(500),
    comments: z.array(comment).max(100),
  }),
  revision.extend({
    action: z.literal("revise"),
    draft: draftSchema.optional(),
    comments: z.array(addressed).max(100),
  }),
  revision.extend({ action: z.literal("accept") }),
]);
export type AgreementCommand = z.infer<typeof agreementCommand>;
export type AgreementScope = z.infer<typeof agreementScope>;
export type CaregiverCounter = Extract<AgreementCommand, { action: "counter" }>;
export type OwnerRevision = Extract<AgreementCommand, { action: "revise" }>;
export type PublicationStatus = "agreed" | "publishing" | "publication_failed" | "published";
export type AgreementStatus = "awaiting_owner" | "awaiting_caregivers" | PublicationStatus;
export const retryPublication = agreementScope.extend({ version: z.int().positive() });
export type RetryPublication = z.infer<typeof retryPublication>;
export type AgreementReceipt = AgreementScope & {
  version: number;
  status: AgreementStatus;
  existing?: boolean;
};
export type DayComment = z.infer<typeof comment> & {
  version: number;
  author: "owner" | "caregiver";
};
export type ReviewSlot = z.infer<typeof slot>;
type ConfirmedSlot = ReviewSlot & {
  endDate: string;
  allDay: boolean;
  // Computed by occurrence identity without exposing event IDs.
  coveredByProposal?: boolean;
  agreedOccurrence?: boolean;
  caption?: string;
};
export type CaregiverReview = AgreementReceipt & {
  role: "caregiver";
  recovery?: Recovery;
  timeZone: string;
  accepted: boolean;
  confirmed?: ConfirmedSlot[];
  comments: DayComment[];
  changes: { id: string; before: ReviewSlot | null; after: ReviewSlot | null; editable: boolean }[];
};
export type OwnerReview = AgreementReceipt & {
  role: "owner";
  readOnly?: boolean;
  seq?: number;
  recovery?: Recovery;
  confirmed?: ConfirmedSlot[];
  names?: Record<string, string>;
  previousChanges?: { id: string; before: ReviewSlot | null; after: ReviewSlot | null }[];
  counter?: {
    memberId: string;
    changes: { id: string; before: ReviewSlot | null; after: ReviewSlot | null }[];
  };
  timeZone: string;
  draft: ScheduleDraft;
  ops: PublishPlanOp[];
  draftId: string;
  draftRevision: number;
  required: string[];
  accepted: string[];
  comments: (DayComment & { memberId: string })[];
};

export type ScheduleMonthEntry = AgreementReceipt & { needsResponse: boolean; seq: number };
export type ManagerSettings = {
  manager: string | null;
  handoffRequired: boolean;
  canAssign: boolean;
  canManage: boolean;
  choices: { id: string; name: string }[];
};
export const managementInput = z.strictObject({
  familyId: z.uuid(),
  change: z
    .discriminatedUnion("action", [
      z.strictObject({
        action: z.literal("assign"),
        manager: z.uuid(),
        expected: z.uuid().nullable(),
      }),
      z.strictObject({
        action: z.literal("cancel"),
        month: monthSchema,
        agreementId: z.uuid(),
        version: z.int().positive(),
        seq: z.int().positive(),
      }),
    ])
    .optional(),
});
export type ManagementInput = z.infer<typeof managementInput>;
export const calendarHistoryInput = z.strictObject({
  familyId: z.uuid(),
  month: monthSchema,
  caregiver: z.boolean(),
});
export function scopeOf({ familyId, month, agreementId }: AgreementScope): AgreementScope {
  return { familyId, month, agreementId };
}
