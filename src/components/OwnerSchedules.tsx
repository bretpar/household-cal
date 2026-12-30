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
}: {
  familyId: string;
  user: string;
  notice?: string | undefined;
}) {
  if (notice !== undefined)
    return (
      <NoticeTarget role="owner" families={[familyId]} id={notice}>
        {(scope, version) => (
          <div className="mx-auto max-w-lg">
            <Selected key={notice} user={user} scope={scope} targetVersion={version} />
          </div>
        )}
      </NoticeTarget>
    );
  return <AllSchedules familyId={familyId} user={user} />;
}
function AllSchedules({ familyId, user }: { familyId: string; user: string }) {
  const list = useServerFn(listOwnerSchedules);
  const [picked, pick] = useState("");
  const scopes = useQuery({
    queryKey: ["owner-reviews", user, familyId],
    gcTime: 0,
    retry: false,
    enabled: !!user,
    queryFn: ({ signal }) => list({ data: { familyId }, signal }),
  });
  if (scopes.isError)
    return <Button onClick={() => void scopes.refetch()}>Retry loading reviews</Button>;
  if (!scopes.data) return <p>Loading reviews…</p>;
  const scope = scopes.data.find((s) => s.agreementId === picked) ?? scopes.data[0];
  if (!scope)
    return (
      <p>
        No schedules sent for review yet. Send a saved schedule from the desktop Schedule Creator.
      </p>
    );
  return (
    <div className="mx-auto max-w-lg space-y-1">
      {scopes.data.length > 1 && (
        <select
          aria-label="Schedule review"
          className="h-9 w-full rounded-xl border bg-card px-3"
          value={scope.agreementId}
          onChange={(e) => pick(e.target.value)}
        >
          {scopes.data.map((s, i) => (
            <option key={s.agreementId} value={s.agreementId}>
              {s.month} · Review {scopes.data.length - i}
            </option>
          ))}
        </select>
      )}
      <Selected key={user + scope.agreementId} user={user} scope={scope} />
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
    return <p>This version has been replaced. Open Schedule reviews for the latest version.</p>;
  return (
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
  );
}
