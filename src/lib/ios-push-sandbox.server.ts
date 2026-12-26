// Never return this policy to the client. Database RPCs also pin the exact
// fixture and recheck current membership, device revision and trusted session.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type SandboxPolicy = {
  family: string;
  owner: string;
  caregiver: string;
  devices: Record<string, { user: string; revision: number }>;
};

export function sandboxPolicy(env: Record<string, string | undefined>): SandboxPolicy | null {
  if (env["IOS_PUSH_REGISTRATION_MODE"] !== "sandbox_qa" ||
      env["IOS_PUSH_SANDBOX_QA_ENABLED"] !== "true" || env["IOS_PUSH_ENABLED"] !== "false" ||
      env["APNS_ENVIRONMENT"] !== "sandbox" || env["APNS_TRANSPORT"] !== "cloudflare-fetch") return null;
  const family = env["IOS_PUSH_QA_HOUSEHOLD_IDS"]?.trim().toLowerCase();
  const [owner, caregiver, extra] = (env["IOS_PUSH_QA_USER_IDS"] ?? "").split(",").map(v => v.trim().toLowerCase());
  if (!family || !uuid.test(family) || !owner || !caregiver || extra !== undefined ||
      !uuid.test(owner) || !uuid.test(caregiver) || owner === caregiver) return null;
  const devices: SandboxPolicy["devices"] = {};
  for (const entry of (env["IOS_PUSH_QA_BINDINGS"] ?? "").split(",")) {
    const [user, binding, rev, rest] = entry.trim().toLowerCase().split(":");
    if ((user !== owner && user !== caregiver) || !binding || !uuid.test(binding) || devices[binding] ||
        rest !== undefined || !rev || !/^[1-9][0-9]*$/.test(rev) || !Number.isSafeInteger(Number(rev))) return null;
    devices[binding] = { user, revision: Number(rev) };
  }
  return { family, owner, caregiver, devices };
}

export function sandboxRecipient(p: SandboxPolicy, family: string | null, kind: string, user: string) {
  return family === p.family &&
    ((kind === "submitted" && user === p.owner) || (kind === "approved" && user === p.caregiver)) &&
    Object.values(p.devices).some(d => d.user === user);
}
