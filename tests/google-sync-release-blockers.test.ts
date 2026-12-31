import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasEligibleGoogleCalendars } from "@/lib/google/mapping";

vi.mock("@/lib/google/crypto.server", () => ({ decryptConnectionKey: () => "test-only-key" }));
vi.mock("@/lib/google/api.server", async (original) => ({
  ...await original<typeof import("@/lib/google/api.server")>(),
  getCalendar: vi.fn(), listCalendars: vi.fn(), listEvents: vi.fn(),
  getEventState: vi.fn(), findEventsByPrivateProperties: vi.fn(),
  deleteEvent: vi.fn(), insertEvent: vi.fn(), patchEvent: vi.fn(), getEvent: vi.fn(), moveEvent: vi.fn(),
}));
import * as google from "@/lib/google/api.server";
import { pullHousehold, pushEvent, pushEventDeletion, reconcileHousehold } from "@/lib/google/sync.server";
import { outboundHealth, replayOutbox, type OutboxRow } from "@/lib/google/outbox.server";

// All operations below are in memory; no production sync or event changes.
type Row = Record<string, any>;
function database(tables: Record<string, Row[]>) {
  const rpc = vi.fn(async (name: string, args: Row) => {
    if (name === "claim_google_sync_runner") return { data: [{ token: "runner" }], error: null };
    if (name === "claim_google_delivery") {
      const rows = (tables["google_sync_outbox"] ??= []);
      let row = rows.find((r) => r["op_key"] === args["_key"]);
      if (!row) { row = { id: `delivery-${rows.length}`, family_id: "family", op_key: args["_key"] }; rows.push(row); }
      Object.assign(row, { event_id: args["_event"], calendar_source_id: args["_source"], payload: args["_payload"], delivery_version: "v1", status: "pending" });
      return { data: { state: "claimed", id: row["id"], version: "v1", token: "lease" }, error: null };
    }
    if (name === "finish_google_delivery") {
      const row = tables["google_sync_outbox"]?.find((r) => r["op_key"] === args["_key"]);
      if (row) Object.assign(row, { status: args["_error"] ? "needs_attention" : "synced", google_event_id: args["_remote"] });
    }
    return { data: true, error: null };
  });
  return { rpc, from(table: string) {
    const rows = (tables[table] ??= []);
    const filters: ((row: Row) => boolean)[] = [];
    let values: Row | null = null, scalar = false, maximum = Infinity;
    const ordering: { key: string; ascending: boolean }[] = [];
    const run = () => {
      const selected = rows.filter((r) => filters.every((f) => f(r))).sort((a, b) => {
        for (const { key, ascending } of ordering) {
          const result = String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
          if (result) return ascending ? result : -result;
        }
        return 0;
      }).slice(0, maximum);
      if (values) for (const row of selected) Object.assign(row, values);
      const copies = selected.map((row) => ({ ...row }));
      return { data: scalar ? copies[0] ?? null : copies, error: null };
    };
    const chain: any = {
      select: () => chain, throwOnError: () => chain,
      order: (key: string, options: { ascending: boolean }) => { ordering.push({ key, ascending: options.ascending }); return chain; },
      limit: (value: number) => { maximum = value; return chain; },
      eq: (key: string, value: unknown) => { filters.push((r) => r[key] === value); return chain; },
      in: (key: string, value: unknown[]) => { filters.push((r) => value.includes(r[key])); return chain; },
      not: (key: string, _op: string, value: unknown) => { filters.push((r) => (r[key] ?? null) !== value); return chain; },
      is: (key: string, value: unknown) => { filters.push((r) => (r[key] ?? null) === value); return chain; },
      lte: (key: string, value: string) => { filters.push((r) => r[key] <= value); return chain; },
      or: (condition: string) => {
        if (condition === "status.in.(pending,needs_attention),lease_token.not.is.null") {
          filters.push(r => ["pending","needs_attention"].includes(r["status"]) || r["lease_token"] != null);
          return chain;
        }
        const cutoff = condition.split("lease_until.lte.")[1];
        if (!cutoff) throw new Error("Unexpected lease predicate");
        filters.push((r) => !r["lease_until"] || r["lease_until"] <= cutoff);
        return chain;
      },
      update: (patch: Row) => { values = patch; return chain; },
      maybeSingle: () => { scalar = true; return chain; }, single: () => { scalar = true; return chain; },
      upsert: async (patch: Row, options: { onConflict: string }) => {
        const keys = options.onConflict.split(",");
        const existing = rows.find((r) => keys.every((key) => r[key] === patch[key]));
        if (existing) Object.assign(existing, patch); else rows.push({ id: `row-${rows.length}`, ...patch });
        return { error: null };
      },
      then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    };
    return chain;
  } };
}
function fixtures() {
  return {
    families: [{ id: "family", timezone: "America/Los_Angeles" }],
    google_connections: [{ id: "connection", family_id: "family", status: "connected", account_email: "test@example.invalid" }],
    google_connection_secrets: [{ connection_id: "connection", connection_key_ciphertext: "test-only" }],
    calendar_sources: [{ id: "healthy", family_id: "family", provider: "google", external_calendar_id: "healthy-calendar", sync_status: "active", is_main: true, name: "Healthy" }],
    events: [] as Row[], google_sync_outbox: [] as Row[], event_sync_links: [] as Row[],
  };
}
function operation(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return { id: "operation", family_id: "family", op_key: "push:deleted", kind: "update", event_id: "deleted", calendar_source_id: null, google_event_id: null, payload: {}, status: "pending", attempts: 0, last_error: null, delivery_version: "v1", ...overrides };
}
function branch() { return operation({ op_key: "delivery:deleted:healthy:", calendar_source_id: "healthy", payload: { external_calendar_id: "healthy-calendar", branch_key: "" } }); }
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PUBLIC_APP_ORIGIN", ""); vi.stubEnv("LOVABLE_CRON_SECRET", "");
  vi.mocked(google.getEventState).mockResolvedValue("missing");
  vi.mocked(google.findEventsByPrivateProperties).mockResolvedValue([]);
  vi.mocked(google.listCalendars).mockResolvedValue([{ id: "healthy-calendar", summary: "Healthy", accessRole: "owner" }]);
  vi.mocked(google.getCalendar).mockResolvedValue({ id: "healthy-calendar", summary: "Healthy" });
  vi.mocked(google.listEvents).mockResolvedValue({ items: [], nextSyncToken: "fresh" });
});
afterEach(() => vi.unstubAllEnvs());
describe("linked Google destination moves", () => {
  function movedFixture() {
    const tables = fixtures();
    tables.calendar_sources.push({ id: "origin", family_id: "family", provider: "google", external_calendar_id: "origin-calendar", sync_status: "active", is_main: false, name: "Origin" });
    tables.events.push({ id: "moved", family_id: "family", calendar_source_id: "healthy", title: "Moved event", start_at: "2026-12-07T17:00:00Z", end_at: "2026-12-07T18:00:00Z", all_day: false, location: null, notes: null, recurrence_rule: null, recurrence_until: null, excluded_dates: [], updated_at: "v1", event_members: [] });
    tables.event_sync_links.push({ id: "link", family_id: "family", event_id: "moved", calendar_source_id: "origin", google_event_id: "remote", branch_key: "" });
    let remote: Row = { id: "remote", etag: "before", extendedProperties: { private: { ofc_event_id: "moved", ofc_family_id: "family", ofc_branch_key: "", ofc_source_id: "origin" } } };
    vi.mocked(google.getEventState).mockResolvedValue("live");
    vi.mocked(google.moveEvent).mockResolvedValue({ id: "remote" });
    vi.mocked(google.getEvent).mockImplementation(async () => remote as google.GoogleEvent);
    vi.mocked(google.patchEvent).mockImplementation(async (_key, _calendar, id, body) => {
      remote = { ...body, id, etag: "after" };
      return { id };
    });
    return { tables, remote };
  }
  it.each(["new move", "already moved retry", "rediscovered linked move"])("repairs the exact origin marker for a %s", async (scenario) => {
    const { tables, remote } = movedFixture();
    if (scenario === "new move") vi.mocked(google.getEventState).mockResolvedValueOnce("missing");
    if (scenario === "rediscovered linked move") {
      vi.mocked(google.getEventState).mockResolvedValueOnce("live").mockResolvedValueOnce("missing");
      vi.mocked(google.findEventsByPrivateProperties).mockResolvedValue([remote as google.GoogleEvent]);
    }
    expect(await pushEvent(database(tables), "family", "moved")).toEqual({ pushed: 1 });
    expect(google.moveEvent).toHaveBeenCalledTimes(scenario === "new move" ? 1 : 0);
    expect(google.insertEvent).not.toHaveBeenCalled();
    expect(google.patchEvent).toHaveBeenCalledWith(expect.anything(), "healthy-calendar", "remote", expect.objectContaining({ extendedProperties: { private: expect.objectContaining({ ofc_source_id: "healthy" }) } }), "before");
    expect(tables.event_sync_links[0]?.["calendar_source_id"]).toBe("healthy");
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("synced");
  });
  it.each(["ofc_event_id", "ofc_family_id", "ofc_branch_key", "ofc_source_id", "missing family", "different remote", "cancelled"])("withholds a moved-event patch for %s mismatch", async (field) => {
    const { tables, remote } = movedFixture();
    if (field === "missing family") delete remote["extendedProperties"].private.ofc_family_id;
    else if (field === "different remote") remote["id"] = "unrelated";
    else if (field === "cancelled") remote["status"] = "cancelled";
    else remote["extendedProperties"].private[field] = "unrelated";
    const result = await pushEvent(database(tables), "family", "moved");
    expect(result).toMatchObject({ skipped: "Remote identity is not the intended live branch" });
    expect(google.patchEvent).not.toHaveBeenCalled();
    expect(tables.event_sync_links[0]?.["calendar_source_id"]).toBe("origin");
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("needs_attention");
  });
});
describe("obsolete missing-event pushes", () => {
  it("retires an umbrella and verified absent branch through replay, idempotently", async () => {
    const tables = fixtures(); tables.google_sync_outbox.push(operation(), branch());
    const db = database(tables);
    expect(await replayOutbox(db, "family")).toEqual({ synced: 2, pending: 0, attention: 0, skipped: 0 });
    expect(tables.google_sync_outbox.map((r) => r["status"])).toEqual(["synced", "synced"]);
    expect(await replayOutbox(db, "family")).toEqual({ synced: 0, pending: 0, attention: 0, skipped: 0 });
    expect(google.deleteEvent).not.toHaveBeenCalled();
  });
  it("keeps uncertain remote delivery instead of silently retiring it", async () => {
    const tables = fixtures(); tables.google_sync_outbox.push(branch());
    vi.mocked(google.findEventsByPrivateProperties).mockRejectedValue(new google.GoogleRetryableError("503"));
    expect((await replayOutbox(database(tables), "family")).attention).toBe(1);
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("needs_attention");
  });
  it("keeps a live deterministic create even when its remote ID was never saved", async () => {
    const tables = fixtures(); tables.google_sync_outbox.push(branch());
    vi.mocked(google.getEventState).mockResolvedValue("live");
    expect((await replayOutbox(database(tables), "family")).attention).toBe(1);
    expect(tables.google_sync_outbox[0]?.["status"]).not.toBe("synced");
  });
  it("does not retire a newer delivery version", async () => {
    const tables = fixtures(); const row = branch(); tables.google_sync_outbox.push(row);
    vi.mocked(google.findEventsByPrivateProperties).mockImplementation(async () => { row.delivery_version = "v2"; return []; });
    expect((await replayOutbox(database(tables), "family")).pending).toBe(1);
    expect(row.status).toBe("pending"); expect(row.delivery_version).toBe("v2");
  });
  it("does not retire an active delivery lease", async () => {
    const tables = fixtures(); tables.google_sync_outbox.push({ ...branch(), lease_until: "2099-12-31T00:00:00Z" });
    expect((await replayOutbox(database(tables), "family")).pending).toBe(1);
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("pending");
  });
  it("leaves an incomplete legitimate deletion unresolved", async () => {
    const tables = fixtures(); tables.google_sync_outbox.push(operation({ kind: "delete" }));
    expect((await replayOutbox(database(tables), "family")).skipped).toBe(1);
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("pending");
  });
});
describe("retryable outbound deletions", () => {
  it.each([[503, "backendError"], [403, "rateLimitExceeded"], [403, "quotaExceeded"]])("keeps %s %s pending without pausing the calendar", async (status, reason) => {
    const tables = fixtures();
    tables.google_sync_outbox.push(operation({ kind: "delete", op_key: "delete:healthy:remote", google_event_id: "remote", calendar_source_id: "healthy", payload: { committed: true, local_delete: true, external_calendar_id: "healthy-calendar" } }));
    vi.mocked(google.deleteEvent).mockRejectedValue(google.googleFailure(Number(status), String(reason), "delete"));
    const db = database(tables);
    await pushEventDeletion(db, "family", [{ google_event_id: "remote", calendar_source_id: "healthy" }]);
    expect(tables.calendar_sources[0]?.sync_status).toBe("active");
    expect(tables.google_sync_outbox[0]?.["status"]).toBe("pending");
    expect((await replayOutbox(db, "family")).pending).toBe(1);
  });
});
describe("destination-fair outbox replay", () => {
  it.each(["active", "needs_attention"])("processes a healthy deletion behind 50 older operations on an inaccessible %s calendar", async (status) => {
    const tables = fixtures();
    tables.calendar_sources.push({ id: "blocked", family_id: "family", provider: "google", external_calendar_id: "blocked-calendar", sync_status: status, is_main: false, name: "Blocked" });
    for (let index = 0; index < 50; index++) {
      tables.google_sync_outbox.push({ ...operation({ id: `blocked-${index}`, kind: "delete", op_key: `delete:blocked:${index}`, google_event_id: `remote-${index}`, calendar_source_id: "blocked", payload: { committed: true, local_delete: true, external_calendar_id: "blocked-calendar" } }), created_at: "2026-01-01" });
    }
    tables.google_sync_outbox.push({ ...operation({ id: "healthy-delete", kind: "delete", op_key: "delete:healthy:remote", google_event_id: "remote", calendar_source_id: "healthy", payload: { committed: true, local_delete: true, external_calendar_id: "healthy-calendar" } }), created_at: "2026-12-02" });
    // A foreign household must not be selected even with a matching source id.
    tables.google_sync_outbox.push(operation({ id: "foreign", family_id: "other", kind: "delete", calendar_source_id: "healthy" }));
    vi.mocked(google.deleteEvent).mockImplementation(async (_key, calendar) => {
      if (calendar === "blocked-calendar") throw new google.GoogleCalendarUnavailableError("calendar unavailable");
    });
    const result = await replayOutbox(database(tables), "family");
    expect(tables.google_sync_outbox.find((row) => row["id"] === "healthy-delete")?.["status"]).toBe("synced");
    expect(tables.google_sync_outbox.filter((row) => row["calendar_source_id"] === "blocked" && row["status"] !== "synced")).toHaveLength(50);
    expect(tables.google_sync_outbox.find((row) => row["id"] === "foreign")?.["status"]).toBe("pending");
    expect(result.synced).toBe(1);
    expect(result.attention + result.skipped + result.pending).toBeGreaterThan(0);
    expect(google.deleteEvent).toHaveBeenCalledTimes(status === "active" ? 2 : 1);
  });
});
describe("partial household reconciliation", () => {
  it("pulls and repairs healthy calendars despite a paused inaccessible sibling, without claiming completion", async () => {
    const tables = fixtures();
    tables.calendar_sources.push({ id: "blocked", family_id: "family", provider: "google", external_calendar_id: "blocked-calendar", sync_status: "needs_attention", is_main: false, name: "Blocked" });
    tables.events.push({ id: "healthy-event", family_id: "family", calendar_source_id: "healthy", title: "Test", start_at: new Date(Date.now() + 86400000).toISOString(), end_at: new Date(Date.now() + 90000000).toISOString(), all_day: false, location: null, notes: null, recurrence_rule: null, recurrence_until: null, excluded_dates: [], updated_at: "v1", event_members: [] });
    const remote = new Map<string, any>();
    vi.mocked(google.insertEvent).mockImplementation(async (_key, _calendar, body) => { const id = String(body.id); remote.set(id, { ...body, id, etag: "etag" }); return { id }; });
    vi.mocked(google.getEvent).mockImplementation(async (_key, _calendar, id) => remote.get(id));
    vi.mocked(google.patchEvent).mockImplementation(async (_key, _calendar, id, body) => { remote.set(id, { ...body, id, etag: "etag" }); return { id }; });
    const db = database(tables);
    const result = await reconcileHousehold(db, "family");
    expect(result).toMatchObject({ repaired: 1 });
    expect(result.failed).toBeGreaterThan(0);
    expect(google.listEvents).toHaveBeenCalledWith(expect.anything(), "healthy-calendar", expect.anything());
    expect(google.insertEvent).toHaveBeenCalledTimes(1);
    expect(db.rpc.mock.calls.some(([name]) => name === "complete_google_reconciliation")).toBe(false);
  });
});
describe("current Google eligibility", () => {
  it("rejects zero configured calendars even after historical success", () => { expect(hasEligibleGoogleCalendars([])).toBe(false); });
  it("rejects detached and unavailable calendars", () => { expect(hasEligibleGoogleCalendars([{ external_calendar_id: null, sync_status: "active" }, { external_calendar_id: "blocked", sync_status: "needs_attention" }])).toBe(false); });
  it("accepts a currently eligible calendar", () => { expect(hasEligibleGoogleCalendars([{ external_calendar_id: "healthy", sync_status: "active" }])).toBe(true); });
});
describe("Google import client hints", () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([true, false])("advances the incremental cursor independently of Realtime availability (%s)", async available => {
    const tables = fixtures();
    const db = database(tables);
    const send = vi.fn((row: Row) => {
      expect(tables.calendar_sources[0]!["google_sync_token"]).toBe("next");
      return { abortSignal: async () => ({error: available ? null : new Error("unavailable")}) };
    });
    const admin = { ...db, from: (table: string) => table === "google_import_signals" ? {upsert:send} : db.from(table) };
    const log = vi.spyOn(console,"info").mockImplementation(() => {});
    const warn = vi.spyOn(console,"warn").mockImplementation(() => {});
    await pullHousehold(admin, "family");
    expect(send).not.toHaveBeenCalled();
    vi.mocked(google.listEvents).mockResolvedValueOnce({ items: [{id:"cancelled-remote",status:"cancelled"}], nextSyncToken:"next" });
    await expect(pullHousehold(admin,"family",false,"webhook-test")).resolves.toMatchObject({applied:1,failed:0});
    expect(google.listEvents).toHaveBeenLastCalledWith(expect.anything(),"healthy-calendar",expect.objectContaining({syncToken:"fresh"}));
    expect(send).toHaveBeenCalledOnce();
    expect(Object.keys(send.mock.calls[0]![0]).sort()).toEqual(["completed_at","family_id","import_id"]);
    expect(log).toHaveBeenCalledWith("[google-timing]", expect.objectContaining({
      stage:"import",webhook:"webhook-test",importId:send.mock.calls[0]![0]["import_id"],
    }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("cancelled-remote");
    expect(warn).toHaveBeenCalledTimes(available ? 0 : 1);
  });

  it("retains the cursor on deferred work and signals only the partial batch with earlier progress", async () => {
    const tables = fixtures();
    Object.assign(tables.calendar_sources[0]!,{google_sync_token:"prior"});
    tables.google_sync_outbox.push(operation({event_id:"blocked"}));
    tables.event_sync_links.push({family_id:"family",google_event_id:"remote",event_id:"blocked"});
    const db = database(tables);
    const send = vi.fn(() => ({abortSignal: async () => ({error:null})}));
    const admin = { ...db, from: (table:string) => table === "google_import_signals" ? {upsert:send} : db.from(table) };
    const log = vi.spyOn(console,"info").mockImplementation(() => {});
    const blocked = {id:"remote",status:"cancelled"};
    vi.mocked(google.listEvents).mockResolvedValueOnce({items:[blocked],nextSyncToken:"wrong"})
      .mockResolvedValueOnce({items:[{id:"earlier",status:"cancelled"},blocked],nextSyncToken:"wrong"});
    await expect(pullHousehold(admin,"family")).resolves.toMatchObject({failed:1});
    expect(send).not.toHaveBeenCalled();
    await expect(pullHousehold(admin,"family")).resolves.toMatchObject({failed:1});
    expect(send).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("[google-timing]",expect.objectContaining({stage:"partial"}));
    expect(tables.calendar_sources[0]!["google_sync_token"]).toBe("prior");
  });

  it("keeps pending and intervention flags independent across households", async () => {
    const tables = fixtures();
    const db = database(tables);
    tables.google_sync_outbox.push(operation({family_id:"other",status:"needs_attention"}),operation());
    expect(await outboundHealth(db,"family")).toEqual({pending_outbound:true,outbound_needs_attention:false});
    tables.google_sync_outbox.push(operation({status:"needs_attention"}));
    expect(await outboundHealth(db,"family")).toEqual({pending_outbound:true,outbound_needs_attention:true});
    tables.google_sync_outbox.splice(1,1);
    expect(await outboundHealth(db,"family")).toEqual({pending_outbound:false,outbound_needs_attention:true});
  });
});
