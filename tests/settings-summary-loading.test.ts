import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryObserver } from "@tanstack/query-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmailSummarySettings, useEmailSummarySettings } from "@/components/EmailSummarySettings";

const state = vi.hoisted(() => ({
  scope: { userId: "owner-a", family_id: "family-a", role: "owner" } as { userId: string; family_id: string; role: string } | null,
  familyId: "family-a", owner: true, error: false,
  load: vi.fn(), query: vi.fn(),
}));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock("@/lib/auth-guard", () => ({ getVerifiedMembership: () => state.scope, subscribeVerifiedMembership: vi.fn() }));
vi.mock("@/lib/calendar-store", () => ({ useCalendar: () => ({ isOwner: state.owner, family: { id: state.familyId, name: "Fixture household" }, sources: [] }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/email-summaries.functions", () => ({
  getEmailSummarySettings: state.load, saveEmailSchedule: vi.fn(), setEmailScheduleEnabled: vi.fn(), deleteEmailSchedule: vi.fn(),
  saveEmailRecipient: vi.fn(), deleteEmailRecipient: vi.fn(), sendEmailSummaryPreview: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: state.query, useQueryClient: () => client }));

interface Options { queryKey: readonly unknown[]; queryFn: () => Promise<unknown>; enabled: boolean; staleTime: number }
let client: QueryClient;
let options: Options;
const fixture = (familyId = "family-a", time = "18:00", frequency = "weekly") => ({
  family_id: familyId, is_owner: true, timezone: "America/Los_Angeles", household_users: [],
  schedules: [{ id: "summary", name: "Family weekly", frequency, send_time: time, enabled: true,
    recipients: [{ id: "recipient", name: "Morgan Parker", email: "fixture@example.com", weekdays: [], calendar_source_ids: [], content_mode: "calendars" }],
  }],
});
const render = () => renderToStaticMarkup(createElement(EmailSummarySettings));
function capture() {
  function Probe() { useEmailSummarySettings(); return null; }
  renderToStaticMarkup(createElement(Probe));
  return options;
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  state.scope = { userId: "owner-a", family_id: "family-a", role: "owner" };
  state.familyId = "family-a"; state.owner = true; state.error = false;
  state.load.mockReset();
  state.query.mockImplementation((next: Options) => {
    options = next;
    const data = client.getQueryData(next.queryKey);
    return { data, isPending: !data && !state.error, isError: state.error, refetch: vi.fn() };
  });
});

describe("Settings summary loading", () => {
  it("renders the summary section and a placeholder independently of pending data", () => {
    const html = render();
    expect(html).toContain("Email Summaries");
    expect(html).toContain("New summary");
    expect(html).toContain("Loading summaries…");
    expect(html).not.toContain("No summaries yet");
  });
  it("deduplicates simultaneous Settings and expanded-panel reads and reuses fresh scoped data", async () => {
    const opts = capture();
    state.load.mockResolvedValue(fixture());
    await Promise.all([client.fetchQuery(opts), client.fetchQuery(opts)]);
    await client.fetchQuery(capture());
    expect(state.load).toHaveBeenCalledTimes(1);
    expect(render()).toContain("Family weekly");
    expect(render()).not.toContain("Loading summaries…");
  });
  it("does not reuse another account's cached summaries in the same household", () => {
    client.setQueryData(capture().queryKey, fixture());
    state.scope = { userId: "owner-b", family_id: "family-a", role: "owner" };
    expect(render()).toContain("Loading summaries…");
    expect(render()).not.toContain("Family weekly");
    expect(options.queryKey).toEqual(["email-summaries", "owner-b", "family-a", "owner"]);
  });
  it("does not reuse another household's summaries or a mismatched server response", () => {
    client.setQueryData(capture().queryKey, fixture());
    state.familyId = "family-b";
    state.scope = { userId: "owner-a", family_id: "family-b", role: "owner" };
    expect(render()).not.toContain("Family weekly");
    client.setQueryData(capture().queryKey, fixture("family-a"));
    expect(render()).not.toContain("Family weekly");
  });
  it("does not fetch before verified scope matches the active household", () => {
    state.scope = null;
    expect(capture().enabled).toBe(false);
    state.scope = { userId: "owner-a", family_id: "different", role: "owner" };
    expect(capture().enabled).toBe(false);
  });
  it("keeps non-owner access disabled and hides owner controls", () => {
    state.owner = false;
    state.scope = { userId: "viewer", family_id: "family-a", role: "viewer" };
    expect(capture().enabled).toBe(false);
    expect(render()).toBe("");
  });
  it("shows a load error with retry rather than an empty summary state", () => {
    state.error = true;
    expect(render()).toContain("Could not load summaries.");
    expect(render()).toContain("Try again");
    expect(render()).not.toContain("No summaries yet");
  });
  it("uses the loaded-empty state only after a successful scoped response", () => {
    client.setQueryData(capture().queryKey, { ...fixture(), schedules: [] });
    expect(render()).toContain("No summaries yet");
    expect(render()).not.toContain("Loading summaries…");
  });
  it.each([["00:00", "daily", "12:00 AM"], ["12:30", "monthly", "12:30 PM"], ["18:00", "weekly", "6:00 PM"]])("displays %s as %s without duplicating scheduling descriptions", (time, frequency, expected) => {
    client.setQueryData(capture().queryKey, fixture("family-a", time, frequency));
    const html = render();
    expect(html).toContain(expected);
    expect(html).not.toContain("Sends on Sunday, covering");
    expect(html).toContain("Send preview");
  });
  it("keeps recipient details collapsed while showing count and abbreviated name", () => {
    client.setQueryData(capture().queryKey, fixture());
    const html = render();
    expect(html).toContain("1 recipient · Morgan P.");
    expect(html).toContain('data-state="closed"');
    expect(html).not.toContain("fixture@example.com");
  });
  it("refetches after mutation invalidation even within the freshness window", async () => {
    state.load.mockResolvedValue(fixture());
    const observer = new QueryObserver(client, capture());
    const unsubscribe = observer.subscribe(() => undefined);
    await client.fetchQuery(options);
    await client.invalidateQueries({ queryKey: ["email-summaries"] });
    expect(state.load).toHaveBeenCalledTimes(2);
    unsubscribe(); client.clear();
  });
});