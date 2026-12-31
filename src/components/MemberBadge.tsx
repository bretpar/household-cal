import { cn } from "@/lib/utils";
import { useCalendar } from "@/lib/calendar-store";
import { isEveryoneAssigned } from "@/lib/event-colors";
import type { MemberId } from "@/lib/family-data";

const sizes = {
  xs: "h-4 w-4 text-[9px]",
  /** Week-view standard badge (~20px). */
  sm: "h-5 w-5 text-[10px]",
  /** Day-view standard badge (~22px). */
  base: "h-[22px] w-[22px] text-[11px]",
  md: "h-7 w-7 text-xs",
  lg: "h-11 w-11 text-base",
};

export function MemberBadge({
  id,
  size = "sm",
  className,
}: {
  id: MemberId;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const { memberById, styleFor } = useCalendar();
  const member = memberById[id];
  return (
    <span
      title={member?.name ?? ""}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-bold",
        styleFor(id).badge,
        sizes[size],
        className,
      )}
    >
      {member?.initial ?? "?"}
    </span>
  );
}

export function visibleBadges(ids: MemberId[], hidden?: ReadonlySet<MemberId>) {
  return [...new Set(ids)].filter((id) => !hidden?.has(id));
}

export function MemberBadgeRow({
  ids,
  size = "xs",
  maxVisible,
  className,
}: {
  ids: MemberId[];
  size?: keyof typeof sizes;
  maxVisible?: number | undefined;
  className?: string;
}) {
  const { members, memberTotalFor, hiddenBadgeIds, reviewHouseholds, family, memberById } =
    useCalendar();
  // A caregiver may be connected to both pilot and non-pilot households.
  const household = family?.id ?? memberById[ids[0] ?? ""]?.family_id;
  if (household && reviewHouseholds?.includes(household)) ids = visibleBadges(ids, hiddenBadgeIds);
  if (ids.length === 0) return null;
  if (isEveryoneAssigned(ids, memberTotalFor ? memberTotalFor(ids) : members.length)) {
    return (
      <span
        title="Everyone"
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full bg-shared-strong px-1.5 font-bold text-member-foreground",
          sizes[size],
          "w-auto",
          className,
        )}
      >
        All
      </span>
    );
  }
  const visibleIds = maxVisible == null ? ids : ids.slice(0, maxVisible);
  const hiddenCount = ids.length - visibleIds.length;
  return (
    <span className={cn("flex shrink-0 items-center gap-0.5", className)}>
      {visibleIds.map((id) => (
        <MemberBadge key={id} id={id} size={size} />
      ))}
      {hiddenCount > 0 ? (
        <span
          title={`${hiddenCount} more ${hiddenCount === 1 ? "member" : "members"}`}
          className={cn(
            "inline-flex w-auto shrink-0 items-center justify-center rounded-full bg-shared-strong px-1 font-bold text-member-foreground",
            sizes[size],
          )}
        >
          +{hiddenCount}
        </span>
      ) : null}
    </span>
  );
}
