import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/lovable/appUserConnector", () => ({ callAsAppUser: vi.fn() }));
import { callAsAppUser } from "@/integrations/lovable/appUserConnector";
import { requestGoogle } from "@/lib/google/api.server";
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
