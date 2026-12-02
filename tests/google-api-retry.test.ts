import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/lovable/appUserConnector", () => ({ callAsAppUser: vi.fn() }));
import { callAsAppUser } from "@/integrations/lovable/appUserConnector";
import { deleteEvent, GoogleCalendarUnavailableError, GoogleRetryableError, requestGoogle } from "@/lib/google/api.server";
const transport = vi.mocked(callAsAppUser);
const input = { gatewayBaseUrl: "https://example.invalid", connectionAPIKey: "test-only", connectorId: "google_calendar", path: "/calendar/v3/calendars/example" };
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });
describe("bounded Google transport recovery", () => {
  it("backs off and recovers a structured 403 quota response", async () => {
    vi.useFakeTimers();
    transport.mockResolvedValueOnce(new Response('{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}', { status: 403 })).mockResolvedValueOnce(new Response('{}'));
    const request = requestGoogle(input);
    await vi.runAllTimersAsync();
    expect((await request).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("bounds temporary read retries to three requests", async () => {
    vi.useFakeTimers();
    transport.mockImplementation(async () => new Response('backendError', { status: 503 }));
    const request = requestGoogle(input);
    await vi.runAllTimersAsync();
    expect((await request).status).toBe(503);
    expect(transport).toHaveBeenCalledTimes(3);
  });
  it("never repeats an uncertain calendar/event creation in the transport", async () => {
    transport.mockResolvedValue(new Response('backendError', { status: 503 }));
    expect((await requestGoogle({ ...input, init: { method: "POST" } })).status).toBe(503);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("Google deletion absence proof", () => {
  it("does not acknowledge DELETE 404 plus event GET 404 when the calendar is inaccessible", async () => {
    transport.mockImplementation(async () => new Response('notFound', { status: 404 }));
    await expect(deleteEvent("test-only", "blocked", "event")).rejects.toBeInstanceOf(GoogleCalendarUnavailableError);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(transport.mock.calls[2]?.[0].path).toBe("/calendar/v3/calendars/blocked/events?maxResults=250&showDeleted=false");
  });
  it("acknowledges an absent event only after a successful calendar event-list read", async () => {
    transport.mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ kind: "calendar#events", items: [] })));
    await expect(deleteEvent("test-only", "accessible", "event")).resolves.toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(3);
  });
  it("never acknowledges when the access listing still contains the exact live event", async () => {
    transport.mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ kind: "calendar#events", items: [{ id: "event", status: "confirmed" }] })));
    await expect(deleteEvent("test-only", "accessible", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
  });
  it("acknowledges when the listing holds only a different event", async () => {
    transport.mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ kind: "calendar#events", items: [{ id: "event-other", status: "confirmed" }] })));
    await expect(deleteEvent("test-only", "accessible", "event")).resolves.toBeUndefined();
  });
  const missing = () => transport.mockResolvedValueOnce(new Response('notFound', { status: 404 })).mockResolvedValueOnce(new Response('notFound', { status: 404 }));
  const page = (items: unknown[], nextPageToken?: string) => new Response(JSON.stringify({ kind: "calendar#events", items, nextPageToken }));
  it("keeps the deletion pending when the exact live event is on a later page", async () => {
    missing().mockResolvedValueOnce(page([{ id: "a", status: "confirmed" }], "p2")).mockResolvedValueOnce(page([{ id: "event", status: "confirmed" }]));
    await expect(deleteEvent("test-only", "accessible", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
    expect(transport.mock.calls[3]?.[0].path).toContain("pageToken=p2");
  });
  it("acknowledges only after every page confirms absence", async () => {
    missing().mockResolvedValueOnce(page([{ id: "a", status: "confirmed" }], "p2")).mockResolvedValueOnce(page([{ id: "b", status: "confirmed" }]));
    await expect(deleteEvent("test-only", "accessible", "event")).resolves.toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(4);
  });
  it("keeps the deletion pending when a later page fails or is malformed", async () => {
    missing().mockResolvedValueOnce(page([], "p2")).mockResolvedValueOnce(new Response('{}'));
    await expect(deleteEvent("test-only", "accessible", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
  });
  it("keeps the deletion pending when pagination does not advance or exceeds the bound", async () => {
    missing().mockResolvedValueOnce(page([], "p2")).mockResolvedValueOnce(page([], "p2"));
    await expect(deleteEvent("test-only", "accessible", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
    vi.resetAllMocks();
    let n = 0;
    transport.mockImplementation(async () => (n++ < 2 ? new Response('notFound', { status: 404 }) : page([], `p${n}`)));
    await expect(deleteEvent("test-only", "accessible", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
    expect(transport).toHaveBeenCalledTimes(42);
  });
  it("keeps an ambiguous successful access response retryable", async () => {
    transport.mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response('notFound', { status: 404 }))
      .mockResolvedValueOnce(new Response('{}'));
    await expect(deleteEvent("test-only", "calendar", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
  });
  it("does not complete a deletion when Google still returns the live event", async () => {
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "confirmed" })));
    await expect(deleteEvent("test-only", "calendar", "event")).rejects.toBeInstanceOf(GoogleRetryableError);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
