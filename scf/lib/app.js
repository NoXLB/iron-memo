'use strict';

const { normalizeEmail } = require('./config');
const { sha256Hex, timingSafeEqualStr } = require('./crypto');
const {
  buildCookieHeader,
  buildCorsHeaders,
  createMemoryIpLimiter,
  jsonResponse,
  parseCookies,
  parseScfEvent,
} = require('./http');
const { formatOtpEmail } = require('./smtp');
const { createBackupStore } = require('./store');
const {
  inspectBackupJson,
  isValidBackupKind,
  isValidCommitId,
  isValidDateParam,
  isValidEmailFormat,
  isValidOtpFormat,
  isValidSha256,
  isValidSlotParam,
  isValidVersionRef,
} = require('./validation');

const GENERIC_OTP_RESPONSE = '若该邮箱已获授权，请查收验证码';

function parseJsonBody(bodyBuffer, maxBytes) {
  if (bodyBuffer.length > maxBytes) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: '请求体过大' };
  }
  if (bodyBuffer.length === 0) {
    return { ok: false, status: 400, code: 'EMPTY_BODY', message: '请求体不能为空' };
  }
  try {
    const data = JSON.parse(bodyBuffer.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, status: 400, code: 'INVALID_JSON', message: '请求体必须是 JSON 对象' };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', message: 'JSON 格式错误' };
  }
}

function createApp({ config, cos, mailer, now = () => Date.now(), ipLimiter = createMemoryIpLimiter() }) {
  const store = createBackupStore({ cos, config, now });
  const { limits, allowedOrigins, cookieName, cookieSecure, cookiePartitioned } = config;
  const probeCookieName = `${cookieName}_probe`;

  function setSessionCookie(sessionId, maxAgeSeconds) {
    return buildCookieHeader(cookieName, sessionId, {
      maxAgeSeconds,
      secure: cookieSecure,
      partitioned: cookiePartitioned,
    });
  }

  function clearSessionCookie() {
    return buildCookieHeader(cookieName, '', {
      maxAgeSeconds: 0,
      secure: cookieSecure,
      partitioned: cookiePartitioned,
    });
  }

  function checkAllowedOrigin(origin) {
    return Boolean(origin && allowedOrigins.includes(origin));
  }

  function makeAuthSessionResponse(session) {
    return {
      authenticated: true,
      userId: session.userId,
      csrfToken: session.csrfToken,
      idleExpiresAt: session.idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
      needsRefresh: Boolean(session.needsRefresh),
    };
  }

  async function requireSession(req, { requireCsrf = false } = {}) {
    const cookies = parseCookies(req.headers.cookie);
    const sessionId = cookies[cookieName];
    const session = await store.validateSession(sessionId);
    if (!session) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: '登录已失效，请重新验证邮箱' };
    }
    if (requireCsrf) {
      const provided = String(req.headers['x-csrf-token'] || '');
      if (!timingSafeEqualStr(provided, session.csrfToken)) {
        return { ok: false, status: 403, code: 'CSRF_INVALID', message: '安全校验未通过，请刷新后重试' };
      }
    }
    return { ok: true, session };
  }

  async function handleRequest(event) {
    const req = parseScfEvent(event);
    const origin = req.headers.origin || '';
    const cors = buildCorsHeaders(origin, allowedOrigins);
    const nowMs = now();

    // Preflight OPTIONS
    if (req.method === 'OPTIONS') {
      if (!checkAllowedOrigin(origin)) {
        return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' });
      }
      return {
        statusCode: 204,
        headers: { ...cors, 'Cache-Control': 'no-store' },
        body: '',
      };
    }

    // All browser mutation requests must match exact ALLOWED_ORIGIN.
    if (req.method === 'POST' && !checkAllowedOrigin(origin)) {
      return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' }, cors);
    }

    // Bounded in-memory burst rate limiting (per warm instance; never bans permanently).
    const isAuthPath = req.path.startsWith('/v1/auth/');
    const ipLimit = ipLimiter.check(
      `${isAuthPath ? 'auth' : 'api'}:${req.ip}`,
      isAuthPath ? limits.ipAuthLimit : limits.ipApiLimit,
      limits.ipWindowMs,
      nowMs,
    );
    if (!ipLimit.allowed) {
      return jsonResponse(
        429,
        { ok: false, code: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' },
        { ...cors, 'Retry-After': String(ipLimit.retryAfter) },
      );
    }

    try {
      // ---- Cross-site Cookie & CORS Probe (no COS / SMTP needed) ----
      if (req.method === 'GET' && req.path === '/v1/probe') {
        const cookies = parseCookies(req.headers.cookie);
        const probeVal = cookies[probeCookieName] || null;
        return jsonResponse(
          200,
          {
            ok: true,
            serverTime: new Date(nowMs).toISOString(),
            originMatched: checkAllowedOrigin(origin),
            hasProbeCookie: Boolean(probeVal),
            probeCookieEcho: probeVal,
            hasSessionCookie: Boolean(cookies[cookieName]),
            cookieSecure,
            cookiePartitioned,
          },
          cors,
        );
      }

      if (req.method === 'POST' && req.path === '/v1/probe/cookie') {
        const clear = req.query.clear === '1';
        const val = clear ? '' : `p_${nowMs}`;
        const setCookie = buildCookieHeader(probeCookieName, val, {
          maxAgeSeconds: clear ? 0 : 7 * 24 * 60 * 60,
          secure: cookieSecure,
          partitioned: cookiePartitioned,
        });
        return jsonResponse(
          200,
          {
            ok: true,
            action: clear ? 'cleared' : 'set',
            value: clear ? null : val,
            serverTime: new Date(nowMs).toISOString(),
          },
          { ...cors, 'Set-Cookie': setCookie },
        );
      }

      // ---- Auth: Request OTP ----
      if (req.method === 'POST' && req.path === '/v1/auth/request-code') {
        const parsed = parseJsonBody(req.bodyBuffer, limits.maxAuthBodyBytes);
        if (!parsed.ok) {
          return jsonResponse(parsed.status, { ok: false, code: parsed.code, message: parsed.message }, cors);
        }
        const email = normalizeEmail(parsed.data.email);
        if (!isValidEmailFormat(email)) {
          return jsonResponse(400, { ok: false, code: 'INVALID_EMAIL', message: '请输入有效的邮箱地址' }, cors);
        }

        const result = await store.issueOtpChallenge(email);
        if (result.invited && result.sent) {
          const mail = formatOtpEmail(result.code);
          try {
            await mailer.sendMail({ to: email, subject: mail.subject, text: mail.text });
          } catch {
            // Do not leak SMTP details or email allowlist status to caller.
            return jsonResponse(
              503,
              { ok: false, code: 'MAIL_UNAVAILABLE', message: '邮件发送暂时失败，请稍后重试' },
              cors,
            );
          }
        }
        return jsonResponse(200, { ok: true, message: GENERIC_OTP_RESPONSE }, cors);
      }

      // ---- Auth: Verify OTP & create session ----
      if (req.method === 'POST' && req.path === '/v1/auth/verify-code') {
        const parsed = parseJsonBody(req.bodyBuffer, limits.maxAuthBodyBytes);
        if (!parsed.ok) {
          return jsonResponse(parsed.status, { ok: false, code: parsed.code, message: parsed.message }, cors);
        }
        const email = normalizeEmail(parsed.data.email);
        const code = String(parsed.data.code || '').trim();
        if (!isValidEmailFormat(email) || !isValidOtpFormat(code)) {
          return jsonResponse(400, { ok: false, code: 'INVALID_INPUT', message: '邮箱或验证码格式不正确' }, cors);
        }

        const result = await store.verifyOtpAndCreateSession(email, code);
        if (!result.ok) {
          const msg =
            result.reason === 'locked'
              ? '试错次数过多，请重新获取验证码'
              : result.reason === 'expired'
                ? '验证码已过期，请重新获取'
                : '验证码无效或已使用';
          return jsonResponse(401, { ok: false, code: 'OTP_INVALID', message: msg }, cors);
        }
        const maxAge = Math.max(1, Math.floor((result.session.idleExpiresAt - nowMs) / 1000));
        return jsonResponse(
          200,
          { ok: true, ...makeAuthSessionResponse(result.session) },
          { ...cors, 'Set-Cookie': setSessionCookie(result.session.sessionId, maxAge) },
        );
      }

      // ---- Auth: Inspect session ----
      if (req.method === 'GET' && req.path === '/v1/auth/session') {
        if (!checkAllowedOrigin(origin)) {
          return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' });
        }
        const auth = await requireSession(req, { requireCsrf: false });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        return jsonResponse(200, { ok: true, ...makeAuthSessionResponse(auth.session) }, cors);
      }

      // ---- Auth: Refresh / rotate session ----
      if (req.method === 'POST' && req.path === '/v1/auth/refresh') {
        const auth = await requireSession(req, { requireCsrf: true });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        const nextSession = await store.rotateSession(auth.session);
        const maxAge = Math.max(1, Math.floor((nextSession.idleExpiresAt - nowMs) / 1000));
        return jsonResponse(
          200,
          { ok: true, ...makeAuthSessionResponse(nextSession) },
          { ...cors, 'Set-Cookie': setSessionCookie(nextSession.sessionId, maxAge) },
        );
      }

      // ---- Auth: Logout current session ----
      if (req.method === 'POST' && req.path === '/v1/auth/logout') {
        const auth = await requireSession(req, { requireCsrf: true });
        if (!auth.ok) {
          return jsonResponse(
            200,
            { ok: true },
            { ...cors, 'Set-Cookie': clearSessionCookie() },
          );
        }
        await store.revokeSession(auth.session.sessionHash);
        return jsonResponse(200, { ok: true }, { ...cors, 'Set-Cookie': clearSessionCookie() });
      }

      // ---- Auth: Logout all sessions for current user ----
      if (req.method === 'POST' && req.path === '/v1/auth/logout-all') {
        const auth = await requireSession(req, { requireCsrf: true });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        await store.revokeAllUserSessions(auth.session.userId);
        return jsonResponse(200, { ok: true }, { ...cors, 'Set-Cookie': clearSessionCookie() });
      }

      // ---- Backups: Latest metadata (no restore quota consumed) ----
      if (req.method === 'GET' && req.path === '/v1/backups/latest-meta') {
        if (!checkAllowedOrigin(origin)) {
          return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' });
        }
        const auth = await requireSession(req, { requireCsrf: false });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        const [latest, quota] = await Promise.all([
          store.getLatestVersionSummary(auth.session.userId),
          store.getQuotaSummary(auth.session.userId, nowMs),
        ]);
        return jsonResponse(200, { ok: true, latest, quota }, cors);
      }

      // ---- Backups: List metadata summaries ----
      if (req.method === 'GET' && req.path === '/v1/backups') {
        if (!checkAllowedOrigin(origin)) {
          return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' });
        }
        const auth = await requireSession(req, { requireCsrf: false });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        const [listing, quota] = await Promise.all([
          store.listBackups(auth.session.userId, { limit: req.query.limit }),
          store.getQuotaSummary(auth.session.userId, nowMs),
        ]);
        return jsonResponse(200, { ok: true, ...listing, quota }, cors);
      }

      // ---- Backups: Reconcile uncertain commit (without downloading or consuming quota) ----
      if (req.method === 'POST' && req.path === '/v1/backups/reconcile') {
        const auth = await requireSession(req, { requireCsrf: true });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        const parsed = parseJsonBody(req.bodyBuffer, limits.maxAuthBodyBytes);
        if (!parsed.ok) {
          return jsonResponse(parsed.status, { ok: false, code: parsed.code, message: parsed.message }, cors);
        }
        const { commitId, contentSha256, targetDate } = parsed.data;
        if (
          !isValidCommitId(commitId) ||
          !isValidSha256(contentSha256) ||
          (targetDate !== undefined && targetDate !== null && !isValidDateParam(targetDate))
        ) {
          return jsonResponse(400, { ok: false, code: 'INVALID_PARAMS', message: '核对参数无效' }, cors);
        }
        const reconciled = await store.reconcileCommit(auth.session.userId, {
          commitId,
          contentSha256,
          targetDate: targetDate || undefined,
        });
        if (!reconciled.ok) {
          return jsonResponse(
            reconciled.status,
            { ok: false, code: reconciled.code, message: reconciled.message },
            cors,
          );
        }
        return jsonResponse(200, reconciled, cors);
      }

      // ---- Backups: Upload new immutable snapshot ----
      if (req.method === 'POST' && req.path === '/v1/backups') {
        const auth = await requireSession(req, { requireCsrf: true });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        // Envelope allowance of 64 KiB on top of 3 MiB payload.
        const parsed = parseJsonBody(req.bodyBuffer, limits.maxBackupBytes + 64 * 1024);
        if (!parsed.ok) {
          return jsonResponse(parsed.status, { ok: false, code: parsed.code, message: parsed.message }, cors);
        }
        const { commitId, contentSha256, baseVersion, kind, data } = parsed.data;
        if (
          !isValidCommitId(commitId) ||
          !isValidSha256(contentSha256) ||
          !isValidVersionRef(baseVersion) ||
          !isValidBackupKind(kind)
        ) {
          return jsonResponse(400, { ok: false, code: 'INVALID_PARAMS', message: '备份参数无效' }, cors);
        }
        const rawText = typeof data === 'string' ? data : JSON.stringify(data);
        if (typeof rawText !== 'string' || !rawText) {
          return jsonResponse(400, { ok: false, code: 'INVALID_BACKUP', message: '备份内容为空' }, cors);
        }
        const rawBytes = Buffer.byteLength(rawText, 'utf8');
        if (rawBytes > limits.maxBackupBytes) {
          return jsonResponse(
            413,
            { ok: false, code: 'BACKUP_TOO_LARGE', message: '单份备份超过 3 MiB 上限' },
            cors,
          );
        }
        const actualSha = sha256Hex(rawText);
        if (!timingSafeEqualStr(actualSha, contentSha256)) {
          return jsonResponse(400, { ok: false, code: 'SHA_MISMATCH', message: '备份摘要校验不一致' }, cors);
        }
        const inspected = inspectBackupJson(rawText);
        if (!inspected.ok) {
          return jsonResponse(400, { ok: false, code: 'INVALID_BACKUP', message: inspected.error }, cors);
        }

        const saved = await store.saveBackup(auth.session.userId, {
          commitId,
          contentSha256,
          // Keep caller's exact rawText so stored file digest matches contentSha256 byte-for-byte.
          compactText: rawText,
          baseVersion: baseVersion ?? null,
          kind: kind || 'auto',
          exerciseCount: inspected.exerciseCount,
          logCount: inspected.logCount,
          bodyPartCount: inspected.bodyPartCount,
          bodyRecordCount: inspected.bodyRecordCount,
          formatVersion: inspected.formatVersion,
        });
        if (!saved.ok) {
          const extra = saved.retryAfter ? { ...cors, 'Retry-After': String(saved.retryAfter) } : cors;
          return jsonResponse(
            saved.status,
            {
              ok: false,
              code: saved.code,
              message: saved.message,
              ...(saved.latest !== undefined ? { latest: saved.latest } : {}),
            },
            extra,
          );
        }
        return jsonResponse(
          saved.idempotent ? 200 : 201,
          { ok: true, idempotent: saved.idempotent, receipt: saved.receipt },
          cors,
        );
      }

      // ---- Backups: Restore single snapshot by date/slot ----
      const restoreMatch = /^\/v1\/backups\/(\d{4}-\d{2}-\d{2})\/(\d{2})$/.exec(req.path);
      if (req.method === 'GET' && restoreMatch) {
        if (!checkAllowedOrigin(origin)) {
          return jsonResponse(403, { ok: false, code: 'ORIGIN_DENIED', message: '来源未被允许' });
        }
        const auth = await requireSession(req, { requireCsrf: false });
        if (!auth.ok) {
          return jsonResponse(auth.status, { ok: false, code: auth.code, message: auth.message }, cors);
        }
        const [, date, slot] = restoreMatch;
        if (!isValidDateParam(date) || !isValidSlotParam(slot)) {
          return jsonResponse(400, { ok: false, code: 'INVALID_VERSION', message: '版本号格式无效' }, cors);
        }
        const restored = await store.restoreBackup(auth.session.userId, date, slot);
        if (!restored.ok) {
          const extra = restored.retryAfter ? { ...cors, 'Retry-After': String(restored.retryAfter) } : cors;
          return jsonResponse(
            restored.status,
            { ok: false, code: restored.code, message: restored.message },
            extra,
          );
        }
        return {
          statusCode: 200,
          headers: {
            ...cors,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Backup-Version': restored.version,
            'X-Backup-Sha256': restored.sha256,
            'X-Backup-Created-At': restored.createdAt,
          },
          body: restored.bodyText,
        };
      }

      return jsonResponse(404, { ok: false, code: 'NOT_FOUND', message: '接口不存在' }, cors);
    } catch {
      // Never log training data, OTP codes, cookies, emails, or credentials.
      return jsonResponse(500, { ok: false, code: 'INTERNAL_ERROR', message: '服务端处理失败，请稍后重试' }, cors);
    }
  }

  return { handleRequest, store };
}

module.exports = {
  createApp,
};
