import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus, UserRound, Users } from "lucide-react";
import { useState } from "react";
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
import { groupCaregivers } from "@/lib/caregiver-groups";
import { caregiverLeavePatch } from "@/lib/caregiver-payment";
import { Switch } from "@/components/ui/switch";
import { runGuardedMutation } from "@/lib/async-submit";
import { FAMILY_BUNDLE_KEY, useCalendar } from "@/lib/calendar-store";
import { MEMBER_COLORS, styleForColor, type FamilyMember, type MemberColor } from "@/lib/family-data";
import { saveFamilyMemberFn } from "@/lib/settings.functions";
import { getShiftSettings } from "@/lib/babysitter-shifts.functions";
import { deleteCaregiver, keepCaregiverLoginAsViewer, removeCaregiverAppAccess, setCaregiverArchived, setCaregiverTimesheets, setCaregiverTimesheetStart } from "@/lib/caregiver-management.functions";
import { hasFeature } from "@/lib/features";
import { useTimesheetsStatus } from "@/lib/use-timesheets-status";
import { cn } from "@/lib/utils";
import { getHouseholdAccess, inviteHouseholdUser } from "@/lib/household.functions";
import {
  BABYSITTER_SETUP_KEY,
  BabysitterAccessDialog,
  BabysitterConfigFields,
  invalidateAccessQueries,
  useBabysitterSetup,
} from "@/components/BabysitterAccessDialog";
import { CaregiverPreviewDialog } from "@/components/CaregiverPreviewDialog";
import { IS_CAREGIVER_KEY } from "@/lib/use-caregiver";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const ROLES = [
  { id: "parent", label: "Parent" },
  { id: "child", label: "Child" },
  { id: "caregiver", label: "Caregiver" },
  { id: "other", label: "Other" },
];

interface Draft {
  id: string | null;
  name: string;
  initial: string;
  color: MemberColor;
  role: string;
  access: string;
  active: boolean;
  caregiver_payment_type: "paid" | "unpaid" | null;
  timesheets_enabled: boolean;
  timesheetsOverridden: boolean;
  sick_time_enabled: boolean;
  pto_enabled: boolean;
  sickTimeChanged: boolean;
  ptoChanged: boolean;
}

function draftFrom(member: FamilyMember | null, leave?: { sick_time_enabled?: boolean; pto_enabled?: boolean }): Draft {
  return {
    id: member?.id ?? null,
    name: member?.name ?? "",
    initial: member?.initial ?? "",
    color: (member?.color as MemberColor) ?? "sky",
    role: member?.role ?? "child",
    access: member?.access ?? "view_only",
    active: member?.active ?? true,
    caregiver_payment_type: member ? member.caregiver_payment_type ?? null : "paid",
    timesheets_enabled: member?.timesheets_enabled ?? true,
    timesheetsOverridden: false,
    sick_time_enabled: leave?.sick_time_enabled === true,
    pto_enabled: leave?.pto_enabled === true,
    sickTimeChanged: false,
    ptoChanged: false,
  };
}

/**
 * Maintains the family-member records created during onboarding. Editing keeps
 * the record's id, so historical event assignments are untouched; people are
 * deactivated rather than deleted.
 */
/** scope "family" = Settings (household members); "caregivers" = Activities → Caregivers. */
export function FamilyMemberSettings({ scope = "all" }: { scope?: "all" | "family" | "caregivers" } = {}) {
  const { members, isOwner } = useCalendar();
  const queryClient = useQueryClient();
  const save = useServerFn(saveFamilyMemberFn);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = members.filter((m) => !m.removed_at);
  const family = visible.filter((m) => m.role !== "caregiver");
  const caregivers = visible.filter((m) => m.role === "caregiver" && m.active);
  const archived = visible.filter((m) => m.role === "caregiver" && !m.active);
  const activeCount = family.filter((m) => m.active).length;

  const fetchShift = useServerFn(getShiftSettings);
  const shiftQuery = useQuery({
    queryKey: ["shift-settings"],
    queryFn: () => fetchShift(),
    enabled: isOwner,
    staleTime: 60_000,
  });
  const shift = shiftQuery.data ?? null;
  const archiveFn = useServerFn(setCaregiverArchived);
  const deleteFn = useServerFn(deleteCaregiver);
  const [action, setAction] = useState<{ kind: "archive" | "delete"; member: FamilyMember } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [managingId, setManagingId] = useState<string | null>(null);
  const removeAccessFn = useServerFn(removeCaregiverAppAccess);
  const keepViewerFn = useServerFn(keepCaregiverLoginAsViewer);
  const [removeAccess, setRemoveAccessRaw] = useState<FamilyMember | null>(null);
  const [accessMode, setAccessMode] = useState<"remove" | "viewer">("remove");
  const setRemoveAccess = (m: FamilyMember | null, mode: "remove" | "viewer" = "remove") => {
    if (m) setAccessMode(mode);
    setRemoveAccessRaw(m);
  };
  const [removing, setRemoving] = useState(false);
  const [giveAccess, setGiveAccess] = useState<FamilyMember | null>(null);
  const [editAccess, setEditAccess] = useState<{ member: FamilyMember; membershipId: string } | null>(null);
  const [preview, setPreview] = useState<{ member: FamilyMember; membershipId: string } | null>(null);
  const fetchAccess = useServerFn(getHouseholdAccess);
  const accessQuery = useQuery({
    queryKey: ["household-access"],
    queryFn: () => fetchAccess(),
    enabled: isOwner,
  });
  const pendingInviteFor = (m: FamilyMember) =>
    (accessQuery.data?.invitations ?? []).find(
      (i) => i.babysitter_family_member_id === m.id && i.status === "pending",
    ) ?? null;
  const accessMembership = (m: FamilyMember) =>
    shift?.caregivers.find((c) => c.family_member_id === m.id)?.family_user_id ?? null;

  const loginEmail = (m: FamilyMember) => {
    const id = accessMembership(m);
    return id ? (accessQuery.data?.memberships ?? []).find((x) => x.id === id)?.email ?? null : null;
  };
  const hasAccess = (m: FamilyMember) =>
    !!shift?.caregivers.some((c) => c.family_member_id === m.id && c.has_sign_in);
  const isDefault = (m: FamilyMember) => shift?.default_member_id === m.id;
  const leaveOf = (m: FamilyMember) => shift?.caregivers.find((c) => c.family_member_id === m.id);
  const timesheetsFn = useServerFn(setCaregiverTimesheets);
  const timesheetsOn = (m: FamilyMember) =>
    !!shift?.caregivers.some((c) => c.family_member_id === m.id && c.timesheets_enabled);
  const tsStatus = useTimesheetsStatus();
  const showTimesheets = hasFeature("timesheets") && tsStatus.active;
  const toggleTimesheets = async (m: FamilyMember) => {
    const next = !timesheetsOn(m);
    try {
      await timesheetsFn({ data: { member_id: m.id, enabled: next } });
      await refresh();
      toast.success(`Timesheets ${next ? "on" : "off"} for ${m.name}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update");
    }
  };
  const startFn = useServerFn(setCaregiverTimesheetStart);
  const startOf = (m: FamilyMember) => shift?.caregivers.find((c) => c.family_member_id === m.id)?.timesheet_start_date ?? null;
  const [startEdit, setStartEdit] = useState<{ member: FamilyMember; value: string } | null>(null);
  const saveStart = async () => {
    if (!startEdit) return;
    try {
      await startFn({ data: { member_id: startEdit.member.id, start_date: startEdit.value || null } });
      await refresh();
      void queryClient.invalidateQueries({ queryKey: ["owner-managed-caregivers"] });
      void queryClient.invalidateQueries({ queryKey: ["household-timesheets"] });
      toast.success("Timesheet start date saved");
      setStartEdit(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    }
  };
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY }),
      queryClient.invalidateQueries({ queryKey: ["shift-settings"] }),
      queryClient.invalidateQueries({ queryKey: ["household-access"] }),
    ]);
  };
  const reactivate = async (m: FamilyMember) => {
    try {
      await archiveFn({ data: { member_id: m.id, archived: false } });
      await refresh();
      toast.success(`${m.name} reactivated`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reactivate");
    }
  };

  const card = (member: FamilyMember, actions: React.ReactNode, subtitle: string) => (
    <article
      key={member.id}
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-3xl border border-border-soft bg-card p-4 shadow-soft",
        scope === "family" && "rounded-xl px-3 py-2 shadow-none",
        !member.active && "opacity-60",
      )}
    >
      <span
        className={cn(
          "flex h-11 w-11 items-center justify-center rounded-full text-base font-bold",
          styleForColor(member.color).badge,
        )}
      >
        {member.initial}
      </span>
      <div className="min-w-0">
        <h3 className="truncate text-base font-bold">{member.name}</h3>
        <p className="whitespace-pre-line break-words text-xs font-semibold text-muted-foreground">{subtitle}</p>
      </div>
      {actions}
    </article>
  );

  const paymentLabel = (m: FamilyMember) =>
    m.caregiver_payment_type === "paid" ? "Paid Caregiver" : m.caregiver_payment_type === "unpaid" ? "Unpaid Caregiver" : "Caregiver";
  const calendarSummary = (m: FamilyMember) =>
    hasAccess(m) ? "Calendar · limited caregiver view" : pendingInviteFor(m) ? "Calendar · after they accept" : "Calendar · no access";
  const managed = isOwner && scope !== "family" ? caregivers.find((m) => m.id === managingId) ?? null : null;
  const openFrom = (open: () => void) => { setManagingId(null); open(); };

  const submit = () =>
    runGuardedMutation({
      busy,
      setBusy,
      perform: async () => {
        if (!draft) return;
        const { timesheetsOverridden, caregiver_payment_type, timesheets_enabled, sick_time_enabled, pto_enabled, sickTimeChanged, ptoChanged, ...memberDraft } = draft;
        const leave = caregiverLeavePatch(
          { sick_time_enabled, pto_enabled, sickTimeChanged, ptoChanged },
          !draft.id || shiftQuery.data !== undefined,
        );
        await save({ data: {
          ...memberDraft,
          ...(draft.role === "caregiver" ? {
            caregiver_payment_type,
            ...(!draft.id || timesheetsOverridden ? { timesheets_enabled } : {}),
            ...leave,
          } : {}),
        } });
        await refresh();
        void queryClient.invalidateQueries({ queryKey: ["owner-managed-caregivers"] });
        void queryClient.invalidateQueries({ queryKey: ["timesheets-status"] });
      },
      onSuccess: () => {
        toast.success(draft?.id ? "Family member updated" : "Family member added");
        setDraft(null);
      },
      onError: toast.error,
      errorFallback: "Could not save this family member.",
    });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));

  return (
    <section className="space-y-3">
      {scope !== "caregivers" ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-muted-foreground uppercase">
          <Users className="h-4 w-4" aria-hidden />
          Family members · {activeCount} active
        </h2>
        {isOwner ? (
          <Button
            size="sm"
            variant="secondary"
            className="h-9 rounded-full font-bold"
            onClick={() => setDraft(draftFrom(null))}
          >
            <Plus className="h-4 w-4" />
            Add member
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {family.map((member) =>
          card(
            member,
            isOwner ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-9 rounded-full font-bold"
                onClick={() => setDraft(draftFrom(member, leaveOf(member)))}
              >
                Edit
              </Button>
            ) : null,
            `${member.role.charAt(0).toUpperCase()}${member.role.slice(1)}${member.active ? "" : " · inactive"}`,
          ),
        )}
      </div>
      </> : null}

      {scope !== "family" ? <>
      <div className={cn("flex flex-wrap items-center justify-between gap-2", scope === "all" && "pt-3")}>
        <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-muted-foreground uppercase">
          <UserRound className="h-4 w-4" aria-hidden />
          Caregivers · {caregivers.length} active
        </h2>
        {isOwner ? <Button size="sm" variant="secondary" className="h-9 rounded-full font-bold" onClick={() => setDraft({ ...draftFrom(null), role: "caregiver" })}>
          <Plus className="h-4 w-4" aria-hidden />Add caregiver
        </Button> : null}
        {isOwner && archived.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-9 rounded-full font-bold"
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? "Hide archived" : `Archived (${archived.length})`}
          </Button>
        ) : null}
      </div>
      {caregivers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No active caregivers.</p>
      ) : (
        groupCaregivers(caregivers, (m) => m.caregiver_payment_type).map((group) => (
        <div key={group.key} className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          {group.items.map((member) =>
            card(
              member,
              isOwner ? (
                <Button size="sm" variant="ghost" className="h-9 rounded-full font-bold" aria-label={`Manage ${member.name}`} onClick={() => setManagingId(member.id)}>
                  Manage
                </Button>
              ) : null,
              isOwner
                ? `${member.caregiver_payment_type === "paid" ? "Paid Caregiver" : member.caregiver_payment_type === "unpaid" ? "Unpaid Caregiver" : "Caregiver"}${isDefault(member) ? " · Default" : ""}\n${hasAccess(member) ? `${loginEmail(member) ? `${loginEmail(member)} · ` : ""}Connected` : pendingInviteFor(member) ? "Invitation pending" : "No account"}${showTimesheets ? `\nTimesheets · ${timesheetsOn(member) ? "On" : "Off"}${timesheetsOn(member) && startOf(member) ? ` · from ${new Date(`${startOf(member)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}` : ""}${timesheetsOn(member) && member.timesheet_emails_enabled === false ? " · Timesheet emails off" : ""}` : ""}\n${calendarSummary(member)}`
                : "Caregiver",
            ),
          )}
        </div>
        </div>
        ))
      )}
      {isOwner && showArchived ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {archived.map((member) =>
            card(
              member,
              <div className="flex gap-1">
                <Button size="sm" variant="secondary" className="h-9 rounded-full font-bold" onClick={() => void reactivate(member)}>
                  Reactivate
                </Button>
                <Button size="sm" variant="ghost" className="h-9 rounded-full font-bold text-destructive" onClick={() => setAction({ kind: "delete", member })}>
                  Delete
                </Button>
              </div>,
              "Caregiver · archived",
            ),
          )}
        </div>
      ) : null}
      </> : null}

      {managed ? (
        <Dialog open onOpenChange={(o) => !o && setManagingId(null)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{managed.name}</DialogTitle>
              <DialogDescription>
                {paymentLabel(managed)}{isDefault(managed) ? " · Default babysitter" : ""}
              </DialogDescription>
            </DialogHeader>
            <ManageGroup title="Profile & account">
              <p className="text-sm text-muted-foreground">
                {hasAccess(managed) ? `Connected${loginEmail(managed) ? ` · ${loginEmail(managed)}` : ""}` : pendingInviteFor(managed) ? "Invitation pending" : "No account — can still be scheduled"}
              </p>
              <ManageAction disabled={shiftQuery.isPending} onClick={() => openFrom(() => setDraft(draftFrom(managed, leaveOf(managed))))}>Edit name, color & caregiver type</ManageAction>
              {accessMembership(managed) ? null : (
                <ManageAction onClick={() => openFrom(() => setGiveAccess(managed))}>
                  {pendingInviteFor(managed) ? "Resend sign-in invitation" : "Give sign-in access"}
                </ManageAction>
              )}
            </ManageGroup>
            {accessMembership(managed) ? (
              <ManageGroup title="Role, permissions & calendar access">
                <p className="text-sm text-muted-foreground">Viewer with caregiver limits. Choose which calendars and days they see, and whether they can edit.</p>
                <ManageAction onClick={() => openFrom(() => setEditAccess({ member: managed, membershipId: accessMembership(managed)! }))}>Calendar access & editing</ManageAction>
                <ManageAction onClick={() => openFrom(() => setPreview({ member: managed, membershipId: accessMembership(managed)! }))}>Preview what they see</ManageAction>
                <ManageAction onClick={() => openFrom(() => setRemoveAccess(managed, "viewer"))}>Keep as Viewer</ManageAction>
                <ManageAction onClick={() => openFrom(() => setRemoveAccess(managed))}>Remove app access</ManageAction>
              </ManageGroup>
            ) : (
              <ManageGroup title="Role, permissions & calendar access">
                <p className="text-sm text-muted-foreground">No calendar access until they have a sign-in. You can still assign them shifts.</p>
              </ManageGroup>
            )}
            {showTimesheets ? (
              <ManageGroup title="Timesheets">
                <p className="text-sm text-muted-foreground">
                  {timesheetsOn(managed) ? `On${hasAccess(managed) ? " · caregiver submits" : " · you manage their time cards"}` : "Off"}
                  {timesheetsOn(managed) && startOf(managed) ? ` · from ${startOf(managed)}` : ""}
                </p>
                <ManageAction onClick={() => void toggleTimesheets(managed)}>{timesheetsOn(managed) ? "Turn Timesheets off" : "Turn Timesheets on"}</ManageAction>
                <ManageAction onClick={() => openFrom(() => setStartEdit({ member: managed, value: startOf(managed) ?? "" }))}>Timesheet start date</ManageAction>
              </ManageGroup>
            ) : null}
            {showTimesheets && timesheetsOn(managed) && hasAccess(managed) ? (
              <ManageGroup title="Communication">
                <p className="text-sm text-muted-foreground">
                  Timesheet emails {managed.timesheet_emails_enabled === false ? "turned off by the caregiver" : "on"}. Caregivers choose their own timesheet emails and alerts in their Settings.
                </p>
              </ManageGroup>
            ) : null}
            <ManageGroup title="Remove">
              <ManageAction onClick={() => openFrom(() => setAction({ kind: "archive", member: managed }))}>Archive</ManageAction>
              <ManageAction destructive onClick={() => openFrom(() => setAction({ kind: "delete", member: managed }))}>Delete</ManageAction>
            </ManageGroup>
          </DialogContent>
        </Dialog>
      ) : null}

      <Dialog open={!!startEdit} onOpenChange={(o) => !o && setStartEdit(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Timesheet start date</DialogTitle>
            <DialogDescription>
              Pay periods ending before this date won't be shown as open work for {startEdit?.member.name}. Leave empty for no limit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="ts-start-date">Start date</Label>
            <Input id="ts-start-date" type="date" value={startEdit?.value ?? ""} onChange={(e) => startEdit && setStartEdit({ ...startEdit, value: e.target.value })} />
          </div>
          <DialogFooter className="grid grid-cols-2 gap-2 sm:flex">
            <Button variant="outline" onClick={() => setStartEdit(null)}>Cancel</Button>
            <Button onClick={() => void saveStart()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!removeAccess} onOpenChange={(o) => !o && !removing && setRemoveAccess(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            {accessMode === "viewer" ? (
              <>
                <AlertDialogTitle>
                  Keep {removeAccess && loginEmail(removeAccess) ? loginEmail(removeAccess) : "this login"} as a Viewer?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This will remove their caregiver access and restrictions, but they will continue to have
                  normal Viewer access to this household. {removeAccess?.name} will remain a caregiver.
                </AlertDialogDescription>
              </>
            ) : (
              <>
                <AlertDialogTitle>Remove app access for {removeAccess?.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {removeAccess?.name} will remain a caregiver and can still be assigned to shifts, but
                  {removeAccess && loginEmail(removeAccess) ? ` ${loginEmail(removeAccess)}` : " this login"} will no longer be able to access your household.
                </AlertDialogDescription>
              </>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={removing}
              onClick={(e) => {
                e.preventDefault();
                const m = removeAccess;
                if (!m) return;
                void runGuardedMutation({
                  busy: removing,
                  setBusy: setRemoving,
                  perform: async () => {
                    if (accessMode === "viewer") {
                      await keepViewerFn({ data: { member_id: m.id } });
                      await Promise.all([refresh(), invalidateAccessQueries(queryClient)]);
                      return;
                    }
                    await removeAccessFn({ data: { member_id: m.id } });
                    await Promise.all([
                      refresh(),
                      queryClient.invalidateQueries({ queryKey: BABYSITTER_SETUP_KEY }),
                      queryClient.invalidateQueries({ queryKey: IS_CAREGIVER_KEY }),
                    ]);
                  },
                  onSuccess: () => {
                    toast.success(accessMode === "viewer" ? `${m.name}'s login is now a Viewer` : `App access removed for ${m.name}`);
                    setRemoveAccess(null);
                  },
                  onError: toast.error,
                  errorFallback: "Could not remove app access.",
                });
              }}
            >
              {removing ? "Saving…" : accessMode === "viewer" ? "Keep as Viewer" : "Remove app access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <GiveSignInAccessDialog member={giveAccess} onClose={() => setGiveAccess(null)} onSent={refresh} />
      <CaregiverPreviewDialog
        membershipId={preview?.membershipId ?? null}
        name={preview?.member.name ?? ""}
        onClose={() => setPreview(null)}
      />
      {editAccess ? (
        <BabysitterAccessDialog
          open
          onOpenChange={(o) => !o && setEditAccess(null)}
          membershipId={editAccess.membershipId}
          label={editAccess.member.name}
          linkedMemberId={editAccess.member.id}
          loginEmail={loginEmail(editAccess.member)}
          onSaved={() => void refresh()}
        />
      ) : null}
      <CaregiverActionDialog
        action={action}
        onClose={() => setAction(null)}
        needsDefault={action ? isDefault(action.member) : false}
        otherCaregivers={(shift?.caregivers ?? []).filter((c) => c.family_member_id !== action?.member.id)}
        onArchive={async (m, nd) => {
          await archiveFn({ data: { member_id: m.id, archived: true, ...(nd !== undefined ? { new_default: nd } : {}) } });
          await refresh();
          toast.success(`${m.name} archived`);
        }}
        onDelete={async (m, mode, nd) => {
          await deleteFn({ data: { member_id: m.id, mode, confirm: mode === "erase" ? "DELETE" : "", ...(nd !== undefined ? { new_default: nd } : {}) } });
          await refresh();
          toast.success(`${m.name} removed`);
        }}
      />

      <Dialog open={draft !== null} onOpenChange={(next) => (next ? null : setDraft(null))}>
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.role === "caregiver" ? (draft.id ? "Edit caregiver" : "Add caregiver") : draft?.id ? "Edit family member" : "Add family member"}</DialogTitle>
            <DialogDescription>
              Member colors are used for the small initial badge and stay separate from category
              colors.
            </DialogDescription>
          </DialogHeader>

          {draft ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="member-name">Name</Label>
                <Input
                  id="member-name"
                  value={draft.name}
                  onChange={(e) => set("name", e.target.value)}
                  className="h-11 rounded-xl"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="member-initial">Initial</Label>
                <Input
                  id="member-initial"
                  value={draft.initial}
                  maxLength={2}
                  onChange={(e) => set("initial", e.target.value.toUpperCase())}
                  className="h-11 w-24 rounded-xl"
                />
              </div>
              <div className="space-y-2">
                <Label>Color</Label>
                <div className="flex flex-wrap gap-2">
                  {MEMBER_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      aria-pressed={draft.color === color}
                      onClick={() => set("color", color)}
                      className={cn(
                        "h-9 w-9 rounded-full transition-all",
                        styleForColor(color).dot,
                        draft.color === color ? "ring-2 ring-primary ring-offset-2" : "opacity-70",
                      )}
                    />
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Role</Label>
                <Select value={draft.role} onValueChange={(v) => set("role", v)}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {draft.role === "caregiver" ? <>
                <div className="space-y-1.5">
                  <Label htmlFor="caregiver-payment-type">Caregiver type</Label>
                  <Select value={draft.caregiver_payment_type ?? ""} onValueChange={(value) => {
                    if (value !== "paid" && value !== "unpaid") return;
                    setDraft((previous) => previous ? {
                      ...previous, caregiver_payment_type: value,
                      ...(!previous.id && !previous.timesheetsOverridden ? { timesheets_enabled: value === "paid" } : {}),
                    } : previous);
                  }}>
                    <SelectTrigger id="caregiver-payment-type" className="h-11 rounded-xl"><SelectValue placeholder="Choose caregiver type" /></SelectTrigger>
                    <SelectContent><SelectItem value="paid">Paid Caregiver</SelectItem><SelectItem value="unpaid">Unpaid Caregiver</SelectItem></SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">Unpaid caregivers may include grandparents, relatives and friends.</p>
                </div>
                {hasFeature("timesheets") ? <div className="flex items-center justify-between rounded-xl bg-surface-muted px-3 py-2.5">
                  <Label htmlFor="caregiver-timesheets" className="font-semibold">Timesheets</Label>
                  <Switch id="caregiver-timesheets" checked={draft.timesheets_enabled} onCheckedChange={(enabled) => setDraft((previous) => previous ? { ...previous, timesheets_enabled: enabled, timesheetsOverridden: true } : previous)} />
                </div> : null}
                {hasFeature("timesheets") && draft.timesheets_enabled ? <div className="space-y-2 rounded-xl bg-surface-muted px-3 py-2.5">
                  <p className="text-xs text-muted-foreground">Paid leave this caregiver can record on a timesheet.</p>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="caregiver-sick-time" className="font-semibold">Sick Time</Label>
                    <Switch id="caregiver-sick-time" disabled={!!draft.id && !shiftQuery.data} checked={draft.sick_time_enabled} onCheckedChange={(on) => setDraft((previous) => previous ? { ...previous, sick_time_enabled: on, sickTimeChanged: true } : previous)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="caregiver-pto" className="font-semibold">PTO</Label>
                    <Switch id="caregiver-pto" disabled={!!draft.id && !shiftQuery.data} checked={draft.pto_enabled} onCheckedChange={(on) => setDraft((previous) => previous ? { ...previous, pto_enabled: on, ptoChanged: true } : previous)} />
                  </div>
                </div> : null}
              </> : null}
              <div className="flex items-center justify-between rounded-xl bg-surface-muted px-3 py-2.5">
                <div className="min-w-0 pr-3">
                  <Label htmlFor="member-active" className="font-semibold">
                    Active
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Turn off to archive someone. Past events keep their assignment.
                  </p>
                </div>
                <Switch
                  id="member-active"
                  checked={draft.active}
                  onCheckedChange={(v) => set("active", v)}
                />
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button
              variant="ghost"
              className="h-11 rounded-full"
              onClick={() => setDraft(null)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              className="h-11 rounded-full px-6 font-bold"
              onClick={() => void submit()}
              disabled={busy || (draft !== null && draft.role === "caregiver" && !!draft.id && shiftQuery.isPending)}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function CaregiverActionDialog({
  action,
  onClose,
  needsDefault,
  otherCaregivers,
  onArchive,
  onDelete,
}: {
  action: { kind: "archive" | "delete"; member: FamilyMember } | null;
  onClose: () => void;
  needsDefault: boolean;
  otherCaregivers: { family_member_id: string; name: string }[];
  onArchive: (m: FamilyMember, newDefault: string | null | undefined) => Promise<void>;
  onDelete: (m: FamilyMember, mode: "preserve" | "erase", newDefault: string | null | undefined) => Promise<void>;
}) {
  const [mode, setMode] = useState<"preserve" | "erase">("preserve");
  const [nextDefault, setNextDefault] = useState<string>("none");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const m = action?.member;
  const reset = () => {
    setMode("preserve");
    setNextDefault("none");
    setTyped("");
  };
  const nd = needsDefault ? (nextDefault === "none" ? null : nextDefault) : undefined;
  const blocked = action?.kind === "delete" && mode === "erase" && typed.trim().toUpperCase() !== "DELETE";

  const run = async () => {
    if (!action || !m) return;
    setBusy(true);
    try {
      if (action.kind === "archive") await onArchive(m, nd);
      else await onDelete(m, mode, nd);
      reset();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!action} onOpenChange={(o) => (o ? null : (reset(), onClose()))}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{action?.kind === "archive" ? `Archive ${m?.name}?` : `Delete ${m?.name}?`}</DialogTitle>
          <DialogDescription>
            {action?.kind === "archive"
              ? "They'll be hidden from babysitter choices and their calendar access is removed now. Past shifts stay linked to them. You can reactivate them later and invite them again."
              : "Choose how to remove this caregiver. Shared calendar events are never deleted."}
          </DialogDescription>
        </DialogHeader>

        {action?.kind === "delete" ? (
          <div className="space-y-2">
            {([
              ["preserve", "Preserve previous events", "Past shifts stay linked to them for records and future timesheets. Their access to this household is removed."],
              ["erase", "Remove completely", "Clears them from all past and future shifts and events, and removes their access. This can't be undone."],
            ] as const).map(([id, title, body]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                aria-pressed={mode === id}
                className={cn(
                  "w-full rounded-2xl border p-3 text-left",
                  mode === id ? "border-primary bg-surface-muted" : "border-border-soft",
                )}
              >
                <p className="text-sm font-bold">{title}</p>
                <p className="text-xs text-muted-foreground">{body}</p>
              </button>
            ))}
            {mode === "erase" ? (
              <div className="space-y-1.5">
                <Label htmlFor="erase-confirm">Type DELETE to confirm</Label>
                <Input id="erase-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} className="h-11 rounded-xl" />
              </div>
            ) : null}
          </div>
        ) : null}

        {needsDefault ? (
          <div className="space-y-1.5">
            <Label>{m?.name} is the default babysitter. New default</Label>
            <Select value={nextDefault} onValueChange={setNextDefault}>
              <SelectTrigger className="h-11 rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No default</SelectItem>
                {otherCaregivers.map((c) => (
                  <SelectItem key={c.family_member_id} value={c.family_member_id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" className="h-11 rounded-full" onClick={() => (reset(), onClose())} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={action?.kind === "delete" ? "destructive" : "default"}
            className="h-11 rounded-full px-6 font-bold"
            onClick={() => void run()}
            disabled={busy || blocked}
          >
            {busy ? "Working…" : action?.kind === "archive" ? "Archive" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Sends a babysitter invitation bound to this existing caregiver record. */
function GiveSignInAccessDialog({
  member,
  onClose,
  onSent,
}: {
  member: FamilyMember | null;
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const setup = useBabysitterSetup(Boolean(member));
  const invite = useServerFn(inviteHouseholdUser);
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [scope, setScope] = useState<"shift_days_only" | "all_permitted">("shift_days_only");
  const [calendarIds, setCalendarIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setEmail("");
    setScope("shift_days_only");
    setCalendarIds([]);
    onClose();
  };

  const send = async () => {
    if (!member) return;
    setBusy(true);
    try {
      const res = await invite({
        data: {
          email,
          role: "viewer",
          babysitter: { family_member_id: member.id, date_scope: scope, calendar_ids: calendarIds },
        },
      });
      await queryClient.invalidateQueries({ queryKey: BABYSITTER_SETUP_KEY });
      await onSent();
      toast.success(res.emailed ? `Invitation sent to ${email}` : "Invitation created — copy the link from Household access");
      close();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send invitation");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(member)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Give sign-in access · {member?.name}</DialogTitle>
          <DialogDescription>
            They'll create an account or sign in, and it links to this caregiver.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="caregiver-invite-email">Caregiver email</Label>
            <Input
              id="caregiver-invite-email"
              type="email"
              autoComplete="off"
              className="h-11 rounded-xl"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <BabysitterConfigFields
            hideMember
            setup={setup.data}
            memberId={member?.id ?? ""}
            setMemberId={() => {}}
            scope={scope}
            setScope={setScope}
            calendarIds={calendarIds}
            setCalendarIds={setCalendarIds}
          />
        </div>
        <DialogFooter>
          <Button
            type="button"
            className="h-11 w-full rounded-full font-bold"
            disabled={busy || !email.trim()}
            onClick={() => void send()}
          >
            Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ManageGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border-soft pt-3 first-of-type:border-t-0 first-of-type:pt-0">
      <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function ManageAction({ onClick, disabled, destructive, children }: { onClick: () => void; disabled?: boolean; destructive?: boolean; children: React.ReactNode }) {
  return (
    <Button type="button" variant="outline" onClick={onClick} disabled={disabled} className={cn("h-10 w-full justify-start rounded-xl", destructive && "text-destructive")}>
      {children}
    </Button>
  );
}
