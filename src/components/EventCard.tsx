import {
  Baby,
  Briefcase,
  Cake,
  Plane,
  CalendarHeart,
  GraduationCap,
  MapPin,
  Stethoscope,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { calendarIconComponent } from "@/lib/calendar-icons";
import { useCalendar } from "@/lib/calendar-store";
import { eventAccentClass, eventTintClass } from "@/lib/event-colors";
import { EVENT_TYPE_SCALE } from "@/lib/event-typography";
import { MemberBadgeRow } from "@/components/MemberBadge";
import { formatTimeRange, type EventType, type Occurrence } from "@/lib/family-data";

export const eventTypeIcons: Record<EventType, LucideIcon> = {
  school: GraduationCap,
  activity: Trophy,
  work: Briefcase,
  childcare: Baby,
  appointment: Stethoscope,
  family: CalendarHeart,
  travel: Plane,
  birthday: Cake,
  other: Sparkles,
};

export function EventPill({
  occurrence,
  /** denser row used when the month grid is height-constrained (mobile full-screen) */
  compact = false,
  /** background/secondary source: same type scale, muted colour only */
  muted = false,
}: {
  occurrence: Occurrence;
  compact?: boolean;
  muted?: boolean;
}) {
  const { openOccurrence, categoryAppearanceFor } = useCalendar();
  const { event } = occurrence;
  const appearance = categoryAppearanceFor(event);
  const scale = EVENT_TYPE_SCALE.month;
  const PillIcon = calendarIconComponent(appearance.icon);
  return (
    <button
      type="button"
      title={appearance.label}
      onClick={(e) => {
        e.stopPropagation();
        openOccurrence(occurrence);
      }}
      className={cn(
        "flex w-full items-center gap-1 rounded-lg text-left",
        event.babysitter_needed && "ring-1 ring-inset ring-warning",
        // Month typography is one fixed scale; only the padding tightens.
        compact ? scale.padding.tiny : scale.padding.medium,
        // A calendar set to Background already carries its own muted tint.
        appearance.muted
          ? cn(eventTintClass(appearance), "text-muted-foreground")
          : muted
            ? "bg-coverage/60 text-coverage-foreground"
            : eventTintClass(appearance),
      )}
    >
      {event.babysitter_needed && !compact ? (
        <Baby className="h-3 w-3 shrink-0 text-warning" aria-label="Babysitter Needed" />
      ) : PillIcon && !compact ? (
        <PillIcon className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
      ) : null}
      <span className={cn("min-w-0 flex-1 truncate", scale.title)}>{event.title}</span>
      <MemberBadgeRow ids={occurrence.member_ids} size={scale.badge} />
    </button>
  );
}

export function EventCard({
  occurrence,
  showDate,
  className,
}: {
  occurrence: Occurrence;
  showDate?: string;
  className?: string;
}) {
  const { openOccurrence, categoryAppearanceFor } = useCalendar();
  const { event, start, end } = occurrence;
  const appearance = categoryAppearanceFor(event);
  // A calendar's own chosen icon replaces the generic type icon on compact rows.
  const Icon = calendarIconComponent(appearance.icon) ?? eventTypeIcons[event.event_type];

  return (
    <button
      type="button"
      onClick={() => openOccurrence(occurrence)}
      className={cn(
        "relative block w-full overflow-hidden rounded-2xl border bg-card p-3 text-left shadow-soft transition-colors hover:bg-secondary/40",
        event.babysitter_needed ? "border-warning" : "border-border-soft",
        className,
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-1.5", eventAccentClass(appearance))} />
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 pl-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            {event.babysitter_needed ? <Baby className="h-4 w-4 shrink-0 text-warning" aria-label="Babysitter Needed" /> : null}
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className={cn("truncate", EVENT_TYPE_SCALE.day.title)}>{event.title}</span>
          </div>
          <p className={cn("mt-0.5 text-muted-foreground", EVENT_TYPE_SCALE.day.time)}>
            {showDate ? `${showDate} · ` : ""}
            {formatTimeRange(start, end, event.all_day)}
            {" · "}
            {appearance.label}
          </p>
          {event.needs_family_assignment ? (
            <p className="mt-1 inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
              Needs family assignment
            </p>
          ) : null}
          {event.location ? (
            <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted-foreground">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden />
              {event.location}
            </p>
          ) : null}
        </div>
        <MemberBadgeRow ids={occurrence.member_ids} size="base" className="pt-0.5" />
      </div>
    </button>
  );
}
