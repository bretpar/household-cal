import { createHash } from "node:crypto";

// Never return this policy to the client. Database RPCs also pin the exact
// fixture and recheck current membership, device revision and trusted session.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type Fixture = { family: string; owner: string; caregiver: string };
export type QaPolicy = Fixture & {
  mode: "sandbox_qa" | "testflight_qa";
  environment: "sandbox" | "production";
  devices: Record<string, { user: string; revision: number }>;
};

function fixture(env: Record<string, string | undefined>): Fixture | null {
  const family = env["IOS_PUSH_QA_HOUSEHOLD_IDS"]?.trim().toLowerCase();
  const [owner, caregiver, extra] = (env["IOS_PUSH_QA_USER_IDS"] ?? "").split(",").map(v => v.trim().toLowerCase());
  if (!family || !uuid.test(family) || !owner || !caregiver || extra !== undefined ||
      !uuid.test(owner) || !uuid.test(caregiver) || owner === caregiver) return null;
  return { family, owner, caregiver };
}

// Match the same ordered fixture pin as migration 0106, including during
// production enrollment, before a device token can leave the phone.
export function testFlightFixture(env: Record<string, string | undefined>): Fixture | null {
  const scope = fixture(env);
  if (!scope) return null;
  const pin = createHash("sha256").update([scope.family, scope.owner, scope.caregiver].join(":")).digest("hex");
  return pin === "2a594e2f4c3315a49625a2f69a93e00e0403f847033f278feff589676b5df674" ? scope : null;
}

export function qaPolicy(env: Record<string, string | undefined>, testFlight: Fixture | null): QaPolicy | null {
  const mode = env["IOS_PUSH_REGISTRATION_MODE"];
  const environment = env["APNS_ENVIRONMENT"];
  let scope: Fixture | null;
  if (mode === "testflight_qa" && environment === "production" && env["IOS_PUSH_TESTFLIGHT_QA_ENABLED"] === "true") {
    scope = testFlight;
  } else if (mode === "sandbox_qa" && environment === "sandbox" &&
      env["IOS_PUSH_SANDBOX_QA_ENABLED"] === "true" && env["IOS_PUSH_ENABLED"] === "false" &&
      [undefined, "false"].includes(env["IOS_PUSH_TESTFLIGHT_QA_ENABLED"]) && env["APNS_TRANSPORT"] === "cloudflare-fetch") {
    scope = fixture(env);
  } else return null;
  if (!scope) return null;
  const { owner, caregiver } = scope;
  const devices: QaPolicy["devices"] = {};
  for (const entry of (env["IOS_PUSH_QA_BINDINGS"] ?? "").split(",")) {
    const [user, binding, rev, rest] = entry.trim().toLowerCase().split(":");
    if ((user !== owner && user !== caregiver) || !binding || !uuid.test(binding) || devices[binding] ||
        rest !== undefined || !rev || !/^[1-9][0-9]*$/.test(rev) || !Number.isSafeInteger(Number(rev))) return null;
    devices[binding] = { user, revision: Number(rev) };
  }
  return { ...scope, mode, environment, devices };
}

export function qaRecipient(p: QaPolicy, family: string | null, kind: string, user: string) {
  return family === p.family &&
    ((kind === "submitted" && user === p.owner) || (kind === "approved" && user === p.caregiver)) &&
    Object.values(p.devices).some(d => d.user === user);
}
