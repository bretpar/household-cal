import { createMemoryHistory, type RouterHistory } from "@tanstack/history";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { privacyBoundaryBlocker, registerPrivacyBoundary } from "../src/lib/analytics-boundary";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// The router history consults blockers only in a browser document.
beforeEach(() => {
  vi.stubGlobal("document", {});
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(start: string, state: { container: boolean; native?: boolean }) {
  const history = createMemoryHistory({ initialEntries: [start] });
  const reload = vi.fn<(href: string) => void>();
  const preparePublicPage = vi.fn<(pathname: string, search: string) => void>();
  const deps = {
    containerActive: () => state.container,
    native: () => state.native === true,
    reload,
    preparePublicPage,
  };
  return { history, reload, preparePublicPage, deps };
}

async function go(history: RouterHistory, path: string) {
  history.push(path);
  await flush();
  return history.location.pathname;
}

describe("privacy boundary on the real router history", () => {
  it("proves the history contract: true blocks a navigation, false permits it", async () => {
    const blocking = createMemoryHistory({ initialEntries: ["/"] });
    blocking.block({ blockerFn: () => true, enableBeforeUnload: false });
    expect(await go(blocking, "/about")).toBe("/");

    const permitting = createMemoryHistory({ initialEntries: ["/"] });
    permitting.block({ blockerFn: () => false, enableBeforeUnload: false });
    expect(await go(permitting, "/about")).toBe("/about");
  });

  it("permits public-to-public navigation with an active container", async () => {
    const { history, reload, preparePublicPage, deps } = setup("/", { container: true });
    expect(registerPrivacyBoundary(history, deps)).not.toBeNull();

    expect(await go(history, "/about?utm_source=facebook")).toBe("/about");
    expect(reload).not.toHaveBeenCalled();
    expect(preparePublicPage).toHaveBeenCalledWith("/about", "?utm_source=facebook");
  });

  it("reloads a social landing before a raw identifier can reach GTM history tracking", async () => {
    const { history, reload, deps } = setup("/about", { container: true });
    registerPrivacyBoundary(history, deps);
    expect(await go(history, "/?fbclid=opaque&utm_source=facebook")).toBe("/about");
    expect(reload).toHaveBeenCalledWith("/?fbclid=opaque&utm_source=facebook");
  });

  it("replaces navigation into a private route with one full-document reload", async () => {
    const { history, reload, deps } = setup("/", { container: true });
    registerPrivacyBoundary(history, deps);

    expect(await go(history, "/auth?mode=signin")).toBe("/");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith("/auth?mode=signin");

    expect(await go(history, "/today")).toBe("/");
    expect(reload).toHaveBeenLastCalledWith("/today");
  });

  it("reloads rather than exposing a public page that carries a credential", async () => {
    const { history, reload, deps } = setup("/about", { container: true });
    registerPrivacyBoundary(history, deps);

    expect(await go(history, "/?code=secret")).toBe("/about");
    expect(reload).toHaveBeenCalledWith("/?code=secret");
  });

  it("returns false for permitted navigation and true only when it reloads", () => {
    const { reload, deps } = setup("/", { container: true });
    const blocker = privacyBoundaryBlocker(deps);
    const to = (pathname: string, search = "", hash = "") =>
      blocker({
        currentLocation: { href: "/", pathname: "/", search: "", hash: "", state: {} as never },
        nextLocation: {
          href: `${pathname}${search}${hash}`,
          pathname,
          search,
          hash,
          state: {} as never,
        },
        action: "PUSH",
      });

    expect(to("/about")).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(to("/today")).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never blocks when the reload itself fails", async () => {
    const { history, deps } = setup("/", { container: true });
    registerPrivacyBoundary(history, {
      ...deps,
      reload: () => {
        throw new Error("navigation refused");
      },
    });
    expect(await go(history, "/auth")).toBe("/auth");
  });

  it("disables the beforeunload prompt on the registered blocker", () => {
    const { history, deps } = setup("/", { container: true });
    registerPrivacyBoundary(history, deps);
    const blockers = history._getBlockers();
    expect(blockers).toHaveLength(1);
    expect(blockers[0]?.enableBeforeUnload).toBe(false);
  });

  it("unregisters cleanly", async () => {
    const { history, deps } = setup("/", { container: true });
    const unregister = registerPrivacyBoundary(history, deps);
    unregister?.();
    expect(history._getBlockers()).toHaveLength(0);
    expect(await go(history, "/today")).toBe("/today");
  });
});

describe("authentication is never touched by analytics", () => {
  it("fresh login: no blocker exists on the sign-in page and the app opens normally", async () => {
    // The sign-in page is not a public analytics page, so no container is ever active there.
    const { history, reload, deps } = setup("/auth", { container: false });
    expect(registerPrivacyBoundary(history, deps)).toBeNull();
    expect(history._getBlockers()).toHaveLength(0);

    expect(await go(history, "/today")).toBe("/today");
    expect(await go(history, "/calendar")).toBe("/calendar");
    expect(reload).not.toHaveBeenCalled();
  });

  it("fresh login from a measured public page reaches sign-in through one clean reload", async () => {
    const { history, reload, deps } = setup("/", { container: true });
    registerPrivacyBoundary(history, deps);
    await go(history, "/auth");
    expect(reload).toHaveBeenCalledWith("/auth");

    // The reloaded document has no container: sign-in then navigates freely.
    const fresh = setup("/auth", { container: false });
    expect(registerPrivacyBoundary(fresh.history, fresh.deps)).toBeNull();
    expect(await go(fresh.history, "/today")).toBe("/today");
    expect(fresh.reload).not.toHaveBeenCalled();
  });

  it("existing-session startup: the redirect from the homepage into the app is not blocked", async () => {
    const { history, reload, deps } = setup("/", { container: false });
    expect(registerPrivacyBoundary(history, deps)).toBeNull();
    history.replace("/today");
    await flush();
    expect(history.location.pathname).toBe("/today");
    expect(reload).not.toHaveBeenCalled();
  });

  it("never registers a blocker in the native iOS shell, even if a container were reported", async () => {
    const { history, reload, deps } = setup("/", { container: true, native: true });
    expect(registerPrivacyBoundary(history, deps)).toBeNull();
    expect(history._getBlockers()).toHaveLength(0);
    expect(await go(history, "/today")).toBe("/today");
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("analytics startup", () => {
  const session = { cached: false };
  const native = { value: false };
  const scripts: { src: string }[] = [];

  beforeEach(() => {
    vi.resetModules();
    session.cached = false;
    native.value = false;
    scripts.length = 0;
    vi.doMock("@/lib/session-hint", () => ({ hasCachedSession: () => session.cached }));
    vi.doMock("@/lib/native-auth", () => ({ isNativeApp: () => native.value }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/session-hint");
    vi.doUnmock("@/lib/native-auth");
  });

  // trace: undefined asks everywhere (legacy harness); a string is the hosting
  // location answer; null is a failed lookup.
  function browser(
    url: string,
    consent: "granted" | "denied" | null,
    gpc = false,
    trace?: string | null,
  ) {
    const parsed = new URL(url);
    const store = new Map<string, string>();
    if (consent) {
      store.set("cookie_consent_analytics", JSON.stringify({ choice: consent, at: Date.now() }));
    }
    const events = new EventTarget();
    const window = {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events),
      consentAskEverywhere: trace === undefined,
      location: {
        hostname: parsed.hostname,
        protocol: parsed.protocol,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
        origin: parsed.origin,
        reload: vi.fn(),
      },
      history: {
        state: { key: "preserve-router-state" },
        replaceState: vi.fn((_state: unknown, _title: string, href: string) => {
          const next = new URL(href, parsed.origin);
          window.location.search = next.search;
        }),
      },
      dataLayer: [] as unknown[],
    };
    vi.stubGlobal("window", window);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    vi.stubGlobal("navigator", { globalPrivacyControl: gpc });
    vi.stubGlobal("location", window.location);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (trace == null) throw new Error("lookup unavailable");
        return { ok: true, text: async () => trace };
      }),
    );
    vi.stubGlobal("document", {
      referrer: "",
      head: { appendChild: (el: { src: string }) => scripts.push(el) },
      querySelector: () => null,
      getElementsByTagName: () => [],
      createElement: () => ({ src: "" }),
    });
    return window;
  }

  const located = (country: string, host = "ourfamilycalendar.com") =>
    `fl=1\nh=${host}\nip=203.0.113.9\nloc=${country}\n`;

  async function start(
    url: string,
    consent: "granted" | "denied" | null,
    gpc = false,
    trace?: string | null,
  ) {
    const window = browser(url, consent, gpc, trace);
    const analytics = await import("../src/lib/analytics");
    const changes = vi.fn();
    analytics.onContainerChange(changes);
    // Synchronous and non-throwing: nothing for sign-in or startup to wait on.
    expect(analytics.initAnalytics()).toBeUndefined();
    await flush();
    return { analytics, window, changes };
  }

  it("loads the container on a consented public production page and keeps safe UTM labels", async () => {
    const { analytics, window, changes } = await start(
      "https://ourfamilycalendar.com/?utm_source=facebook&utm_medium=social",
      "granted",
    );
    expect(analytics.hasGtmContainer()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(scripts.map((script) => script.src)).toEqual([
      "https://www.googletagmanager.com/gtm.js?id=GTM-5M7D69XN",
    ]);
    const set = window.dataLayer.find(
      (entry) => Array.isArray(entry) && entry[0] === "set",
    ) as unknown[];
    expect(set[1]).toMatchObject({
      page_location: "https://ourfamilycalendar.com/?utm_source=facebook&utm_medium=social",
      page_path: "/",
    });
  });

  it("removes social identifiers from the actual address before GTM is inserted", async () => {
    const window = browser(
      "https://ourfamilycalendar.com/about?fbclid=opaque&utm_source=facebook&utm_medium=social#story",
      "granted",
    );
    const append = vi.fn((script: { src: string }) => {
      expect(window.location.search).toBe("?utm_source=facebook&utm_medium=social");
      scripts.push(script);
    });
    vi.stubGlobal("document", {
      referrer: "",
      head: { appendChild: append },
      querySelector: () => null,
      getElementsByTagName: () => [],
      createElement: () => ({ src: "" }),
    });
    const analytics = await import("../src/lib/analytics");
    expect(analytics.initAnalytics()).toBeUndefined();
    await flush();
    expect(analytics.hasGtmContainer()).toBe(true);
    expect(window.history.replaceState).toHaveBeenCalledWith(
      window.history.state,
      "",
      "/about?utm_source=facebook&utm_medium=social#story",
    );
    expect(append).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(window.dataLayer)).not.toContain("opaque");
  });

  it("never rewrites URLs before consent or on excluded landings", async () => {
    for (const [url, consent, gpc] of [
      ["https://ourfamilycalendar.com/?fbclid=a", null, false],
      ["https://ourfamilycalendar.com/?fbclid=a", "denied", false],
      ["https://ourfamilycalendar.com/?fbclid=a", "granted", true],
      ["https://ourfamilycalendar.com/auth?fbclid=a", "granted", false],
      ["https://ourfamilycalendar.com/?fbclid=a&code=secret", "granted", false],
      ["https://ourfamilycalendar.com/?fbclid=a&unknown=value", "granted", false],
      ["https://ourfamilycalendar.com/?fbclid=a#access_token=secret", "granted", false],
      ["https://our-fam-cal.lovable.app/?fbclid=a", "granted", false],
    ] as const) {
      vi.resetModules();
      const result = await start(url, consent, gpc);
      expect(result.window.history.replaceState, url).not.toHaveBeenCalled();
      expect(result.analytics.hasGtmContainer(), url).toBe(false);
    }
    vi.resetModules();
    native.value = true;
    const result = await start("https://ourfamilycalendar.com/?fbclid=a", "granted");
    expect(result.window.history.replaceState).not.toHaveBeenCalled();
    expect(result.analytics.hasGtmContainer()).toBe(false);
  });

  it("sends only the marketing page identifier on a consented App Store click", async () => {
    const { analytics, window } = await start(
      "https://ourfamilycalendar.com/features/family-calendar?utm_source=google",
      "granted",
    );
    const count = window.dataLayer.length;
    analytics.trackAppStoreClick();
    expect(window.dataLayer.slice(count)).toEqual([
      { event: "app_store_click", marketing_page: "features_family-calendar" },
    ]);
    const { saveChoices } = await import("../src/lib/consent");
    saveChoices({ analytics: "denied" });
    const after = window.dataLayer.length;
    analytics.trackAppStoreClick();
    expect(window.dataLayer).toHaveLength(after);
  });

  it("suppresses app clicks outside the consented public marketing boundary", async () => {
    for (const [path, choice] of [
      ["/", null],
      ["/", "denied"],
      ["/privacy", "granted"],
      ["/today", "granted"],
      ["/?code=private", "granted"],
      ["/caregiver/client", "granted"],
    ] as const) {
      vi.resetModules();
      const { analytics, window } = await start("https://ourfamilycalendar.com" + path, choice);
      const count = window.dataLayer.length;
      analytics.trackAppStoreClick();
      expect(window.dataLayer).toHaveLength(count);
    }
  });

  it("persists withdrawal immediately, stops events and reloads an installed container only once", async () => {
    const { analytics, window } = await start("https://ourfamilycalendar.com/", "granted");
    const { saveChoices, readChoice } = await import("../src/lib/consent");
    expect(analytics.hasGtmContainer()).toBe(true);
    analytics.trackEvent("sign_in_click", { location: "header" });
    expect(window.dataLayer).toContainEqual({ event: "sign_in_click", location: "header" });
    window.location.reload.mockImplementation(() => {
      expect(JSON.parse(localStorage.getItem("cookie_consent_analytics") ?? "null").choice).toBe(
        "denied",
      );
    });
    saveChoices({ analytics: "denied" });
    expect(readChoice("analytics")).toBe("denied");
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    const afterWithdrawal = [...window.dataLayer];
    analytics.trackEvent("start_family_calendar_click", { location: "hero" });
    analytics.preparePublicPage("/about");
    analytics.initAnalytics();
    window.dispatchEvent(new Event("consent-change"));
    expect(window.dataLayer).toEqual(afterWithdrawal);
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    // A later acceptance in the dying document cannot restart GTM.
    saveChoices({ analytics: "granted" });
    analytics.initAnalytics();
    analytics.trackEvent("sign_in_click", { location: "header" });
    await flush();
    expect(scripts).toHaveLength(1);
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    // Simulate the clean document with the persisted denial: no GTM, no reload loop.
    vi.resetModules();
    const clean = await start("https://ourfamilycalendar.com/", "denied");
    expect(clean.analytics.hasGtmContainer()).toBe(false);
    expect(clean.window.location.reload).not.toHaveBeenCalled();
  });

  it("invalidates an already pending grant when consent is withdrawn", async () => {
    const window = browser("https://ourfamilycalendar.com/", "granted");
    let grant!: (permitted: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      grant = resolve;
    });
    vi.doMock("@/lib/consent", async (original) => ({
      ...(await original<typeof import("../src/lib/consent")>()),
      canTrack: () => pending,
    }));
    try {
      const analytics = await import("../src/lib/analytics");
      const { saveChoices, onConsentChange } = await import("../src/lib/consent");
      const unsubscribe = onConsentChange(analytics.initAnalytics);
      analytics.initAnalytics();
      saveChoices({ analytics: "denied" });
      grant(true);
      await flush();
      expect(analytics.hasGtmContainer()).toBe(false);
      expect(window.location.reload).not.toHaveBeenCalled();
      expect(scripts).toHaveLength(0);
      expect(window.dataLayer).toEqual([]);
      unsubscribe();
    } finally {
      vi.doUnmock("@/lib/consent");
    }
  });

  it("handles withdrawal from another tab and GPC without reload loops", async () => {
    for (const gpc of [false, true]) {
      vi.resetModules();
      const { analytics, window } = await start("https://ourfamilycalendar.com/", "granted");
      if (gpc) vi.stubGlobal("navigator", { globalPrivacyControl: true });
      else
        localStorage.setItem(
          "cookie_consent_analytics",
          JSON.stringify({ choice: "denied", at: Date.now() }),
        );
      const storage = new Event("storage");
      Object.defineProperty(storage, "key", { value: "cookie_consent_analytics" });
      window.dispatchEvent(storage);
      analytics.initAnalytics();
      expect(window.location.reload).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem("cookie_consent_analytics") ?? "null").choice).toBe(
        "denied",
      );
      const before = [...window.dataLayer];
      analytics.trackEvent("sign_in_click", { location: "header" });
      expect(window.dataLayer).toEqual(before);
    }
  });

  it("does not rewrite or measure uncertain campaign values even with social cleanup", async () => {
    for (const value of [
      "415-555-2671",
      "123456789012345",
      "550e8400-e29b-41d4-a716-446655440000",
      "aB7xK9pQ2rT8",
      "abcdefghijklmnopqrstuvwxyz",
    ]) {
      vi.resetModules();
      const { analytics, window } = await start(
        `https://ourfamilycalendar.com/?fbclid=opaque&utm_campaign=${encodeURIComponent(value)}`,
        "granted",
      );
      expect(analytics.hasGtmContainer(), value).toBe(false);
      expect(window.history.replaceState, value).not.toHaveBeenCalled();
      expect(window.dataLayer).toEqual([]);
    }
  });

  it("requires explicit consent when every visitor is asked", async () => {
    const unanswered = await start("https://ourfamilycalendar.com/", null);
    expect(unanswered.analytics.hasGtmContainer()).toBe(false);
    vi.resetModules();
    const refused = await start("https://ourfamilycalendar.com/", "denied");
    expect(refused.analytics.hasGtmContainer()).toBe(false);
    expect(scripts).toHaveLength(0);
  });

  it("measures US visitors by default without asking, after the location is known", async () => {
    const { analytics, window, changes } = await start(
      "https://ourfamilycalendar.com/?fbclid=opaque&utm_source=facebook",
      null,
      false,
      located("US"),
    );
    const consent = await import("../src/lib/consent");
    expect(await consent.needsAnswer(["analytics"])).toBe(false);
    expect(consent.effectiveChoice("analytics")).toBe("granted");
    expect(analytics.hasGtmContainer()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(scripts[0]?.src).toContain("GTM-5M7D69XN");
    expect(window.location.search).toBe("?utm_source=facebook");
    expect(JSON.stringify(window.dataLayer)).not.toContain("opaque");
    analytics.trackEvent("sign_in_click", { location: "header" });
    expect(window.dataLayer).toContainEqual({ event: "sign_in_click", location: "header" });
  });

  it("keeps a US visitor's earlier refusal and Global Privacy Control", async () => {
    const refused = await start("https://ourfamilycalendar.com/", "denied", false, located("US"));
    expect(refused.analytics.hasGtmContainer()).toBe(false);
    vi.resetModules();
    const gpc = await start("https://ourfamilycalendar.com/", null, true, located("US"));
    expect(gpc.analytics.hasGtmContainer()).toBe(false);
    vi.resetModules();
    const gpcOverGrant = await start(
      "https://ourfamilycalendar.com/",
      "granted",
      true,
      located("US"),
    );
    expect(gpcOverGrant.analytics.hasGtmContainer()).toBe(false);
    expect(scripts).toHaveLength(0);
    const consent = await import("../src/lib/consent");
    expect(await consent.needsAnswer(["analytics"])).toBe(false);
  });

  it("lets a US visitor withdraw the default: denial persists and reloads once", async () => {
    const { analytics, window } = await start(
      "https://ourfamilycalendar.com/",
      null,
      false,
      located("US"),
    );
    expect(analytics.hasGtmContainer()).toBe(true);
    const consent = await import("../src/lib/consent");
    consent.saveChoices({ analytics: "denied" });
    await flush();
    expect(window.location.reload).toHaveBeenCalledTimes(1);
    expect(consent.readChoice("analytics")).toBe("denied");
    const before = window.dataLayer.length;
    analytics.trackEvent("sign_in_click", { location: "header" });
    analytics.initAnalytics();
    await flush();
    expect(window.dataLayer).toHaveLength(before);
    expect(window.location.reload).toHaveBeenCalledTimes(1);

    // The clean document carries the stored refusal: no container, no reload.
    vi.resetModules();
    const clean = await start("https://ourfamilycalendar.com/", "denied", false, located("US"));
    expect(clean.analytics.hasGtmContainer()).toBe(false);
    expect(clean.window.location.reload).not.toHaveBeenCalled();
  });

  it("requires explicit consent outside the US and wherever the location is unknown", async () => {
    const traces: [string, string | null][] = [
      ["GB", located("GB")],
      ["DE", located("DE")],
      ["CA", located("CA")],
      ["BR", located("BR")],
      ["AU", located("AU")],
      ["unknown XX", located("XX")],
      ["Tor T1", located("T1")],
      ["no country", "fl=1\nh=ourfamilycalendar.com\n"],
      ["proxied host", located("US", "proxy.example")],
      ["lookup failure", null],
    ];
    for (const [label, trace] of traces) {
      vi.resetModules();
      const { analytics, window } = await start(
        "https://ourfamilycalendar.com/?fbclid=opaque",
        null,
        false,
        trace,
      );
      const consent = await import("../src/lib/consent");
      expect(await consent.needsAnswer(["analytics"]), label).toBe(true);
      expect(consent.effectiveChoice("analytics"), label).toBeNull();
      expect(analytics.hasGtmContainer(), label).toBe(false);
      expect(window.history.replaceState, label).not.toHaveBeenCalled();
      expect(window.dataLayer, label).toEqual([]);
      expect(window.location.reload, label).not.toHaveBeenCalled();

      // Accepting in the banner starts measurement without a reload.
      consent.saveChoices({ analytics: "granted" });
      analytics.initAnalytics();
      await flush();
      expect(analytics.hasGtmContainer(), label).toBe(true);
      expect(await consent.needsAnswer(["analytics"]), label).toBe(false);
    }
    expect(scripts).toHaveLength(traces.length);
  });

  it("keeps private, sign-in, signed-in and native exclusions for US visitors", async () => {
    for (const url of [
      "https://ourfamilycalendar.com/auth",
      "https://ourfamilycalendar.com/today",
      "https://ourfamilycalendar.com/?code=secret",
      "https://id-preview--x.lovable.app/",
    ]) {
      vi.resetModules();
      const { analytics } = await start(url, null, false, located("US", new URL(url).hostname));
      expect(analytics.hasGtmContainer(), url).toBe(false);
    }
    vi.resetModules();
    session.cached = true;
    const signedIn = await start("https://ourfamilycalendar.com/", null, false, located("US"));
    expect(signedIn.analytics.hasGtmContainer()).toBe(false);
    vi.resetModules();
    session.cached = false;
    native.value = true;
    const app = await start("https://ourfamilycalendar.com/", null, false, located("US"));
    expect(app.analytics.hasGtmContainer()).toBe(false);
    expect(scripts).toHaveLength(0);
  });

  it("respects Global Privacy Control over a stored acceptance", async () => {
    const { analytics } = await start("https://ourfamilycalendar.com/", "granted", true);
    expect(analytics.hasGtmContainer()).toBe(false);
    expect(scripts).toHaveLength(0);
  });

  it("existing-session startup loads nothing, so the app opens without a boundary reload", async () => {
    session.cached = true;
    const { analytics, changes } = await start("https://ourfamilycalendar.com/", "granted");
    expect(analytics.hasGtmContainer()).toBe(false);
    expect(changes).not.toHaveBeenCalled();
    expect(scripts).toHaveLength(0);
  });

  it("stays off on sign-in, private, credential-bearing, preview and native pages", async () => {
    for (const url of [
      "https://ourfamilycalendar.com/auth",
      "https://ourfamilycalendar.com/today",
      "https://ourfamilycalendar.com/?code=secret",
      "https://ourfamilycalendar.com/#access_token=secret",
      "https://our-fam-cal.lovable.app/",
    ]) {
      vi.resetModules();
      const { analytics } = await start(url, "granted");
      expect(analytics.hasGtmContainer(), url).toBe(false);
    }
    vi.resetModules();
    native.value = true;
    const { analytics } = await start("https://ourfamilycalendar.com/", "granted");
    expect(analytics.hasGtmContainer()).toBe(false);
    expect(scripts).toHaveLength(0);
  });

  it("never throws into startup when browser storage is unavailable", async () => {
    browser("https://ourfamilycalendar.com/", "granted");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    const analytics = await import("../src/lib/analytics");
    expect(() => analytics.initAnalytics()).not.toThrow();
    await flush();
    expect(analytics.hasGtmContainer()).toBe(false);
  });
});

describe("nonblocking consent panel", () => {
  it("reserves bottom space without trapping focus, locking scroll or blocking sign-in", async () => {
    vi.resetModules();
    const effects: (() => void | (() => void))[] = [];
    const panel = { getBoundingClientRect: () => ({ height: 180 }) };
    const states = [true, true, false, false];
    let index = 0;
    vi.doMock("react", async (original) => ({
      ...(await original<typeof import("react")>()),
      useState: () => [states[index++], vi.fn()],
      useRef: () => ({ current: panel }),
      useEffect: (effect: () => void | (() => void)) => effects.push(effect),
    }));
    vi.doMock("@tanstack/react-router", () => ({ useLocation: () => "/", Link: () => null }));
    vi.doMock("@/components/ui/button", () => ({ Button: () => null }));
    vi.doMock("@/components/ui/switch", () => ({ Switch: () => null }));
    vi.doMock("@/lib/native-auth", () => ({ isNativeApp: () => false }));
    vi.doMock("@/lib/session-hint", () => ({
      hasCachedSession: () => false,
      isAuthReturn: () => false,
    }));
    vi.stubGlobal("window", {
      location: { hostname: "ourfamilycalendar.com", protocol: "https:" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      consentAskEverywhere: true,
    });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("localStorage", { getItem: () => null });
    const document = {
      body: { style: { paddingBottom: "7px", overflow: "auto" } },
      getElementById: vi.fn(),
      addEventListener: vi.fn(),
    };
    vi.stubGlobal("document", document);
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect = disconnect;
      },
    );
    try {
      const { CookieConsent } = await import("../src/components/CookieConsent");
      CookieConsent();
      const cleanups = effects.map((effect) => effect());
      expect(document.body.style).toEqual({ paddingBottom: "180px", overflow: "auto" });
      expect(document.getElementById).not.toHaveBeenCalled();
      expect(document.addEventListener).not.toHaveBeenCalled();
      const { history, reload, deps } = setup("/", { container: false });
      expect(registerPrivacyBoundary(history, deps)).toBeNull();
      expect(await go(history, "/auth?mode=signup")).toBe("/auth");
      expect(await go(history, "/auth?mode=signin")).toBe("/auth");
      expect(reload).not.toHaveBeenCalled();
      for (const cleanup of cleanups) if (cleanup) cleanup();
      expect(document.body.style.paddingBottom).toBe("7px");
      expect(disconnect).toHaveBeenCalled();
    } finally {
      for (const name of [
        "react",
        "@tanstack/react-router",
        "@/components/ui/button",
        "@/components/ui/switch",
        "@/lib/native-auth",
        "@/lib/session-hint",
      ])
        vi.doUnmock(name);
    }
  });
});
