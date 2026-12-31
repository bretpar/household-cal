import { addDays, differenceInCalendarDays, format, startOfDay } from "date-fns";
import { expandOccurrences, formatTimeRange, occurrenceOccursOnDay, type CalendarEvent } from "./family-data";
import { workEvents, type CaregiverClient, type WorkShift } from "./independent-caregiver";
import { offlineCalendarBridge } from "./native-calendar-cache";

type Membership = { userId: string; family_id: string; role: string | null };
type Stream = "household" | "connected" | "private";
type Source = { events: CalendarEvent[]; name: string };
type Row = { title: string; source: string; time: string; start: number; shift: boolean };

// Expand with the same exceptions, all-day and overnight semantics as the online
// calendar. Empty days indicate coverage. Missing days are never inferred empty.
export function offlineDays(sources: Source[], from: Date, until: Date, shiftsOnly: boolean) {
  const length = differenceInCalendarDays(until, from);
  if (!(length > 0 && length <= 125)) throw Error("Invalid offline window");
  const days: Record<string, Row[]> = {};
  const occurrences = sources.flatMap(({ events, name }) =>
    expandOccurrences(shiftsOnly ? events.filter(e => e.is_my_shift === true) : events,
      from, addDays(from, length - 1)).map(item => ({ item, name })));
  for (let i = 0; i < length; ++i) {
    const date = addDays(startOfDay(from), i);
    days[format(date, "yyyy-MM-dd")] = occurrences.flatMap(({ item, name }) => {
      if (!occurrenceOccursOnDay(item, date)) return [];
      const e = item.event;
      return [{
        title: shiftsOnly ? "Caregiver shift" : e.title.slice(0, 200),
        source: (shiftsOnly ? name : e.source_name || name).slice(0, 100),
        time: formatTimeRange(item.start, item.end, e.all_day),
        start: item.start.getTime(), shift: shiftsOnly || !!e.is_my_shift,
      }];
    });
  }
  return days;
}

let current: { member: Membership; grant: string; access: string } | undefined;

// Only a committed guard result may start an offline generation. No restored
// window or query-cache hit can extend a lease or select the active account.
export function offlineMembership(member: Membership | null, access: string | null) {
  const bridge = offlineCalendarBridge();
  if (!bridge) return;
  if (!member || !access || (access === "household" && !["owner", "editor"].includes(member.role ?? ""))) {
    current = undefined;
    void bridge.offlineSession({}).catch(() => {});
    return;
  }
  if (current?.member === member && current.access === access) return;
  // Older installed WebKit/CalendarCache versions remain online-only.
  if (typeof globalThis.crypto?.randomUUID !== "function") return;
  const grant = crypto.randomUUID();
  current = { member, grant, access };
  void bridge.offlineSession({ grant, userId: member.userId, familyId: member.family_id,
    role: member.role ?? "", accessScope: access }).catch(() => {
      if (current?.grant === grant) current = undefined;
    });
}

const generations = { household: 0, private: 0, connected: 0 };
export function dropOfflineStream(stream: Stream) {
  generations[stream]++;
  if (current) void offlineCalendarBridge()?.offlineDrop({ grant: current.grant, stream }).catch(() => {});
}

// Capture before the request, never after it. A newer request wins on each
// overlapping day, even when WebKit completes requests in reverse order.
let sequence = 0;
export function offlineRequest(member: Membership | null, stream: Stream) {
  const active = current;
  if (!member || !active || active.member !== member || (active.access === "household") !== (stream === "household")) return;
  const request = ++sequence;
  const generation = generations[stream];
  return (from: Date, until: Date, zone: string, signature: string, sources: () => Source[]) => {
    if (current !== active || generation !== generations[stream] || !signature || !zone) return;
    try {
      const days = offlineDays(sources(), from, until, stream === "connected");
      void offlineCalendarBridge()?.offlineSave({ grant: active.grant, stream, request, zone,
        signature, days: JSON.stringify(days) }).catch(() => {});
    } catch { /* A malformed or oversized window cannot break the live calendar. */ }
  };
}

export function connectedShifts(households: { family_id: string; name: string; events: CalendarEvent[] }[]) {
  return households.map(h => ({ name: h.name,
    events: h.events.filter(e => e.family_id === h.family_id && e.is_my_shift === true) }));
}

export function privateShifts(userId: string, shifts: WorkShift[], clients: CaregiverClient[], zone: string) {
  return [{ name: "My shifts", events: workEvents(shifts.filter(s => s.user_id === userId), clients, zone)
    .map(e => ({ ...e, is_my_shift: true })) }];
}
