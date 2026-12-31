import { scheduleAgreementsEnabled } from "./schedule-agreement-gate";
import {
  noticePath,
  type Notice,
  type SchedulePrefs,
  inboxInput,
  preferenceInput,
} from "./schedule-notices";
import type { AgreementScope } from "./schedule-agreement";

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;
async function client() {
  if (!scheduleAgreementsEnabled) throw Error("Schedule agreements disabled");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
async function call<T>(rpc: Rpc, name: string, args: Record<string, unknown>) {
  const result = await rpc(name, args);
  if (result.error) throw Error("Schedule notifications unavailable");
  return result.data as T;
}
async function service<T>(name: string, args: Record<string, unknown>) {
  const admin = await client();
  return call<T>(admin.rpc.bind(admin) as unknown as Rpc, name, args);
}
export async function inbox(user: string, input: unknown): Promise<Notice[]> {
  const { role, families, notice } = inboxInput.parse(input);
  const rows = await service<
    {
      id: string;
      family_id: string;
      month: string;
      agreement_id: string;
      version: number;
      kind: Notice["kind"];
    }[]
  >("schedule_notice_inbox", {
    _user: user,
    _families: families,
    _role: role,
    _notice: notice ?? null,
  });
  return rows.map((r) => ({
    id: r.id,
    familyId: r.family_id,
    month: r.month.slice(0, 7),
    agreementId: r.agreement_id,
    version: r.version,
    kind: r.kind,
  }));
}
export async function markSeen(user: string, id: string) {
  await service("schedule_notice_seen", { _user: user, _notice: id });
  return true;
}
export async function preferences(user: string, input: unknown) {
  const { familyId, change } = preferenceInput.parse(input);
  return service<SchedulePrefs>("schedule_notice_prefs", {
    _user: user,
    _family: familyId,
    _kind: change?.kind ?? null,
    _enabled: change?.enabled ?? null,
  });
}
type Claim = Pick<Notice, "kind" | "id"> & {
  role: "owner" | "caregiver";
  recipient: string;
  lease: string;
};
export async function deliverClaims(
  rpc: Rpc,
  emailFor: (id: string) => Promise<string | null>,
  send: (to: string, url: string, published: boolean, key: string) => Promise<boolean>,
  scope?: AgreementScope,
) {
  const rows = await call<Claim[]>(rpc, "claim_schedule_emails", {
    _family: scope?.familyId ?? null,
    _agreement: scope?.agreementId ?? null,
  });
  await Promise.all(
    rows.map(async (row) => {
      const lease = { _id: row.id, _lease: row.lease };
      try {
        const email = await emailFor(row.recipient);
        if (!(await call<boolean>(rpc, "schedule_email_live", lease))) return;
        const outcome = !email
          ? "unavailable"
          : (await send(
                email,
                "https://ourfamilycalendar.com" + noticePath(row.role, row.id),
                row.kind === "published",
                "schedule-" + row.id,
              ))
            ? "sent"
            : "suppressed";
        await call(rpc, "finish_schedule_email", { ...lease, _result: outcome });
      } catch {
        // Unknown provider outcome. Let the lease expire and retry with the same idempotency key.
        console.error("Schedule email deferred");
      }
    }),
  );
}
export async function drainScheduleEmails(scope?: AgreementScope) {
  if (!scheduleAgreementsEnabled) return;
  try {
    const admin = await client();
    const { sendTemplateEmail } = await import("./email-templates/send-email");
    await deliverClaims(
      admin.rpc.bind(admin) as unknown as Rpc,
      async (id) => {
        const { data, error } = await admin.auth.admin.getUserById(id);
        if (error) throw Error("Recipient lookup failed");
        return data.user?.id === id && data.user.email_confirmed_at
          ? (data.user.email ?? null)
          : null;
      },
      async (to, url, published, idempotencyKey) =>
        (
          await sendTemplateEmail("schedule-notice", to, {
            templateData: { url, published },
            idempotencyKey,
          })
        ).sent,
      scope,
    );
  } catch {
    console.error("Schedule email queue unavailable");
  }
}

export async function pushPreferences(user: string, input: unknown) {
  const { familyId, change } = preferenceInput.parse(input);
  return service<SchedulePrefs>("schedule_push_prefs", {
    _user: user, _family: familyId, _kind: change?.kind ?? null, _enabled: change?.enabled ?? null,
  });
}
