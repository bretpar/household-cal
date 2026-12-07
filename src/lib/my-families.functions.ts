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

export interface ConnectedHouseholdCalendar { family_id: string; name: string; /** Household time zone; family-attached caregivers always see this household in it. */ timezone: string; timesheets_active: boolean; calendar_editable: boolean; events: import("@/lib/family-data").CalendarEvent[];
  /** Badge projection for members on authorized events only; member_count sizes this household's "All" badge. */
  members: { id: string; initial: string; color: string }[]; member_count: number }

/**
 * Authorized events from every household where the caller is a linked babysitter,
 * each loaded with that household's own membership, RLS and visibility rules.
 * Editability is separate from the Viewer role and checked again on every mutation.
 */
export const getConnectedCaregiverCalendar = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) }))
  .handler(async ({ data, context }): Promise<{ households: ConnectedHouseholdCalendar[]; permission_signature: string }> => {
    if (Date.parse(data.to) <= Date.parse(data.from) || Date.parse(data.to) - Date.parse(data.from) > 120 * 86400000) throw new Error("Choose a shorter date range");
    const db = context.supabase;
    // Read the same caller-scoped authorization inputs before and after loading events.
    // The signature is range-independent, including households with no visible events.
    const readAccess = async () => {
      const { data: rows, error } = await db.from("family_users").select("id, family_id, role, family_member_id").eq("user_id", context.userId).eq("role", "viewer");
      if (error) throw new Error("Could not load connected families");
      const ids = (rows ?? []).map(r => r.id);
      const { data: profiles, error: pErr } = ids.length
        ? await db.from("babysitter_access_profiles").select("family_user_id,date_scope,calendar_editable,updated_at,babysitter_access_calendars(calendar_source_id)").in("family_user_id", ids)
        : { data: [], error: null };
      if (pErr) throw new Error("Could not load connected families");
      const signature = JSON.stringify((rows ?? []).flatMap(row => {
        const profile = profiles?.find(p => p.family_user_id === row.id);
        return profile ? [[row.family_id, row.id, row.role, row.family_member_id, profile.date_scope,
          profile.calendar_editable, profile.updated_at,
          profile.babysitter_access_calendars.map(c => c.calendar_source_id).sort()]] : [];
      }).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
      return { rows, profiles, signature };
    };
    const { rows, profiles, signature } = await readAccess();
    const linked = new Set((profiles ?? []).map((p) => p.family_user_id));
    const { loadFamilyBundle } = await import("@/lib/calendar-ops");
    const { loadSecureCaregiverOccurrences } = await import("@/lib/caregiver-occurrences.server");
    const range = { from: data.from.slice(0, 10), to: data.to.slice(0, 10) };
    const linkedIds = (rows ?? []).filter((r) => linked.has(r.id)).map((r) => r.family_id);
    const { data: zones, error: zoneError } = linkedIds.length ? await db.from("families").select("id, timezone").in("id", linkedIds) : { data: [], error: null };
    if (zoneError) throw new Error("Could not load connected families");
    const zoneOf = new Map((zones ?? []).map((f) => [f.id, f.timezone as string]));
    const households: ConnectedHouseholdCalendar[] = [];
    for (const row of (rows ?? []).filter((r) => linked.has(r.id))) {
      const editable = profiles?.find(p => p.family_user_id === row.id)?.calendar_editable === true;
      let restricted: import("@/lib/family-data").CalendarEvent[] | null = null;
      const bundle = await loadFamilyBundle(db as never, context.userId,
        async (familyId, sources, r) => {
          try {
            restricted = await loadSecureCaregiverOccurrences(context.userId, familyId, sources, undefined, r, true);
          } catch (error) {
            console.error("Connected caregiver occurrence expansion failed", error);
            throw error;
          }
          return restricted;
        }, range, row.family_id);
      if (!bundle.family || bundle.family.id !== row.family_id) continue;
      const timesheets = await import("@/lib/timesheets.server");
      let timesheetsActive = false;
      try {
        await timesheets.myCaregiver(db as unknown as import("@/lib/timesheets.server").AnyDb, context.userId, "read", row.family_id);
        timesheetsActive = await timesheets.householdTimesheetsOn(row.family_id);
      } catch { /* Not eligible: no badge, and the timesheet endpoint still enforces access. */ }
      const { caregiverWritableSource } = await import("./caregiver-event-permissions");
      const writable = new Set(bundle.sources.filter(caregiverWritableSource).map(s => s.id));
      // Listing hints use only authorized calendar/date access, never privileged
      // assignment identities. The mutation still enforces shift ownership server-side.
      // Coverage pills: the caller's own assigned shifts plus non-shift schedule rows
      // (parent work calendars). Other caregivers' shifts never leave the server.
      const myMember = row.family_member_id as string | null;
      const babysitterSource = bundle.family.babysitter_calendar_source_id ?? null;
      const candidate = restricted ?? bundle.events;
      const baseId = (e: (typeof candidate)[number]) => e.caregiver_event_id ?? e.id;
      // Authoritative assignment ownership, read server-side and never returned.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const ids = [...new Set(candidate.map(baseId))];
      const shiftRows: { event_id: string; assignment: string | null; assignee_member_id: string | null; family_user_id: string | null }[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const res = await supabaseAdmin.from("babysitter_shifts").select("event_id, assignment, assignee_member_id, family_user_id")
          .eq("family_id", row.family_id).in("event_id", ids.slice(i, i + 200));
        if (res.error) throw res.error;
        shiftRows.push(...(res.data ?? []));
      }
      const shiftById = new Map(shiftRows.map((s) => [s.event_id, s]));
      const visibleEvents = candidate.flatMap((e) => {
        if (e.display_mode !== "events" && e.display_mode !== "coverage_background") return [];
        const shift = shiftById.get(baseId(e));
        const isShift = !!shift;
        if (isShift) {
          const mine = !!shift && shift.assignment === "caregiver" &&
            (shift.family_user_id === row.id || (!!myMember && shift.assignee_member_id === myMember));
          return mine ? [{ ...e, is_my_shift: true, shift_assignment: null }] : [];
        }
        if (e.display_mode === "events") return [myMember && (e.member_ids ?? []).includes(myMember) ? { ...e, is_my_event: true } : e];
        if (e.shift_assignment || e.shift_gate || (babysitterSource && e.calendar_source_id === babysitterSource)) return [];
        return [{ ...e, shift_assignment: null }];
      });
      const referenced = new Set(visibleEvents.flatMap((e) => e.member_ids ?? []));
      households.push({
        family_id: row.family_id,
        name: bundle.family.name,
        timezone: zoneOf.get(row.family_id) || "UTC",
        timesheets_active: timesheetsActive,
        calendar_editable: editable && writable.size > 0,
        // Restricted households use only server-authorized per-date slices, never client gates.
        members: bundle.members.filter((m) => referenced.has(m.id)).map((m) => ({ id: m.id, initial: m.initial, color: m.color })),
        member_count: bundle.members.length,
        events: visibleEvents
          .map((e) => ({ ...e, work_timezone: zoneOf.get(row.family_id) || "UTC", read_only: !editable || !e.calendar_source_id || !writable.has(e.calendar_source_id) || (restricted !== null && e.caregiver_full_span !== true) })),
      });
    }
    if ((await readAccess()).signature !== signature) throw new Error("Calendar access changed. Refresh to load current permissions.");
    return { households, permission_signature: signature };
  });
