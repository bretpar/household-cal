// Call only with events already authorized for this household and account.
// Missing keys are non-shift events. Never return this map to clients.
export async function caregiverShiftOwnership(
  familyId: string,
  membershipId: string,
  memberId: string | null,
  eventIds: string[],
) {
  // Authoritative assignment ownership, read server-side and never returned.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const ids = [...new Set(eventIds)];
  const shiftRows: {
    event_id: string;
    assignment: string | null;
    assignee_member_id: string | null;
    family_user_id: string | null;
  }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const res = await supabaseAdmin
      .from("babysitter_shifts")
      .select("event_id, assignment, assignee_member_id, family_user_id")
      .eq("family_id", familyId)
      .in("event_id", ids.slice(i, i + 200));
    if (res.error) throw res.error;
    shiftRows.push(...(res.data ?? []));
  }
  return new Map(
    shiftRows.map((s) => [
      s.event_id,
      s.assignment === "caregiver" &&
        (s.family_user_id === membershipId || (!!memberId && s.assignee_member_id === memberId)),
    ]),
  );
}
