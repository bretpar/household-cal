import type { SandboxPolicy } from "./ios-push-sandbox.server";

// Temporary single-approval fence. Store only digests, never IDs.
const until = Date.parse("2026-12-27T03:47:32.974Z");
export const windowOpen = () => Date.now() < until;
async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export async function testSheet(id: string | null) {
  return !!id && await digest(id) === "32dea4a40b6172ec51f90e0aa317729f9ccc1fed557ec155fef88ac677bc46c4";
}
export async function permitted(p: SandboxPolicy | null, id: string | null, kind: string) {
  if (!p || kind !== "approved" || !(await testSheet(id))) return false;
  const keys = Object.keys(p.devices);
  const binding = keys[0];
  if (keys.length !== 1 || !binding || p.devices[binding]?.user !== p.caregiver ||
      p.devices[binding]?.revision !== 1) return false;
  const pin = await digest([p.family, p.owner, p.caregiver, binding, 1].join(":"));
  return pin === "5bddf2e31731c04d5f2ca113bd0f8d637fedd80ef83ebdeed392e7750a548903" && windowOpen();
}
