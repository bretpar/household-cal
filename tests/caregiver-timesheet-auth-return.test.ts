import { describe, expect, it } from "vitest";
import { caregiverGuardRedirectSearch, timesheetLinkFamily } from "../src/lib/caregiver-timesheet-links";
import { sanitizeReturnPath } from "../src/lib/return-path";

function throughSignIn(href: string) {
  const url = new URL(href, "https://ourfamilycalendar.com");
  const authSearch = caregiverGuardRedirectSearch("/auth", {
    pathname: url.pathname, href, search: Object.fromEntries(url.searchParams),
  });
  // The auth page validates this same redirect before navigating back.
  const returned = new URL(sanitizeReturnPath(authSearch.redirect), url.origin);
  return { returned, search: caregiverGuardRedirectSearch("/caregiver/timesheets", {
    pathname: returned.pathname, href: returned.pathname + returned.search,
    search: Object.fromEntries(returned.searchParams),
  }) };
}

describe("signed-out caregiver timesheet returns", () => {
  it("returns a legacy email to its exact period and keeps ambiguous households unselected", () => {
    const { returned, search } = throughSignIn("/timesheet?period=2026-11-02");
    expect(returned.pathname).toBe("/timesheet");
    expect(search).toEqual({ period: "2026-11-02" });
    expect(timesheetLinkFamily(search, [{ family_id: "a" }, { family_id: "b" }], [])).toBe("");
  });
  it.each(["/timesheet", "/caregiver/timesheets"])("preserves explicit household and period on %s", path => {
    const { returned, search } = throughSignIn(`${path}?family_id=family-b&period=2026-11-02`);
    expect(returned.pathname).toBe(path);
    expect(search).toEqual({ family_id: "family-b", period: "2026-11-02" });
    expect(timesheetLinkFamily(search, [{ family_id: "family-b" }], [])).toBe("household:family-b");
  });
  it("keeps unavailable households unselected after sign-in", () => {
    const { search } = throughSignIn("/caregiver/timesheets?family_id=unrelated&period=2026-11-02");
    expect(timesheetLinkFamily(search, [{ family_id: "authorized" }], [])).toBe("");
  });
  it("preserves encoded query values and the fragment without re-decoding", () => {
    const href = "/timesheet?period=%222026-11-02%22&family_id=%22family-b%22#period";
    expect(caregiverGuardRedirectSearch("/auth", { pathname: "/timesheet", href, search: {} })).toEqual({ redirect: href });
  });
  it("preserves the owner Activities timesheet-review destination and exact identifier", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const href = `/activities?tab=timesheets&timesheet=${id}`;
    expect(caregiverGuardRedirectSearch("/auth", {
      pathname: "/activities", href, search: { tab: "timesheets", timesheet: id },
    })).toEqual({ redirect: href });
    expect(sanitizeReturnPath(href)).toBe(href);
  });
  it.each([
    { pathname: "/activities", href: "/activities?tab=recurring", search: { tab: "recurring" } },
    { pathname: "/activities", href: "/activities?tab=timesheets&timesheet=invalid", search: { tab: "timesheets", timesheet: "invalid" } },
    { pathname: "/family", href: "/family", search: {} },
  ])("does not add an unsupported owner return destination", location => {
    expect(caregiverGuardRedirectSearch("/auth", location)).toEqual({});
  });
  it("does not add a return destination to ordinary sign-in", () => {
    expect(caregiverGuardRedirectSearch("/auth", { pathname: "/today", href: "/today", search: {} })).toEqual({});
    expect(sanitizeReturnPath(undefined)).toBe("/today");
  });
  it.each(["https://evil.example/timesheet", "//evil.example/timesheet", "/\\evil.example/timesheet", "/%2fevil.example", "/%5cevil.example", "javascript:alert(1)", "/timesheet\n//evil.example"])("rejects unsafe return destination %s", href => {
    expect(sanitizeReturnPath(href)).toBe("/today");
    expect(caregiverGuardRedirectSearch("/auth", { pathname: "/timesheet", href, search: {} })).toEqual({});
  });
});