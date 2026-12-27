import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, Mail, Plus, Send, Trash2, UserPlus } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { runGuardedMutation } from "@/lib/async-submit";
import { useCalendar } from "@/lib/calendar-store";
import { emailSelectableCalendars } from "@/lib/email-summaries/eligibility";
import {
  deleteEmailRecipient,
  deleteEmailSchedule,
  getEmailSummarySettings,
  saveEmailRecipient,
  saveEmailSchedule,
  sendEmailSummaryPreview,
  setEmailScheduleEnabled,
} from "@/lib/email-summaries.functions";

const SUMMARY_KEY = ["email-summaries"] as const;

// Shared by Settings and the collapsed panel: start the independent read before
// expansion, deduplicate it, and reuse only this verified user/household/role.
export function useEmailSummarySettings(enabled = true) {
  const { isOwner, family } = useCalendar();
  const scope = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const load = useServerFn(getEmailSummarySettings);
  const query = useQuery({
    queryKey: [...SUMMARY_KEY, scope?.userId, family?.id, scope?.role],
    queryFn: () => load({}),
    enabled: enabled && isOwner && scope?.role === "owner" && !!family?.id && scope.family_id === family.id,
    staleTime: 60_000,
  });
  return { ...query, data: isOwner && scope?.role === "owner" && scope.family_id === family?.id && query.data?.family_id === family?.id && query.data?.is_owner ? query.data : undefined };
}

function summarySchedule(frequency: string, time: string) {
  const [hours, minutes] = time.split(":");
  const hour = Number(hours);
  const displayTime = `${hour % 12 || 12}:${minutes ?? "00"} ${hour >= 12 ? "PM" : "AM"}`;
  const timing: Record<string, string> = { daily: "Daily · evening before", weekly: "Weekly · Sunday", monthly: "Monthly · 3 days before month starts" };
  return `${timing[frequency] ?? frequency} at ${displayTime}`;
}

function recipientNames(recipients: { name: string }[]) {
  const names = recipients.slice(0, 3).map(({ name }) => {
    const parts = name.trim().split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]?.charAt(0)}.` : name;
  });
  return names.join(", ") + (recipients.length > 3 ? ` +${recipients.length - 3}` : "");
}

const FREQUENCY_LABEL: Record<string, string> = {
  daily: "Daily — the next day's activities",
  weekly: "Weekly — the upcoming Mon–Sun week",
  monthly: "Monthly — the upcoming month",
};

const FREQUENCY_HINT: Record<string, string> = {
  daily: "Sends the evening before, covering the next calendar day.",
  weekly: "Sends on Sunday, covering Monday through Sunday.",
  monthly: "Sends three days before the month starts, covering the whole month.",
};

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  editor: "Editor",
  viewer: "Viewer",
};

const DEFAULT_TIME: Record<string, string> = {
  daily: "18:00",
  weekly: "18:00",
  monthly: "18:00",
};

interface RecipientDraft {
  id?: string | null;
  schedule_id: string;
  user_id: string | null;
  calendar_source_ids: string[];
  weekdays: string[];
  content_mode: "calendars" | "caregiver_shifts";
  include_related_on_shift_days: boolean;
  resubscribe?: boolean;
}


const WEEKDAYS: { code: string; label: string }[] = [
  { code: "MO", label: "Monday" },
  { code: "TU", label: "Tuesday" },
  { code: "WE", label: "Wednesday" },
  { code: "TH", label: "Thursday" },
  { code: "FR", label: "Friday" },
  { code: "SA", label: "Saturday" },
  { code: "SU", label: "Sunday" },
];

function daysLabel(weekdays: string[]): string {
  if (weekdays.length === 0) return "all days";
  return WEEKDAYS.filter((d) => weekdays.includes(d.code))
    .map((d) => d.label.slice(0, 3))
    .join(", ");
}

export function EmailSummarySettings() {
  const { isOwner, sources, family } = useCalendar();
  const queryClient = useQueryClient();
  const saveSchedule = useServerFn(saveEmailSchedule);
  const toggleSchedule = useServerFn(setEmailScheduleEnabled);
  const removeSchedule = useServerFn(deleteEmailSchedule);
  const saveRecipient = useServerFn(saveEmailRecipient);
  const removeRecipient = useServerFn(deleteEmailRecipient);
  const sendPreview = useServerFn(sendEmailSummaryPreview);

  const [busy, setBusy] = useState(false);
  const [scheduleDraft, setScheduleDraft] = useState<
    | null
    | {
        id?: string | null;
        name: string;
        frequency: string;
        send_time: string;
      }
  >(null);
  const [recipientDraft, setRecipientDraft] = useState<RecipientDraft | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  const { data, isPending, isError, refetch } = useEmailSummarySettings();

  const refresh = () => queryClient.invalidateQueries({ queryKey: SUMMARY_KEY });
  const selectableSources = emailSelectableCalendars(sources as never[]) as typeof sources;
  const householdUsers = data?.household_users ?? [];
  const selectedPerson =
    householdUsers.find((p) => p.user_id === recipientDraft?.user_id) ?? null;
  const babysitterSourceId =
    ((family as { babysitter_calendar_source_id?: string | null } | null)
      ?.babysitter_calendar_source_id as string | null | undefined) ?? null;
  const relatedSources = selectableSources.filter((s) => s.id !== babysitterSourceId);
  const shiftMode = recipientDraft?.content_mode === "caregiver_shifts";
  const needsCalendars =
    !shiftMode || (recipientDraft?.include_related_on_shift_days ?? false);


  if (!isOwner) return null;

  const openNewSchedule = () =>
    setScheduleDraft({ name: "", frequency: "weekly", send_time: DEFAULT_TIME["weekly"]! });

  const persistSchedule = () =>
    runGuardedMutation({
      busy,
      setBusy,
      perform: async () => {
        await saveSchedule({ data: scheduleDraft! as never });
        await refresh();
      },
      onSuccess: () => {
        toast.success(scheduleDraft?.id ? "Schedule updated" : "Schedule created — add recipients");
        setScheduleDraft(null);
      },
      onError: toast.error,
      errorFallback: "Could not save the schedule.",
    });

  const closeRecipient = () => {
    setRecipientDraft(null);
    setCustomizeOpen(false);
  };

  const persistRecipient = () =>
    runGuardedMutation({
      busy,
      setBusy,
      perform: async () => {
        await saveRecipient({ data: { ...recipientDraft!, resubscribe: true } as never });
        await refresh();
      },
      onSuccess: () => {
        toast.success("Recipient saved");
        closeRecipient();
      },
      onError: toast.error,
      errorFallback: "Could not save the recipient.",
    });

  const act = (perform: () => Promise<unknown>, message: string, fallback: string) =>
    runGuardedMutation({
      busy,
      setBusy,
      perform: async () => {
        await perform();
        await refresh();
      },
      onSuccess: () => toast.success(message),
      onError: toast.error,
      errorFallback: fallback,
    });

  return (
    <section className="rounded-xl border border-border-soft bg-card p-3" aria-label="Email Summaries">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Mail className="h-4 w-4 shrink-0 text-primary" /> Email Summaries
          </h2>
        </div>
        <Button onClick={openNewSchedule} size="sm" className="min-h-11 rounded-full px-3 text-xs">
          <Plus className="h-3.5 w-3.5" /> New summary
        </Button>
      </div>

      <p className="mt-1 text-xs text-muted-foreground">Household schedule emails · {data?.timezone ?? "household time"}.</p>
      {isPending && <div role="status" className="mt-3 min-h-24 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">Loading summaries…</div>}
      {isError && <div role="alert" className="mt-3 text-sm text-muted-foreground">Could not load summaries. <Button variant="ghost" size="sm" className="min-h-11" onClick={() => void refetch()}>Try again</Button></div>}

      {!isPending && !isError && data && data.schedules.length === 0 && (
        <p className="mt-3 min-h-24 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
          No summaries yet. Create one to email {family?.name ?? "your household"}'s upcoming
          schedule automatically.
        </p>
      )}

      <div className="mt-3 space-y-2">
        {(data?.schedules ?? []).map((schedule) => (
          <div key={schedule.id} className="rounded-lg border border-border-soft bg-background p-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <div className="min-w-0">
                <div>
                  <p className="truncate font-semibold">{schedule.name}</p>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {summarySchedule(schedule.frequency, schedule.send_time)}
                </p>
              </div>
              <div className="shrink-0">
                <Switch
                  checked={schedule.enabled}
                  aria-label={schedule.enabled ? "Pause summary" : "Enable summary"}
                  onCheckedChange={(next) =>
                    act(
                      () => toggleSchedule({ data: { id: schedule.id, enabled: next } }),
                      next ? "Summary enabled" : "Summary paused",
                      "Could not change the schedule.",
                    )
                  }
                />
              </div>
            </div>
              <div className="mt-1 flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 rounded-full px-3"
                  onClick={() =>
                    setScheduleDraft({
                      id: schedule.id,
                      name: schedule.name,
                      frequency: schedule.frequency,
                      send_time: schedule.send_time,
                    })
                  }
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 rounded-full px-3"
                  onClick={() =>
                    act(
                      async () => {
                        const result = await sendPreview({
                          data: { schedule_id: schedule.id },
                        });
                        if (!result.sent) throw new Error("The preview email could not be sent.");
                      },
                      "Preview sent to your email",
                      "Could not send the preview.",
                    )
                  }
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" /> Send preview
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label={`Delete ${schedule.name}`}
                  onClick={() =>
                    act(
                      () => removeSchedule({ data: { id: schedule.id } }),
                      "Summary deleted",
                      "Could not delete the summary.",
                    )
                  }
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>

            <Collapsible className="mt-1">
              <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 text-left text-xs text-muted-foreground">
                <span className="min-w-0 flex-1">{schedule.recipients.length} recipient{schedule.recipients.length === 1 ? "" : "s"}{schedule.recipients.length ? ` · ${recipientNames(schedule.recipients)}` : " · Add recipients"}</span>
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
              </CollapsibleTrigger>
            <CollapsibleContent className="space-y-2">
              {schedule.recipients.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No recipients yet — add one to enable this summary.
                </p>
              )}
              {schedule.recipients.map((recipient) => (
                <div
                  key={recipient.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {recipient.name}
                      {recipient.unsubscribed_at && (
                        <span className="ml-2 text-xs font-medium text-muted-foreground">
                          unsubscribed
                        </span>
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {recipient.email} ·{" "}
                      {recipient.content_mode === "caregiver_shifts" ? (
                        <>
                          scheduled days only
                          {recipient.include_related_on_shift_days ? " + related events" : ""}
                        </>
                      ) : (
                        <>
                      {recipient.calendar_source_ids.length === 0
                        ? "no calendars selected"
                        : `${recipient.calendar_source_ids.length} calendar${
                            recipient.calendar_source_ids.length === 1 ? "" : "s"
                          }`}{" "}
                      · {daysLabel(recipient.weekdays)}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-full"
                      onClick={() =>
                        setRecipientDraft({
                          id: recipient.id,
                          schedule_id: schedule.id,
                          user_id: recipient.user_id,
                          calendar_source_ids: recipient.calendar_source_ids,
                          weekdays: recipient.weekdays,
                          content_mode: recipient.content_mode,
                          include_related_on_shift_days: recipient.include_related_on_shift_days,
                        })

                      }
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${recipient.name}`}
                      onClick={() =>
                        act(
                          () => removeRecipient({ data: { id: recipient.id } }),
                          "Recipient removed",
                          "Could not remove the recipient.",
                        )
                      }
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() =>
                  setRecipientDraft({
                    schedule_id: schedule.id,
                    user_id: null,
                    calendar_source_ids: [],
                    weekdays: [],
                    content_mode: "calendars",
                    include_related_on_shift_days: false,
                  })

                }
              >
                <UserPlus className="mr-1.5 h-3.5 w-3.5" /> Add recipient
              </Button>
            </CollapsibleContent>
            </Collapsible>
          </div>
        ))}
      </div>

      <Dialog open={scheduleDraft !== null} onOpenChange={(open) => !open && setScheduleDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{scheduleDraft?.id ? "Edit summary" : "New summary"}</DialogTitle>
            <DialogDescription>
              Pick how often it sends and what time. Times use your household timezone and follow
              daylight saving automatically.
            </DialogDescription>
          </DialogHeader>
          {scheduleDraft && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="summary-name">Name</Label>
                <Input
                  id="summary-name"
                  value={scheduleDraft.name}
                  placeholder="Babysitter Weekly Schedule"
                  onChange={(e) => setScheduleDraft({ ...scheduleDraft, name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Frequency</Label>
                <Select
                  value={scheduleDraft.frequency}
                  onValueChange={(frequency) =>
                    setScheduleDraft({
                      ...scheduleDraft,
                      frequency,
                      send_time: DEFAULT_TIME[frequency] ?? scheduleDraft.send_time,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(FREQUENCY_LABEL).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {FREQUENCY_HINT[scheduleDraft.frequency]}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="summary-time">Send time</Label>
                <Input
                  id="summary-time"
                  type="time"
                  value={scheduleDraft.send_time}
                  onChange={(e) =>
                    setScheduleDraft({ ...scheduleDraft, send_time: e.target.value })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleDraft(null)}>
              Cancel
            </Button>
            <Button onClick={persistSchedule} disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={recipientDraft !== null}
        onOpenChange={(open) => !open && setRecipientDraft(null)}
      >
        <DialogContent>
          <DialogHeader className="shrink-0">
            <DialogTitle>{recipientDraft?.id ? "Edit recipient" : "Add recipient"}</DialogTitle>
            <DialogDescription>
              Summaries only go to people who already have access to this household. Choose which
              calendars and days their email includes.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y min-h-0 -mx-4 px-4 sm:-mx-6 sm:px-6">
            {recipientDraft && (
              <div className="space-y-4 pb-4">
                <div className="space-y-2">
                  <Label>Household member</Label>
                  {householdUsers.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No household users with an email yet — invite someone under Household Access
                      first.
                    </p>
                  ) : (
                    <Select
                      value={recipientDraft.user_id ?? ""}
                      onValueChange={(value) => {
                        const person = householdUsers.find((p) => p.user_id === value);
                        const caregiver = !!person?.is_caregiver;
                        setCustomizeOpen(false);
                        setRecipientDraft({
                          ...recipientDraft,
                          user_id: value,
                          // new caregiver recipients default to their scheduled days
                          content_mode: caregiver
                            ? recipientDraft.id
                              ? recipientDraft.content_mode
                              : "caregiver_shifts"
                            : "calendars",
                          include_related_on_shift_days: caregiver
                            ? recipientDraft.include_related_on_shift_days
                            : false,
                        });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choose a household member" />
                      </SelectTrigger>
                      <SelectContent>
                        {householdUsers.map((person) => (
                          <SelectItem key={person.user_id} value={person.user_id}>
                            {person.name} · {ROLE_LABEL[person.role] ?? person.role}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {selectedPerson && (
                    <div className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      <p className="font-semibold text-foreground">{selectedPerson.name}</p>
                      <p className="truncate">{selectedPerson.email}</p>
                      <p>{ROLE_LABEL[selectedPerson.role] ?? selectedPerson.role}</p>
                    </div>
                  )}
                  {!selectedPerson && recipientDraft.user_id && (
                    <p className="text-xs text-destructive">
                      That person no longer has household access — pick someone else.
                    </p>
                  )}
                </div>

                {selectedPerson?.is_caregiver && (
                  <div className="space-y-2">
                    <Label>Schedule summary</Label>
                    <label className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                      <input
                        type="radio"
                        name="caregiver-mode"
                        className="mt-0.5 h-4 w-4 accent-primary"
                        checked={shiftMode}
                        onChange={() =>
                          setRecipientDraft({ ...recipientDraft, content_mode: "caregiver_shifts" })
                        }
                      />
                      <span>
                        <span className="font-semibold">Send only days this person is scheduled</span>{" "}
                        <span className="text-xs text-muted-foreground">(recommended)</span>
                        <span className="block text-xs text-muted-foreground">
                          Includes Babysitter Calendar shifts assigned to {selectedPerson.name}. No
                          email is sent for a period with no shifts.
                        </span>
                      </span>
                    </label>
                    {shiftMode && (
                      <label className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 accent-primary"
                          checked={recipientDraft.include_related_on_shift_days}
                          onChange={(e) => {
                            const on = e.target.checked;
                            const defaults =
                              on && recipientDraft.calendar_source_ids.length === 0
                                ? relatedSources
                                    .filter((s) => /kid/i.test(s.name))
                                    .map((s) => s.id)
                                : recipientDraft.calendar_source_ids;
                            setRecipientDraft({
                              ...recipientDraft,
                              include_related_on_shift_days: on,
                              calendar_source_ids: defaults,
                            });
                            if (on && defaults.length === 0) setCustomizeOpen(true);
                          }}
                        />
                        <span>
                          Include related Kids Calendar events on scheduled days
                          <span className="block text-xs text-muted-foreground">
                            Only on days with an assigned shift.
                          </span>
                        </span>
                      </label>
                    )}
                    <button
                      type="button"
                      className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                      onClick={() => setCustomizeOpen((v) => !v)}
                    >
                      {customizeOpen ? "Hide email contents" : "Customize email contents"}
                    </button>
                  </div>
                )}

                {(!selectedPerson?.is_caregiver || customizeOpen) && (
                <>
                {selectedPerson?.is_caregiver && (
                  <label className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                    <input
                      type="radio"
                      name="caregiver-mode"
                      className="mt-0.5 h-4 w-4 accent-primary"
                      checked={!shiftMode}
                      onChange={() =>
                        setRecipientDraft({
                          ...recipientDraft,
                          content_mode: "calendars",
                          include_related_on_shift_days: false,
                        })
                      }
                    />
                    <span>
                      Use selected calendars and days instead
                      <span className="block text-xs text-muted-foreground">
                        Not limited to scheduled shifts.
                      </span>
                    </span>
                  </label>
                )}
                {needsCalendars && (
                <div className="space-y-2">
                  <Label>{shiftMode ? "Related calendars on scheduled days" : "Calendars in this email"}</Label>
                  {selectableSources.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No calendars available yet — connect or add a calendar first.
                    </p>
                  )}
                  <div className="space-y-1.5">
                    {(shiftMode ? relatedSources : selectableSources).map((source) => {
                      const checked = recipientDraft.calendar_source_ids.includes(source.id);
                      return (
                        <label
                          key={source.id}
                          className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            checked={checked}
                            onChange={() =>
                              setRecipientDraft({
                                ...recipientDraft,
                                calendar_source_ids: checked
                                  ? recipientDraft.calendar_source_ids.filter(
                                      (id) => id !== source.id,
                                    )
                                  : [...recipientDraft.calendar_source_ids, source.id],
                              })
                            }
                          />
                          <span className="truncate">{source.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  {recipientDraft.calendar_source_ids.length === 0 && (
                    <p className="text-xs text-destructive">
                      Pick at least one calendar for this recipient.
                    </p>
                  )}
                </div>
                )}
                {!shiftMode && (
                <div className="space-y-2">
                  <Label>Days to include</Label>
                  <Select
                    value={recipientDraft.weekdays.length === 0 ? "all" : "selected"}
                    onValueChange={(mode) =>
                      setRecipientDraft({
                        ...recipientDraft,
                        weekdays: mode === "all" ? [] : ["MO", "WE", "TH"],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All days</SelectItem>
                      <SelectItem value="selected">Specific days</SelectItem>
                    </SelectContent>
                  </Select>
                  {recipientDraft.weekdays.length > 0 && (
                    <div className="space-y-1.5">
                      {WEEKDAYS.map((day) => {
                        const checked = recipientDraft.weekdays.includes(day.code);
                        return (
                          <label
                            key={day.code}
                            className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm"
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-primary"
                              checked={checked}
                              onChange={() =>
                                setRecipientDraft({
                                  ...recipientDraft,
                                  weekdays: checked
                                    ? recipientDraft.weekdays.filter((c) => c !== day.code)
                                    : [...recipientDraft.weekdays, day.code],
                                })
                              }
                            />
                            <span>{day.label}</span>
                          </label>
                        );
                      })}
                      <p className="text-xs text-muted-foreground">
                        Only these days appear in this person's email. Daily summaries skip days that
                        aren't selected.
                      </p>
                    </div>
                  )}
                </div>
                )}
                </>
                )}
              </div>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setRecipientDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={persistRecipient}
              disabled={
                busy ||
                !selectedPerson ||
                (needsCalendars && (recipientDraft?.calendar_source_ids.length ?? 0) === 0)
              }
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
