import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { refreshSession: mocks.refreshSession } }),
}));
vi.mock("@/lib/google/crypto.server", () => ({
  encryptConnectionKey: (value: string) => value,
  decryptConnectionKey: (value: string) => value,
}));

import { completeHandoff, startHandoff } from "../src/lib/native-auth.server";

describe("native sign-in handoff cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env["SUPABASE_URL"] = "https://example.invalid";
    process.env["SUPABASE_PUBLISHABLE_KEY"] = "publishable-test-key";
  });

  it("does not let the public start action delete handoff records", async () => {
    const deleteHandoffs = vi.fn();
    mocks.from.mockReturnValue({
      delete: deleteHandoffs,
      insert: () => ({
        select: () => ({ single: async () => ({ data: { id: "request-id" }, error: null }) }),
      }),
    });

    await expect(startHandoff("challenge")).resolves.toEqual({ requestId: "request-id" });
    expect(deleteHandoffs).not.toHaveBeenCalled();
  });

  it("prunes expired records only after the authenticated session is verified", async () => {
    const operations: string[] = [];
    const now = Date.now();
    mocks.refreshSession.mockImplementation(async () => {
      operations.push("verify-session");
      return {
        data: {
          session: { user: { id: "user-id" }, refresh_token: "rotated-refresh-token" },
          user: { id: "user-id" },
        },
        error: null,
      };
    });
    mocks.from
      .mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: "request-id",
                created_at: new Date(now - 1_000).toISOString(),
                expires_at: new Date(now + 60_000).toISOString(),
                completed_at: null,
              },
            }),
          }),
        }),
      })
      .mockReturnValueOnce({
        delete: () => ({
          lt: async () => {
            operations.push("cleanup");
            return { error: null };
          },
        }),
      })
      .mockReturnValueOnce({
        update: () => ({
          eq: () => ({ is: () => ({ select: async () => ({ data: [{ id: "request-id" }], error: null }) }) }),
        }),
      });

    await expect(completeHandoff({
      requestId: "request-id",
      refreshToken: "browser-refresh-token",
      userId: "user-id",
      claims: { amr: [{ method: "oauth", timestamp: Math.floor(now / 1000) }] },
    })).resolves.toEqual({ code: expect.any(String) });
    expect(operations).toEqual(["verify-session", "cleanup"]);
  });
});
