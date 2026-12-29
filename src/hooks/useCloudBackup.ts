import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppData, Theme } from '../types';
import {
  computeContentHash,
  createCloudBackupClient,
  generateCommitId,
  getBackupApiBaseUrl,
  serializeCompactBackup,
  sha256Hex,
  utf8ByteLength,
  type CloudBackupClient,
  type CloudQuota,
  type CloudResult,
  type CloudVersionSummary,
} from '../utils/cloudBackup';
import {
  MAX_BACKUP_BYTES,
  beijingDate,
  buildConflictFromSummary,
  createDefaultSyncState,
  evaluateAutoSyncAction,
  formatBackupTime,
  isPendingOver24h,
  isQuotaExhaustedForToday,
  loadSyncState,
  recordRoundFailure,
  resetRetryState,
  saveSyncState,
  type BackupSyncState,
  type PendingCommitRecord,
} from '../utils/backupSync';
import { countBackup } from '../utils/storage';

export type CloudStatusBadge = {
  kind: 'off' | 'synced' | 'pending' | 'pending-after-daily' | 'overdue' | 'syncing' | 'confirming' | 'reauth' | 'conflict' | 'error';
  label: string;
  urgent: boolean;
};

export interface PendingInitialBind {
  userId: string;
  remoteLatest: CloudVersionSummary | null;
  quota: CloudQuota;
}

export interface UseCloudBackupOptions {
  data: AppData;
  theme: Theme;
  storageCorrupted: boolean;
  onNotify: (message: string) => void;
}

export interface CloudBackupController {
  configured: boolean;
  state: BackupSyncState;
  authenticated: boolean;
  sessionChecking: boolean;
  inFlight: boolean;
  statusBadge: CloudStatusBadge;
  overdue24h: boolean;
  hasUnbackedChanges: boolean;
  quotaUsedToday: boolean;
  manualQuotaUsed: boolean;
  quotaLabel: string;
  pendingBind: PendingInitialBind | null;
  history: CloudVersionSummary[];
  historyLoading: boolean;
  historyError: string;
  authError: string;
  actionMessage: string;
  requestLoginCode: (email: string) => Promise<{ ok: boolean; message: string }>;
  verifyLoginCode: (email: string, code: string) => Promise<{ ok: boolean; message: string }>;
  confirmInitialUpload: () => Promise<void>;
  dismissPendingBind: () => void;
  triggerManualBackup: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  downloadVersionForPreview: (version: CloudVersionSummary) => Promise<CloudResult<{ bodyText: string; fileName: string; version: string; createdAt: string }>>;
  useLocalOverConflict: () => Promise<void>;
  logoutCurrent: () => Promise<void>;
  logoutAllDevices: () => Promise<void>;
  disableAndUnbind: () => Promise<void>;
  notifyLocalSaved: (nextData: AppData, nextTheme: Theme) => Promise<void>;
  notifyRestoredFromCloud: (version: string, createdAt: string, nextData: AppData, nextTheme: Theme) => Promise<void>;
}

export function useCloudBackup({
  data,
  theme,
  storageCorrupted,
  onNotify,
}: UseCloudBackupOptions): CloudBackupController {
  const apiUrl = useMemo(() => getBackupApiBaseUrl(), []);
  const configured = apiUrl !== null;
  const clientRef = useRef<CloudBackupClient | null>(null);
  if (configured && !clientRef.current) {
    clientRef.current = createCloudBackupClient(apiUrl);
  }

  const [state, setState] = useState<BackupSyncState>(() => createDefaultSyncState());
  const [hydrated, setHydrated] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const [pendingBind, setPendingBind] = useState<PendingInitialBind | null>(null);
  const [history, setHistory] = useState<CloudVersionSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [authError, setAuthError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [currentHash, setCurrentHash] = useState('');
  const [clockTick, setClockTick] = useState(() => Date.now());

  const stateRef = useRef(state);
  stateRef.current = state;
  const dataRef = useRef(data);
  dataRef.current = data;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const authRef = useRef(authenticated);
  authRef.current = authenticated;
  const corruptedRef = useRef(storageCorrupted);
  corruptedRef.current = storageCorrupted;
  const currentHashRef = useRef(currentHash);
  currentHashRef.current = currentHash;
  const inFlightRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const flushRef = useRef(false);
  const scheduleRef = useRef<() => void>(() => undefined);

  const commitState = useCallback(async (updater: (prev: BackupSyncState) => BackupSyncState) => {
    const next = updater(stateRef.current);
    stateRef.current = next;
    setState(next);
    await saveSyncState(next);
    return next;
  }, []);

  const clearScheduledTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 计算当前档案规范化摘要（排除 exportedAt 与筛选）
  useEffect(() => {
    let active = true;
    computeContentHash(data, theme)
      .then((hash) => {
        if (!active) return;
        currentHashRef.current = hash;
        setCurrentHash(hash);
      })
      .catch(() => {
        // 极端环境不支持 WebCrypto 时不中断本地使用
      });
    return () => {
      active = false;
    };
  }, [data, theme]);

  // 定期刷新时钟用于更新「超过 24 小时」与跨北京零点判断
  useEffect(() => {
    if (!configured || !state.enabled) return;
    const id = window.setInterval(() => setClockTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [configured, state.enabled]);

  // 首次挂载读取 IndexedDB 同步状态
  useEffect(() => {
    if (!configured) {
      setHydrated(true);
      return;
    }
    let active = true;
    loadSyncState().then((loaded) => {
      if (!active) return;
      // Recheck shared quotas on startup, including caches from the one-backup release.
      const initial = { ...loaded, cachedQuota: null };
      stateRef.current = initial;
      setState(initial);
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, [configured]);

  const applyConfirmedReceipt = useCallback(
    async (
      receipt: CloudVersionSummary,
      submittedContentHash: string,
      opts: { repaired?: boolean; idempotent?: boolean } = {},
    ) => {
      const nowMs = Date.now();
      const latestHash = currentHashRef.current || (await computeContentHash(dataRef.current, themeRef.current));
      const hasNewerLocalEdit = Boolean(latestHash && latestHash !== submittedContentHash);
      await commitState((prev) => ({
        ...prev,
        confirmedVersion: receipt.version,
        confirmedContentHash: submittedContentHash,
        confirmedAt: receipt.createdAt || new Date(nowMs).toISOString(),
        pendingCommit: null,
        dirtySince: hasNewerLocalEdit ? prev.dirtySince ?? new Date(nowMs).toISOString() : null,
        lastEditedAt: hasNewerLocalEdit ? prev.lastEditedAt : null,
        cachedQuota: null, // Refresh both counters after confirmation, including idempotent retries.
        conflict: null,
        retryState: resetRetryState(),
        lastMessage: hasNewerLocalEdit
          ? `${formatBackupTime(receipt.createdAt, nowMs)}已备份，之后有新记录待传`
          : opts.repaired
            ? `已确认远端备份并补齐回执（${formatBackupTime(receipt.createdAt, nowMs)}）`
            : `已备份（${formatBackupTime(receipt.createdAt, nowMs)}）`,
      }));
      setActionMessage(
        hasNewerLocalEdit
          ? '已确认备份，期间的新改动将在下次有额度时补传'
          : opts.idempotent
            ? '云端已确认保存该份备份'
            : '云端备份成功',
      );
      if (!opts.idempotent) {
        onNotify('云端备份成功');
      }
    },
    [commitState, onNotify],
  );

  const fetchMetaAndSyncState = useCallback(async () => {
    const client = clientRef.current;
    if (!client || inFlightRef.current) return;
    inFlightRef.current = true;
    setInFlight(true);
    try {
      const res = await client.getLatestMeta();
      if (!res.ok) {
        if (res.code === 'UNAUTHORIZED' || res.code === 'CSRF_INVALID') {
          authRef.current = false;
          setAuthenticated(false);
          await commitState((prev) => ({ ...prev, lastMessage: '登录已失效，请重新验证邮箱' }));
          return;
        }
        await commitState((prev) => ({
          ...prev,
          retryState: recordRoundFailure(prev.retryState, Date.now(), res.retryAfterSeconds),
          lastMessage: res.message,
        }));
        return;
      }

      const prev = stateRef.current;
      let nextConflict = prev.conflict;
      if (
        res.latest &&
        prev.confirmedVersion !== null &&
        res.latest.version !== prev.confirmedVersion
      ) {
        const hash = currentHashRef.current || (await computeContentHash(dataRef.current, themeRef.current));
        const hasLocalDirty = prev.confirmedContentHash !== hash || prev.dirtySince !== null;
        if (hasLocalDirty) {
          nextConflict = buildConflictFromSummary(res.latest, 'remote-newer');
        }
      }

      await commitState((s) => ({
        ...s,
        cachedQuota: res.quota,
        conflict: nextConflict,
        retryState: resetRetryState(),
        lastMessage: nextConflict ? '另一台设备有新备份，请先核对' : s.lastMessage,
      }));
    } finally {
      inFlightRef.current = false;
      setInFlight(false);
      scheduleRef.current();
    }
  }, [commitState]);

  const runReconcile = useCallback(async () => {
    const client = clientRef.current;
    const pending = stateRef.current.pendingCommit;
    if (!client || !pending || inFlightRef.current) return;
    inFlightRef.current = true;
    setInFlight(true);
    try {
      const res = await client.reconcileCommit({
        commitId: pending.commitId,
        contentSha256: pending.contentSha256,
        targetDate: pending.targetDate,
      });
      if (!res.ok) {
        if (res.code === 'UNAUTHORIZED' || res.code === 'CSRF_INVALID') {
          authRef.current = false;
          setAuthenticated(false);
          return;
        }
        await commitState((prev) => ({
          ...prev,
          retryState: recordRoundFailure(prev.retryState, Date.now(), res.retryAfterSeconds),
          lastMessage: res.message,
        }));
        return;
      }

      if (res.found && res.receipt) {
        await applyConfirmedReceipt(res.receipt, pending.contentHash, {
          repaired: Boolean(res.repaired),
          idempotent: true,
        });
        return;
      }

      if (res.dateHasBackup) {
        const meta = await client.getLatestMeta();
        if (meta.ok && meta.latest && meta.latest.version !== pending.baseVersion) {
          const conflict = buildConflictFromSummary(meta.latest, 'remote-newer');
          await commitState((prev) => ({
            ...prev,
            pendingCommit: null,
            cachedQuota: meta.quota,
            conflict,
            retryState: resetRetryState(),
            lastMessage: '云端已有更新版本，请先核对',
          }));
          return;
        }
      }

      // 确认云端未写入，降级为 pending 以便在剩余尝试次数内继续重试。
      await commitState((prev) => ({
        ...prev,
        pendingCommit: prev.pendingCommit ? { ...prev.pendingCommit, status: 'pending' } : null,
      }));
    } finally {
      inFlightRef.current = false;
      setInFlight(false);
      scheduleRef.current();
    }
  }, [applyConfirmedReceipt, commitState]);

  const runUpload = useCallback(
    async (kind: 'auto' | 'manual' | 'protect', options: { manual?: boolean } = {}) => {
      const client = clientRef.current;
      if (!client || inFlightRef.current) return;
      if (corruptedRef.current) {
        setActionMessage('本地数据校验异常，已禁止自动或手动上传');
        return;
      }
      const snapState = stateRef.current;
      if (!snapState.enabled || !snapState.userId || !authRef.current) {
        setActionMessage('请先登录后再备份');
        return;
      }
      const nowMs = Date.now();
      if (isQuotaExhaustedForToday(snapState.cachedQuota, nowMs, snapState.pendingCommit?.kind ?? kind)) {
        setActionMessage('今日该类备份额度已用完');
        return;
      }

      inFlightRef.current = true;
      setInFlight(true);
      setActionMessage('');
      try {
        let pending: PendingCommitRecord | null = snapState.pendingCommit;
        if (!pending) {
          const snapshotData = dataRef.current;
          const snapshotTheme = themeRef.current;
          const contentHash = await computeContentHash(snapshotData, snapshotTheme);
          const payloadText = serializeCompactBackup(snapshotData, snapshotTheme, new Date(nowMs));
          const payloadBytes = utf8ByteLength(payloadText);
          if (payloadBytes > MAX_BACKUP_BYTES) {
            await commitState((prev) => ({
              ...prev,
              retryState: { roundAttempts: 3, nextRetryAt: null, pausedUntilTrigger: true },
              lastMessage: '单份备份超过 3 MiB 上限，已暂停上传，请导出 JSON 检查',
            }));
            setActionMessage('单份备份超过 3 MiB 上限，请导出 JSON 检查');
            return;
          }
          const contentSha256 = await sha256Hex(payloadText);
          pending = {
            commitId: generateCommitId(),
            payloadText,
            contentSha256,
            contentHash,
            baseVersion: snapState.confirmedVersion,
            targetDate: beijingDate(nowMs),
            kind,
            createdAt: new Date(nowMs).toISOString(),
            status: 'pending',
          };
          await commitState((prev) => ({
            ...prev,
            pendingCommit: pending,
            dirtySince: prev.dirtySince ?? new Date(nowMs).toISOString(),
          }));
        }

        const res = await client.uploadBackup({
          commitId: pending.commitId,
          contentSha256: pending.contentSha256,
          baseVersion: pending.baseVersion,
          kind: pending.kind,
          data: pending.payloadText,
        });

        if (res.ok) {
          await applyConfirmedReceipt(res.receipt, pending.contentHash, {
            idempotent: res.idempotent,
            repaired: res.repaired,
          });
          return;
        }

        if (res.code === 'UNAUTHORIZED' || res.code === 'CSRF_INVALID') {
          authRef.current = false;
          setAuthenticated(false);
          await commitState((prev) => ({
            ...prev,
            lastMessage: '登录已失效，请重新验证邮箱',
          }));
          setActionMessage('登录已失效，请重新验证邮箱');
          return;
        }

        if (res.code === 'TIMEOUT' || res.code === 'NETWORK' || res.code === 'SERVER') {
          // 无法确定服务端是否已写入：切到 confirming，下次先核对回执再决定是否重发。
          await commitState((prev) => ({
            ...prev,
            pendingCommit: prev.pendingCommit
              ? { ...prev.pendingCommit, status: 'confirming' }
              : null,
            retryState: recordRoundFailure(prev.retryState, Date.now(), res.retryAfterSeconds),
            lastMessage: '正在确认上传结果，稍后自动核对',
          }));
          setActionMessage(options.manual ? '网络异常，正在确认是否已送达云端' : '');
          return;
        }

        if (res.code === 'DAILY_LIMIT') {
          await commitState((prev) => ({
            ...prev,
            pendingCommit: null,
            cachedQuota: null,
            retryState: resetRetryState(),
            lastMessage: res.message,
          }));
          setActionMessage(res.message);
          return;
        }

        if (res.code === 'RATE_LIMITED' || res.code === 'SLOT_CONFLICT') {
          await commitState((prev) => ({
            ...prev,
            retryState: recordRoundFailure(prev.retryState, Date.now(), res.retryAfterSeconds ?? 5),
            lastMessage: res.message,
          }));
          setActionMessage(res.message);
          return;
        }

        if (res.code === 'VERSION_CONFLICT') {
          const remoteLatest = res.latest ?? null;
          await commitState((prev) => ({
            ...prev,
            pendingCommit: null,
            conflict: remoteLatest
              ? buildConflictFromSummary(remoteLatest, 'remote-newer')
              : prev.conflict,
            retryState: resetRetryState(),
            lastMessage: '另一台设备有新备份，请先核对版本',
          }));
          setActionMessage('云端已有更新版本，请先查看对比后再操作');
          return;
        }

        // TOO_LARGE / INVALID / COMMIT_MISMATCH：停止自动重试，保留本地数据。
        const unsupportedVersionByOldServer =
          res.code === 'INVALID' && /version:\s*1/i.test(res.message);
        const message = unsupportedVersionByOldServer
          ? `云端服务尚未支持身体数据备份格式，本次未上传；本地数据已完整保留。请先升级 SCF 服务，或使用 JSON 导出。原提示：${res.message}`
          : res.message;
        await commitState((prev) => ({
          ...prev,
          pendingCommit: null,
          retryState: { roundAttempts: 3, nextRetryAt: null, pausedUntilTrigger: true },
          lastMessage: message,
        }));
        setActionMessage(message);
      } finally {
        inFlightRef.current = false;
        setInFlight(false);
        scheduleRef.current();
      }
    },
    [applyConfirmedReceipt, commitState],
  );

  // 调度器：只在条件满足时执行一次动作或安排单一计时器
  const scheduleEvaluation = useCallback(() => {
    clearScheduledTimer();
    if (!hydrated || !configured || !currentHashRef.current) return;
    const counts = countBackup(dataRef.current);
    const localIsEmpty = counts.exerciseCount === 0 && counts.logCount === 0;
    const decision = evaluateAutoSyncAction({
      configured,
      authenticated: authRef.current,
      storageCorrupted: corruptedRef.current,
      inFlight: inFlightRef.current,
      online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      flush: flushRef.current,
      visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible',
      localIsEmpty,
      currentContentHash: currentHashRef.current,
      nowMs: Date.now(),
      state: stateRef.current,
    });
    if (decision.type !== 'fetch-meta' && !inFlightRef.current) flushRef.current = false;
    if (decision.type === 'fetch-meta') {
      void fetchMetaAndSyncState();
    } else if (decision.type === 'reconcile') {
      void runReconcile();
    } else if (decision.type === 'upload') {
      void runUpload('auto');
    } else if (decision.type === 'wait') {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        scheduleRef.current();
      }, Math.max(50, Math.min(decision.delayMs, 60 * 60 * 1000)));
    }
  }, [clearScheduledTimer, configured, fetchMetaAndSyncState, hydrated, runReconcile, runUpload]);

  scheduleRef.current = scheduleEvaluation;

  // 状态/摘要/联网状态变化时触发重新评估
  useEffect(() => {
    if (!hydrated || !configured) return;
    scheduleEvaluation();
    return () => clearScheduledTimer();
  }, [
    authenticated,
    clearScheduledTimer,
    clockTick,
    configured,
    currentHash,
    hydrated,
    scheduleEvaluation,
    state.cachedQuota?.todayDate,
    state.conflict,
    state.dirtySince,
    state.enabled,
    state.lastEditedAt,
    state.pendingCommit?.status,
    state.retryState.nextRetryAt,
    state.retryState.pausedUntilTrigger,
    storageCorrupted,
  ]);

  // 首次启动时若已启用，检查登录会话并按需轮换
  useEffect(() => {
    if (!hydrated || !configured || !stateRef.current.enabled) return;
    const client = clientRef.current;
    if (!client) return;
    let active = true;
    setSessionChecking(true);
    client
      .getSession()
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          authRef.current = false;
          setAuthenticated(false);
          return;
        }
        if (stateRef.current.userId && res.userId !== stateRef.current.userId) {
          // 检测到登录账号与本地绑定账号不一致，暂停自动上传防止串号。
          authRef.current = false;
          setAuthenticated(false);
          await commitState((prev) => ({ ...prev, lastMessage: '登录账号与本地档案不一致，已暂停同步' }));
          return;
        }
        if (res.needsRefresh) {
          const refreshed = await client.refreshSession();
          if (refreshed.ok) {
            authRef.current = true;
            setAuthenticated(true);
          } else if (refreshed.code === 'UNAUTHORIZED') {
            authRef.current = false;
            setAuthenticated(false);
          } else {
            authRef.current = true;
            setAuthenticated(true);
          }
        } else {
          authRef.current = true;
          setAuthenticated(true);
        }
        flushRef.current = true;
        scheduleRef.current();
      })
      .finally(() => {
        if (active) setSessionChecking(false);
      });
    return () => {
      active = false;
    };
  }, [commitState, configured, hydrated]);

  // 联网恢复 / 回前台：解除故障暂停并重新核对
  useEffect(() => {
    if (!configured) return;
    const wakeUp = async () => {
      if (!stateRef.current.enabled) return;
      flushRef.current = true;
      setClockTick(Date.now());
      if (stateRef.current.retryState.pausedUntilTrigger) {
        await commitState((prev) => ({ ...prev, retryState: resetRetryState() }));
      }
      scheduleRef.current();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void wakeUp();
      else {
        flushRef.current = true;
        scheduleRef.current();
      }
    };
    const onOnline = () => {
      void wakeUp();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [clearScheduledTimer, commitState, configured]);

  const notifyLocalSaved = useCallback(
    async (nextData: AppData, nextTheme: Theme) => {
      if (!configured || !stateRef.current.enabled) return;
      const hash = await computeContentHash(nextData, nextTheme);
      currentHashRef.current = hash;
      setCurrentHash(hash);
      const nowMs = Date.now();
      await commitState((prev) => {
        // 如果本地内容改回了已确认版本，清除待传标记（正在确认中的提交除外）。
        if (prev.confirmedContentHash === hash && prev.pendingCommit?.status !== 'confirming') {
          return {
            ...prev,
            dirtySince: null,
            lastEditedAt: null,
            pendingCommit: null,
          };
        }
        return {
          ...prev,
          dirtySince: prev.dirtySince ?? new Date(nowMs).toISOString(),
          lastEditedAt: nowMs,
          // 未开始确认的新改动会取代旧 pendingCommit，避免旧快照覆盖新编辑；
          // confirming 提交保留，待远端确认结果后再清理。
          pendingCommit: prev.pendingCommit?.status === 'confirming' ? prev.pendingCommit : null,
          // 明确保留 retryState，新编辑绝不能重置故障失败次数。
          retryState: prev.retryState,
        };
      });
    },
    [commitState, configured],
  );

  const notifyRestoredFromCloud = useCallback(
    async (version: string, createdAt: string, nextData: AppData, nextTheme: Theme) => {
      if (!configured) return;
      const hash = await computeContentHash(nextData, nextTheme);
      currentHashRef.current = hash;
      setCurrentHash(hash);
      await commitState((prev) => ({
        ...prev,
        confirmedVersion: version,
        confirmedContentHash: hash,
        confirmedAt: createdAt || new Date().toISOString(),
        dirtySince: null,
        lastEditedAt: null,
        pendingCommit: null,
        conflict: null,
        retryState: resetRetryState(),
        lastMessage: `已恢复云端版本 ${version}`,
      }));
    },
    [commitState, configured],
  );

  const requestLoginCode = useCallback(async (email: string) => {
    const client = clientRef.current;
    if (!client) return { ok: false, message: '未配置云端备份服务' };
    setAuthError('');
    const res = await client.requestCode(email.trim());
    if (!res.ok) {
      setAuthError(res.message);
      return { ok: false, message: res.message };
    }
    return { ok: true, message: res.message || '若该邮箱已获授权，请查收验证码' };
  }, []);

  const verifyLoginCode = useCallback(
    async (email: string, code: string) => {
      const client = clientRef.current;
      if (!client) return { ok: false, message: '未配置云端备份服务' };
      setAuthError('');
      setActionMessage('');
      const res = await client.verifyCode(email.trim(), code.trim());
      if (!res.ok) {
        setAuthError(res.message);
        return { ok: false, message: res.message };
      }

      const prev = stateRef.current;
      if (prev.userId && prev.userId !== res.userId) {
        // 严禁把上一位用户的本地档案自动传给新账号。
        await client.logout();
        const msg = '当前浏览器已绑定另一个账号；为防止数据串号，请先停用并解绑原账号（或换用独立浏览器配置）';
        setAuthError(msg);
        return { ok: false, message: msg };
      }

      authRef.current = true;
      setAuthenticated(true);

      const meta = await client.getLatestMeta();
      if (!meta.ok) {
        await commitState((s) => ({
          ...s,
          enabled: true,
          userId: res.userId,
          lastMessage: '已登录，但暂时无法查询云端状态，已暂停自动上传',
        }));
        return { ok: true, message: '登录成功，暂无法读取云端版本，请稍后再试' };
      }

      const counts = countBackup(dataRef.current);
      const localEmpty = counts.exerciseCount === 0 && counts.logCount === 0;
      const hash = currentHashRef.current || (await computeContentHash(dataRef.current, themeRef.current));

      if (!meta.latest) {
        if (localEmpty) {
          await commitState((s) => ({
            ...s,
            enabled: true,
            userId: res.userId,
            cachedQuota: meta.quota,
            conflict: null,
            lastMessage: '已连接云端（云端暂无备份，本地为空不会自动上传）',
          }));
          return { ok: true, message: '已开启云端备份，开始记录后将自动备份' };
        }
        // 本地有数据、云端为空：先让用户确认归属后再上传。
        setPendingBind({ userId: res.userId, remoteLatest: null, quota: meta.quota });
        await commitState((s) => ({
          ...s,
          enabled: false,
          userId: res.userId,
          cachedQuota: meta.quota,
          lastMessage: '请确认将本地记录绑定到此账号',
        }));
        return { ok: true, message: '验证成功，请确认是否将本地数据备份到该账号' };
      }

      if (localEmpty) {
        await commitState((s) => ({
          ...s,
          enabled: true,
          userId: res.userId,
          cachedQuota: meta.quota,
          conflict: buildConflictFromSummary(meta.latest!, 'local-empty-remote-exists'),
          lastMessage: '云端已有备份，请查看并确认恢复',
        }));
        return { ok: true, message: '发现云端备份，请在下方确认恢复' };
      }

      // 若此前已绑定且确认版本一致，直接恢复自动同步。
      if (prev.userId === res.userId && prev.confirmedVersion === meta.latest.version) {
        await commitState((s) => ({
          ...s,
          enabled: true,
          userId: res.userId,
          cachedQuota: meta.quota,
          conflict: null,
          dirtySince: s.confirmedContentHash === hash ? null : s.dirtySince ?? new Date().toISOString(),
          lastMessage: '已重新登录，自动备份已恢复',
        }));
        return { ok: true, message: '登录成功，自动备份已恢复' };
      }

      // 两边都有数据且尚未确认同一基线：保留双方，提示确认。
      await commitState((s) => ({
        ...s,
        enabled: true,
        userId: res.userId,
        cachedQuota: meta.quota,
        conflict: buildConflictFromSummary(meta.latest!, 'initial-mismatch'),
        lastMessage: '本机与云端均有数据，请先核对再决定保留哪份',
      }));
      return { ok: true, message: '登录成功，请先核对本机与云端数据' };
    },
    [commitState],
  );

  const confirmInitialUpload = useCallback(async () => {
    if (!pendingBind) return;
    const bind = pendingBind;
    setPendingBind(null);
    await commitState((prev) => ({
      ...prev,
      enabled: true,
      userId: bind.userId,
      cachedQuota: bind.quota,
      conflict: null,
      dirtySince: new Date().toISOString(),
      retryState: resetRetryState(),
      lastMessage: '正在进行首次全量备份…',
    }));
    await runUpload('manual', { manual: true });
  }, [commitState, pendingBind, runUpload]);

  const dismissPendingBind = useCallback(() => {
    setPendingBind(null);
  }, []);

  const triggerManualBackup = useCallback(async () => {
    if (!configured) return;
    if (!authenticated) {
      setActionMessage('请先验证邮箱登录');
      return;
    }
    if (stateRef.current.conflict) {
      setActionMessage('请先处理本机与云端版本分歧');
      return;
    }
    if (!stateRef.current.pendingCommit && stateRef.current.confirmedContentHash ===
        await computeContentHash(dataRef.current, themeRef.current)) {
      setActionMessage('本机数据没有变化，无需重复备份');
      return;
    }
    // 手动触发可以解除故障暂停并立即执行（仍受每日手动额度与 30 秒 3 次限制）。
    if (stateRef.current.retryState.pausedUntilTrigger) {
      await commitState((prev) => ({ ...prev, retryState: resetRetryState() }));
    }
    if (stateRef.current.pendingCommit?.status === 'confirming') {
      await runReconcile();
      // Read freshly via callback to avoid stale narrowing across await.
      const remaining: BackupSyncState['pendingCommit'] = (() => stateRef.current.pendingCommit)();
      if (remaining?.status === 'pending') {
        await runUpload('manual', { manual: true });
      }
      return;
    }
    await runUpload('manual', { manual: true });
  }, [authenticated, commitState, configured, runReconcile, runUpload]);

  const useLocalOverConflict = useCallback(async () => {
    const conflict = stateRef.current.conflict;
    if (!conflict) return;
    if (isQuotaExhaustedForToday(stateRef.current.cachedQuota, Date.now(), 'manual')) {
      setActionMessage('今日手动备份额度已用完，如需用本机覆盖云端请明日再试');
      return;
    }
    await commitState((prev) => ({
      ...prev,
      confirmedVersion: conflict.remoteVersion,
      conflict: null,
      dirtySince: prev.dirtySince ?? new Date().toISOString(),
      retryState: resetRetryState(),
      lastMessage: '已选择以本机版本为准，正在提交备份…',
    }));
    await runUpload('manual', { manual: true });
  }, [commitState, runUpload]);

  const refreshHistory = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !authenticated) return;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const res = await client.listBackups(50);
      if (!res.ok) {
        if (res.code === 'UNAUTHORIZED') {
          authRef.current = false;
          setAuthenticated(false);
        }
        setHistoryError(res.message);
        return;
      }
      setHistory(res.versions);
      await commitState((prev) => ({ ...prev, cachedQuota: res.quota }));
    } finally {
      setHistoryLoading(false);
    }
  }, [authenticated, commitState]);

  const downloadVersionForPreview = useCallback(async (version: CloudVersionSummary) => {
    const client = clientRef.current;
    if (!client) {
      return { ok: false as const, code: 'NOT_CONFIGURED' as const, status: 0, message: '未配置云端备份服务' };
    }
    const res = await client.restoreBackup(version.date, version.slot);
    if (!res.ok) {
      if (res.code === 'UNAUTHORIZED') {
        authRef.current = false;
        setAuthenticated(false);
      }
      return res;
    }
    // 刷新剩余恢复次数
    void client.getLatestMeta().then((meta) => {
      if (meta.ok) {
        void commitState((prev) => ({ ...prev, cachedQuota: meta.quota }));
      }
    });
    return {
      ok: true as const,
      bodyText: res.bodyText,
      fileName: `cloud-${version.date}-${version.slot}.json`,
      version: res.version,
      createdAt: res.createdAt || version.createdAt,
    };
  }, [commitState]);

  const logoutCurrent = useCallback(async () => {
    clearScheduledTimer();
    if (clientRef.current) {
      await clientRef.current.logout();
    }
    authRef.current = false;
    setAuthenticated(false);
    setPendingBind(null);
    setHistory([]);
    await commitState((prev) => ({ ...prev, lastMessage: '已退出当前设备登录，自动备份已暂停' }));
    onNotify('已退出云端登录');
  }, [clearScheduledTimer, commitState, onNotify]);

  const logoutAllDevices = useCallback(async () => {
    clearScheduledTimer();
    const client = clientRef.current;
    if (client) {
      const res = await client.logoutAll();
      if (!res.ok && res.code !== 'UNAUTHORIZED') {
        setActionMessage(res.message);
        return;
      }
    }
    authRef.current = false;
    setAuthenticated(false);
    setPendingBind(null);
    setHistory([]);
    await commitState((prev) => ({ ...prev, lastMessage: '已退出所有设备登录，需重新验证邮箱' }));
    onNotify('已退出所有设备');
  }, [clearScheduledTimer, commitState, onNotify]);

  const disableAndUnbind = useCallback(async () => {
    clearScheduledTimer();
    if (clientRef.current && authRef.current) {
      await clientRef.current.logout();
    }
    authRef.current = false;
    setAuthenticated(false);
    setPendingBind(null);
    setHistory([]);
    setActionMessage('');
    setAuthError('');
    await commitState(() => createDefaultSyncState());
    onNotify('已停用自动备份（本地与云端历史均已保留）');
  }, [clearScheduledTimer, commitState, onNotify]);

  const nowMs = clockTick;
  const overdue24h = state.enabled && isPendingOver24h(state, nowMs);
  const quota = state.cachedQuota;
  const manualQuotaUsed = isQuotaExhaustedForToday(quota, nowMs, 'manual');
  const quotaLabel = !quota || quota.todayDate !== beijingDate(nowMs)
    ? '等待核对今日额度'
    : quota.autoLimit === undefined
      ? `今日已用 ${quota.dailyUsed}/${quota.dailyLimit}`
      : `自动 ${quota.autoUsed}/${quota.autoLimit} · 手动 ${quota.manualUsed}/${quota.manualLimit}`;
  const quotaUsedToday = isQuotaExhaustedForToday(state.cachedQuota, nowMs);
  const hasUnbackedChanges = Boolean(
    state.enabled && (state.dirtySince !== null || state.pendingCommit !== null),
  );

  const statusBadge = useMemo<CloudStatusBadge>(() => {
    if (!configured || !state.enabled) {
      return { kind: 'off', label: '仅本机', urgent: false };
    }
    if (state.conflict) {
      return { kind: 'conflict', label: '版本有分歧', urgent: true };
    }
    if (!authenticated && !sessionChecking) {
      return { kind: 'reauth', label: '需重新授权', urgent: true };
    }
    if (inFlight) {
      return state.pendingCommit?.status === 'confirming'
        ? { kind: 'confirming', label: '正在确认', urgent: false }
        : { kind: 'syncing', label: '正在备份', urgent: false };
    }
    if (overdue24h) {
      return { kind: 'overdue', label: '超过 24 小时未备份', urgent: true };
    }
    if (state.pendingCommit?.status === 'confirming') {
      return { kind: 'confirming', label: '待确认回执', urgent: false };
    }
    if (hasUnbackedChanges && quotaUsedToday) {
      return {
        kind: 'pending-after-daily',
        label: `${formatBackupTime(state.confirmedAt, nowMs)}已备份，之后有新记录待传`,
        urgent: false,
      };
    }
    if (hasUnbackedChanges) {
      return { kind: 'pending', label: '本机已保存，云端待备份', urgent: false };
    }
    return {
      kind: 'synced',
      label: state.confirmedAt ? `已备份 · ${formatBackupTime(state.confirmedAt, nowMs)}` : '已连接云端',
      urgent: false,
    };
  }, [
    authenticated,
    configured,
    hasUnbackedChanges,
    inFlight,
    nowMs,
    overdue24h,
    quotaUsedToday,
    sessionChecking,
    state.conflict,
    state.confirmedAt,
    state.enabled,
    state.pendingCommit?.status,
  ]);

  return {
    configured,
    state,
    authenticated,
    sessionChecking,
    inFlight,
    statusBadge,
    overdue24h,
    hasUnbackedChanges,
    quotaUsedToday,
    manualQuotaUsed,
    quotaLabel,
    pendingBind,
    history,
    historyLoading,
    historyError,
    authError,
    actionMessage,
    requestLoginCode,
    verifyLoginCode,
    confirmInitialUpload,
    dismissPendingBind,
    triggerManualBackup,
    refreshHistory,
    downloadVersionForPreview,
    useLocalOverConflict,
    logoutCurrent,
    logoutAllDevices,
    disableAndUnbind,
    notifyLocalSaved,
    notifyRestoredFromCloud,
  };
}
