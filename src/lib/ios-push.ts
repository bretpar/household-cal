/**
 * iOS push contract shared by the server functions and (later) the native client.
 * Client-safe: no secrets, no server imports.
 */
import { z } from "zod";

/** The APNs topic is fixed on the server; clients can never supply one. */
export const IOS_PUSH_TOPIC = "com.ourfamilycalendar.app";

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const bindingId = z.string().regex(LOWERCASE_UUID);

export const registerIosPushInput = z
  .object({
    bindingId,
    routing: z.strictObject({ alerts: z.boolean(), badges: z.boolean() }).optional(),
    environment: z.enum(["sandbox", "production"]),
    token: z.string().min(2).max(2048).regex(/^(?:[0-9a-f]{2})+$/),
    familyId: z.string().regex(LOWERCASE_UUID).nullable(),
  })
  .strict();
export const revokeIosPushInput = z.object({ bindingId }).strict();
export const iosPushOptInInput = z.object({ scheduleRouting: z.literal(true).optional(), familyId: z.string().regex(LOWERCASE_UUID).nullable() }).strict();

export type RegisterIosPushInput = z.infer<typeof registerIosPushInput>;
export type IosPushEnvironment = RegisterIosPushInput["environment"];
export type IosPushKind = "ready" | "reminder" | "submitted" | "correction" | "approved";

/** Legacy-compatible Timesheet alert: generic lock-screen text plus the opening intent. */
export function iosPushPayload(binding: string) {
  return {
    aps: { alert: { title: "Our Family Calendar", body: "You have a timesheet update." }, sound: "default" },
    ofc: { intent: "timesheets", bindingId: binding },
  };
}

export type ReviewPushKind = "schedule_review" | "schedule_published" | "review_badge";
export type ReviewDelivery = { notice: string; published: boolean } | { badge: number };

export function reviewPushPayload(binding: string, delivery: ReviewDelivery) {
  if ("badge" in delivery) return { aps: { badge: z.int().nonnegative().parse(delivery.badge) } };
  const body = delivery.published ? "Your schedule was published." : "A schedule needs your review.";
  return {
    aps: { alert: { title: "Our Family Calendar", body }, sound: "default" },
    ofc: { intent: "schedule", bindingId: binding, notice: bindingId.parse(delivery.notice) },
  };
}
