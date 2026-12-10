import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { isConfirmedSessionError } from "@/lib/access-loss";
import { clearProtectedHouseholdData, queryContainsHousehold } from "@/lib/protected-data-cleanup";

const userId = "user-one";
const familyId = "family-removed";
const otherFamilyId = "family-allowed";
const loss = { kind: "household" as const, userId, familyId };

describe("confirmed access-loss cleanup", () => {
  it("distinguishes rejected sessions from transient network failures", () => {
    expect(isConfirmedSessionError({ status: 401 })).toBe(true);
    expect(isConfirmedSessionError({ status: 403 })).toBe(true);
    expect(isConfirmedSessionError({ code: "session_not_found" })).toBe(true);
    expect(isConfirmedSessionError({ status: 500 })).toBe(false);
    expect(isConfirmedSessionError(new TypeError("fetch failed"))).toBe(false);
  });

  it("targets the removed household without targeting private caregiver data", () => {
    expect(queryContainsHousehold(["family-bundle", `${userId}:${familyId}:owner`], loss)).toBe(true);
    expect(queryContainsHousehold(["my-timesheet", `${userId}:${familyId}`, "list"], loss)).toBe(true);
    expect(queryContainsHousehold(["family-bundle", `${userId}:${otherFamilyId}:owner`], loss)).toBe(false);
    expect(queryContainsHousehold(["caregiver-work", userId], loss)).toBe(false);
    expect(queryContainsHousehold(["caregiver-timesheet", userId, "private-client"], loss)).toBe(false);
  });

  it("cancels and removes affected queries while preserving other authorized scopes", async () => {
    const client = new QueryClient();
    let finish: ((value: string) => void) | undefined;
    const pending = client.prefetchQuery({
      queryKey: ["family-bundle", `${userId}:${familyId}:owner`],
      queryFn: () => new Promise<string>(resolve => { finish = resolve; }),
    });
    client.setQueryData(["family-bundle", `${userId}:${otherFamilyId}:owner`], "other household");
    client.setQueryData(["caregiver-work", userId], "private work");
    client.setQueryData(["caregiver-connected", userId], "mixed connected households");

    const cleanup = clearProtectedHouseholdData(client, loss);
    finish?.("stale removed household");
    await Promise.all([cleanup, pending]);

    expect(client.getQueryData(["family-bundle", `${userId}:${familyId}:owner`])).toBeUndefined();
    expect(client.getQueryData(["caregiver-connected", userId])).toBeUndefined();
    expect(client.getQueryData(["family-bundle", `${userId}:${otherFamilyId}:owner`])).toBe("other household");
    expect(client.getQueryData(["caregiver-work", userId])).toBe("private work");
    client.clear();
  });
});
