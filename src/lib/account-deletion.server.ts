/**
 * Apple-compliant in-app account deletion.
 *
 * Server-only. Callers pass the authenticated user id from requireSupabaseAuth
 * and a service-role client; the browser never supplies a user id.
 *
 * Per household the deleting user belongs to:
 *  - not an owner, or another owner exists  -> remove only their membership
 *  - sole owner with other members          -> require a transfer target, promote
 *                                              them to owner, then remove membership
 *  - sole owner and sole member             -> require explicit household-delete
 *                                              confirmation, then delete the family
 *                                              (existing cascades remove its data)
 */

type Res = { data: any; error: any };
export type DeletionDb = {
  from: (table: string) => any;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<Res>;
  auth: {
    admin: {
      updateUserById: (id: string, attrs: { ban_duration: string }) => Promise<{
        data?: { user: { banned_until?: string | null } | null };
        error: any;
      }>;
      getUserById: (id: string) => Promise<{ data: { user: { email?: string | null; banned_until?: string | null } | null }; error?: any }>;
      deleteUser: (id: string) => Promise<{ error: any }>;
    };
  };
};

export type HouseholdDeletionAction =
  | { kind: "leave" }
  | { kind: "needs_transfer"; candidates: { user_id: string; label: string }[] }
  | { kind: "transfer"; to_user_id: string }
  | { kind: "delete_household" }
  | { kind: "needs_delete_confirmation" };

export interface HouseholdDeletionPlan {
  family_id: string;
  family_name: string;
  role: string;
  action: HouseholdDeletionAction;
}

export interface DeletionRequest {
  /** family_id -> user_id of the member to promote to owner */
  transfers?: Record<string, string> | undefined;
  /** family_ids the user explicitly confirmed deleting (sole member only) */
  delete_households?: string[] | undefined;
}

function check(res: Res, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message ?? res.error}`);
  return res.data;
}

async function labelFor(db: DeletionDb, userId: string): Promise<string> {
  const p = await db.from("profiles").select("display_name").eq("id", userId).maybeSingle();
  const name = p.data?.display_name;
  if (name) return name;
  const u = await db.auth.admin.getUserById(userId);
  return u.data.user?.email ?? "Household member";
}

/** Builds the per-household plan. Never mutates. */
export async function planAccountDeletion(
  db: DeletionDb,
  userId: string,
  request: DeletionRequest = {},
): Promise<HouseholdDeletionPlan[]> {
  const mine = check(
    await db.from("family_users").select("family_id, role, families(name)").eq("user_id", userId),
    "load memberships",
  ) as { family_id: string; role: string; families: { name: string } | null }[];

  const plans: HouseholdDeletionPlan[] = [];
  for (const m of mine) {
    const others = check(
      await db
        .from("family_users")
        .select("user_id, role")
        .eq("family_id", m.family_id)
        .neq("user_id", userId),
      "load household members",
    ) as { user_id: string; role: string }[];
    const base = { family_id: m.family_id, family_name: m.families?.name ?? "Household", role: m.role };

    if (m.role !== "owner" || others.some((o) => o.role === "owner")) {
      plans.push({ ...base, action: { kind: "leave" } });
      continue;
    }
    if (others.length === 0) {
      const confirmed = request.delete_households?.includes(m.family_id);
      plans.push({ ...base, action: confirmed ? { kind: "delete_household" } : { kind: "needs_delete_confirmation" } });
      continue;
    }
    const target = request.transfers?.[m.family_id];
    if (target && target !== userId && others.some((o) => o.user_id === target)) {
      plans.push({ ...base, action: { kind: "transfer", to_user_id: target } });
      continue;
    }
    const candidates = await Promise.all(
      others.map(async (o) => ({ user_id: o.user_id, label: await labelFor(db, o.user_id) })),
    );
    plans.push({ ...base, action: { kind: "needs_transfer", candidates } });
  }
  return plans;
}

export function isPlanReady(plans: HouseholdDeletionPlan[]): boolean {
  return plans.every(
    (p) => p.action.kind === "leave" || p.action.kind === "transfer" || p.action.kind === "delete_household",
  );
}

export interface DeleteAccountOptions {
  cleanupPersonalGoogle?: (userId: string, attemptId: string) => Promise<number | void>;
  /** Reads a household's Google connection key (held in memory only). */
  readGoogleKey?: (familyId: string) => Promise<string | null>;
  /** Revokes a Google connection remotely, given its key. */
  revokeGoogle?: (connectionKey: string) => Promise<unknown>;
  /** Revokes Apple only for this committed attempt; unsavable retries stop final Auth deletion. */
  revokeApple?: (userId: string, attemptId: string) => Promise<{ manual_revocation_required: boolean } | void>;
}

export type DeleteAccountResult =
  | { ok: true; google_revoke_failures: number; apple_manual_revocation_required?: boolean }
  | { ok: false; plans: HouseholdDeletionPlan[] }
  | { ok: false; pending: true; apple_manual_revocation_required?: boolean };

const BAN = "876000h"; // ~100 years; the account is about to be deleted

async function setJob(db: DeletionDb, userId: string, patch: Record<string, unknown>, attemptId?: string) {
  if (!attemptId) {
    const res = await db.from("account_deletion_jobs").upsert({ user_id: userId, ...patch }, { onConflict: "user_id" });
    if (res.error) throw new Error(`record deletion job: ${sanitize(res.error)}`);
    return;
  }
  const res = await db.from("account_deletion_jobs").update(patch)
    .eq("user_id", userId).eq("attempt_id", attemptId).select("user_id");
  if (res.error) throw new Error(`record deletion job: ${sanitize(res.error)}`);
  if (!res.data?.length) throw new Error("Account deletion attempt changed; stopped the superseded attempt");
}

async function assertDeletionAttempt(db: DeletionDb, userId: string, attemptId: string): Promise<void> {
  const res = await db.from("account_deletion_jobs").select("status, attempt_id").eq("user_id", userId).maybeSingle();
  if (res.error || res.data?.status !== "data_removed" || res.data?.attempt_id !== attemptId) {
    throw new Error("Account deletion attempt changed; stopped the superseded attempt");
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), ms); })])
    .finally(() => clearTimeout(timer));
}

const MAX_ATTEMPTS = 50;
/** An attempt older than this with no running database step is abandoned. */
const LEASE_MS = 15 * 60 * 1000;

/** True only when Auth's ban exactly matches the expiry returned for this attempt. */
export function deletionOwnsBan(
  job: { ban_provenance?: string | null; deletion_ban_expires_at?: string | null },
  bannedUntil: string | null | undefined,
): boolean {
  if (job.ban_provenance !== "deletion" || !job.deletion_ban_expires_at || !bannedUntil) return false;
  const preciseInstant = (value: string): bigint | null => {
    const match = /^(.*T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
    if (!match) return null;
    const seconds = Date.parse(`${match[1]}${match[3]}`);
    return Number.isFinite(seconds) ? BigInt(seconds) * 1_000_000n + BigInt((match[2] ?? "").padEnd(9, "0")) : null;
  };
  const expected = preciseInstant(job.deletion_ban_expires_at);
  return expected !== null && preciseInstant(bannedUntil) === expected;
}

function isBanned(until: string | null | undefined): boolean {
  return Boolean(until && new Date(until).getTime() > Date.now());
}

type RolledBackJob = {
  user_id: string;
  status: string;
  sign_in_restored: boolean;
  ban_provenance: string | null;
  deletion_ban_applied_at: string | null;
  deletion_ban_expires_at: string | null;
};
const JOB_COLS = "user_id, status, sign_in_restored, ban_provenance, deletion_ban_applied_at, deletion_ban_expires_at";

export type RestorationReason =
  | "deletion_ban_lifted"
  | "preexisting_ban_preserved"
  | "superseded_ban_preserved"
  | "user_not_banned"
  | "user_not_found"
  | "manual_operator_restore";

function isRestorationReason(value: unknown): value is RestorationReason {
  return ["deletion_ban_lifted", "superseded_ban_preserved", "user_not_banned", "user_not_found", "manual_operator_restore"].includes(String(value));
}

async function markRestored(
  db: DeletionDb,
  userId: string,
  reason: RestorationReason,
  patch: Record<string, unknown> = {},
) {
  const res = await db
    .from("account_deletion_jobs")
    .update({
      sign_in_restored: true,
      sign_in_restored_at: new Date().toISOString(),
      restoration_reason: sanitize(reason),
      ...patch,
    })
    .eq("user_id", userId)
    .eq("status", "rolled_back");
  if (res.error) throw new Error(`record deletion recovery: ${sanitize(res.error)}`);
}

/**
 * Recovers abandoned "pending" jobs, then restores sign-in for rolled-back
 * jobs awaiting it (sign_in_restored = false). Sign-in is restored only when
 * the job is still rolled_back (rechecked) and the ban exactly matches Auth's
 * recorded response for this deletion attempt. Preexisting and superseding bans
 * are never touched. Legacy or incomplete jobs without an exact recorded expiry
 * remain banned and surface an unresolved-ownership error for operator review.
 * Individual failures are reported after both batches finish, never blocking
 * recovery of the other jobs selected for this run.
 * Legacy jobs with sign_in_restored = true are never unbanned automatically;
 * see listLegacyRecoveryCandidates / restoreLegacyRolledBackSignIn.
 */
export async function recoverStalePendingDeletions(
  db: DeletionDb,
  onlyUserId?: string,
): Promise<{ recovered: number; restored: number }> {
  let q = db.from("account_deletion_jobs").select("user_id").eq("status", "pending");
  if (onlyUserId) q = q.eq("user_id", onlyUserId);
  const { data, error } = await q.limit(20);
  if (error) throw new Error(`load pending jobs: ${sanitize(error)}`);
  const failures: string[] = [];
  let recovered = 0;
  for (const job of (data ?? []) as { user_id: string }[]) {
    try {
      const r = await db.rpc("recover_stale_account_deletion", { _user_id: job.user_id });
      if (r.error) throw new Error(`record deletion recovery: ${sanitize(r.error)}`);
      if (r.data === "rolled_back") recovered += 1;
    } catch (failure) {
      failures.push(sanitize(failure));
    }
  }
  let rq = db
    .from("account_deletion_jobs")
    .select("user_id")
    .eq("status", "rolled_back")
    .eq("sign_in_restored", false);
  if (onlyUserId) rq = rq.eq("user_id", onlyUserId);
  const pendingRestore = await rq.limit(20);
  if (pendingRestore.error) throw new Error(`load rolled-back jobs: ${sanitize(pendingRestore.error)}`);
  let restored = 0;
  for (const { user_id } of (pendingRestore.data ?? []) as { user_id: string }[]) {
    try {
      // Recheck immediately before acting.
      const fresh = await db.from("account_deletion_jobs").select(JOB_COLS).eq("user_id", user_id).maybeSingle();
      const job = fresh.data as RolledBackJob | null;
      if (fresh.error || !job || job.status !== "rolled_back" || job.sign_in_restored) continue;
      if (job.ban_provenance === "preexisting" || job.ban_provenance === "superseded") {
        // Nothing of ours to lift.
        await markRestored(db, user_id, job.ban_provenance === "preexisting" ? "preexisting_ban_preserved" : "superseded_ban_preserved");
        continue;
      }
      const u = await db.auth.admin.getUserById(user_id);
      if (u.error && isUserNotFound(u.error)) { await markRestored(db, user_id, "user_not_found"); continue; }
      if (u.error) continue;
      const until = u.data?.user?.banned_until;
      if (!isBanned(until)) { await markRestored(db, user_id, "user_not_banned"); continue; }
      if (job.ban_provenance !== "deletion" || !Number.isFinite(Date.parse(job.deletion_ban_expires_at ?? ""))) {
        throw new Error("deletion ban ownership unresolved");
      }
      if (!deletionOwnsBan(job, until)) {
        // A different exact expiry proves the deletion ban was replaced.
        await markRestored(db, user_id, "superseded_ban_preserved", { ban_provenance: "superseded" });
        continue;
      }
      const un = await db.rpc("restore_account_deletion_ban", { _user_id: user_id, _expected_expires_at: job.deletion_ban_expires_at });
      if (un.error) throw new Error(`restore deletion ban: ${sanitize(un.error)}`);
      if (!isRestorationReason(un.data)) throw new Error("deletion ban ownership unresolved");
      await markRestored(db, user_id, un.data, un.data === "superseded_ban_preserved" ? { ban_provenance: "superseded" } : {});
      if (un.data === "deletion_ban_lifted") restored += 1;
    } catch (failure) {
      failures.push(sanitize(failure));
    }
  }
  // Keep unresolved ownership and failed writes visible to the scheduler/caller,
  // but only after allowing unrelated accounts to recover.
  if (failures.length) throw new Error(`Deletion recovery incomplete: ${failures.join("; ")}`);
  return { recovered, restored };
}

/**
 * Read-only operator helper: legacy rolled-back jobs marked restored, without
 * ban provenance, whose Auth user is still banned. Never unbans.
 */
export async function listLegacyRecoveryCandidates(
  db: DeletionDb,
): Promise<{ user_id: string; banned_until: string }[]> {
  const res = await db
    .from("account_deletion_jobs")
    .select(JOB_COLS)
    .eq("status", "rolled_back")
    .eq("sign_in_restored", true)
    .is("ban_provenance", null)
    .limit(100);
  if (res.error) throw new Error(`load legacy jobs: ${sanitize(res.error)}`);
  const out: { user_id: string; banned_until: string }[] = [];
  for (const job of (res.data ?? []) as RolledBackJob[]) {
    const u = await db.auth.admin.getUserById(job.user_id);
    const until = u.data?.user?.banned_until;
    if (!u.error && until && isBanned(until)) out.push({ user_id: job.user_id, banned_until: until });
  }
  return out;
}

/**
 * Manual, operator-confirmed restore for one legacy candidate after its ban
 * provenance was reviewed. Refuses anything that is not a legacy rolled-back job.
 */
export async function restoreLegacyRolledBackSignIn(
  db: DeletionDb,
  userId: string,
): Promise<{ restored: boolean; reason?: string }> {
  const fresh = await db.from("account_deletion_jobs").select(JOB_COLS).eq("user_id", userId).maybeSingle();
  const job = fresh.data as RolledBackJob | null;
  if (fresh.error || !job) return { restored: false, reason: "no_job" };
  if (job.status !== "rolled_back") return { restored: false, reason: "not_rolled_back" };
  if (job.ban_provenance !== null) return { restored: false, reason: "not_legacy" };
  const u = await db.auth.admin.getUserById(userId);
  if (u.error) return { restored: false, reason: "auth_lookup_failed" };
  if (!isBanned(u.data?.user?.banned_until)) return { restored: false, reason: "not_banned" };
  // Retired: without recorded ownership a legacy ban cannot be lifted safely.
  return { restored: false, reason: "retired" };
}

/** Short, credential-free failure text safe to store. */
export function sanitize(value: unknown): string {
  return String((value as any)?.message ?? value ?? "unknown")
    .replace(/(eyJ[\w-]+\.[\w-]+\.[\w-]+)|(sb_[a-z]+_[\w-]+)|(Bearer\s+\S+)/gi, "[redacted]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .slice(0, 200);
}

function isUserNotFound(error: any): boolean {
  return error?.status === 404 || /not.?found/i.test(String(error?.message ?? ""));
}

/**
 * Flow (each step is safe to repeat):
 *  1. Preflight plan (UX only; the database step re-validates under lock).
 *  2. Record a deletion job and block new sign-ins for the account.
 *  3. Read Google keys of households to be deleted into memory.
 *  4. One database transaction: lock households, re-check owners/members,
 *     transfer/remove/delete, clean personal rows. On refusal or error nothing
 *     changed, so sign-in is unblocked and the user sees the reason.
 *  5. Best-effort remote Google revoke with the in-memory keys (local
 *     credentials are already gone via cascade; failures are only counted).
 *  6. Delete the auth user. If that fails, the account stays blocked and the
 *     job stays "data_removed" for the scheduled retry.
 */
export async function deleteAccount(
  db: DeletionDb,
  userId: string,
  request: DeletionRequest,
  options: DeleteAccountOptions = {},
): Promise<DeleteAccountResult> {
  const plans = await planAccountDeletion(db, userId, request);
  if (!isPlanReady(plans)) return { ok: false, plans };

  const before = (await db.auth.admin.getUserById(userId)).data.user;
  const email = before?.email ?? null;
  const priorBan = isBanned(before?.banned_until) ? before!.banned_until! : null;
  const appliedAt = new Date().toISOString();
  const attemptId = crypto.randomUUID();
  await setJob(db, userId, {
    status: "pending",
    last_error: null,
    attempt_id: attemptId,
    lease_expires_at: new Date(Date.now() + LEASE_MS).toISOString(),
    sign_in_restored: true,
    rolled_back_at: null,
    sign_in_restored_at: null,
    restoration_reason: null,
    completed_at: null,
    ban_provenance: priorBan ? "preexisting" : "deletion",
    deletion_ban_applied_at: priorBan ? null : appliedAt,
    deletion_ban_expires_at: null,
    prior_banned_until: priorBan,
    personal_google_cleanup_finished: false,
    personal_google_cleanup_attempt_id: null,
  });
  if (!priorBan) {
    // Only block sign-in when no ban exists; an existing ban is never replaced.
    const ban = await db.auth.admin.updateUserById(userId, { ban_duration: BAN });
    if (ban.error) throw new Error(`block sign-in: ${ban.error.message ?? ban.error}`);
    const deletionBanExpiresAt = ban.data?.user?.banned_until ?? null;
    if (!Number.isFinite(Date.parse(deletionBanExpiresAt ?? ""))) {
      await setJob(db, userId, {
        status: "rolled_back",
        last_error: "deletion ban ownership unresolved",
        rolled_back_at: new Date().toISOString(),
        lease_expires_at: null,
        sign_in_restored: false,
      }, attemptId);
      throw new Error("Could not delete your account safely. Please try again later.");
    }
    // Persist Auth's exact response; scheduled recovery must never infer ownership from time windows.
    await setJob(db, userId, { deletion_ban_expires_at: deletionBanExpiresAt }, attemptId);
  }

  const unblock = async (reason: string) => {
    const rolledBack = (restoredBy: RestorationReason | null, extra: Record<string, unknown> = {}) => {
      const now = new Date().toISOString();
      return setJob(db, userId, {
        status: "rolled_back",
        last_error: sanitize(reason),
        rolled_back_at: now,
        lease_expires_at: null,
        sign_in_restored: restoredBy !== null,
        sign_in_restored_at: restoredBy ? now : null,
        restoration_reason: restoredBy ? sanitize(restoredBy) : null,
        ...extra,
      }, attemptId);
    };
    if (priorBan) return rolledBack("preexisting_ban_preserved");
    // Lift only the ban this attempt applied (same check as scheduled recovery).
    const cur = await db.auth.admin.getUserById(userId).catch((e) => ({ data: { user: null }, error: e }));
    if (cur.error || !cur.data?.user) return rolledBack(null);
    const until = cur.data?.user?.banned_until;
    if (!isBanned(until)) return rolledBack("user_not_banned");
    const ownedJob = await db
      .from("account_deletion_jobs")
      .select("deletion_ban_expires_at")
      .eq("user_id", userId)
      .maybeSingle();
    const deletionBanExpiresAt = ownedJob.data?.deletion_ban_expires_at as string | null | undefined;
    if (ownedJob.error || !deletionBanExpiresAt || !Number.isFinite(Date.parse(deletionBanExpiresAt))) {
      return rolledBack(null, { last_error: "deletion ban ownership unresolved" });
    }
    if (!deletionOwnsBan({ ban_provenance: "deletion", deletion_ban_expires_at: deletionBanExpiresAt }, until)) {
      return rolledBack("superseded_ban_preserved", { ban_provenance: "superseded" });
    }
    // Record restoration only when Auth confirmed it; otherwise the recovery
    // worker retries the unban (no data cleanup is repeated for rolled_back).
    await rolledBack(null);
    const un = await db.rpc("restore_account_deletion_ban", { _user_id: userId, _expected_expires_at: deletionBanExpiresAt }).catch((e) => ({ data: null, error: e }));
    if (un.error || !isRestorationReason(un.data)) return;
    return markRestored(db, userId, un.data, un.data === "superseded_ban_preserved" ? { ban_provenance: "superseded" } : {});
  };

  const keys: string[] = [];
  let failures = 0;
  if (options.readGoogleKey) {
    for (const p of plans) {
      if (p.action.kind !== "delete_household") continue;
      try {
        const k = await options.readGoogleKey(p.family_id);
        if (k) keys.push(k);
      } catch (error) {
        console.error("[account-deletion] could not read google key", error);
      }
    }
  }

  let rpc: Res;
  try {
    rpc = await db.rpc("delete_account_data", {
      _user_id: userId,
      _email: email,
      _transfers: request.transfers ?? {},
      _delete_households: request.delete_households ?? [],
      _attempt_id: attemptId,
    });
  } catch (error) {
    await unblock(String((error as Error)?.message ?? error));
    throw error;
  }
  if (rpc.error) {
    await unblock(String(rpc.error.message ?? rpc.error));
    throw new Error("Could not delete your account. Nothing was changed; please try again.");
  }
  if (!rpc.data?.ok) {
    await unblock(String(rpc.data?.reason ?? "refused"));
    return { ok: false, plans: await planAccountDeletion(db, userId, request) };
  }

  // Destructive personal cleanup only after the household transaction committed this attempt.
  if (options.cleanupPersonalGoogle) {
    try { failures += (await options.cleanupPersonalGoogle(userId, attemptId)) ?? 0; }
    catch (error) {
      await setJob(db, userId, { last_error: sanitize(error) }, attemptId);
      return { ok: false, pending: true };
    }
  }

  if (options.revokeGoogle) {
    await assertDeletionAttempt(db, userId, attemptId);
    for (const key of keys) {
      try {
        await withTimeout(Promise.resolve(options.revokeGoogle(key)), 8000);
      } catch (error) {
        failures += 1;
        console.error("[account-deletion] google remote revoke failed", error);
      }
    }
  }
  keys.length = 0;

  let appleManual = false;
  if (options.revokeApple) {
    try {
      await assertDeletionAttempt(db, userId, attemptId);
      const apple = await withTimeout(options.revokeApple(userId, attemptId), 8000);
      appleManual = apple?.manual_revocation_required ?? false;
    } catch (error) {
      // In particular, an unsavable revocation retry leaves the encrypted token
      // intact. Do not let Auth deletion cascade away that only durable copy.
      await setJob(db, userId, { status: "data_removed", last_error: sanitize(error), google_revoke_failures: failures }, attemptId);
      return { ok: false, pending: true };
    }
  }

  await assertDeletionAttempt(db, userId, attemptId);
  const del = await db.auth.admin.deleteUser(userId);
  if (del.error && !isUserNotFound(del.error)) {
    await setJob(db, userId, {
      status: "data_removed",
      last_error: sanitize(del.error),
      google_revoke_failures: failures,
    }, attemptId);
    return { ok: false, pending: true, ...(appleManual ? { apple_manual_revocation_required: true } : {}) };
  }
  await setJob(db, userId, {
    status: "completed", last_error: null, google_revoke_failures: failures, completed_at: new Date().toISOString(),
  }, attemptId);
  return { ok: true, google_revoke_failures: failures, ...(appleManual ? { apple_manual_revocation_required: true } : {}) };
}

/**
 * Scheduled retry for accounts whose data was removed but auth deletion failed.
 * The auth user is only deleted when the cleanup RPC explicitly returned ok and
 * the job is still "data_removed". After MAX_ATTEMPTS the job becomes "failed"
 * (still blocking access) until an administrator re-queues it.
 */
export async function retryPendingAccountDeletions(
  db: DeletionDb,
  options: Pick<DeleteAccountOptions, "cleanupPersonalGoogle" | "revokeApple"> = {},
): Promise<{ retried: number; completed: number; exhausted: number }> {
  const { data, error } = await db
    .from("account_deletion_jobs")
    .select("user_id, attempts, status, attempt_id, personal_google_cleanup_finished, personal_google_cleanup_attempt_id")
    .eq("status", "data_removed")
    .limit(20);
  if (error) throw new Error(`load deletion jobs: ${sanitize(error)}`);
  let completed = 0;
  let exhausted = 0;
  type RetryJob = { user_id: string; attempts: number; status: string; attempt_id?: string | null; personal_google_cleanup_finished?: boolean; personal_google_cleanup_attempt_id?: string | null };
  for (const job of (data ?? []) as RetryJob[]) {
    const attempts = job.attempts + 1;
    let failure: string | null = null;
    let attemptId = job.attempt_id ?? null;
    try {
      // Pre-0091 jobs need a durable attempt id before any further destructive step.
      if (!attemptId) {
        const fresh = crypto.randomUUID();
        const bound = await db.from("account_deletion_jobs").update({ attempt_id: fresh })
          .eq("user_id", job.user_id).eq("status", "data_removed").is("attempt_id", null).select("user_id").maybeSingle();
        if (bound.error || !bound.data) throw new Error("job state changed");
        attemptId = fresh;
      }
      const cleaned = job.personal_google_cleanup_finished && job.personal_google_cleanup_attempt_id === attemptId;
      if (!cleaned) {
        if (!options.cleanupPersonalGoogle) throw new Error("personal cleanup unavailable");
        await options.cleanupPersonalGoogle(job.user_id, attemptId);
      }
      const rpc = await db.rpc("delete_account_data", {
        _user_id: job.user_id,
        _email: null,
        _transfers: {},
        _delete_households: [],
        _attempt_id: attemptId,
      });
      if (rpc.error || rpc.data?.ok !== true) {
        failure = `cleanup: ${sanitize(rpc.error ?? rpc.data?.reason ?? "not ok")}`;
      } else {
        const recheck = await db
          .from("account_deletion_jobs")
          .select("status, attempt_id")
          .eq("user_id", job.user_id)
          .maybeSingle();
        if (recheck.error || recheck.data?.status !== "data_removed" || recheck.data?.attempt_id !== attemptId) {
          failure = "job state changed";
        } else {
          if (options.revokeApple) {
            // An unsavable Apple retry must stop Auth deletion so its token survives.
            await withTimeout(options.revokeApple(job.user_id, attemptId), 8000);
          }
          await assertDeletionAttempt(db, job.user_id, attemptId);
          const del = await db.auth.admin.deleteUser(job.user_id);
          if (del.error && !isUserNotFound(del.error)) failure = `auth: ${sanitize(del.error)}`;
        }
      }
    } catch (e) {
      failure = sanitize(e);
    }
    if (!attemptId) continue;
    const status = failure === null ? "completed" : attempts >= MAX_ATTEMPTS ? "failed" : "data_removed";
    const update = await db
      .from("account_deletion_jobs")
      .update({ status, attempts, last_error: failure, ...(status === "completed" ? { completed_at: new Date().toISOString() } : {}) })
      .eq("user_id", job.user_id)
      .eq("status", "data_removed")
      .eq("attempt_id", attemptId)
      .select("user_id");
    if (update.error) throw new Error(`record deletion retry: ${sanitize(update.error)}`);
    if (!update.data?.length) continue;
    if (failure === null) completed += 1;
    else if (status === "failed") exhausted += 1;
  }
  return { retried: data?.length ?? 0, completed, exhausted };
}

/**
 * Administrative re-queue for an exhausted ("failed") job, after the underlying
 * problem is fixed. Never restores access: the job goes back to "data_removed"
 * and deletion is retried immediately.
 */
export async function requeueFailedAccountDeletion(
  db: DeletionDb,
  userId: string,
  options: Pick<DeleteAccountOptions, "cleanupPersonalGoogle" | "revokeApple"> = {},
) {
  const prior = await db
    .from("account_deletion_jobs")
    .select("status, attempts, last_error, requeue_count")
    .eq("user_id", userId)
    .maybeSingle();
  if (prior.error) throw new Error(`requeue: ${sanitize(prior.error)}`);
  if (prior.data?.status !== "failed") return { requeued: false as const };
  const { data, error } = await db
    .from("account_deletion_jobs")
    .update({
      status: "data_removed",
      attempts: 0, // fresh retry budget; the cap still applies
      attempts_before_requeue: prior.data.attempts ?? null,
      error_before_requeue: prior.data.last_error ? sanitize(prior.data.last_error) : null,
      requeue_count: (prior.data.requeue_count ?? 0) + 1,
      last_requeued_at: new Date().toISOString(),
      last_error: "administratively_requeued",
    })
    .eq("user_id", userId)
    .eq("status", "failed")
    .select("user_id");
  if (error) throw new Error(`requeue: ${sanitize(error)}`);
  if (!data?.length) return { requeued: false as const };
  return { requeued: true as const, ...(await retryPendingAccountDeletions(db, options)) };
}
