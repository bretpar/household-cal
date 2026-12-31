import { ScheduleHistory } from "./ScheduleHistory";
import { useScheduleManager, CancelSchedule, ScheduleEntry } from "./ScheduleManagement";
import { scopeOf } from "@/lib/schedule-agreement";
import { useNavigate } from "@tanstack/react-router";
import { NoticeTarget } from "./ScheduleNotices";
import { noticeQueryKey } from "@/lib/schedule-notices";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  listOwnerSchedules,
  getScheduleAgreement,
  respondToSchedule,
  retrySchedulePublication,
  saveScheduleResponseDraft,
} from "@/lib/schedule-agreement.functions";
import { FAMILY_BUNDLE_KEY, invalidateTimesheetQueries } from "@/lib/calendar-store";
import { replacedReview, ReviewDrafts, sessionKey } from "@/lib/schedule-review-mobile";
import { OwnerScheduleReview } from "./OwnerScheduleReview";
import { Button } from "./ui/button";
import type { AgreementScope } from "@/lib/schedule-agreement";

export function OwnerSchedules({
  familyId,
  user,
  notice,
  initial,
}: {
  familyId: string;
  user: string;
  notice?: string | undefined;
  initial?: string | undefined;
}) {
  if (notice !== undefined)
    return (
      <NoticeTarget role="owner" families={[familyId]} id={notice}>
        {(scope, version) => (
          <AllSchedules
            key={notice}
            user={user}
            familyId={familyId}
            initial={scope.month}
            target={scope.agreementId}
            version={version}
          />
        )}
      </NoticeTarget>
    );
  return <AllSchedules key={initial} initial={initial} familyId={familyId} user={user} />;
}
function AllSchedules({
  familyId,
  user,
  initial,
  target,
  version,
}: {
  familyId: string;
  user: string;
  initial?: string | undefined;
  target?: string;
  version?: number;
}) {
  const list = useServerFn(listOwnerSchedules);
  const manager = useScheduleManager(familyId);
  const scopes = useQuery({
    queryKey: ["owner-reviews", user, familyId],
    gcTime: 0,
    retry: false,
    enabled: !!user,
    refetchInterval: 30000,
    queryFn: ({ signal }) => list({ data: { familyId }, signal }),
  });
  if (scopes.isError)
    return <Button onClick={() => void scopes.refetch()}>Retry loading reviews</Button>;
  if (!scopes.data) return <p>Loading reviews…</p>;
  const items = scopes.data;
  if (target && !items.some((s) => s.agreementId === target)) return <p>Review unavailable.</p>;
  return (
    <div className="owner-schedules mx-auto max-w-lg space-y-1 lg:max-w-none lg:space-y-3">
      {manager.data && !manager.data.manager && (
        <p>Choose a Schedule Manager in Settings → Household before sending for review.</p>
      )}
      <ScheduleHistory
        items={items}
        initial={initial}
        user={user}
        familyId={familyId}
        caregiver={false}
        render={(item) => (
          <Selected
            key={user + item.agreementId}
            user={user}
            scope={scopeOf(item)}
            {...(item.agreementId === target && version ? { targetVersion: version } : {})}
          />
        )}
      />
      {/* Direct publishing remains available before a household starts using agreements. */}
      {manager.data && (manager.data.canManage || (!manager.data.manager && !items.length)) && <ScheduleEntry />}
    </div>
  );
}
function Selected({
  user,
  scope,
  targetVersion,
}: {
  user: string;
  scope: AgreementScope;
  targetVersion?: number;
}) {
  const navigate = useNavigate();
  const read = useServerFn(getScheduleAgreement);
  const submit = useServerFn(respondToSchedule);
  const persist = useServerFn(saveScheduleResponseDraft);
  const retry = useServerFn(retrySchedulePublication);
  const [drafts] = useState(() => new ReviewDrafts());
  const client = useQueryClient();
  const result = useQuery({
    queryKey: ["owner-review", user, scope],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const v = await read({ data: scope, signal });
      if (
        v.role !== "owner" ||
        v.familyId !== scope.familyId ||
        v.month !== scope.month ||
        v.agreementId !== scope.agreementId
      )
        throw Error("Review unavailable");
      return v;
    },
    refetchInterval: (q) =>
      ["agreed", "publishing"].includes(q.state.data?.status ?? "") ? 5000 : 30000,
  });
  const [submittedVersion, setSubmittedVersion] = useState<number>();
  const published = useRef(false);
  useEffect(() => {
    if (result.data?.status === "published" && !published.current) {
      published.current = true;
      void client.invalidateQueries({ queryKey: ["owner-reviews", user, scope.familyId] });
      void client.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
      void client.invalidateQueries({ queryKey: ["schedule-workspace", user, scope.familyId] });
      invalidateTimesheetQueries(client);
    }
  }, [result.data?.status, client, user, scope.familyId]);
  const refresh = () => {
    void result.refetch();
    void client.invalidateQueries({ queryKey: noticeQueryKey });
  };
  if (result.isError)
    return (
      <Button variant="outline" onClick={refresh}>
        Review unavailable. Retry
      </Button>
    );
  const v = result.data;
  if (!v) return <p>Loading schedule…</p>;
  if (replacedReview(targetVersion, v.version, submittedVersion))
    return <p>This version has been replaced. Open Schedules for the latest version.</p>;
  return (
    <>
      <OwnerScheduleReview
        key={sessionKey(user, v)}
        user={user}
        view={v}
        drafts={drafts}
        saveDraft={(data) => persist({ data })}
        send={async (data) => {
          const receipt = await submit({ data });
          setSubmittedVersion(receipt.version);
        }}
        retry={async () => {
          await retry({ data: { ...scope, version: v.version } });
        }}
        refresh={refresh}
      />
      <CancelSchedule
        view={v}
        onCancelled={() =>
          void navigate({ to: "/activities", search: { tab: "reviews" }, replace: true })
        }
      />
    </>
  );
}
