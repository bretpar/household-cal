import { describe, expect, it } from "vitest";

import {
  analyticsEligible,
  analyticsEventPayload,
  cleanedPublicLandingSearch,
  GTM_CONTAINER_ID,
  isProductionWebHost,
  isPublicAnalyticsLocation,
  isPublicAnalyticsPath,
  measuredPageUrl,
  pathOnlyUrl,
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

  it("never measures a visitor who already has a stored sign-in session", () => {
    const visit = {
      hostname: "ourfamilycalendar.com",
      protocol: "https:",
      pathname: "/",
      native: false,
    };
    expect(analyticsEligible(visit)).toBe(true);
    expect(analyticsEligible({ ...visit, signedIn: true })).toBe(false);
  });

  it("excludes public pages whose address carries sensitive or unknown data", () => {
    const at = (search: string, hash = "") =>
      isPublicAnalyticsLocation({ pathname: "/", search, hash });
    expect(at("")).toBe(true);
    expect(at("", "#features")).toBe(true);
    expect(at("?utm_source=facebook&utm_medium=social&utm_campaign=spring_launch")).toBe(true);
    expect(at("?code=abc123")).toBe(false);
    expect(at("?utm_source=facebook&token=abc")).toBe(false);
    expect(at("?email=parent%40example.com")).toBe(false);
    expect(at("?utm_source=parent%40example.com")).toBe(false);
    expect(at("?utm_content=https%3A%2F%2Fexample.com%2Fprivate")).toBe(false);
    expect(at("?utm_source=a&utm_source=b")).toBe(false);
    expect(at("", "#access_token=secret&refresh_token=secret")).toBe(false);
    expect(isPublicAnalyticsLocation({ pathname: "/auth", search: "", hash: "" })).toBe(false);
  });

  it("cleans only recognized social identifiers and preserves validated UTM labels", () => {
    expect(
      cleanedPublicLandingSearch({
        pathname: "/about",
        search: "?fbclid=opaque&utm_source=facebook&utm_medium=social&igshid=other",
        hash: "#story",
      }),
    ).toBe("?utm_source=facebook&utm_medium=social");
    for (const search of [
      "?fbclid=a&unknown=b",
      "?fbclid=a&code=secret",
      "?fbclid=a&token=secret",
      "?fbclid=a&utm_source=parent%40example.com",
      "?fbclid=a&utm_source=x&utm_source=y",
    ]) {
      expect(cleanedPublicLandingSearch({ pathname: "/", search, hash: "" })).toBeNull();
    }
    expect(
      cleanedPublicLandingSearch({ pathname: "/auth", search: "?fbclid=a&mode=signin", hash: "" }),
    ).toBeNull();
    expect(
      cleanedPublicLandingSearch({
        pathname: "/",
        search: "?fbclid=a",
        hash: "#access_token=secret",
      }),
    ).toBeNull();
  });

  it("rejects sensitive and opaque campaign values across every UTM field", () => {
    for (const value of [
      "415-555-2671",
      "415 555 2671",
      "415.555.2671",
      "12345678901234567890",
      "customer-12345678",
      "550e8400-e29b-41d4-a716-446655440000",
      "deadbeef",
      "aB7xK9pQ2rT8",
      "abcdefghijklmnopqrstuvwxyz",
      "bcdfghjklmnp",
      "qwertyasdfgh",
      "JohnSmith",
      "token~opaque",
      "parent@example.com",
      "https://example.com/private",
      " Spring ",
      "1234",
    ]) {
      for (const key of [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "utm_id",
      ]) {
        const search = `?${key}=${encodeURIComponent(value)}`;
        expect(
          isPublicAnalyticsLocation({ pathname: "/", search, hash: "" }),
          `${key}=${value}`,
        ).toBe(false);
        expect(
          cleanedPublicLandingSearch({
            pathname: "/",
            search: `${search}&fbclid=discarded`,
            hash: "",
          }),
        ).toBeNull();
        expect(measuredPageUrl("https://ourfamilycalendar.com", "/", search)).toBe(
          "https://ourfamilycalendar.com/",
        );
      }
    }
  });

  it("preserves ordinary descriptive campaign labels and social cleanup", () => {
    for (const value of [
      "facebook",
      "LinkedIn",
      "social",
      "newsletter",
      "spring_launch",
      "family-calendar",
      "childcare scheduling",
      "Summer_2026",
      "launch-2",
      "nanny_timesheets",
      "recommendations",
      "Reddit",
      "back-to-school",
      "OFC",
      "paid social",
      "CPC",
      "childcare agency partnerships",
      "childcare_agencies_partnership",
    ]) {
      const search = `?utm_campaign=${encodeURIComponent(value)}`;
      expect(isPublicAnalyticsLocation({ pathname: "/about", search, hash: "" }), value).toBe(true);
      expect(
        cleanedPublicLandingSearch({
          pathname: "/about",
          search: `${search}&fbclid=opaque`,
          hash: "",
        }),
      ).toContain("utm_campaign=");
    }
  });

  it("keeps only safe UTM campaign labels in the measured page address", () => {
    expect(
      measuredPageUrl(
        "https://ourfamilycalendar.com",
        "/about",
        "?utm_campaign=spring_launch&utm_source=facebook&utm_medium=social",
      ),
    ).toBe(
      "https://ourfamilycalendar.com/about?utm_source=facebook&utm_medium=social&utm_campaign=spring_launch",
    );
    expect(measuredPageUrl("https://ourfamilycalendar.com", "/about", "")).toBe(
      "https://ourfamilycalendar.com/about",
    );
    expect(
      measuredPageUrl("https://ourfamilycalendar.com", "/", "?utm_source=facebook&code=secret"),
    ).toBe("https://ourfamilycalendar.com/");
  });

  it("removes query strings and fragments from measured referrers", () => {
    expect(pathOnlyUrl("https://ourfamilycalendar.com", "/about")).toBe(
      "https://ourfamilycalendar.com/about",
    );
    expect(
      sanitizedPublicReferrer("https://ourfamilycalendar.com/about?utm_source=newsletter#story"),
    ).toBe("https://ourfamilycalendar.com/about");
    expect(sanitizedPublicReferrer("https://ourfamilycalendar.com/auth?code=secret")).toBe("");
    expect(sanitizedPublicReferrer("https://elsewhere.example/private")).toBe("");
  });

  it("preserves only recognized Google and Bing origins without search or identity data", () => {
    for (const origin of [
      "https://google.com",
      "https://www.google.com",
      "https://bing.com",
      "https://www.bing.com",
    ]) {
      expect(sanitizedPublicReferrer(`${origin}/search?q=private+search#sensitive`)).toBe(origin);
    }
    for (const referrer of [
      "https://google.com.evil.example/search?q=private",
      "https://evilgoogle.com/search",
      "https://bing.com.evil.example/",
      "https://images.google.com/search",
      "https://www.reddit.com/private",
      "http://www.google.com/search",
      "https://www.bing.com:8443/search",
      "https://user:secret@www.google.com/search",
      "https://www.google.com@evil.example/search",
      "not a URL",
    ]) {
      expect(sanitizedPublicReferrer(referrer), referrer).toBe("");
    }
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
