import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/** Caller-owned memberships, not editable member types, determine caregiver access. */
export async function caregiverAccess(db: SupabaseClient<Database>, userId: string, familyId?: string | null) {
  const rows = await db.from("family_users").select("id,family_id,role,families(timezone)").eq("user_id", userId);
  if (rows.error) throw new Error("Could not verify caregiver access");
  const memberships = rows.data ?? [];
  const ids = memberships.map(m => m.id);
  const profiles = ids.length ? await db.from("babysitter_access_profiles").select("family_user_id").in("family_user_id", ids) : { data: [], error: null };
  if (profiles.error) throw new Error("Could not verify caregiver access");
  const linked = new Set((profiles.data ?? []).map(p => p.family_user_id));
  const caregivers = memberships.filter(m => m.role === "viewer" && linked.has(m.id));
  const selected = caregivers.find(m => m.family_id === familyId) ?? caregivers[0];
  return { eligible: familyId ? caregivers.some(m => m.family_id === familyId) : caregivers.length > 0,
    privateEligible: memberships.every(m => m.role === "viewer" && linked.has(m.id)), timezone: selected?.families?.timezone ?? "UTC" };
}

/** No contact or additional onboarding is required for an established invited caregiver. */
export async function ensureInvitedCaregiverWorkspace(db: SupabaseClient<Database>, userId: string) {
  const current = await db.from("caregiver_workspaces").select("user_id,timezone").eq("user_id", userId).maybeSingle();
  if (current.error) throw new Error("Could not load caregiver account");
  if (current.data) return current.data;
  const access = await caregiverAccess(db, userId);
  if (!access.eligible) throw new Error("Caregiver access required");
  const result = await db.from("caregiver_workspaces").upsert({ user_id: userId, timezone: access.timezone, onboarding_finished_at: new Date().toISOString() }, { onConflict: "user_id", ignoreDuplicates: true });
  if (result.error) throw new Error("Could not open your caregiver calendar");
  return { user_id: userId, timezone: access.timezone };
}