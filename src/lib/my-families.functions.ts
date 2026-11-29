import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export interface MyHousehold { family_id: string; name: string; role: string; caregiver: boolean; active: boolean }
export interface MyFamilies {
  households: MyHousehold[];
  workspace: boolean;
  can_create_workspace: boolean;
  contacts: { id: string; name: string; archived: boolean }[];
}

/** Every household the caller belongs to plus their privately managed family contacts (RLS as caller). */
export const listMyFamilies = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyFamilies> => {
    const db = context.supabase;
    const [rows, workspace, contacts] = await Promise.all([
      db.from("family_users").select("id, family_id, role, families(name)").eq("user_id", context.userId)
        .order("selected_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: true }),
      db.from("caregiver_workspaces").select("user_id").eq("user_id", context.userId).maybeSingle(),
      db.from("caregiver_clients").select("id, name, archived").eq("user_id", context.userId).order("name"),
    ]);
    for (const r of [rows, workspace, contacts]) if (r.error) throw new Error("Could not load your families");
    const memberships = rows.data ?? [];
    const ids = memberships.map((m) => m.id);
    const profiles = ids.length
      ? await db.from("babysitter_access_profiles").select("family_user_id").in("family_user_id", ids)
      : { data: [], error: null };
    if (profiles.error) throw new Error("Could not load your families");
    const caregiverIds = new Set((profiles.data ?? []).map((p) => p.family_user_id));
    const households = memberships.map((m, i) => ({
      family_id: m.family_id,
      name: (m.families as { name?: string } | null)?.name ?? "Household",
      role: m.role as string,
      caregiver: caregiverIds.has(m.id),
      active: i === 0,
    }));
    return {
      households,
      workspace: Boolean(workspace.data),
      can_create_workspace: !workspace.data && households.every((h) => h.role === "viewer" && h.caregiver),
      contacts: (contacts.data ?? []).map((c) => ({ id: c.id, name: c.name, archived: c.archived })),
    };
  });

/** Switches which existing membership the app opens; never changes role or access. */
export const setActiveHousehold = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ family_id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("set_active_household", { _family_id: data.family_id });
    if (error) throw new Error("Could not switch households");
    return { ok: true };
  });
