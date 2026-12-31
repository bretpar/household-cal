import { isWritableDestination, type CalendarSource } from "./family-data";
import type { Db } from "./calendar-ops";

type Source = Pick<
  CalendarSource,
  "id" | "name" | "provider" | "active" | "calendar_kind" | "external_calendar_id"
> & { sync_status: string };

async function googleWriters(admin: Pick<Db, "from">, familyId: string) {
  const { getConnection } = await import("./google/sync.server");
  const connection = await getConnection(admin, familyId);
  if (!connection) return new Set<string>();
  const { listCalendars } = await import("./google/api.server");
  const calendars = await listCalendars(connection.connectionKey);
  return new Set(
    calendars.filter((c) => c.accessRole === "owner" || c.accessRole === "writer").map((c) => c.id),
  );
}

// Never fall back to the main calendar. A saved agreement is bound to one source.
export async function scheduleDestinations(
  admin: Pick<Db, "from">,
  familyId: string,
  mapped: string | null,
) {
  const { data, error } = await admin
    .from("calendar_sources")
    .select("id,name,provider,active,calendar_kind,external_calendar_id,sync_status")
    .eq("family_id", familyId);
  if (error || !data) throw Error("Cannot verify the schedule calendar.");
  const active = (data as Source[]).filter(isWritableDestination);
  const local = active.filter((s) => s.provider === "local");
  const google = active.filter(
    (s) => s.provider === "google" && s.sync_status === "active" && s.external_calendar_id,
  );
  const allowed =
    google.length && !local.some((s) => s.id === mapped)
      ? await googleWriters(admin, familyId)
      : new Set<string>();
  const choices = [...local, ...google.filter((s) => allowed.has(s.external_calendar_id!))].map(
    ({ id, name, provider }) => ({ id, name, provider }),
  );
  const selected = choices.find((s) => s.id === mapped);
  return { selected: selected ?? null, choices: selected ? [] : choices };
}

export async function requireScheduleDestination(
  admin: Pick<Db, "from">,
  familyId: string,
  source: string,
) {
  if (!(await scheduleDestinations(admin, familyId, source)).selected)
    throw Error("Select a writable Babysitter calendar before sending.");
}
