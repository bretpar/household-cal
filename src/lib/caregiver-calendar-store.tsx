import { TZDate } from "@date-fns/tz";
import { useState, type ReactNode } from "react";
import { CalendarStoreAdapter, type EventDraft } from "@/lib/calendar-store";
import { styleForColor, FALLBACK_MEMBER_STYLE, type CalendarEvent, type Occurrence, type FamilyMember, type MemberStyle } from "@/lib/family-data";
import type { CategoryRef } from "@/lib/event-categories";
import type { ConnectedHouseholdCalendar } from "@/lib/my-families.functions";
import { connectedFamilyColor } from "./caregiver-family-colors";
import { toast } from "sonner";
import { workEvents, type CaregiverClient, type WorkShift } from "./independent-caregiver";
import { useServerFn } from "@tanstack/react-start";
import { saveCaregiverCalendarEvent } from "./caregiver-events.functions";
import { format } from "date-fns";
import type { RecurrenceScope } from "./calendar-ops";
import { getVerifiedMembership } from "./auth-guard";

export const householdCategoryId = (familyId: string) => `household:${familyId}`;

export function CaregiverCalendarStore({ clients, shifts, timezone, children, openShift, moveShift, connected = [], reviewHouseholds = [], userId, openConnected, refreshConnected, selectedCategory, setSelectedCategory, visibleEvents, loading = false, loadError = false }: {
  reviewHouseholds?: readonly string[];
  visibleEvents: CalendarEvent[];
  loading?: boolean; loadError?: boolean;
  userId: string;
  clients: CaregiverClient[]; shifts: WorkShift[]; timezone: string; children: ReactNode; connected?: ConnectedHouseholdCalendar[];
  openShift: (shift: WorkShift) => void; moveShift: (shift: WorkShift, draft: EventDraft) => Promise<void>;
  openConnected: (occurrence: Occurrence, proposedStart?: Date) => void;
  refreshConnected: () => Promise<unknown>;
  selectedCategory: string | null; setSelectedCategory: (family: string | null) => void;
}) {
  const loadingRange = loading;
  const save = useServerFn(saveCaregiverCalendarEvent);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  // Connected households render as read-only "families" beside private contacts.
  const households = connected.map((h, i) => ({ id: householdCategoryId(h.family_id), name: h.name, color: connectedFamilyColor(userId, h.family_id, i), archived: false }));
  const families = [...clients, ...households];
  const events = [
    ...workEvents(shifts, clients, timezone),
    ...connected.flatMap(h => h.events.map(e => ({ ...e, category_id: householdCategoryId(h.family_id), source_color: null, source_icon: null, source_name: h.name }))),
  ];
  // Only the badge projection the server returned for authorized events; ids are household-unique UUIDs.
  const memberHousehold = new Map<string, string>();
  const memberById: Record<string, FamilyMember | undefined> = {};
  const memberStyles: Record<string, MemberStyle> = {};
  for (const h of connected) for (const m of h.members ?? []) {
    memberHousehold.set(m.id, h.family_id);
    memberById[m.id] = { id: m.id, family_id: h.family_id, name: "", initial: m.initial, color: m.color as FamilyMember["color"], role: "child", access: "view_only", active: true, sort_order: 0 } as unknown as FamilyMember;
    memberStyles[m.id] = styleForColor(m.color);
  }
  const memberTotalFor = (ids: string[]) => {
    const family = memberHousehold.get(ids[0] ?? "");
    return family && ids.every(id => memberHousehold.get(id) === family) ? connected.find(h => h.family_id === family)?.member_count ?? 0 : 0;
  };
  const appearance = (ref: CategoryRef) => {
    const id = typeof ref === "string" ? ref : ref?.category_id;
    const client = families.find(c => c.id === id);
    const style = styleForColor(client?.color);
    return { label: client?.name ?? "Family", swatch: style.dot, soft: style.soft };
  };
  const unsupported = async (): Promise<never> => { throw new Error("Use the work shift editor"); };
  const updateEvent = async (occurrence: Occurrence, draft: EventDraft, scope: RecurrenceScope) => {
    const shift = shifts.find(s => s.id === occurrence.event.id);
    if (!shift) {
      if (getVerifiedMembership()?.userId !== userId || occurrence.event.read_only) throw new Error("This family calendar is Read Only");
      const family = connected.find(h => h.family_id === occurrence.event.family_id && h.calendar_editable);
      const original = family?.events.find(e => e.id === occurrence.event.id);
      if (!family || !original) throw new Error("Reload this family calendar before editing");
      const result = await save({ data: { family_id: family.family_id, event_id: original.caregiver_event_id ?? original.id,
        occurrence_day: original.caregiver_occurrence_day ?? format(new TZDate(occurrence.start.getTime(), family.timezone), "yyyy-MM-dd"), scope: original.caregiver_single_occurrence ? "this" : scope,
        input: { ...draft, category_id: original.category_id }, delete: false } });
      await refreshConnected();
      return result;
    }
    await moveShift(shift, draft);
    return { event_id: shift.id, google_sync: "pending" as const };
  };
  return <CalendarStoreAdapter value={{
    // A selected household shows in its own time zone; private work and "All" use the chosen work zone.
    workTimeZone: connected.find(h => householdCategoryId(h.family_id) === selectedCategory)?.timezone ?? timezone,
    loading: false, loadError, family: null, role: null, canEdit: true, isOwner: false,
    members: [], memberById, memberStyles, memberTotalFor, reviewHouseholds, hiddenBadgeIds:new Set(connected.flatMap(h=>h.ownMemberId?[h.ownMemberId]:[])), styleFor: id => memberStyles[id] ?? FALLBACK_MEMBER_STYLE, sources: [], activities: [],
    events, visibleEvents,
    categories: families.map((c, i) => ({ id: c.id, family_id: "", name: c.name, color: c.color, sort_order: i })),
    categoryAppearanceFor: appearance, resolvedCategoryIdFor: ref => typeof ref === "string" ? ref : ref?.category_id ?? null,
    addEvent: unsupported, updateEvent, deleteEvent: unsupported,
    selectedMembers, toggleMember: id => setSelectedMembers(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]), clearMembers: () => setSelectedMembers([]),
    selectedCategory, setSelectedCategory, copiedEvent: null, copyOccurrence: () => {}, clearCopiedEvent: () => {},
    pasteDate: null, startPaste: () => {}, cancelPaste: () => {}, activeOccurrence: null, proposedStart: null,
    openOccurrence: (o, options) => { const shift = shifts.find(s => s.id === o.event.id); if (shift) openShift(shift); else if (o.event.read_only) toast.info(`${o.event.title} · managed by ${o.event.source_name ?? "the family"}`); else openConnected(o, options?.proposedStart); }, closeOccurrence: () => {},
    setVisibleRange: () => {}, cachedAt: null, refreshing: false, refreshFailed: false, loadingRange,
  }}>{children}</CalendarStoreAdapter>;
}