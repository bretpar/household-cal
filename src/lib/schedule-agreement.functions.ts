import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  agreementCommand,
  managementInput,
  calendarHistoryInput,
  agreementScope,
  recoveryInput,
  retryPublication,
} from "./schedule-agreement";
import type { Db } from "./calendar-ops";

export const listWorkSchedules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.strictObject({ familyId: z.uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { listCaregiverAgreements } = await import("./schedule-agreement.server");
    return listCaregiverAgreements(
      context.supabase as unknown as Db,
      context.userId,
      data.familyId,
    );
  });
export const getScheduleAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => agreementScope.parse(data))
  .handler(async ({ data, context }) => {
    const { readAgreement } = await import("./schedule-agreement.server");
    return readAgreement(context.supabase as unknown as Db, context.userId, data);
  });
export const respondToSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => agreementCommand.parse(data))
  .handler(async ({ data, context }) => {
    const { submitAgreement } = await import("./schedule-agreement.server");
    return submitAgreement(context.supabase as unknown as Db, context.userId, data);
  });
export const retrySchedulePublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => retryPublication.parse(data))
  .handler(async ({ data, context }) => {
    const { retryAgreementPublication } = await import("./schedule-agreement.server");
    return retryAgreementPublication(context.supabase as unknown as Db, context.userId, data);
  });

export const listOwnerSchedules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.strictObject({ familyId: z.uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { ownerAgreementScopes } = await import("./schedule-agreement.server");
    return ownerAgreementScopes(context.supabase as unknown as Db, context.userId, data.familyId);
  });
export const saveScheduleResponseDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => recoveryInput.parse(data))
  .handler(async ({ data, context }) => {
    const { saveReviewDraft } = await import("./schedule-agreement.server");
    return saveReviewDraft(context.supabase as unknown as Db, context.userId, data);
  });

export const getReviewHouseholds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.undefined().parse(data))
  .handler(async ({ context }) => {
    const { reviewHouseholds } = await import("./schedule-agreement.server");
    return reviewHouseholds(context.supabase as unknown as Db, context.userId);
  });

export const scheduleDestination = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .strictObject({
        familyId: z.uuid(),
        mapped: z.uuid().nullable(),
        selection: z.uuid().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { ownerDestination } = await import("./schedule-agreement.server");
    return ownerDestination(context.supabase as unknown as Db, context.userId, data);
  });

export const manageSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => managementInput.parse(data))
  .handler(async ({ data, context }) => {
    const { management } = await import("./schedule-agreement.server");
    return management(context.userId, data);
  });
export const getCalendarHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => calendarHistoryInput.parse(data))
  .handler(async ({ data, context }) => {
    const { calendarHistory } = await import("./schedule-agreement.server");
    return calendarHistory(context.supabase as unknown as Db, context.userId, data);
  });
