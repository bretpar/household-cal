import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { reconcileCaregiverContact } from "../src/lib/caregiver-contact-cache";

const oldContact = { id: "contact", name: "Family", email: "old@example.com", color: "sky", archived: false };
const saved = { ...oldContact, name: "Updated family", email: "new@example.com" };
const work = { clients: [oldContact], shifts: [{ id: "shift" }], series: [] };
const sheet = { client: oldContact, shifts: [{ id: "shift" }], actuals: [{ note: "Retain hours" }] };

describe("saved caregiver contact reconciliation", () => {
  it("updates all owned workspace windows and timesheet recipients, retaining hours and other scopes", async () => {
    const cache = new QueryClient();
    const workKeys = [["caregiver-work", "user", "first"], ["caregiver-work", "user", "second"]];
    const sheetKey = ["caregiver-timesheet", "user", "contact", "period"];
    const otherUser = ["caregiver-work", "other-user", "first"];
    const otherContact = ["caregiver-timesheet", "user", "other-contact", "period"];
    for (const key of workKeys) cache.setQueryData(key, work);
    cache.setQueryData(otherUser, work);
    cache.setQueryData(sheetKey, sheet);
    cache.setQueryData(otherContact, sheet);

    await reconcileCaregiverContact(cache, "user", saved, () => true);

    for (const key of workKeys) expect(cache.getQueryData(key)).toEqual({ ...work, clients: [saved] });
    expect(cache.getQueryData(sheetKey)).toEqual({ ...sheet, client: saved });
    expect(cache.getQueryData(otherUser)).toEqual(work);
    expect(cache.getQueryData(otherContact)).toEqual(sheet);
    cache.clear();
  });

  it("does not reconcile after the verified session changes", async () => {
    const cache = new QueryClient();
    const key = ["caregiver-work", "user", "first"];
    cache.setQueryData(key, work);
    await reconcileCaregiverContact(cache, "user", saved, () => false);
    expect(cache.getQueryData(key)).toEqual(work);
    cache.clear();
  });
});