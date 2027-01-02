import { expect, it } from "vitest";
import { appStoreHref } from "../src/lib/app-store";

it("keeps a direct listing unless a campaign link for this app is configured", () => {
  const listing = "https://apps.apple.com/app/id6828203595";
  expect(appStoreHref()).toBe(listing);
  for (const value of ["invalid", listing + "?ct=", "https://example.com/app/id6828203595"]) {
    expect(appStoreHref(value)).toBe(listing);
  }
  // Inert placeholders exercise validation only. No campaign is configured or contacted.
  const template = listing + "?pt={provider}&ct={campaign}&mt=8";
  expect(appStoreHref(template)).toBe(template);
  expect(appStoreHref(template.replace("6828203595", "0"))).toBe(listing);
  expect(appStoreHref(template.replace("apps.apple.com", "example.org"))).toBe(listing);
});
