import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { readInstalledIosVersion, versionInfoText } from "@/lib/version-info";
import { BuildDiagnostics } from "@/components/BuildDiagnostics";

const bridge = vi.hoisted(() => ({ native: false, platform: "web", available: false, getInfo: vi.fn() }));
vi.mock("@capacitor/core", () => ({ Capacitor: {
  isNativePlatform: () => bridge.native, getPlatform: () => bridge.platform, isPluginAvailable: () => bridge.available,
} }));
vi.mock("@capacitor/app", () => ({ App: { getInfo: bridge.getInfo } }));
beforeEach(() => {
  bridge.native = false; bridge.platform = "web"; bridge.available = false; bridge.getInfo.mockReset();
  vi.stubGlobal("__OFC_BUILD_ID__", "2026-01-01T00:00:00.000Z · abc1234");
});
it("uses the loaded bundle stamp, not a runtime latest revision", () => {
  const html = renderToStaticMarkup(createElement(BuildDiagnostics));
  expect(html).toContain("2026-01-01T00:00:00.000Z · abc1234");
  expect(html).toContain("Copy version info");
  expect(html).not.toContain("Installed iPhone app");
});
it("does not mount Maintenance until explicitly requested", () => {
  const html = renderToStaticMarkup(createElement(BuildDiagnostics, { maintenance: createElement("p", null, "Maintenance fixture") }));
  expect(html).toContain("Support tools");
  expect(html).not.toContain("Maintenance fixture");
});
it("never calls the native bridge in a browser", async () => {
  expect(await readInstalledIosVersion()).toBeNull();
  expect(bridge.getInfo).not.toHaveBeenCalled();
});
it("reads installed version/build and excludes all other bridge fields", async () => {
  bridge.native = true; bridge.platform = "ios"; bridge.available = true;
  bridge.getInfo.mockResolvedValue({ version: "3.1", build: "42", id: "private-id", token: "secret-token" });
  const info = await readInstalledIosVersion();
  expect(info).toEqual({ version: "3.1", build: "42" });
  expect(versionInfoText("old-loaded-build", info)).toBe("Our Family Calendar\nWeb build (UTC date · revision): old-loaded-build\nInstalled iPhone app: 3.1 · build 42");
});
it("does not substitute web/package versions when the installed bridge is absent", async () => {
  bridge.native = true; bridge.platform = "ios";
  expect(await readInstalledIosVersion()).toEqual({ version: null, build: null });
  expect(bridge.getInfo).not.toHaveBeenCalled();
});
it("handles older or failing installed bridges without breaking Settings", async () => {
  bridge.native = true; bridge.platform = "ios"; bridge.available = true;
  bridge.getInfo.mockRejectedValue(new Error("not implemented"));
  expect(await readInstalledIosVersion()).toEqual({ version: null, build: null });
});
it("does not include malformed version fields or unrelated sensitive data in copied text", async () => {
  bridge.native = true; bridge.platform = "ios"; bridge.available = true;
  bridge.getInfo.mockResolvedValue({ version: "email@example.com\ntoken", build: "", name: "private-name" });
  const text = versionInfoText("loaded-build", await readInstalledIosVersion());
  expect(text).toContain("unavailable · build unavailable");
  expect(text).not.toMatch(/email|token|private-name/);
});