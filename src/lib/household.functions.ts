import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  acceptInvitationByToken,
  assertRole,
  changeMembershipRole,
  createInvitation,
  loadHouseholdAccess,
  previewInvitation,
  refreshInvitation,
  removeMembership,
  setInvitationStatus,
  type AdminDb,
  type Db,
  type HouseholdAccessData,
  type InvitationPreview,
} from "@/lib/household.server";

export const getHouseholdAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HouseholdAccessData> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return loadHouseholdAccess(
      context.supabase as unknown as Db,
      supabaseAdmin as unknown as AdminDb,
      context.userId,
    );
  });

export const inviteHouseholdUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: {
    email: string;
    role: string;
    babysitter?: { family_member_id?: string | null; date_scope?: string; calendar_ids?: string[] } | null;
  }) => {
    const b = data.babysitter;
    if (b && !b.family_member_id) throw new Error("Choose which family member this babysitter is");
    return {
      email: String(data.email ?? ""),
      role: b ? ("viewer" as const) : assertRole(data.role),
      babysitter: b
        ? {
            family_member_id: String(b.family_member_id),
            date_scope: b.date_scope === "all_permitted" ? ("all_permitted" as const) : ("shift_days_only" as const),
            calendar_ids: Array.isArray(b.calendar_ids) ? b.calendar_ids.map(String) : [],
          }
        : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const invitation = await createInvitation(
      context.supabase as unknown as Db,
      supabaseAdmin as unknown as AdminDb,
      context.userId,
      data.email,
      data.role,
      data.babysitter,
    );
    const { sendHouseholdInvitationEmail } = await import("@/lib/household-email.server");
    const { emailed } = await sendHouseholdInvitationEmail(supabaseAdmin, invitation.id);
    return { ...invitation, emailed };
  });

export const revokeHouseholdInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { invitation_id: string }) => data)
  .handler(async ({ data, context }) => {
    await setInvitationStatus(
      context.supabase as unknown as Db,
      context.userId,
      data.invitation_id,
      "revoked",
    );
    return { ok: true };
  });

export const resendHouseholdInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { invitation_id: string }) => data)
  .handler(async ({ data, context }) => {
    const refreshed = await refreshInvitation(
      context.supabase as unknown as Db,
      context.userId,
      data.invitation_id,
    );
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendHouseholdInvitationEmail } = await import("@/lib/household-email.server");
    const { emailed } = await sendHouseholdInvitationEmail(supabaseAdmin, data.invitation_id);
    return { ...refreshed, emailed };
  });

export const setHouseholdRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { membership_id: string; role: string }) => ({
    membership_id: data.membership_id,
    role: assertRole(data.role),
  }))
  .handler(async ({ data, context }) => {
    await changeMembershipRole(
      context.supabase as unknown as Db,
      context.userId,
      data.membership_id,
      data.role,
    );
    return { ok: true };
  });

export const removeHouseholdUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { membership_id: string }) => data)
  .handler(async ({ data, context }) => {
    await removeMembership(
      context.supabase as unknown as Db,
      context.userId,
      data.membership_id,
    );
    return { ok: true };
  });

export const getInvitationPreview = createServerFn({ method: "POST" })
  .inputValidator((data: { token: string }) => ({ token: String(data.token ?? "") }))
  .handler(async ({ data }): Promise<InvitationPreview | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return previewInvitation(supabaseAdmin as unknown as AdminDb, data.token);
  });

export const acceptHouseholdInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { token: string }) => ({ token: String(data.token ?? "") }))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const claims = context.claims as { email?: string; amr?: Array<{ method?: string } | string> };
    const email = claims.email ?? null;
    // Auto-confirmed password sign-ups prove nothing about the mailbox, so require
    // a session established through the invited inbox (email link/code) or a verified provider.
    const methods = (claims.amr ?? []).map((m) => (typeof m === "string" ? m : m?.method));
    if (!methods.some((m) => m === "otp" || m === "magiclink" || m === "oauth")) {
      throw new Error("EMAIL_PROOF_REQUIRED");
    }
    const accepted = await acceptInvitationByToken(
      supabaseAdmin as unknown as AdminDb,
      data.token,
      context.userId,
      email,
    );
    // Open the household just joined; earlier memberships stay reachable from Settings.
    await (supabaseAdmin as unknown as AdminDb).from("family_users").update({ selected_at: new Date().toISOString() })
      .eq("family_id", accepted.family_id).eq("user_id", context.userId);
    return accepted;
  });

type RlsDb = { from: (table: string) => any };

export interface BabysitterSetup {
  calendars: { id: string; name: string }[];
  family_members: { id: string; name: string }[];
  profiles: { family_user_id: string; date_scope: "all_permitted" | "shift_days_only"; calendar_editable: boolean; calendar_ids: string[] }[];
}

/** Owner-only: everything needed to configure babysitter access (RLS enforces owner). */
export const getBabysitterSetup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BabysitterSetup> => {
    const db = context.supabase as unknown as RlsDb;
    const { resolveCurrentFamily, requireOwner } = await import("@/lib/household.server");
    const current = await resolveCurrentFamily(db as Db, context.userId);
    if (!current) return { calendars: [], family_members: [], profiles: [] };
    await requireOwner(db as Db, context.userId, current.familyId);
    const [cals, members, profiles, links] = await Promise.all([
      db.from("calendar_sources").select("id, name, calendar_kind, active").eq("family_id", current.familyId).order("sort_order"),
      db.from("family_members").select("id, name, active").eq("family_id", current.familyId).order("sort_order"),
      db.from("babysitter_access_profiles").select("family_user_id, date_scope, calendar_editable").eq("family_id", current.familyId),
      db.from("babysitter_access_calendars").select("family_user_id, calendar_source_id"),
    ]);
    for (const r of [cals, members, profiles, links]) if (r.error) throw r.error;
    return {
      calendars: (cals.data ?? [])
        .filter((c: any) => c.active && c.calendar_kind !== "legacy_internal")
        .map((c: any) => ({ id: c.id, name: c.name })),
      family_members: (members.data ?? []).filter((m: any) => m.active).map((m: any) => ({ id: m.id, name: m.name })),
      profiles: (profiles.data ?? []).map((p: any) => ({
        family_user_id: p.family_user_id,
        date_scope: p.date_scope,
        calendar_editable: p.calendar_editable === true,
        calendar_ids: (links.data ?? [])
          .filter((l: any) => l.family_user_id === p.family_user_id)
          .map((l: any) => l.calendar_source_id),
      })),
    };
  });

/** Owner-only: turn babysitter access on/off for a Viewer membership and set its scope. */
export const setBabysitterAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    membership_id: string;
    enabled: boolean;
    family_member_id?: string | null;
    date_scope?: string;
    calendar_ids?: string[];
    calendar_editable?: boolean;
  }) => ({
    membership_id: String(d.membership_id),
    enabled: Boolean(d.enabled),
    family_member_id: d.family_member_id ? String(d.family_member_id) : null,
    date_scope: d.date_scope === "all_permitted" ? ("all_permitted" as const) : ("shift_days_only" as const),
    calendar_ids: Array.isArray(d.calendar_ids) ? d.calendar_ids.map(String) : [],
    ...(typeof d.calendar_editable === "boolean" ? { calendar_editable: d.calendar_editable } : {}),
  }))
  .handler(async ({ data, context }) => {
    const db = context.supabase as unknown as RlsDb;
    const { requireOwner } = await import("@/lib/household.server");
    const { data: fu, error } = await db
      .from("family_users")
      .select("id, family_id, role, family_member_id")
      .eq("id", data.membership_id)
      .maybeSingle();
    if (error) throw error;
    if (!fu) throw new Error("Household user not found");
    await requireOwner(db as Db, context.userId, fu.family_id);

    if (!data.enabled) {
      const del = await db.from("babysitter_access_profiles").delete().eq("family_user_id", fu.id);
      if (del.error) throw del.error;
      return { ok: true };
    }
    if (fu.role !== "viewer") throw new Error("Only viewers can be babysitters");
    const memberId = data.family_member_id ?? fu.family_member_id;
    if (!memberId) throw new Error("Choose which family member this babysitter is");
    const { data: who } = await db.from("family_members").select("active, removed_at").eq("id", memberId).maybeSingle();
    if (who && (who.active === false || who.removed_at)) throw new Error("Reactivate this caregiver before giving them access");
    if (memberId !== fu.family_member_id) {
      const { data: m } = await db.from("family_members").select("id").eq("id", memberId).eq("family_id", fu.family_id).maybeSingle();
      if (!m) throw new Error("That family member isn't in this household");
    }
    // One transaction: member link, profile, scope and calendar grants (RLS applies as the owner).
    const { error: rpcError } = await (context.supabase as any).rpc("set_caregiver_access", {
      _membership_id: fu.id,
      _family_member_id: memberId,
      _date_scope: data.date_scope,
      _calendar_ids: data.calendar_ids,
    });
    if (rpcError) throw new Error(rpcError.message);
    if (data.calendar_editable !== undefined) {
      const permission = await db.from("babysitter_access_profiles").update({ calendar_editable: data.calendar_editable }).eq("family_user_id", fu.id).eq("family_id", fu.family_id);
      if (permission.error) throw new Error(permission.error.message);
    }
    return { ok: true };
  });
