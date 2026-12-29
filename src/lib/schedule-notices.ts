import { z } from "zod";
import type { AgreementScope } from "./schedule-agreement";
export const inboxInput = z.strictObject({
  role: z.enum(["owner", "caregiver"]),
  families: z.array(z.uuid()).min(1).max(100),
  notice: z.uuid().optional(),
});
export const preferenceInput = z.strictObject({
  familyId: z.uuid(),
  change: z
    .strictObject({ kind: z.enum(["review", "published"]), enabled: z.boolean() })
    .optional(),
});
export type NoticeRole = z.infer<typeof inboxInput>["role"];
export type Notice = AgreementScope & { id: string; version: number; kind: "review" | "published" };
export type SchedulePrefs = { review: boolean; published: boolean };
export function noticePath(role: NoticeRole, id: string) {
  const notice = z.uuid().parse(id);
  return role === "owner"
    ? "/activities?tab=reviews&notice=" + notice
    : "/caregiver/timesheets?notice=" + notice;
}
export function actionCount(rows: Notice[]) {
  return rows.filter((n) => n.kind === "review").length;
}
export const noticeQueryKey = ["schedule-notices"] as const;
