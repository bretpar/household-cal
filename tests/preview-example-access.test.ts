import { describe, expect, it } from "vitest";
import { canSwitchPreviewExamples } from "../src/lib/preview-example-access";

describe("isolated draft example switching", () => {
  const preview = "https://id-preview-2--59a26a17-1a46-4d37-bcef-754fd9db6154.lovable.app/";
  it("allows the isolated local draft only", () => {
    expect(canSwitchPreviewExamples(preview, "http://127.0.0.1:8001")).toBe(true);
  });
  it("rejects live backends even on preview hosts", () => {
    expect(canSwitchPreviewExamples(preview, "https://example.supabase.co")).toBe(false);
    expect(canSwitchPreviewExamples(preview, undefined)).toBe(false);
  });
  it("rejects every published host even with a local backend", () => {
    for (const host of ["ourfamilycalendar.com", "www.ourfamilycalendar.com", "our-fam-cal.lovable.app"])
      expect(canSwitchPreviewExamples(`https://${host}/`, "http://127.0.0.1:8001")).toBe(false);
  });
});