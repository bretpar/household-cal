import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ familyForChannel:vi.fn(), pullHousehold:vi.fn(), update:vi.fn(), eq:vi.fn() }));
vi.mock("@tanstack/react-router", () => ({createFileRoute: () => (options: unknown) => ({options})}));
vi.mock("@/integrations/supabase/client.server", () => ({supabaseAdmin:{from:() => ({update:mocks.update})}}));
vi.mock("@/lib/google/sync.server", () => mocks);
import { Route } from "@/routes/api/public/google-calendar/notify";

const post = (token:string, state="exists") => Route.options.server!.handlers!.POST!({
  request: new Request("https://example.invalid/api/public/google-calendar/notify",{
    method:"POST", headers:{"x-goog-channel-id":"fixture-channel","x-goog-channel-token":token,"x-goog-resource-state":state},
  }),
} as never);

beforeEach(() => {
  vi.stubEnv("LOVABLE_CRON_SECRET","fixture-only");
  vi.spyOn(console,"info").mockImplementation(()=>{});
  mocks.update.mockReturnValue({eq:mocks.eq});
  mocks.pullHousehold.mockResolvedValue({applied:1});
});
afterEach(()=>{vi.restoreAllMocks();vi.clearAllMocks();vi.unstubAllEnvs();});

it("ignores handshake and rejects unverified callbacks before emitting timing or requesting imports",async()=>{
  expect((await post("wrong")).status).toBe(401);
  expect((await post("fixture-only","sync")).status).toBe(200);
  mocks.familyForChannel.mockResolvedValue(null);
  expect((await post("fixture-only")).status).toBe(404);
  expect(console.info).not.toHaveBeenCalled();
  expect(mocks.pullHousehold).not.toHaveBeenCalled();
});

it("carries an opaque timing trace into the verified incremental pull",async()=>{
  mocks.familyForChannel.mockResolvedValue({familyId:"fixture-household"});
  expect((await post("fixture-only")).status).toBe(200);
  const [,receipt] = vi.mocked(console.info).mock.calls[0]!;
  expect(receipt).toMatchObject({stage:"webhook",webhook:expect.any(String)});
  expect(mocks.pullHousehold).toHaveBeenCalledWith(expect.anything(),"fixture-household",false,receipt.webhook);
  expect(mocks.eq).toHaveBeenCalledWith("google_channel_id","fixture-channel");
  expect(mocks.update).toHaveBeenCalledWith({google_channel_last_notified_at:receipt.at});
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain("fixture");
});
