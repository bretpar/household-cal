import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
const mocks = vi.hoisted(() => ({
  auth: {},
  ownerAgreementScopes: vi.fn(),
  saveReviewDraft: vi.fn(),
  readAgreement: vi.fn(),
  submitAgreement: vi.fn(),
  listCaregiverAgreements: vi.fn(),
  retryAgreementPublication: vi.fn(),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: mocks.auth }));
vi.mock("@/lib/schedule-agreement.server", () => mocks);
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: (stack: unknown[]) => {
      if (stack.length !== 1 || stack[0] !== mocks.auth) throw Error("Missing authentication");
      return {
        validator: (parse: (value: unknown) => unknown) => ({
          handler:
            (fn: (params: unknown) => unknown) =>
            async ({ context, data }: { context: unknown; data: unknown }) =>
              fn({ context, data: parse(data) }),
        }),
      };
    },
  }),
}));
import {
  listWorkSchedules,
  listOwnerSchedules,
  saveScheduleResponseDraft,
  getScheduleAgreement,
  respondToSchedule,
  retrySchedulePublication,
} from "@/lib/schedule-agreement.functions";
const context = { userId: randomUUID(), supabase: {} };
const scope = { familyId: randomUUID(), month: "2099-01", agreementId: randomUUID() };
const invoke = (fn: unknown, data: unknown) =>
  (fn as (p: unknown) => Promise<unknown>)({ context, data });
it("binds all adapter operations to the middleware session", async () => {
  const request = { ...scope, version: 2, action: "accept", requestId: randomUUID() };
  await invoke(listWorkSchedules, { familyId: scope.familyId });
  await invoke(getScheduleAgreement, scope);
  await invoke(respondToSchedule, request);
  await invoke(retrySchedulePublication, { ...scope, version: 2 });
  expect(mocks.listCaregiverAgreements).toHaveBeenCalledWith(
    context.supabase,
    context.userId,
    scope.familyId,
  );
  expect(mocks.readAgreement).toHaveBeenCalledWith(context.supabase, context.userId, scope);
  expect(mocks.submitAgreement).toHaveBeenCalledWith(context.supabase, context.userId, request);
  expect(mocks.retryAgreementPublication).toHaveBeenCalledWith(context.supabase, context.userId, {
    ...scope,
    version: 2,
  });
});
it("rejects forged identity and approvals before dispatch", async () => {
  vi.clearAllMocks();
  await expect(
    invoke(respondToSchedule, {
      ...scope,
      action: "accept",
      version: 2,
      requestId: randomUUID(),
      userId: randomUUID(),
      accepted: ["all"],
    }),
  ).rejects.toThrow();
  expect(mocks.submitAgreement).not.toHaveBeenCalled();
});

it("uses the authenticated owner and scopes recovery without accepting caller-supplied identities", async () => {
  const input = { ...scope, version: 1, revision: 0, draft: { edits: {}, comments: {} } };
  await invoke(listOwnerSchedules, { familyId: scope.familyId });
  await invoke(saveScheduleResponseDraft, input);
  expect(mocks.ownerAgreementScopes).toHaveBeenCalledWith(
    context.supabase,
    context.userId,
    scope.familyId,
  );
  expect(mocks.saveReviewDraft).toHaveBeenCalledWith(context.supabase, context.userId, input);
  await expect(
    invoke(saveScheduleResponseDraft, { ...input, actorId: randomUUID() }),
  ).rejects.toThrow();
  expect(mocks.saveReviewDraft).toHaveBeenCalledTimes(1);
});

it("rejects inbox, preferences and dismissals while the schedule gate is closed", async () => {
  const { getScheduleNotices, scheduleEmailPreferences, dismissPublication } =
    await import("@/lib/schedule-notices.functions");
  await expect(
    invoke(getScheduleNotices, { role: "owner", families: [scope.familyId] }),
  ).rejects.toThrow("disabled");
  await expect(invoke(scheduleEmailPreferences, { familyId: scope.familyId })).rejects.toThrow(
    "disabled",
  );
  await expect(invoke(dismissPublication, randomUUID())).rejects.toThrow("disabled");
});
