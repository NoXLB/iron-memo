import type { CloudQuota, CloudVersionSummary } from './cloudBackup';

export const AUTO_BACKUP_DEBOUNCE_MS = 10 * 60 * 1000;
export const RETRY_DELAYS_MS = [5_000, 15_000] as const;
export const OVERDUE_WARNING_MS = 24 * 60 * 60 * 1000;
export const MAX_BACKUP_BYTES = 3 * 1024 * 1024;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PendingCommitRecord {
  commitId: string;
  payloadText: string;
  contentSha256: string;
  contentHash: string;
  baseVersion: string | null;
  targetDate: string;
  kind: 'auto' | 'manual' | 'protect';
  createdAt: string;
  /** confirming 表示曾遇超时/5xx/回执丢失，下次必须先 reconcile 再决定是否重传 */
  status: 'pending' | 'confirming';
}

export interface ConflictRecord {
  remoteVersion: string;
  remoteCreatedAt: string;
  remoteExerciseCount?: number;
  remoteLogCount?: number;
  reason: 'remote-newer' | 'initial-mismatch' | 'local-empty-remote-exists';
}

export interface RetryState {
  /** 本轮失败重试次数（首次提交后失败记 1，再试 5s 失败记 2，再试 15s 失败记 3 并暂停） */
  roundAttempts: number;
  nextRetryAt: number | null;
  pausedUntilTrigger: boolean;
}

export interface BackupSyncState {
  enabled: boolean;
  userId: string | null;
  confirmedVersion: string | null;
  confirmedContentHash: string | null;
  confirmedAt: string | null;
  dirtySince: string | null;
  lastEditedAt: number | null;
  pendingCommit: PendingCommitRecord | null;
  cachedQuota: CloudQuota | null;
  conflict: ConflictRecord | null;
  retryState: RetryState;
  lastMessage: string | null;
}

export function createDefaultSyncState(): BackupSyncState {
  return {
    enabled: false,
    userId: null,
    confirmedVersion: null,
    confirmedContentHash: null,
    confirmedAt: null,
    dirtySince: null,
    lastEditedAt: null,
    pendingCommit: null,
    cachedQuota: null,
    conflict: null,
    retryState: {
      roundAttempts: 0,
      nextRetryAt: null,
      pausedUntilTrigger: false,
    },
    lastMessage: null,
  };
}

export function beijingDate(nowMs: number): string {
  return new Date(nowMs + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

export function isQuotaExhaustedForToday(cachedQuota: CloudQuota | null, nowMs: number, kind = 'auto'): boolean {
  if (!cachedQuota) return false;
  if (cachedQuota.todayDate !== beijingDate(nowMs)) return false;
  if (cachedQuota.dailyUsed >= cachedQuota.dailyLimit) return true;
  return kind === 'manual'
    ? (cachedQuota.manualUsed ?? 0) >= (cachedQuota.manualLimit ?? cachedQuota.dailyLimit)
    : (cachedQuota.autoUsed ?? 0) >= (cachedQuota.autoLimit ?? cachedQuota.dailyLimit);
}

export function isPendingOver24h(state: Pick<BackupSyncState, 'dirtySince' | 'pendingCommit'>, nowMs: number): boolean {
  const ref = state.dirtySince ?? state.pendingCommit?.createdAt ?? null;
  if (!ref) return false;
  const ts = Date.parse(ref);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts >= OVERDUE_WARNING_MS;
}

export function formatBackupTime(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return '尚未备份';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '时间未知';
  const today = beijingDate(nowMs);
  const targetDay = beijingDate(date.getTime());
  const hh = String(new Date(date.getTime() + BEIJING_OFFSET_MS).getUTCHours()).padStart(2, '0');
  const mm = String(new Date(date.getTime() + BEIJING_OFFSET_MS).getUTCMinutes()).padStart(2, '0');
  if (targetDay === today) return `今天 ${hh}:${mm}`;
  const shiftedNow = Date.parse(`${today}T00:00:00Z`);
  const shiftedTarget = Date.parse(`${targetDay}T00:00:00Z`);
  if (shiftedNow - shiftedTarget === DAY_MS) return `昨天 ${hh}:${mm}`;
  const [, month, day] = targetDay.split('-');
  return `${Number(month)}月${Number(day)}日 ${hh}:${mm}`;
}

export function nextRetryDelayMs(roundAttempts: number): number | null {
  if (roundAttempts <= 0) return 0;
  if (roundAttempts <= RETRY_DELAYS_MS.length) {
    return RETRY_DELAYS_MS[roundAttempts - 1];
  }
  return null;
}

export function recordRoundFailure(prev: RetryState, nowMs: number, explicitRetryAfterSeconds?: number): RetryState {
  if (explicitRetryAfterSeconds !== undefined && explicitRetryAfterSeconds > 0) {
    return {
      roundAttempts: prev.roundAttempts + 1,
      nextRetryAt: nowMs + explicitRetryAfterSeconds * 1000,
      pausedUntilTrigger: false,
    };
  }
  const attempts = prev.roundAttempts + 1;
  const delay = nextRetryDelayMs(attempts);
  if (delay === null) {
    return { roundAttempts: attempts, nextRetryAt: null, pausedUntilTrigger: true };
  }
  return { roundAttempts: attempts, nextRetryAt: nowMs + delay, pausedUntilTrigger: false };
}

export function resetRetryState(): RetryState {
  return { roundAttempts: 0, nextRetryAt: null, pausedUntilTrigger: false };
}

export type AutoSyncDecision =
  | { type: 'noop'; reason: string }
  | { type: 'reconcile' }
  | { type: 'fetch-meta' }
  | { type: 'upload' }
  | { type: 'wait'; delayMs: number };

export interface AutoSyncContext {
  configured: boolean;
  authenticated: boolean;
  storageCorrupted: boolean;
  inFlight: boolean;
  online: boolean;
  visible: boolean;
  flush?: boolean;
  localIsEmpty: boolean;
  currentContentHash: string;
  nowMs: number;
  state: BackupSyncState;
}

/**
 * 纯函数决策器：统一裁决网页当前应该等待、查状态、核对回执还是发起上传。
 * 保证：损坏/空档案/未登录/未绑定/有冲突/今日额度已满时绝不自动上传。
 */
export function evaluateAutoSyncAction(ctx: AutoSyncContext): AutoSyncDecision {
  const { state, nowMs } = ctx;
  if (!ctx.configured) return { type: 'noop', reason: 'not-configured' };
  if (!state.enabled || !state.userId) return { type: 'noop', reason: 'disabled' };
  if (ctx.storageCorrupted) return { type: 'noop', reason: 'corrupted' };
  if (!ctx.authenticated) return { type: 'noop', reason: 'unauthenticated' };
  if (ctx.inFlight) return { type: 'noop', reason: 'in-flight' };
  if (!ctx.online) return { type: 'noop', reason: 'offline' };
  if (state.conflict) return { type: 'noop', reason: 'conflict' };

  // 如果存在待确认的提交（上次超时/5xx/回执丢失），优先核对远端，绝不盲发第二份。
  if (state.pendingCommit?.status === 'confirming') {
    if (state.retryState.pausedUntilTrigger) return { type: 'noop', reason: 'paused' };
    if (state.retryState.nextRetryAt !== null && nowMs < state.retryState.nextRetryAt) {
      return { type: 'wait', delayMs: state.retryState.nextRetryAt - nowMs };
    }
    return { type: 'reconcile' };
  }

  // 当天缓存还没更新到今天北京日期，或尚未查过远端元数据 -> 先查状态。
  const today = beijingDate(nowMs);
  if (!state.cachedQuota || state.cachedQuota.todayDate !== today) {
    if (state.retryState.pausedUntilTrigger) return { type: 'noop', reason: 'paused' };
    const retryAt = state.retryState.nextRetryAt;
    if (retryAt !== null && retryAt > nowMs) return { type: 'wait', delayMs: retryAt - nowMs };
    return { type: 'fetch-meta' };
  }

  const isDirty =
    state.pendingCommit !== null ||
    (state.confirmedContentHash !== null
      ? state.confirmedContentHash !== ctx.currentContentHash
      : state.dirtySince !== null);

  if (!isDirty) return { type: 'noop', reason: 'clean' };

  // 本地为空且从未有过已确认云端基线时禁止自动上传，避免空库覆盖云端。
  if (ctx.localIsEmpty && state.confirmedVersion === null) {
    return { type: 'noop', reason: 'empty-initial' };
  }

  // 当天额度已用完 -> 不上传，保留待传并等待次日北京零点。
  if (isQuotaExhaustedForToday(state.cachedQuota, nowMs, state.pendingCommit?.kind)) {
    return { type: 'noop', reason: 'daily-limit' };
  }

  // 故障暂停状态下等待联网/回前台/重开/手动触发（新编辑不能重置失败计数）。
  if (state.retryState.pausedUntilTrigger) {
    return { type: 'noop', reason: 'paused' };
  }
  if (state.retryState.nextRetryAt !== null) {
    if (nowMs < state.retryState.nextRetryAt) {
      return { type: 'wait', delayMs: state.retryState.nextRetryAt - nowMs };
    }
    return { type: 'upload' };
  }

  if (ctx.flush) return { type: 'upload' };

  // 跨天遗留的待传内容（dirtySince 或 pendingCommit 属于更早的北京自然日）立即补传。
  const earliestRef = state.dirtySince ?? state.pendingCommit?.createdAt ?? null;
  if (earliestRef) {
    const earliestTs = Date.parse(earliestRef);
    if (Number.isFinite(earliestTs) && beijingDate(earliestTs) < today) {
      return { type: 'upload' };
    }
  }

  // 当天刚产生的修改：仅在前台停留满 10 分钟后自动上传（每次编辑重置计时）。
  if (!ctx.visible) {
    return { type: 'noop', reason: 'background' };
  }
  const anchor = state.lastEditedAt ?? (earliestRef ? Date.parse(earliestRef) : nowMs);
  const dueAt = anchor + AUTO_BACKUP_DEBOUNCE_MS;
  if (nowMs < dueAt) {
    return { type: 'wait', delayMs: dueAt - nowMs };
  }
  return { type: 'upload' };
}

export function buildConflictFromSummary(
  remote: CloudVersionSummary,
  reason: ConflictRecord['reason'],
): ConflictRecord {
  return {
    remoteVersion: remote.version,
    remoteCreatedAt: remote.createdAt,
    remoteExerciseCount: remote.exerciseCount,
    remoteLogCount: remote.logCount,
    reason,
  };
}

// ---------------------------------------------------------------------------
// IndexedDB persistence (with safe in-memory fallback for private mode/tests)
// ---------------------------------------------------------------------------

const DB_NAME = 'iron-memo-backup-sync';
const STORE_NAME = 'state';
const RECORD_KEY = 'v1';

let memoryFallbackState: BackupSyncState | null = null;

function hasIndexedDb(): boolean {
  return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function loadSyncState(): Promise<BackupSyncState> {
  if (!hasIndexedDb()) {
    return memoryFallbackState ? structuredCloneSafe(memoryFallbackState) : createDefaultSyncState();
  }
  try {
    const db = await openDb();
    try {
      const value = await new Promise<BackupSyncState | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result as BackupSyncState | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!value || typeof value !== 'object') return createDefaultSyncState();
      return {
        ...createDefaultSyncState(),
        ...value,
        retryState: {
          ...createDefaultSyncState().retryState,
          ...(value.retryState ?? {}),
        },
      };
    } finally {
      db.close();
    }
  } catch {
    return memoryFallbackState ? structuredCloneSafe(memoryFallbackState) : createDefaultSyncState();
  }
}

export async function saveSyncState(state: BackupSyncState): Promise<void> {
  memoryFallbackState = structuredCloneSafe(state);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).put(state, RECORD_KEY);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // 隐私模式/配额异常时不阻断本地训练记录，保留内存副本。
  }
}

export function resetMemorySyncFallback(): void {
  memoryFallbackState = null;
}

function structuredCloneSafe<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}
