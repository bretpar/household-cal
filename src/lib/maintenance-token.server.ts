import { createHmac, timingSafeEqual } from "node:crypto";

/** Server-issued maintenance unlock, bound to user + household, 30 minutes. */
const TTL_MS = 30 * 60 * 1000;

function sign(secret: string, payload: string) {
  return createHmac("sha256", `ofc-maintenance:${secret}`).update(payload).digest("base64url");
}

export function issueMaintenanceToken(userId: string, familyId: string): string {
  const secret = process.env["MAINTENANCE_CODE"];
  if (!secret) throw new Error("Maintenance is not configured");
  const payload = `${userId}.${familyId}.${Date.now() + TTL_MS}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function assertMaintenanceToken(token: string, userId: string, familyId: string): void {
  const secret = process.env["MAINTENANCE_CODE"];
  const parts = String(token ?? "").split(".");
  if (!secret || parts.length !== 4) throw new Error("Unlock Calendar Maintenance first");
  const [u, f, exp, sig] = parts;
  const expected = Buffer.from(sign(secret, `${u}.${f}.${exp}`));
  const given = Buffer.from(sig ?? "");
  const valid =
    expected.length === given.length &&
    timingSafeEqual(expected, given) &&
    u === userId &&
    f === familyId &&
    Number(exp) > Date.now();
  if (!valid) throw new Error("Unlock Calendar Maintenance first");
}
