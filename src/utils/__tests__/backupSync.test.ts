import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_BACKUP_DEBOUNCE_MS,
  OVERDUE_WARNING_MS,
  beijingDate,
  createDefaultSyncState,
  evaluateAutoSyncAction,
  formatBackupTime,
  isPendingOver24h,
  isQuotaExhaustedForToday,
  recordRoundFailure,
  type BackupSyncState,
} from '../backupSync';
import {
  computeContentHash,
  createCloudBackupClient,
  normalizeBackupApiUrl,
  sha256Hex,
} from '../cloudBackup';
import { makeData, makeExercise, makeLog } from '../../test/fixtures';

function makeEnabledState(overrides: Partial<BackupSyncState> = {}): BackupSyncState {
  return {
    ...createDefaultSyncState(),
    enabled: true,
    userId: 'u_alice',
    confirmedVersion: '2026-12-20/01',
    confirmedContentHash: 'hash_old',
    confirmedAt: '2026-12-20T00:00:00.000Z',
    cachedQuota: {
      todayDate: '2026-12-21',
      dailyUsed: 0,
      dailyLimit: 1,
      restoresUsed: 0,
      restoresLimit: 5,
    },
    ...overrides,
  };
}

describe('normalizeBackupApiUrl', () => {
  it('accepts https and localhost http URLs, rejects empty/insecure/malformed', () => {
    expect(normalizeBackupApiUrl(undefined)).toBeNull();
    expect(normalizeBackupApiUrl('')).toBeNull();
    expect(normalizeBackupApiUrl('http://example.com')).toBeNull();
    expect(normalizeBackupApiUrl('https://user:pass@example.com')).toBeNull();
    expect(normalizeBackupApiUrl('https://1314.ap-shanghai.tencentscf.com/')).toBe(
      'https://1314.ap-shanghai.tencentscf.com',
    );
    expect(normalizeBackupApiUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
  });
});

describe('computeContentHash', () => {
  it('ignores exportedAt/filter changes and detects weight changes with same log count', async () => {
    const a = makeData([makeExercise([makeLog('2026-12-21', 45, 'kg', 'machine', { id: 'l1' })], { id: 'e1' })]);
    const b = makeData([makeExercise([makeLog('2026-12-21', 45, 'kg', 'machine', { id: 'l1' })], { id: 'e1' })]);
    const c = makeData([makeExercise([makeLog('2026-12-21', 47.5, 'kg', 'machine', { id: 'l1' })], { id: 'e1' })]);

    const h1 = await computeContentHash(a, 'light');
    const h2 = await computeContentHash(b, 'light');
    const h3 = await computeContentHash(c, 'light');
    const h4 = await computeContentHash(a, 'dark');

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);
  });
});

describe('evaluateAutoSyncAction (daily quota state machine)', () => {
  const baseNow = Date.parse('2026-12-21T10:00:00+08:00');
  const baseCtx = {
    configured: true,
    authenticated: true,
    storageCorrupted: false,
    inFlight: false,
    online: true,
    visible: true,
    localIsEmpty: false,
    currentContentHash: 'hash_new',
    nowMs: baseNow,
  };

  it('flushes changes on backgrounding while preserving independent manual quota', () => {
    const quota = {
      todayDate: '2026-12-21', dailyUsed: 5, dailyLimit: 7, restoresUsed: 0, restoresLimit: 5,
      autoUsed: 5, autoLimit: 5, manualUsed: 0, manualLimit: 2,
    };
    const state = makeEnabledState({ cachedQuota: quota, lastEditedAt: baseNow });
    const ctx = { ...baseCtx, state, visible: false, flush: true };
    expect(evaluateAutoSyncAction(ctx)).toEqual({ type: 'noop', reason: 'daily-limit' });
    expect(isQuotaExhaustedForToday(quota, baseNow, 'manual')).toBe(false);
    state.cachedQuota = { ...quota, autoUsed: 3, manualUsed: 2 };
    expect(isQuotaExhaustedForToday(state.cachedQuota, baseNow, 'manual')).toBe(true);
    expect(evaluateAutoSyncAction(ctx)).toEqual({ type: 'upload' });
    expect(evaluateAutoSyncAction({ ...ctx, currentContentHash: 'hash_old' })).toEqual({
      type: 'noop', reason: 'clean',
    });
  });

  it('stops on unconfigured, disabled, corrupted, offline, unauthenticated, conflict, or empty initial boot', () => {
    expect(evaluateAutoSyncAction({ ...baseCtx, configured: false, state: makeEnabledState() })).toEqual({
      type: 'noop',
      reason: 'not-configured',
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, state: createDefaultSyncState() })).toEqual({
      type: 'noop',
      reason: 'disabled',
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, storageCorrupted: true, state: makeEnabledState() })).toEqual({
      type: 'noop',
      reason: 'corrupted',
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, authenticated: false, state: makeEnabledState() })).toEqual({
      type: 'noop',
      reason: 'unauthenticated',
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, online: false, state: makeEnabledState() })).toEqual({
      type: 'noop',
      reason: 'offline',
    });
    expect(
      evaluateAutoSyncAction({
        ...baseCtx,
        state: makeEnabledState({
          conflict: { remoteVersion: '2026-12-21/01', remoteCreatedAt: '', reason: 'remote-newer' },
        }),
      }),
    ).toEqual({ type: 'noop', reason: 'conflict' });
    expect(
      evaluateAutoSyncAction({
        ...baseCtx,
        localIsEmpty: true,
        state: makeEnabledState({ confirmedVersion: null, confirmedContentHash: null, dirtySince: '2026-12-21T09:00:00+08:00' }),
      }),
    ).toEqual({ type: 'noop', reason: 'empty-initial' });
  });

  it('fetches meta on new Beijing day and does not upload when clean', () => {
    const staleQuota = makeEnabledState({
      cachedQuota: { todayDate: '2026-12-20', dailyUsed: 1, dailyLimit: 1, restoresUsed: 0, restoresLimit: 5 },
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, state: staleQuota })).toEqual({ type: 'fetch-meta' });
    expect(
      evaluateAutoSyncAction({ ...baseCtx, currentContentHash: 'hash_old', state: makeEnabledState() }),
    ).toEqual({ type: 'noop', reason: 'clean' });
  });

  it('waits 10 minutes after last edit today while foreground, resets on each edit, and uploads immediately for prior-day dirty data', () => {
    const freshDirty = makeEnabledState({
      dirtySince: '2026-12-21T09:58:00+08:00',
      lastEditedAt: baseNow - 2 * 60 * 1000,
    });
    const waitDecision = evaluateAutoSyncAction({ ...baseCtx, state: freshDirty });
    expect(waitDecision).toEqual({ type: 'wait', delayMs: AUTO_BACKUP_DEBOUNCE_MS - 2 * 60 * 1000 });

    // Background defers same-day fresh upload.
    expect(evaluateAutoSyncAction({ ...baseCtx, visible: false, state: freshDirty })).toEqual({
      type: 'noop',
      reason: 'background',
    });

    // At 10 minutes foreground -> upload!
    expect(
      evaluateAutoSyncAction({
        ...baseCtx,
        nowMs: baseNow + 8 * 60 * 1000,
        state: freshDirty,
      }),
    ).toEqual({ type: 'upload' });

    // Leftover dirty data from yesterday uploads immediately on open.
    const leftover = makeEnabledState({
      dirtySince: '2026-12-20T22:00:00+08:00',
      lastEditedAt: baseNow - 10_000,
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, state: leftover })).toEqual({ type: 'upload' });
  });

  it('blocks upload when daily quota is exhausted and flags >24h overdue pending changes', () => {
    const exhausted = makeEnabledState({
      dirtySince: '2026-12-20T09:00:00+08:00',
      cachedQuota: { todayDate: '2026-12-21', dailyUsed: 1, dailyLimit: 1, restoresUsed: 0, restoresLimit: 5 },
    });
    expect(isQuotaExhaustedForToday(exhausted.cachedQuota, baseNow)).toBe(true);
    expect(evaluateAutoSyncAction({ ...baseCtx, state: exhausted })).toEqual({
      type: 'noop',
      reason: 'daily-limit',
    });
    expect(isPendingOver24h(exhausted, baseNow)).toBe(true);
    expect(isPendingOver24h(exhausted, Date.parse('2026-12-20T09:00:00+08:00') + OVERDUE_WARNING_MS - 1)).toBe(false);
    expect(beijingDate(Date.parse('2026-12-21T16:30:00Z'))).toBe('2026-12-22');
    expect(formatBackupTime('2026-12-21T00:00:00Z', baseNow)).toBe('今天 08:00');
  });

  it('reconciles confirming commits before re-uploading and enforces 5s/15s/pause retry schedule', () => {
    const confirming = makeEnabledState({
      pendingCommit: {
        commitId: 'c_12345678',
        payloadText: '{}',
        contentSha256: 'a'.repeat(64),
        contentHash: 'hash_new',
        baseVersion: '2026-12-20/01',
        targetDate: '2026-12-21',
        kind: 'auto',
        createdAt: '2026-12-21T09:50:00+08:00',
        status: 'confirming',
      },
    });
    expect(evaluateAutoSyncAction({ ...baseCtx, state: confirming })).toEqual({ type: 'reconcile' });

    const f1 = recordRoundFailure(createDefaultSyncState().retryState, baseNow);
    expect(f1).toEqual({ roundAttempts: 1, nextRetryAt: baseNow + 5_000, pausedUntilTrigger: false });
    const f2 = recordRoundFailure(f1, baseNow + 5_000);
    expect(f2).toEqual({ roundAttempts: 2, nextRetryAt: baseNow + 20_000, pausedUntilTrigger: false });
    const f3 = recordRoundFailure(f2, baseNow + 20_000);
    expect(f3).toEqual({ roundAttempts: 3, nextRetryAt: null, pausedUntilTrigger: true });
    expect(
      evaluateAutoSyncAction({ ...baseCtx, state: makeEnabledState({ dirtySince: '2026-12-21T09:00:00+08:00', retryState: f3 }) }),
    ).toEqual({ type: 'noop', reason: 'paused' });
  });
});

describe('createCloudBackupClient', () => {
  it('verifies downloaded restore SHA-256 and parses Retry-After headers', async () => {
    const goodBody = '{"version":1,"bodyParts":[],"exercises":[]}';
    const goodSha = await sha256Hex(goodBody);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(goodBody, {
          status: 200,
          headers: {
            'X-Backup-Version': '2026-12-21/01',
            'X-Backup-Sha256': '0'.repeat(64),
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(goodBody, {
          status: 200,
          headers: {
            'X-Backup-Version': '2026-12-21/01',
            'X-Backup-Sha256': goodSha,
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'DAILY_LIMIT', message: 'limit' }), {
          status: 429,
          headers: { 'Retry-After': '3600' },
        }),
      );

    const client = createCloudBackupClient('https://demo.ap-shanghai.tencentscf.com', { fetchImpl: fetchMock });

    const tampered = await client.restoreBackup('2026-12-21', '01');
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) expect(tampered.code).toBe('INTEGRITY');

    const ok = await client.restoreBackup('2026-12-21', '01');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.sha256).toBe(goodSha);

    const limited = await client.uploadBackup({
      commitId: 'c_12345678',
      contentSha256: goodSha,
      baseVersion: null,
      kind: 'manual',
      data: goodBody,
    });
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.code).toBe('DAILY_LIMIT');
      expect(limited.retryAfterSeconds).toBe(3600);
    }
  });
});
