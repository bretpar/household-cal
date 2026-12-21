import { describe, expect, it } from "vitest";

import {
  analyticsEligible,
  analyticsEventPayload,
  GTM_CONTAINER_ID,
  isProductionWebHost,
  isPublicAnalyticsPath,
  pathOnlyUrl,
  privacyBoundaryRequiresReload,
  sanitizedPublicReferrer,
} from "../src/lib/analytics-policy";

describe("Google Tag Manager installation policy", () => {
  it("uses only the requested container", () => {
    expect(GTM_CONTAINER_ID).toBe("GTM-5M7D69XN");
  });

  it("allows HTTPS production hosts and rejects previews and insecure pages", () => {
    expect(isProductionWebHost("ourfamilycalendar.com", "https:")).toBe(true);
    expect(isProductionWebHost("www.ourfamilycalendar.com", "https:")).toBe(true);
    expect(isProductionWebHost("our-fam-cal.lovable.app", "https:")).toBe(false);
    expect(isProductionWebHost("id-preview--example.lovable.app", "https:")).toBe(false);
    expect(isProductionWebHost("ourfamilycalendar.com", "http:")).toBe(false);
  });

  it("allows the public marketing and legal pages", () => {
    for (const path of [
      "/",
      "/about",
      "/privacy",
      "/terms",
      "/caregiver",
      "/au-pair-scheduling",
      "/babysitter-schedule-template",
      "/best-shared-calendar-app",
      "/cozi-skylight-alternative",
      "/features/family-calendar",
      "/features/childcare-scheduling",
      "/features/nanny-timesheets",
    ]) {
      expect(isPublicAnalyticsPath(path)).toBe(true);
    }
    expect(isPublicAnalyticsPath("/about/")).toBe(true);
  });

  it("excludes account, calendar, token and authentication callback routes", () => {
    for (const path of [
      "/auth",
      "/today",
      "/calendar",
      "/activities",
      "/settings",
      "/caregiver/today",
      "/invite/private-token",
      "/unsubscribe/private-token",
      "/reset-password",
      "/native-google-auth",
      "/native-auth/callback",
      "/oauth/google-calendar/return",
      "/mcp",
      "/not-a-public-page",
    ]) {
      expect(isPublicAnalyticsPath(path)).toBe(false);
    }
  });

  it("never enables GTM in the native iOS shell", () => {
    expect(
      analyticsEligible({
        hostname: "ourfamilycalendar.com",
        protocol: "https:",
        pathname: "/",
        native: true,
      }),
    ).toBe(false);
  });

  it("requires a fresh page before a loaded container can enter a private route", () => {
    expect(privacyBoundaryRequiresReload(true, "/today")).toBe(true);
    expect(privacyBoundaryRequiresReload(true, "/auth")).toBe(true);
    expect(privacyBoundaryRequiresReload(true, "/about")).toBe(false);
    expect(privacyBoundaryRequiresReload(false, "/today")).toBe(false);
  });

  it("removes query strings and fragments from measured page locations", () => {
    expect(pathOnlyUrl("https://ourfamilycalendar.com", "/about")).toBe(
      "https://ourfamilycalendar.com/about",
    );
    expect(
      sanitizedPublicReferrer("https://ourfamilycalendar.com/about?utm_source=newsletter#story"),
    ).toBe("https://ourfamilycalendar.com/about");
    expect(sanitizedPublicReferrer("https://ourfamilycalendar.com/auth?code=secret")).toBe("");
    expect(sanitizedPublicReferrer("https://elsewhere.example/private")).toBe("");
  });

  it("builds custom events without URLs, identity, calendar or free-form fields", () => {
    expect(analyticsEventPayload("sign_in_click", "header")).toEqual({
      event: "sign_in_click",
      location: "header",
    });
    expect(analyticsEventPayload("start_family_calendar_click", "hero")).toEqual({
      event: "start_family_calendar_click",
      location: "hero",
    });
  });
});
