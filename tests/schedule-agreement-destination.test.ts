import { expect, it, vi } from "vitest";
import {
  scheduleDestinations,
  requireScheduleDestination,
} from "@/lib/schedule-destination.server";
import { appearanceForEvent, babysitterAppearance } from "@/lib/event-categories";

const local = {
  provider: "local",
  active: true,
  calendar_kind: "custom",
  name: "Sitter",
  id: "custom",
};
const google = {
  ...local,
  id: "google",
  provider: "google",
  sync_status: "active",
  external_calendar_id: "writer",
};
const db = {
  from: (table: string) => ({
    select: () => ({
      eq: (field: string, id: string) => {
        expect([table, field, id]).toEqual(["calendar_sources", "family_id", "home"]);
        return {
          data: [
            local,
            { ...local, id: "family", calendar_kind: "household_default" },
            google,
            { ...google, id: "reader", external_calendar_id: "reader" },
            { ...google, id: "paused", sync_status: "paused" },
            { ...local, id: "disabled", active: false },
            { ...local, id: "hidden", calendar_kind: "legacy_internal" },
            { ...local, id: "feed", provider: "ics" },
          ],
        };
      },
    }),
  }),
};
const access = vi.hoisted(() => ({ connected: true, role: "writer" }));
vi.mock("@/lib/google/sync.server", () => ({
  getConnection: async () => (access.connected ? { connectionKey: "fixture" } : null),
}));
vi.mock("@/lib/google/api.server", () => ({
  listCalendars: async () => [
    { id: "writer", accessRole: access.role },
    { id: "reader", accessRole: "reader" },
  ],
}));

it("requires a picker only for missing or invalid mappings and never selects the main calendar implicitly", async () => {
  for (const prior of [null, "reader", "disabled", "another-household"]) {
    const result = await scheduleDestinations(db, "home", prior);
    expect(result.selected).toBeNull();
    expect(result.choices.map((c) => c.id)).toEqual(["custom", "family", "google"]);
  }
  for (const id of ["custom", "family", "google"])
    expect(await scheduleDestinations(db, "home", id)).toMatchObject({
      selected: { id },
      choices: [],
    });
});
it("rechecks Google connection and writer access on publication", async () => {
  try {
    await requireScheduleDestination(db, "home", "google");
    access.role = "reader";
    await expect(requireScheduleDestination(db, "home", "google")).rejects.toThrow("writable");
    access.role = "owner";
    await requireScheduleDestination(db, "home", "google");
    access.connected = false;
    await expect(requireScheduleDestination(db, "home", "google")).rejects.toThrow("writable");
    await requireScheduleDestination(db, "home", "custom");
  } finally {
    access.connected = true;
    access.role = "writer";
  }
});
it("uses the mapped calendar even when its source has no style and the shift has no category", () => {
  const event = { event_type: "childcare" as const, category_id: null, source_color: null };
  expect(babysitterAppearance(event, { name: "Family" }, true).label).toBe("Family");
  expect(babysitterAppearance(event, { name: "Babysitter", color: "sky" }, true).label).toBe(
    "Babysitter",
  );
  expect(event.category_id).toBeNull();
});

it("keeps the original calendar styling for an unlisted household", () => {
  const ref = { event_type: "childcare" as const, category_id: "existing", source_color: null };
  expect(babysitterAppearance(ref, { name: "Babysitter", color: "sky" }, false)).toEqual(
    appearanceForEvent([], { ...ref, category_id: null, event_type: null }),
  );
});
