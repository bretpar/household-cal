import { ScheduleHistory } from "./ScheduleHistory";
import { scopeOf } from "@/lib/schedule-agreement";
import { NoticeTarget, useScheduleNotices } from "./ScheduleNotices";
import { noticeQueryKey } from "@/lib/schedule-notices";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getScheduleAgreement,
  listWorkSchedules,
  respondToSchedule,
  saveScheduleResponseDraft,
} from "@/lib/schedule-agreement.functions";
import type { AgreementScope } from "@/lib/schedule-agreement";
import { replacedReview, sessionKey, type ReviewDrafts } from "@/lib/schedule-review-mobile";
import { CaregiverScheduleReview } from "./CaregiverScheduleReview";
import { Button } from "./ui/button";

type Props = {
  notice?: string | undefined;
  user: string;
  households: { family_id: string; name: string }[];
  drafts: ReviewDrafts;
  refreshCalendar: () => Promise<void>;
};
const options = {
  gcTime: 0,
  retry: false,
  refetchOnWindowFocus: true,
  refetchOnMount: "always" as const,
};
export function CaregiverWork(props: Props) {
  const [picked, setPicked] = useState("");
  const pending = useScheduleNotices(
    "caregiver",
    props.households.map((h) => h.family_id),
  ).find((n) => n.kind === "review");
  const selected = picked || pending?.familyId || props.drafts.family;
  if (props.notice !== undefined)
    return (
      <NoticeTarget
        role="caregiver"
        families={props.households.map((h) => h.family_id)}
        id={props.notice}
      >
        {(scope, version) => (
          <div className="space-y-1">
            <strong>{props.households.find((h) => h.family_id === scope.familyId)?.name}</strong>
            <FamilySchedules
              {...props}
              key={props.notice}
              familyId={scope.familyId}
              target={scope}
              version={version}
            />
          </div>
        )}
      </NoticeTarget>
    );
  const family = props.households.find((h) => h.family_id === selected) ?? props.households[0];
  if (!family) return <p>No connected family schedules.</p>;
  return (
    <div className="space-y-1">
      {props.households.length > 1 ? (
        <select
          className="h-9 w-full rounded-xl border bg-card px-3"
          aria-label="Schedule family"
          value={family.family_id}
          onChange={(e) => {
            props.drafts.family = e.target.value;
            setPicked(e.target.value);
          }}
        >
          {props.households.map((h) => (
            <option key={h.family_id} value={h.family_id}>
              {h.name}
            </option>
          ))}
        </select>
      ) : (
        <strong>{family.name}</strong>
      )}
      <FamilySchedules key={family.family_id} {...props} familyId={family.family_id} />
    </div>
  );
}
function FamilySchedules(
  props: Props & { familyId: string; target?: AgreementScope; version?: number },
) {
  const { familyId, user } = props;
  const list = useServerFn(listWorkSchedules);
  const scopes = useQuery({
    ...options,
    queryKey: ["agreement-list", user, familyId],
    queryFn: ({ signal }) => list({ data: { familyId }, signal }),
    refetchInterval: 60000,
  });
  if (scopes.isError) return <Retry retry={() => void scopes.refetch()} />;
  if (!scopes.data) return <p>Loading schedules…</p>;
  if (props.target && !scopes.data.some((s) => s.agreementId === props.target?.agreementId))
    return <p>Review unavailable.</p>;
  return (
    <ScheduleHistory
      caregiver
      items={scopes.data}
      familyId={familyId}
      user={user}
      initial={props.target?.month}
      render={(item) => (
        <SelectedSchedule
          key={user + item.agreementId}
          {...props}
          scope={scopeOf(item)}
          {...(item.agreementId === props.target?.agreementId && props.version
            ? { targetVersion: props.version }
            : {})}
        />
      )}
    />
  );
}
function Retry({ retry }: { retry: () => void }) {
  return (
    <div role="alert">
      Schedule unavailable.{" "}
      <Button variant="outline" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}
function SelectedSchedule({
  user,
  scope,
  drafts,
  refreshCalendar,
  targetVersion,
}: Props & { scope: AgreementScope; targetVersion?: number }) {
  const client = useQueryClient();
  const read = useServerFn(getScheduleAgreement);
  const submit = useServerFn(respondToSchedule);
  const save = useServerFn(saveScheduleResponseDraft);
  const result = useQuery({
    ...options,
    queryKey: ["agreement-review", user, scope],
    queryFn: async ({ signal }) => {
      const v = await read({ data: scope, signal });
      if (
        v.role !== "caregiver" ||
        v.familyId !== scope.familyId ||
        v.agreementId !== scope.agreementId ||
        v.month !== scope.month
      )
        throw Error("Schedule unavailable");
      return v;
    },
    refetchInterval: (q) =>
      ["publishing", "agreed"].includes(q.state.data?.status ?? "") ? 5000 : 30000,
  });
  const [submittedVersion, setSubmittedVersion] = useState<number>();
  const published = useRef(false);
  const [openedVersion, setOpenedVersion] = useState<number>();
  const version = result.data?.version;
  useEffect(() => {
    if (version !== undefined && openedVersion === undefined) setOpenedVersion(version);
  }, [version, openedVersion]);
  useEffect(() => {
    if (result.data?.status === "published" && !published.current) {
      published.current = true;
      void client.invalidateQueries({ queryKey: ["agreement-list", user, scope.familyId] });
      void refreshCalendar();
    }
  }, [result.data?.status, refreshCalendar, client, user, scope.familyId]);
  const refresh = () => {
    void result.refetch();
    void client.invalidateQueries({ queryKey: noticeQueryKey });
  };
  if (result.isError) return <Retry retry={refresh} />;
  if (!result.data) return <p>Loading schedule…</p>;
  if (replacedReview(targetVersion, result.data.version, submittedVersion))
    return <p>This version has been replaced. Open Work for the latest schedule.</p>;
  return (
    <>
      {openedVersion !== undefined &&
        version !== openedVersion &&
        version !== submittedVersion &&
        !result.data.accepted && (
          <p role="status" className="rounded-xl bg-accent p-3 text-sm">
            The schedule changed. Review this version before responding. Earlier draft changes were
            not applied.
          </p>
        )}
      <CaregiverScheduleReview
        user={user}
        key={sessionKey(user, result.data)}
        drafts={drafts}
        view={result.data}
        refresh={refresh}
        saveDraft={(data) => save({ data })}
        onSend={async (cmd) => {
          try {
            const receipt = await submit({ data: cmd });
            setSubmittedVersion(receipt.version);
          } finally {
            refresh();
          }
        }}
      />
    </>
  );
}
