'use strict';

const {
  DAY_MS,
  addDays,
  beijingDate,
  deriveCsrfToken,
  hashEmail,
  hashOtp,
  hashSessionId,
  md5Hex,
  randomOtp,
  randomToken,
  secondsUntilNextBeijingMidnight,
  sha256Hex,
  timingSafeEqualStr,
} = require('./crypto');

async function listAllObjects(cos, prefix, maxPages = 5) {
  const items = [];
  let marker = null;
  for (let i = 0; i < maxPages; i += 1) {
    const page = await cos.listObjects(prefix, { maxKeys: 1000, marker });
    items.push(...page.items);
    if (!page.isTruncated || !page.nextMarker) break;
    marker = page.nextMarker;
  }
  return items;
}

function slotName(num) {
  return String(num).padStart(2, '0');
}

function epochName(num) {
  return String(num).padStart(6, '0');
}

function parseTrailingNumber(key) {
  const m = /(\d+)\.json$/.exec(key);
  return m ? Number(m[1]) : 0;
}

function parseVersionKey(key) {
  const m = /\/snaps\/(\d{4}-\d{2}-\d{2})\/(\d{2})\.json$/.exec(key);
  if (!m) return null;
  return { date: m[1], slot: m[2], version: `${m[1]}/${m[2]}` };
}

function createBackupStore({ cos, config, now = () => Date.now() }) {
  const { authSecret, limits, invitedUsers } = config;

  function resolveUserByEmail(email) {
    const userId = invitedUsers.get(email);
    if (!userId) return null;
    return { userId, email, emailHash: hashEmail(authSecret, email) };
  }

  function isUserEmailStillInvited(userId, emailHash) {
    for (const [email, uid] of invitedUsers.entries()) {
      if (uid === userId && hashEmail(authSecret, email) === emailHash) {
        return true;
      }
    }
    return false;
  }

  async function getCurrentEpoch(userId) {
    const items = await listAllObjects(cos, `auth/epochs/${userId}/`, 3);
    let maxEpoch = 0;
    for (const item of items) {
      const n = parseTrailingNumber(item.key);
      if (n > maxEpoch) maxEpoch = n;
    }
    return maxEpoch;
  }

  // ---------------------------------------------------------------------------
  // OTP lifecycle (immutable objects, zero DeleteObject)
  // ---------------------------------------------------------------------------

  async function issueOtpChallenge(email) {
    const user = resolveUserByEmail(email);
    if (!user) return { invited: false };

    const nowMs = now();
    const today = beijingDate(nowMs);
    const yesterday = addDays(today, -1);

    // Check recent sends from today and (if within cooldown of midnight) yesterday.
    const todaySends = await listAllObjects(cos, `auth/otp-send/${user.emailHash}/${today}/`, 1);
    const prevSends =
      nowMs - Date.parse(`${today}T00:00:00+08:00`) < limits.otpCooldownMs
        ? await listAllObjects(cos, `auth/otp-send/${user.emailHash}/${yesterday}/`, 1)
        : [];

    if (todaySends.length >= limits.otpDailyLimit) {
      return { invited: true, sent: false, reason: 'daily_limit' };
    }

    const allRecent = [...prevSends, ...todaySends];
    if (allRecent.length > 0) {
      const latestItem = allRecent.sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1))[0];
      const latestRec = await cos.getObject(latestItem.key);
      if (latestRec) {
        const parsed = JSON.parse(latestRec.text);
        if (nowMs - Number(parsed.sentAt || 0) < limits.otpCooldownMs) {
          return { invited: true, sent: false, reason: 'cooldown' };
        }
      }
    }

    const nextSlotNum =
      todaySends.reduce((max, item) => Math.max(max, parseTrailingNumber(item.key)), 0) + 1;
    if (nextSlotNum > limits.otpDailyLimit) {
      return { invited: true, sent: false, reason: 'daily_limit' };
    }

    const challengeId = randomToken(18);
    const code = randomOtp();
    const challengePayload = {
      challengeId,
      userId: user.userId,
      emailHash: user.emailHash,
      otpHash: hashOtp(authSecret, challengeId, user.email, code),
      createdAt: nowMs,
      expiresAt: nowMs + limits.otpTtlMs,
    };

    const challengePut = await cos.putObject(
      `auth/otp/${challengeId}.json`,
      JSON.stringify(challengePayload),
      { forbidOverwrite: true },
    );
    if (!challengePut.ok) {
      return { invited: true, sent: false, reason: 'race' };
    }

    // Atomically reserve send slot: concurrent requests fight over the same slot number.
    const slotPut = await cos.putObject(
      `auth/otp-send/${user.emailHash}/${today}/${slotName(nextSlotNum)}.json`,
      JSON.stringify({ challengeId, sentAt: nowMs }),
      { forbidOverwrite: true },
    );
    if (!slotPut.ok) {
      return { invited: true, sent: false, reason: 'cooldown' };
    }

    return {
      invited: true,
      sent: true,
      challengeId,
      code,
      expiresAt: challengePayload.expiresAt,
      sendKey: `auth/otp-send/${user.emailHash}/${today}/${slotName(nextSlotNum)}.json`,
    };
  }

  async function findLatestSendChallenge(emailHash) {
    const nowMs = now();
    const today = beijingDate(nowMs);
    const yesterday = addDays(today, -1);
    const todayItems = await listAllObjects(cos, `auth/otp-send/${emailHash}/${today}/`, 1);
    const items =
      todayItems.length > 0
        ? todayItems
        : await listAllObjects(cos, `auth/otp-send/${emailHash}/${yesterday}/`, 1);
    if (items.length === 0) return null;
    items.sort((a, b) => (a.key < b.key ? 1 : -1));
    const obj = await cos.getObject(items[0].key);
    if (!obj) return null;
    return JSON.parse(obj.text);
  }

  async function verifyOtpAndCreateSession(email, code) {
    const user = resolveUserByEmail(email);
    if (!user) return { ok: false, reason: 'invalid' };

    const nowMs = now();
    const latestSend = await findLatestSendChallenge(user.emailHash);
    if (!latestSend || !latestSend.challengeId) {
      return { ok: false, reason: 'invalid' };
    }

    const challengeObj = await cos.getObject(`auth/otp/${latestSend.challengeId}.json`);
    if (!challengeObj) return { ok: false, reason: 'invalid' };
    const challenge = JSON.parse(challengeObj.text);

    if (challenge.userId !== user.userId || challenge.emailHash !== user.emailHash) {
      return { ok: false, reason: 'invalid' };
    }
    if (nowMs > Number(challenge.expiresAt || 0)) {
      return { ok: false, reason: 'expired' };
    }

    const usedHead = await cos.headObject(`auth/otp-used/${challenge.challengeId}.json`);
    if (usedHead.exists) {
      return { ok: false, reason: 'used' };
    }

    const attemptItems = await listAllObjects(cos, `auth/otp-attempts/${challenge.challengeId}/`, 1);
    if (attemptItems.length >= limits.otpMaxAttempts) {
      return { ok: false, reason: 'locked' };
    }

    const expectedHash = hashOtp(authSecret, challenge.challengeId, user.email, code);
    if (!timingSafeEqualStr(expectedHash, challenge.otpHash)) {
      const nextAttempt =
        attemptItems.reduce((max, item) => Math.max(max, parseTrailingNumber(item.key)), 0) + 1;
      if (nextAttempt <= limits.otpMaxAttempts) {
        await cos.putObject(
          `auth/otp-attempts/${challenge.challengeId}/${slotName(nextAttempt)}.json`,
          JSON.stringify({ at: nowMs }),
          { forbidOverwrite: true },
        );
      }
      return { ok: false, reason: nextAttempt >= limits.otpMaxAttempts ? 'locked' : 'invalid' };
    }

    // Atomic single-use claim: only one concurrent caller can win this PUT.
    const usedPut = await cos.putObject(
      `auth/otp-used/${challenge.challengeId}.json`,
      JSON.stringify({ at: nowMs }),
      { forbidOverwrite: true },
    );
    if (!usedPut.ok) {
      return { ok: false, reason: 'used' };
    }

    const session = await createSession({
      userId: user.userId,
      emailHash: user.emailHash,
      absoluteExpiresAt: nowMs + limits.sessionAbsoluteMs,
      rotatedFrom: null,
    });
    return { ok: true, session };
  }

  // ---------------------------------------------------------------------------
  // Sessions (idle 30d, absolute 90d, rotation on refresh, epoch logout-all)
  // ---------------------------------------------------------------------------

  async function createSession({ userId, emailHash, absoluteExpiresAt, rotatedFrom }) {
    const nowMs = now();
    const epoch = await getCurrentEpoch(userId);
    const sessionId = randomToken(32);
    const sessionHash = hashSessionId(authSecret, sessionId);
    const idleExpiresAt = Math.min(nowMs + limits.sessionIdleMs, absoluteExpiresAt);
    const record = {
      sessionHash,
      userId,
      emailHash,
      epoch,
      createdAt: nowMs,
      idleExpiresAt,
      absoluteExpiresAt,
      rotatedFrom: rotatedFrom || null,
    };
    const put = await cos.putObject(`auth/sessions/${sessionHash}.json`, JSON.stringify(record), {
      forbidOverwrite: true,
    });
    if (!put.ok) {
      throw new Error('Session creation conflict');
    }
    return {
      sessionId,
      sessionHash,
      userId,
      csrfToken: deriveCsrfToken(authSecret, sessionId),
      createdAt: nowMs,
      idleExpiresAt,
      absoluteExpiresAt,
    };
  }

  async function validateSession(sessionId) {
    if (!sessionId || typeof sessionId !== 'string' || sessionId.length < 20) return null;
    const nowMs = now();
    const sessionHash = hashSessionId(authSecret, sessionId);
    const obj = await cos.getObject(`auth/sessions/${sessionHash}.json`);
    if (!obj) return null;
    const record = JSON.parse(obj.text);

    if (nowMs > Number(record.idleExpiresAt || 0) || nowMs > Number(record.absoluteExpiresAt || 0)) {
      return null;
    }
    if (!isUserEmailStillInvited(record.userId, record.emailHash)) {
      return null;
    }

    const revokedHead = await cos.headObject(`auth/revoked/${sessionHash}.json`);
    if (revokedHead.exists) return null;

    const currentEpoch = await getCurrentEpoch(record.userId);
    if (Number(record.epoch || 0) < currentEpoch) return null;

    return {
      sessionId,
      sessionHash,
      userId: record.userId,
      emailHash: record.emailHash,
      csrfToken: deriveCsrfToken(authSecret, sessionId),
      createdAt: Number(record.createdAt),
      idleExpiresAt: Number(record.idleExpiresAt),
      absoluteExpiresAt: Number(record.absoluteExpiresAt),
      needsRefresh: nowMs - Number(record.createdAt) >= limits.sessionRefreshAfterMs,
    };
  }

  async function revokeSession(sessionHash) {
    await cos.putObject(
      `auth/revoked/${sessionHash}.json`,
      JSON.stringify({ at: now() }),
      { forbidOverwrite: true },
    );
  }

  async function rotateSession(currentSession) {
    const newSession = await createSession({
      userId: currentSession.userId,
      emailHash: currentSession.emailHash,
      absoluteExpiresAt: currentSession.absoluteExpiresAt,
      rotatedFrom: currentSession.sessionHash,
    });
    await revokeSession(currentSession.sessionHash);
    return newSession;
  }

  async function revokeAllUserSessions(userId) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await getCurrentEpoch(userId);
      const next = current + 1;
      const put = await cos.putObject(
        `auth/epochs/${userId}/${epochName(next)}.json`,
        JSON.stringify({ at: now() }),
        { forbidOverwrite: true },
      );
      if (put.ok) return next;
    }
    throw new Error('Failed to advance user session epoch');
  }

  // ---------------------------------------------------------------------------
  // Backups (immutable snapshots, 30s/3 attempts, 5 auto + 2 manual/day, 5/day restores)
  // ---------------------------------------------------------------------------

  async function listUploadAttemptsInWindow(userId, nowMs) {
    const today = beijingDate(nowMs);
    const yesterday = addDays(today, -1);
    const todayStartMs = Date.parse(`${today}T00:00:00+08:00`);
    const todayItems = await listAllObjects(cos, `auth/upload-attempts/${userId}/${today}/`, 2);
    const prevItems =
      nowMs - todayStartMs < limits.uploadWindowMs
        ? await listAllObjects(cos, `auth/upload-attempts/${userId}/${yesterday}/`, 2)
        : [];
    const active = [];
    for (const item of [...prevItems, ...todayItems]) {
      const m = /\/(\d+)-[a-zA-Z0-9_-]+\.json$/.exec(item.key);
      const ts = m ? Number(m[1]) : Date.parse(item.lastModified);
      if (Number.isFinite(ts) && nowMs - ts < limits.uploadWindowMs) {
        active.push(ts);
      }
    }
    active.sort((a, b) => a - b);
    return active;
  }

  async function recordUploadAttempt(userId, nowMs) {
    const today = beijingDate(nowMs);
    const key = `auth/upload-attempts/${userId}/${today}/${nowMs}-${randomToken(6)}.json`;
    await cos.putObject(key, JSON.stringify({ at: nowMs }), { forbidOverwrite: true });
  }

  async function uploadQuota(snaps) {
    // Snapshot metadata survives an interrupted receipt write.
    const kinds = await Promise.all(snaps.map(async ({ key }) => {
      const head = await cos.headObject(key);
      if (head.meta?.kind) return head.meta.kind;
      const legacy = await cos.getObject(key.replace('/snaps/', '/meta/'));
      return legacy ? JSON.parse(legacy.text).kind : 'auto';
    }));
    const manualUsed = kinds.filter(kind => kind === 'manual').length;
    return {
      dailyUsed: snaps.length,
      dailyLimit: limits.autoDailyLimit + limits.manualDailyLimit,
      autoUsed: snaps.length - manualUsed,
      autoLimit: limits.autoDailyLimit,
      manualUsed,
      manualLimit: limits.manualDailyLimit,
    };
  }

  async function getQuotaSummary(userId, nowMs = now()) {
    const today = beijingDate(nowMs);
    const [snapsToday, attempts, restoresToday] = await Promise.all([
      listAllObjects(cos, `backups/${userId}/snaps/${today}/`, 1),
      listUploadAttemptsInWindow(userId, nowMs),
      listAllObjects(cos, `auth/restores/${userId}/${today}/`, 1),
    ]);
    return {
      todayDate: today,
      ...(await uploadQuota(snapsToday)),
      windowUsed: attempts.length,
      windowLimit: limits.uploadWindowLimit,
      restoresUsed: restoresToday.length,
      restoresLimit: limits.restoreDailyLimit,
    };
  }

  async function listBackups(userId, { limit = 50 } = {}) {
    const clamped = Math.max(1, Math.min(200, Number(limit) || 50));
    const snapItems = await listAllObjects(cos, `backups/${userId}/snaps/`, 5);
    snapItems.sort((a, b) => (a.key < b.key ? 1 : -1));
    const slice = snapItems.slice(0, clamped);
    const versions = [];
    for (const item of slice) {
      const parsed = parseVersionKey(item.key);
      if (!parsed) continue;
      const metaObj = await cos.getObject(`backups/${userId}/meta/${parsed.date}/${parsed.slot}.json`);
      if (metaObj) {
        versions.push(JSON.parse(metaObj.text));
      } else {
        versions.push({
          version: parsed.version,
          date: parsed.date,
          slot: parsed.slot,
          createdAt: item.lastModified,
          bytes: item.size,
          metaMissing: true,
        });
      }
    }
    return {
      latestVersion: versions.length > 0 ? versions[0].version : null,
      versions,
      totalFound: snapItems.length,
    };
  }

  async function getLatestVersionSummary(userId) {
    const snapItems = await listAllObjects(cos, `backups/${userId}/snaps/`, 5);
    if (snapItems.length === 0) return null;
    snapItems.sort((a, b) => (a.key < b.key ? 1 : -1));
    const parsed = parseVersionKey(snapItems[0].key);
    if (!parsed) return null;
    const metaObj = await cos.getObject(`backups/${userId}/meta/${parsed.date}/${parsed.slot}.json`);
    if (metaObj) return JSON.parse(metaObj.text);
    return {
      version: parsed.version,
      date: parsed.date,
      slot: parsed.slot,
      createdAt: snapItems[0].lastModified,
      bytes: snapItems[0].size,
      metaMissing: true,
    };
  }

  async function repairReceiptsIfMissing(userId, receipt) {
    const metaKey = `backups/${userId}/meta/${receipt.date}/${receipt.slot}.json`;
    const commitKey = `backups/${userId}/commits/${receipt.commitId}.json`;
    await cos.putObject(metaKey, JSON.stringify(receipt), { forbidOverwrite: true });
    await cos.putObject(commitKey, JSON.stringify(receipt), { forbidOverwrite: true });
  }

  function buildReceiptFromParsed({ date, slot, createdAt, commitId, contentSha256, bytes, baseVersion, kind, rawText }) {
    let exerciseCount;
    let logCount;
    let bodyPartCount;
    let bodyRecordCount;
    let formatVersion;
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        bodyPartCount = Array.isArray(parsed.bodyParts) ? parsed.bodyParts.length : undefined;
        if (parsed.version === 1 || parsed.version === 2 || parsed.version === 3) formatVersion = parsed.version;
        if (Array.isArray(parsed.bodyRecords)) bodyRecordCount = parsed.bodyRecords.length;
        if (Array.isArray(parsed.exercises)) {
          exerciseCount = parsed.exercises.length;
          logCount = parsed.exercises.reduce(
            (sum, ex) => sum + (ex && Array.isArray(ex.logs) ? ex.logs.length : 0),
            0,
          );
        }
      }
    } catch {
      // Leave optional counts undefined if body parsing is skipped.
    }
    return {
      version: `${date}/${slot}`,
      date,
      slot,
      createdAt,
      commitId,
      contentSha256,
      bytes,
      baseVersion: baseVersion ?? null,
      kind: kind || 'auto',
      ...(exerciseCount !== undefined ? { exerciseCount } : {}),
      ...(logCount !== undefined ? { logCount } : {}),
      ...(bodyPartCount !== undefined ? { bodyPartCount } : {}),
      ...(bodyRecordCount !== undefined ? { bodyRecordCount } : {}),
      ...(formatVersion !== undefined ? { formatVersion } : {}),
    };
  }

  async function tryReconcileSnapshotForCommit(userId, date, { commitId, contentSha256 }) {
    const snapItems = await listAllObjects(cos, `backups/${userId}/snaps/${date}/`, 1);
    if (snapItems.length === 0) {
      return { found: false, dateHasBackup: false };
    }
    snapItems.sort((a, b) => (a.key < b.key ? 1 : -1));
    for (const item of snapItems) {
      const parsedKey = parseVersionKey(item.key);
      if (!parsedKey) continue;
      const head = await cos.headObject(item.key);
      if (!head.exists) continue;
      const meta = head.meta || {};
      const metaCommit = meta['commit-id'];
      const metaSha = meta.sha256;

      // Fast path: custom object metadata written with the snapshot matches commit & digest without full GET.
      if (metaCommit && metaSha) {
        if (metaCommit === commitId && metaSha === contentSha256) {
          const existingMeta = await cos.getObject(`backups/${userId}/meta/${parsedKey.date}/${parsedKey.slot}.json`);
          const receipt = existingMeta
            ? JSON.parse(existingMeta.text)
            : {
                version: parsedKey.version,
                date: parsedKey.date,
                slot: parsedKey.slot,
                createdAt: head.lastModified || item.lastModified,
                commitId,
                contentSha256,
                bytes: head.contentLength || item.size,
                baseVersion: null,
                kind: meta.kind || 'auto',
                repaired: true,
              };
          await repairReceiptsIfMissing(userId, receipt);
          return { found: true, repaired: true, receipt };
        }
        continue;
      }

      // Fallback for legacy objects lacking x-cos-meta-*: read body to verify SHA-256 directly.
      const obj = await cos.getObject(item.key);
      if (obj && sha256Hex(obj.body) === contentSha256) {
        const existingMeta = await cos.getObject(`backups/${userId}/meta/${parsedKey.date}/${parsedKey.slot}.json`);
        const receipt = existingMeta
          ? JSON.parse(existingMeta.text)
          : buildReceiptFromParsed({
              date: parsedKey.date,
              slot: parsedKey.slot,
              createdAt: obj.lastModified || item.lastModified,
              commitId,
              contentSha256,
              bytes: obj.contentLength,
              baseVersion: null,
              kind: 'auto',
              rawText: obj.text,
            });
        await repairReceiptsIfMissing(userId, receipt);
        return { found: true, repaired: true, receipt };
      }
    }
    return { found: false, dateHasBackup: true };
  }

  async function reconcileCommit(userId, { commitId, contentSha256, targetDate }) {
    const commitKey = `backups/${userId}/commits/${commitId}.json`;
    const existingCommit = await cos.getObject(commitKey);
    if (existingCommit) {
      const receipt = JSON.parse(existingCommit.text);
      if (receipt.contentSha256 !== contentSha256) {
        return { ok: false, status: 409, code: 'COMMIT_MISMATCH', message: '同一提交标识对应的内容不一致' };
      }
      return { ok: true, found: true, repaired: false, receipt };
    }
    const checkDate = targetDate || beijingDate(now());
    const result = await tryReconcileSnapshotForCommit(userId, checkDate, { commitId, contentSha256 });
    return { ok: true, ...result };
  }

  async function saveBackup(userId, payload) {
    const nowMs = now();
    const today = beijingDate(nowMs);
    const {
      commitId,
      contentSha256,
      compactText,
      baseVersion,
      kind,
      exerciseCount,
      logCount,
      bodyPartCount,
      bodyRecordCount,
      formatVersion,
    } = payload;

    // 1. Check idempotency first so safe retries do not consume daily or 30s slots (even across days).
    const commitKey = `backups/${userId}/commits/${commitId}.json`;
    const existingCommit = await cos.getObject(commitKey);
    if (existingCommit) {
      const receipt = JSON.parse(existingCommit.text);
      if (receipt.contentSha256 !== contentSha256) {
        return { ok: false, status: 409, code: 'COMMIT_MISMATCH', message: '同一提交标识对应的内容不一致' };
      }
      return { ok: true, idempotent: true, receipt };
    }

    // 2. Check daily quota BEFORE writing upload-attempt markers so over-quota rejects do not create extra COS objects.
    const todaySnaps = await listAllObjects(cos, `backups/${userId}/snaps/${today}/`, 1);
    const quota = await uploadQuota(todaySnaps);
    const manual = kind === 'manual';
    if (manual ? quota.manualUsed >= quota.manualLimit : quota.autoUsed >= quota.autoLimit) {
      // Self-heal if snapshot succeeded earlier today but meta/commit receipt write failed.
      const healed = await tryReconcileSnapshotForCommit(userId, today, { commitId, contentSha256 });
      if (healed.found) {
        return { ok: true, idempotent: true, repaired: true, receipt: healed.receipt };
      }
      return {
        ok: false,
        status: 429,
        code: 'DAILY_LIMIT',
        retryAfter: secondsUntilNextBeijingMidnight(nowMs),
        message: manual ? '今日手动备份已达上限' : '今日自动备份已达上限',
      };
    }

    // 3. Enforce rolling 30s attempt limit across instances & midnight (only when quota remains).
    const activeAttempts = await listUploadAttemptsInWindow(userId, nowMs);
    if (activeAttempts.length >= limits.uploadWindowLimit) {
      const retryAfter = Math.max(
        1,
        Math.ceil((limits.uploadWindowMs - (nowMs - activeAttempts[0])) / 1000),
      );
      return {
        ok: false,
        status: 429,
        code: 'RATE_LIMITED',
        retryAfter,
        message: '操作过于频繁，请稍后自动重试',
      };
    }

    await recordUploadAttempt(userId, nowMs);

    // 4. Conflict detection applies to ALL writes (no kind=conflict bypass).
    const latest = await getLatestVersionSummary(userId);
    const latestVersion = latest ? latest.version : null;
    if (latestVersion !== null && (baseVersion ?? null) !== latestVersion) {
      return {
        ok: false,
        status: 409,
        code: 'VERSION_CONFLICT',
        latest,
        message: '云端已有更新版本，请先核对后再决定是否覆盖或恢复',
      };
    }

    // 5. Both kinds compete for the same chronological, immutable slot.
    const nextSlotNum =
      todaySnaps.reduce((max, item) => Math.max(max, parseTrailingNumber(item.key)), 0) + 1;
    if (nextSlotNum > 99) {
      return { ok: false, status: 429, code: 'DAILY_LIMIT', message: '今日版本编号已用完' };
    }

    const slot = slotName(nextSlotNum);
    const version = `${today}/${slot}`;
    const snapKey = `backups/${userId}/snaps/${today}/${slot}.json`;
    const bodyBuf = Buffer.from(compactText, 'utf8');
    const expectedMd5 = md5Hex(bodyBuf);

    const snapPut = await cos.putObject(snapKey, bodyBuf, {
      contentType: 'application/json; charset=utf-8',
      forbidOverwrite: true,
      meta: {
        'commit-id': commitId,
        kind: kind || 'auto',
        sha256: contentSha256,
      },
    });
    if (!snapPut.ok) {
      return {
        ok: false,
        status: 409,
        code: 'SLOT_CONFLICT',
        retryAfter: 2,
        message: '检测到并发写入同一版本槽位，请先重新核对云端版本',
      };
    }

    // 6. Verify readability, byte length, and MD5 ETag before acknowledging.
    const head = await cos.headObject(snapKey);
    if (!head.exists || head.contentLength !== bodyBuf.length || (head.etag && head.etag !== expectedMd5)) {
      throw new Error('Backup readback verification failed');
    }

    const receipt = {
      version,
      date: today,
      slot,
      createdAt: new Date(nowMs).toISOString(),
      commitId,
      contentSha256,
      bytes: bodyBuf.length,
      baseVersion: baseVersion ?? null,
      kind: kind || 'auto',
      exerciseCount,
      logCount,
      bodyPartCount,
      ...(bodyRecordCount !== undefined ? { bodyRecordCount } : {}),
      ...(formatVersion !== undefined ? { formatVersion } : {}),
    };

    await repairReceiptsIfMissing(userId, receipt);

    return { ok: true, idempotent: false, receipt };
  }

  async function restoreBackup(userId, date, slot) {
    const nowMs = now();
    const today = beijingDate(nowMs);
    const snapKey = `backups/${userId}/snaps/${date}/${slot}.json`;

    // Reserve daily restore quota atomically (5 full restores / day).
    const todayRestores = await listAllObjects(cos, `auth/restores/${userId}/${today}/`, 1);
    if (todayRestores.length >= limits.restoreDailyLimit) {
      return {
        ok: false,
        status: 429,
        code: 'RESTORE_DAILY_LIMIT',
        retryAfter: secondsUntilNextBeijingMidnight(nowMs),
        message: '今日云端完整恢复次数已达上限（5 次），请明日再试或使用本地 JSON 恢复',
      };
    }

    const obj = await cos.getObject(snapKey);
    if (!obj) {
      return { ok: false, status: 404, code: 'NOT_FOUND', message: '未找到指定备份版本' };
    }

    const nextNum =
      todayRestores.reduce((max, item) => Math.max(max, parseTrailingNumber(item.key)), 0) + 1;
    if (nextNum > limits.restoreDailyLimit) {
      return {
        ok: false,
        status: 429,
        code: 'RESTORE_DAILY_LIMIT',
        retryAfter: secondsUntilNextBeijingMidnight(nowMs),
        message: '今日云端完整恢复次数已达上限（5 次）',
      };
    }
    const claim = await cos.putObject(
      `auth/restores/${userId}/${today}/${slotName(nextNum)}.json`,
      JSON.stringify({ at: nowMs, version: `${date}/${slot}` }),
      { forbidOverwrite: true },
    );
    if (!claim.ok) {
      return {
        ok: false,
        status: 429,
        code: 'RESTORE_DAILY_LIMIT',
        retryAfter: 2,
        message: '并发恢复请求过多，请稍后重试',
      };
    }

    const actualSha = sha256Hex(obj.body);
    const metaObj = await cos.getObject(`backups/${userId}/meta/${date}/${slot}.json`);
    const meta = metaObj ? JSON.parse(metaObj.text) : null;
    if (meta && meta.contentSha256 && meta.contentSha256 !== actualSha) {
      return { ok: false, status: 500, code: 'INTEGRITY_ERROR', message: '远端备份摘要校验失败' };
    }

    return {
      ok: true,
      version: `${date}/${slot}`,
      sha256: actualSha,
      createdAt: (meta && meta.createdAt) || obj.lastModified,
      bodyText: obj.text,
    };
  }

  return {
    resolveUserByEmail,
    issueOtpChallenge,
    verifyOtpAndCreateSession,
    validateSession,
    revokeSession,
    rotateSession,
    revokeAllUserSessions,
    getQuotaSummary,
    listBackups,
    getLatestVersionSummary,
    reconcileCommit,
    saveBackup,
    restoreBackup,
    _internal: { getCurrentEpoch, listUploadAttemptsInWindow, DAY_MS },
  };
}

module.exports = {
  createBackupStore,
};
