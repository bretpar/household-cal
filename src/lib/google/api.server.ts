/**
 * Thin Google Calendar API client that routes every call through the Lovable
 * connector gateway on behalf of the household's connected Google account.
 *
 * Server-only. The connection key and the workspace token never reach the
 * browser; callers get plain data back.
 */
import { assertGoogleSyncRunner } from "@/lib/google/runner.server";
import { callAsAppUser } from "@/integrations/lovable/appUserConnector";
import {
  classifyGoogleFailure,
  originalStartKey,
  sameOriginalStart,
  type GoogleEvent,
} from "@/lib/google/mapping";

export const GATEWAY_BASE_URL = "https://connector-gateway.lovable.dev";
export const CONNECTOR_ID = "google_calendar";
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.calendars",
];

/** Raised when Google/the gateway says the connection is no longer usable. */
export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

/**
 * Raised when the configured calendar itself can no longer be reached (deleted,
 * unshared, or access downgraded). Callers pause that calendar's sync; local
 * events and their Google linkage are always left alone.
 */
export class GoogleCalendarUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleCalendarUnavailableError";
  }
}

/** Turns a failed Google response into the right typed error. */
export class GoogleRetryableError extends Error {
  constructor(message: string) { super(message); this.name = "GoogleRetryableError"; }
}

export function googleFailure(status: number, body: string, context: string): Error {
  const kind = classifyGoogleFailure(status, body);
  const message = `${context} [${status}]: ${body}`;
  if (kind === "auth") return new GoogleAuthError(message);
  if (kind === "calendar_unavailable") return new GoogleCalendarUnavailableError(message);
  return new GoogleRetryableError(message);
}

export async function requestGoogle(input: Parameters<typeof callAsAppUser>[0]): Promise<Response> {
  const read = !input.init?.method || input.init.method === "GET";
  for (let retry = 0; ; retry++) {
    await assertGoogleSyncRunner();
    const response = await callAsAppUser({ ...input, init: { ...input.init, signal: AbortSignal.timeout(30_000) } });
    await assertGoogleSyncRunner();
    if (response.ok || !read || retry >= 2) return response;
    const body = await response.clone().text();
    if (classifyGoogleFailure(response.status, body) !== "transient" || !(response.status === 403 || response.status === 429 || response.status >= 500)) return response;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** retry));
  }
}

async function call<T>(
  connectionAPIKey: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path,
    init,
  });
  const text = await res.text();
  if (!res.ok) throw googleFailure(res.status, text, `Google Calendar request failed ${path}`);
  return (text ? JSON.parse(text) : {}) as T;
}

function json(body: unknown): RequestInit {
  return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
  /** IANA display timezone Google reports for this calendar. */
  timeZone?: string;
}

export async function getAccountEmail(connectionAPIKey: string): Promise<string | null> {
  const cal = await call<{ id?: string }>(connectionAPIKey, "/calendar/v3/calendars/primary");
  return cal.id ?? null;
}

export async function listCalendars(connectionAPIKey: string): Promise<GoogleCalendarSummary[]> {
  const res = await call<{ items?: GoogleCalendarSummary[] }>(
    connectionAPIKey,
    "/calendar/v3/users/me/calendarList?minAccessRole=writer&maxResults=250",
  );
  return res.items ?? [];
}

/** Reads one calendar's current metadata; the stable id is the identity. */
export async function getCalendar(
  connectionAPIKey: string,
  calendarId: string,
): Promise<GoogleCalendarSummary> {
  return call<GoogleCalendarSummary>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`,
  );
}

export async function createCalendar(
  connectionAPIKey: string,
  summary: string,
  timeZone?: string,
): Promise<GoogleCalendarSummary> {
  return call<GoogleCalendarSummary>(connectionAPIKey, "/calendar/v3/calendars", {
    method: "POST",
    ...json(timeZone ? { summary, timeZone } : { summary }),
  });
}

/**
 * Aligns a calendar we own with the household IANA timezone. Callers must only
 * use this for app-created/managed calendars.
 */
export async function setCalendarTimeZone(
  connectionAPIKey: string,
  calendarId: string,
  timeZone: string,
): Promise<void> {
  await call(connectionAPIKey, `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, {
    method: "PATCH",
    ...json({ timeZone }),
  });
}

export async function renameCalendar(
  connectionAPIKey: string,
  calendarId: string,
  summary: string,
): Promise<void> {
  await call(connectionAPIKey, `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, {
    method: "PATCH",
    ...json({ summary }),
  });
}

export async function insertEvent(
  connectionAPIKey: string,
  calendarId: string,
  body: Record<string, unknown>,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", ...json(body) },
  );
}

export async function patchEvent(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
  body: Record<string, unknown>,
  etag?: string,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "PATCH", ...json(body), headers: { "Content-Type": "application/json", ...(etag ? { "If-Match": etag } : {}) } },
  );
}

/**
 * Full replace of one Google event (PUT). Used only by the DST repair path:
 * a PATCH of an equivalent first instant can be treated as a no-op by Google,
 * leaving the stale fixed-offset recurrence in place.
 */
export async function updateEvent(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
  body: Record<string, unknown>,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "PUT", ...json(body) },
  );
}

/** Raw writable representation of one event, for full-update merges. */
export async function getEventRaw(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
): Promise<Record<string, unknown>> {
  return call<Record<string, unknown>>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
  );
}

export async function getEvent(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
  );
}

/**
 * Current state of one Google event, used before acting on a cancellation.
 *
 * A tombstone in an incremental feed can be stale or belong to a copy that was
 * moved away, so deletions are only mirrored once Google confirms the event we
 * are linked to is really gone.
 */
export async function getEventState(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
): Promise<"live" | "cancelled" | "missing"> {
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
  });
  const text = await res.text();
  if (res.status === 404 || res.status === 410) return "missing";
  if (!res.ok) throw googleFailure(res.status, text, "Google Calendar request failed");
  const parsed = (text ? JSON.parse(text) : {}) as { status?: string };
  return parsed.status === "cancelled" ? "cancelled" : "live";
}

/**
 * Finds live Google events carrying the given private extended properties
 * (ANDed), used to adopt an event a previous uncertain insert already created
 * instead of inserting a duplicate.
 */
export async function findEventsByPrivateProperties(
  connectionAPIKey: string,
  calendarId: string,
  props: Record<string, string>,
): Promise<GoogleEvent[]> {
  const params = new URLSearchParams({ showDeleted: "false", singleEvents: "false", maxResults: "10" });
  for (const [key, value] of Object.entries(props)) {
    params.append("privateExtendedProperty", `${key}=${value}`);
  }
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
  });
  const text = await res.text();
  if (!res.ok) throw googleFailure(res.status, text, "Google event search failed");
  const body = JSON.parse(text || "{}") as { items?: GoogleEvent[]; nextPageToken?: string; kind?: string };
  // An incomplete search cannot prove uniqueness or absence.
  if (body.nextPageToken) throw new Error("Google identity search is incomplete; creation withheld");
  if (body.kind !== "calendar#events" || (body.items !== undefined && !Array.isArray(body.items))) throw new Error("Google identity search response is ambiguous; creation withheld");
  if ((body.items ?? []).some((item) => !item.id || Object.entries(props).some(([key, value]) => item.extendedProperties?.private?.[key] !== value))) throw new Error("Google identity search returned an unverifiable match; creation withheld");
  return (body.items ?? []).filter((item) => item.status !== "cancelled");
}

/** Upper bound on listing pages (250 events each) read to prove a deletion. */
const DELETE_VERIFY_MAX_PAGES = 40;

export async function deleteEvent(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
): Promise<void> {
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    init: { method: "DELETE" },
  });
  // Event-level 404/410 can also mask a calendar we can no longer access.
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw googleFailure(res.status, await res.text(), "Google event delete failed");
  }
  const state = await getEventState(connectionAPIKey, calendarId, eventId);
  if (state === "live") throw new GoogleRetryableError("Google deletion was not verified");
  if (state === "missing") {
    // A successful event-list read, not a second event 404, proves access to
    // this exact destination. Never change its mapping to make deletion pass.
    // Follow every page (bounded) so a live target on a later page is never missed.
    const seenTokens = new Set<string>();
    let pageToken: string | undefined;
    for (let page = 0; ; page++) {
      if (page >= DELETE_VERIFY_MAX_PAGES) {
        throw new GoogleRetryableError("Google calendar listing too large to verify; deletion remains unresolved");
      }
      const params = new URLSearchParams({ maxResults: "250", showDeleted: "false" });
      if (pageToken) params.set("pageToken", pageToken);
      const calendar = await call<{ kind?: string; items?: Array<{ id?: unknown; status?: unknown }>; nextPageToken?: unknown }>(
        connectionAPIKey,
        `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
      );
      if (
        !calendar || calendar.kind !== "calendar#events" ||
        (calendar.items !== undefined && !Array.isArray(calendar.items)) ||
        (calendar.nextPageToken !== undefined && (typeof calendar.nextPageToken !== "string" || calendar.nextPageToken === ""))
      ) {
        throw new GoogleRetryableError("Google calendar access was not verified; deletion remains unresolved");
      }
      // The listing must not contradict the 404s: an exact-ID live match keeps the intent pending.
      if ((calendar.items ?? []).some((item) => !item || typeof item.id !== "string" || (item.id === eventId && item.status !== "cancelled"))) {
        throw new GoogleRetryableError("Google still lists the target event; deletion remains unresolved");
      }
      const next = calendar.nextPageToken as string | undefined;
      if (!next) break;
      if (seenTokens.has(next)) throw new GoogleRetryableError("Google calendar listing did not advance; deletion remains unresolved");
      seenTokens.add(next);
      pageToken = next;
    }
  }
}

export async function moveEvent(
  connectionAPIKey: string,
  fromCalendarId: string,
  eventId: string,
  toCalendarId: string,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(fromCalendarId)}/events/${encodeURIComponent(eventId)}/move?destination=${encodeURIComponent(toCalendarId)}`,
    { method: "POST" },
  );
}

export interface ListEventsResult {
  items: GoogleEvent[];
  nextSyncToken?: string;
  invalidSyncToken?: boolean;
}

/**
 * Incremental list when a sync token exists, otherwise a windowed full list.
 * An expired token is reported back so the caller can fall back to a full pass.
 */
export async function listEvents(
  connectionAPIKey: string,
  calendarId: string,
  opts: { syncToken?: string | null; timeMin?: string; timeMax?: string },
): Promise<ListEventsResult> {
  const base = `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  const items: GoogleEvent[] = [];
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;

  do {
    const params = new URLSearchParams({ maxResults: "250", showDeleted: "true" });
    if (opts.syncToken) params.set("syncToken", opts.syncToken);
    else {
      params.set("singleEvents", "false");
      if (opts.timeMin) params.set("timeMin", opts.timeMin);
      if (opts.timeMax) params.set("timeMax", opts.timeMax);
    }
    if (pageToken) params.set("pageToken", pageToken);

    const res = await requestGoogle({
      gatewayBaseUrl: GATEWAY_BASE_URL,
      connectionAPIKey,
      connectorId: CONNECTOR_ID,
      path: `${base}?${params.toString()}`,
    });
    const text = await res.text();
    if (res.status === 410) return { items: [], invalidSyncToken: true };
    if (!res.ok) throw googleFailure(res.status, text, "Google event list failed");
    const body = JSON.parse(text || "{}") as {
      items?: GoogleEvent[];
      nextPageToken?: string;
      nextSyncToken?: string;
    };
    items.push(...(body.items ?? []));
    pageToken = body.nextPageToken;
    nextSyncToken = body.nextSyncToken ?? nextSyncToken;
  } while (pageToken);

  return nextSyncToken ? { items, nextSyncToken } : { items };
}

/**
 * True when the Google calendar holds at least one live (non-cancelled) event.
 * Reads a single page and never touches sync tokens.
 */
export async function calendarHasEvents(
  connectionAPIKey: string,
  calendarId: string,
): Promise<boolean> {
  const params = new URLSearchParams({ maxResults: "1", showDeleted: "false" });
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
  });
  const text = await res.text();
  if (!res.ok) throw googleFailure(res.status, text, "Google event list failed");
  const body = JSON.parse(text || "{}") as { items?: GoogleEvent[] };
  return (body.items ?? []).some((item) => item.status !== "cancelled");
}

/**
 * Read-only listing of everything Google has in one explicit time range,
 * expanded to individual instances. Used by the developer inbound-sync
 * diagnostic; it never touches sync tokens so it cannot disturb live sync.
 */
export async function listEventsInRange(
  connectionAPIKey: string,
  calendarId: string,
  timeMin: string,
  timeMax: string,
): Promise<GoogleEvent[]> {
  const items: GoogleEvent[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      maxResults: "250",
      showDeleted: "true",
      singleEvents: "true",
      timeMin,
      timeMax,
      orderBy: "startTime",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const body = await call<{ items?: GoogleEvent[]; nextPageToken?: string }>(
      connectionAPIKey,
      `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    );
    items.push(...(body.items ?? []));
    pageToken = body.nextPageToken;
  } while (pageToken);
  return items;
}

export interface WatchResult {
  id: string;
  resourceId: string;
  expiration?: string;
}

/** Registers a Google push channel so external edits arrive almost instantly. */
export async function watchCalendar(
  connectionAPIKey: string,
  calendarId: string,
  channelId: string,
  address: string,
  token: string,
): Promise<WatchResult> {
  return call<WatchResult>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/watch`,
    { method: "POST", ...json({ id: channelId, type: "web_hook", address, token }) },
  );
}

export async function stopChannel(
  connectionAPIKey: string,
  channelId: string,
  resourceId: string,
): Promise<void> {
  const res = await requestGoogle({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: CONNECTOR_ID,
    path: "/calendar/v3/channels/stop",
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: channelId, resourceId }),
    },
  });
  if (!res.ok && res.status !== 404) {
    console.error(`Google channel stop failed [${res.status}]: ${await res.text()}`);
  }
}

/**
 * Finds the live Google instance of one occurrence of a recurring series,
 * identified by its original start rather than by a (possibly re-keyed)
 * instance id. Returns null only when Google says that occurrence is really
 * cancelled or absent; a missing series answers null as well.
 */
export async function findLiveOccurrence(
  connectionAPIKey: string,
  calendarId: string,
  recurringEventId: string,
  originalStart: string,
): Promise<GoogleEvent | null> {
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ maxResults: "250", showDeleted: "true" });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await requestGoogle({
      gatewayBaseUrl: GATEWAY_BASE_URL,
      connectionAPIKey,
      connectorId: CONNECTOR_ID,
      path: `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(recurringEventId)}/instances?${params.toString()}`,
    });
    const text = await res.text();
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw googleFailure(res.status, text, "Google occurrence lookup failed");
    const body = (text ? JSON.parse(text) : {}) as {
      items?: GoogleEvent[];
      nextPageToken?: string;
    };
    for (const item of body.items ?? []) {
      if (item.status === "cancelled") continue;
      if (sameOriginalStart(originalStartKey(item.originalStartTime), originalStart)) return item;
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return null;
}

/**
 * Read-only expansion of one recurring master into instances inside a window.
 * Used purely as a DST health probe: it never touches sync tokens.
 */
export async function listInstances(
  connectionAPIKey: string,
  calendarId: string,
  eventId: string,
  timeMin: string,
  timeMax: string,
): Promise<GoogleEvent[]> {
  const params = new URLSearchParams({ maxResults: "50", timeMin, timeMax });
  const body = await call<{ items?: GoogleEvent[] }>(
    connectionAPIKey,
    `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/instances?${params.toString()}`,
  );
  return body.items ?? [];
}
