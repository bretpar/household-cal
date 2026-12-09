import type { HelpGuideId, HelpGuideOptions, TutorialAudience, TutorialDevice } from "@/lib/help-guides";
import { helpScreenshotAssets } from "./help-screenshot-assets";
import suppliedMapping from "./help-screenshot-mapping.json";

export type HelpScreenshot = { src: string; alt: string; width: number; height: number; crop?: string };
type ScreenshotSlot = {
  variants: { when: string; file: string; alt: string }[];
  supplementals?: string[];
};
const mapping: Record<string, ScreenshotSlot> = suppliedMapping;

function matches(condition: string, options: HelpGuideOptions): boolean {
  switch (condition) {
    case "always": return true;
    case "options.timesheets === true": return options.timesheets === true;
    case "options.timesheets !== false": return options.timesheets !== false;
    case "options.timesheets === false": return options.timesheets === false;
    case "options.calendarEditable !== true": return options.calendarEditable !== true;
    default: return false;
  }
}
function resolveSlot(key: string, options: HelpGuideOptions): HelpScreenshot | undefined {
  const variant = mapping[key]?.variants.find(item => matches(item.when, options));
  const asset = variant && helpScreenshotAssets[variant.file];
  return asset && variant ? { ...asset, alt: variant.alt } : undefined;
}

/** Static, exact-role assignments only; conditional slots never enter this registry. */
export const helpScreenshots: Record<string, HelpScreenshot> = {};
for (const [key, slot] of Object.entries(mapping)) {
  if (slot.variants[0]?.when !== "always") continue;
  const shot = resolveSlot(key, {});
  if (shot) helpScreenshots[key] = shot;
}

export function resolveHelpScreenshot(guide: HelpGuideId, slide: number, device: TutorialDevice, audience: TutorialAudience, options: HelpGuideOptions = {}): HelpScreenshot | undefined {
  // Never substitute a different role or device for an intentionally missing slot.
  return resolveSlot(`${guide}.${slide}.${device}.${audience}`, options);
}

export function resolveHelpSupplementals(guide: HelpGuideId, slide: number, device: TutorialDevice, audience: TutorialAudience, options: HelpGuideOptions = {}): HelpScreenshot[] {
  const key = `${guide}.${slide}.${device}.${audience}`;
  if (!resolveSlot(key, options)) return [];
  return (mapping[key]?.supplementals ?? []).flatMap(file => {
    const asset = helpScreenshotAssets[file];
    return asset ? [asset] : [];
  });
}
