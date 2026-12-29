import { it, expect, vi } from "vitest";
import { deliverClaims } from "@/lib/schedule-notices.server";
import { noticePath, actionCount, inboxInput, preferenceInput } from "@/lib/schedule-notices";
import {
  caregiverGuardRedirectSearch,
  caregiverTimesheetSearch,
} from "@/lib/caregiver-timesheet-links";
vi.mock("@/lib/schedule-agreement-gate", () => ({ scheduleAgreementsEnabled: true }));

const id = crypto.randomUUID(),
  recipient = crypto.randomUUID(),
  lease = crypto.randomUUID();
const row = { id, recipient, lease, kind: "review", role: "owner" };
function service(live = true, claim = row) {
  return vi.fn(async (name: string, _args: Record<string, unknown>) => ({
    error: null,
    data: name === "claim_schedule_emails" ? [claim] : name === "schedule_email_live" ? live : null,
  }));
}
const address = async (user: string) => (user === recipient ? "person@example.invalid" : null);
it("preserves only the opaque review destination through sign-in for each role", () => {
  for (const role of ["owner", "caregiver"] as const) {
    const href = noticePath(role, id);
    const url = new URL(href, "https://example.invalid");
    const search = Object.fromEntries(url.searchParams);
    expect(caregiverGuardRedirectSearch("/auth", { pathname: url.pathname, href, search })).toEqual(
      { redirect: href },
    );
    if (role === "caregiver")
      expect(caregiverTimesheetSearch({ ...search, family_id: "other", period: "other" })).toEqual({
        notice: id,
      });
  }
  expect(() => noticePath("owner", id + "&tab=timesheets")).toThrow();
  const scope = {
    familyId: crypto.randomUUID(),
    agreementId: crypto.randomUUID(),
    month: "2030-02",
    version: 2,
    id,
  };
  expect(
    actionCount([
      { ...scope, kind: "published" },
      { ...scope, kind: "review" },
    ]),
  ).toBe(1);
  expect(
    inboxInput.safeParse({ role: "owner", families: [scope.familyId], recipient }).success,
  ).toBe(false);
  expect(preferenceInput.safeParse({ familyId: scope.familyId, recipient }).success).toBe(false);
});
it("rechecks leases before sending and keeps one provider key after an ambiguous failure", async () => {
  const send = vi.fn(async () => true);
  await deliverClaims(service(false), address, send);
  expect(send).not.toHaveBeenCalled();
  const rpc = service();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    send.mockRejectedValueOnce(Error("timeout"));
    await deliverClaims(rpc, address, send);
    expect(rpc).not.toHaveBeenCalledWith("finish_schedule_email", expect.anything());
    await deliverClaims(service(true, { ...row, lease: crypto.randomUUID() }), address, send);
    expect(send.mock.calls).toEqual(
      Array(2).fill([
        "person@example.invalid",
        "https://ourfamilycalendar.com/activities?tab=reviews&notice=" + id,
        false,
        "schedule-" + id,
      ]),
    );
  } finally {
    log.mockRestore();
  }
});
it("records suppression and missing addresses without retrying them", async () => {
  const rpc = service(true, { ...row, kind: "published", role: "caregiver" });
  const send = vi.fn(async () => false);
  await deliverClaims(rpc, address, send);
  expect(send).toHaveBeenCalledWith(
    "person@example.invalid",
    "https://ourfamilycalendar.com/caregiver/timesheets?notice=" + id,
    true,
    "schedule-" + id,
  );
  expect(rpc).toHaveBeenCalledWith("finish_schedule_email", {
    _id: id,
    _lease: lease,
    _result: "suppressed",
  });
  await deliverClaims(rpc, async () => null, send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("finish_schedule_email", {
    _id: id,
    _lease: lease,
    _result: "unavailable",
  });
});

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ScheduleCards } from "@/components/ScheduleNotices";
vi.mock("@/lib/auth-guard", () => ({}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("@/lib/schedule-agreement.functions", () => ({ getReviewHouseholds: vi.fn() }));
vi.mock("@/lib/schedule-notices.functions", () => ({ dismissPublication: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search: Record<string, string>;
    children: ReactNode;
  }) => createElement("a", { href: to + "?" + new URLSearchParams(search) }, children),
}));
it("renders matching Today and email destinations and omits other households", () => {
  const review = {
    id,
    kind: "review" as const,
    month: "2030-02",
    agreementId: crypto.randomUUID(),
    familyId: crypto.randomUUID(),
    version: 2,
  };
  const unrelated = { ...review, id: crypto.randomUUID(), familyId: crypto.randomUUID() };
  for (const role of ["owner", "caregiver"] as const) {
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ScheduleCards, {
          role,
          rows: [review, unrelated],
          families: [{ family_id: review.familyId, name: "Example" }],
        }),
      ),
    );
    expect(html).toContain(noticePath(role, id).replace("&", "&amp;"));
    expect(html).toContain(role === "owner" ? "Review caregiver changes" : "Review your schedule");
    expect(html).not.toContain(unrelated.id);
    expect(html).not.toContain("Dismiss");
  }
});
