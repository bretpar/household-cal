import { MEMBER_COLORS, type MemberColor } from "./family-data";
import { defaultCalendarColor } from "./calendar-appearance";

/** Presentation-only device preferences, isolated by verified account and household. */
export function connectedFamilyColor(userId: string, familyId: string, index: number): MemberColor {
  try {
    const color = window.localStorage.getItem(`ofc-caregiver-family-color:${userId}:${familyId}`);
    if (MEMBER_COLORS.some(c => c === color)) return color as MemberColor;
  } catch { /* SSR or unavailable device storage: use the palette default. */ }
  return defaultCalendarColor(index);
}
export function saveConnectedFamilyColor(userId: string, familyId: string, color: MemberColor) {
  window.localStorage.setItem(`ofc-caregiver-family-color:${userId}:${familyId}`, color);
}