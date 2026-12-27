import type { QaPolicy } from "./ios-push-sandbox.server";

// Temporary single-submission fence. Store only digests, never IDs.
const until = Date.parse("2026-12-27T05:12:04.073Z");
export const windowOpen = () => Date.now() < until;
async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export async function testSheet(id: string | null) {
  return !!id && await digest(id) === "6a5bbf57b5e75b2ea3145adaf55f61def791b4c4747aac13f4f1d2a6f225321d";
}
export async function permitted(p: QaPolicy | null, id: string | null, kind: string) {
  if (!p || p.mode !== "testflight_qa" || p.environment !== "production" || kind !== "submitted" || !(await testSheet(id))) return false;
  const keys = Object.keys(p.devices);
  const binding = keys[0];
  if (keys.length !== 1 || !binding || p.devices[binding]?.user !== p.owner ||
      p.devices[binding]?.revision !== 1) return false;
  const pin = await digest([p.family, p.owner, p.caregiver, binding, 1].join(":"));
  return pin === "8cd91b039db57f0f1fbd76912cd7b5be2e524883b4119360b501bd78dbae0408" && windowOpen();
}
