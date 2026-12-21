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

  function browser(url: string, consent: "granted" | "denied" | null, gpc = false) {
    const parsed = new URL(url);
    const store = new Map<string, string>();
    if (consent) {
      store.set("cookie_consent_analytics", JSON.stringify({ choice: consent, at: Date.now() }));
    }
    const window = {
      consentAskEverywhere: true,
      location: {
        hostname: parsed.hostname,
        protocol: parsed.protocol,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
        origin: parsed.origin,
      },
      dataLayer: [] as unknown[],
    };
    vi.stubGlobal("window", window);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    vi.stubGlobal("navigator", { globalPrivacyControl: gpc });
    vi.stubGlobal("document", {
      referrer: "",
      head: { appendChild: (el: { src: string }) => scripts.push(el) },
      querySelector: () => null,
      getElementsByTagName: () => [],
      createElement: () => ({ src: "" }),
    });
    return window;
  }

  async function start(url: string, consent: "granted" | "denied" | null, gpc = false) {
    const window = browser(url, consent, gpc);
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

  it("requires explicit consent from every visitor", async () => {
    const unanswered = await start("https://ourfamilycalendar.com/", null);
    expect(unanswered.analytics.hasGtmContainer()).toBe(false);
    vi.resetModules();
    const refused = await start("https://ourfamilycalendar.com/", "denied");
    expect(refused.analytics.hasGtmContainer()).toBe(false);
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
