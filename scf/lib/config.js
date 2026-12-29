'use strict';

const DEFAULT_LIMITS = Object.freeze({
  otpTtlMs: 5 * 60 * 1000,
  otpCooldownMs: 60 * 1000,
  otpDailyLimit: 5,
  otpMaxAttempts: 5,
  sessionIdleMs: 30 * 24 * 60 * 60 * 1000,
  sessionAbsoluteMs: 90 * 24 * 60 * 60 * 1000,
  sessionRefreshAfterMs: 24 * 60 * 60 * 1000,
  uploadWindowMs: 30 * 1000,
  uploadWindowLimit: 3,
  autoDailyLimit: 5,
  manualDailyLimit: 2,
  restoreDailyLimit: 5,
  maxBackupBytes: 3 * 1024 * 1024, // 3 MiB
  maxAuthBodyBytes: 16 * 1024,
  ipWindowMs: 60 * 1000,
  ipAuthLimit: 20,
  ipApiLimit: 60,
  smtpTimeoutMs: 4000,
});

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function parseAllowedOrigins(raw) {
  const value = String(raw || 'https://noxlb.github.io').trim();
  const list = value
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const origin of list) {
    if (origin === '*') {
      throw new Error('ALLOWED_ORIGIN must not contain wildcard "*"');
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`Invalid ALLOWED_ORIGIN entry: ${origin}`);
    }
    if (parsed.origin !== origin) {
      throw new Error(`ALLOWED_ORIGIN entry must be an origin without path: ${origin}`);
    }
  }
  return list;
}

/**
 * INVITED_USERS_JSON format:
 *   { "alice@qq.com": "u_alice", "bob@qq.com": "u_bob" }
 * Exact full email -> stable userId (letters/digits/_/- only, 1..32 chars).
 */
function parseInvitedUsers(raw) {
  if (!raw || !String(raw).trim()) {
    throw new Error('INVITED_USERS_JSON is required');
  }
  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    throw new Error('INVITED_USERS_JSON must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVITED_USERS_JSON must be a JSON object mapping email -> userId');
  }
  const emailToUser = new Map();
  const userIds = new Set();
  for (const [rawEmail, rawUserId] of Object.entries(parsed)) {
    const email = normalizeEmail(rawEmail);
    const userId = String(rawUserId || '').trim();
    if (!email || !email.includes('@') || email.length > 254) {
      throw new Error(`Invalid invited email entry`);
    }
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(userId)) {
      throw new Error(`Invalid userId format for invited user (allowed: [a-zA-Z0-9_-]{1,32})`);
    }
    if (emailToUser.has(email)) {
      throw new Error('Duplicate email in INVITED_USERS_JSON');
    }
    if (userIds.has(userId)) {
      throw new Error('Duplicate userId in INVITED_USERS_JSON');
    }
    emailToUser.set(email, userId);
    userIds.add(userId);
  }
  if (emailToUser.size === 0) {
    throw new Error('INVITED_USERS_JSON must contain at least one invited email');
  }
  if (emailToUser.size > 10) {
    throw new Error('INVITED_USERS_JSON exceeds personal backup limit (max 10)');
  }
  return emailToUser;
}

function loadConfig(env = process.env) {
  const cosBucket = String(env.COS_BUCKET || '').trim();
  const cosRegion = String(env.COS_REGION || 'ap-shanghai').trim();
  const authSecret = String(env.AUTH_SECRET || '');
  const smtpHost = String(env.SMTP_HOST || 'smtp.qq.com').trim();
  const smtpPort = Number(env.SMTP_PORT || 465);
  const smtpUser = String(env.SMTP_USER || '').trim();
  const smtpPass = String(env.SMTP_PASS || '');
  const cookieName = String(env.COOKIE_NAME || 'im_session').trim();
  const cookieSecure = String(env.COOKIE_SECURE || 'true').toLowerCase() !== 'false';
  const cookiePartitioned = String(env.COOKIE_PARTITIONED || 'true').toLowerCase() !== 'false';
  const smtpTimeoutMs = Number(env.SMTP_TIMEOUT_MS || DEFAULT_LIMITS.smtpTimeoutMs);

  if (!cosBucket) throw new Error('COS_BUCKET is required');
  if (!/^[a-z0-9-]+-\d+$/.test(cosBucket)) {
    throw new Error('COS_BUCKET must include APPID suffix (e.g. mybucket-1250000000)');
  }
  if (!/^[a-z0-9-]+$/.test(cosRegion)) throw new Error('Invalid COS_REGION');
  if (authSecret.length < 32) {
    throw new Error('AUTH_SECRET must be at least 32 characters');
  }
  if (!Number.isInteger(smtpPort) || smtpPort <= 0 || smtpPort > 65535) {
    throw new Error('Invalid SMTP_PORT');
  }
  if (!smtpUser || !smtpPass) {
    throw new Error('SMTP_USER and SMTP_PASS are required');
  }
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(cookieName)) {
    throw new Error('Invalid COOKIE_NAME');
  }
  if (!Number.isFinite(smtpTimeoutMs) || smtpTimeoutMs < 500 || smtpTimeoutMs > 15000) {
    throw new Error('Invalid SMTP_TIMEOUT_MS');
  }

  return {
    cosBucket,
    cosRegion,
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGIN),
    invitedUsers: parseInvitedUsers(env.INVITED_USERS_JSON),
    authSecret,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    smtpTimeoutMs,
    cookieName,
    cookieSecure,
    cookiePartitioned,
    limits: { ...DEFAULT_LIMITS, smtpTimeoutMs },
    // Read COS credentials dynamically per request because SCF rotates CAM Role session tokens.
    getCredentials: () => ({
      secretId: String(env.TENCENTCLOUD_SECRETID || env.COS_SECRET_ID || '').trim(),
      secretKey: String(env.TENCENTCLOUD_SECRETKEY || env.COS_SECRET_KEY || '').trim(),
      sessionToken: String(env.TENCENTCLOUD_SESSIONTOKEN || '').trim(),
    }),
  };
}

module.exports = {
  DEFAULT_LIMITS,
  normalizeEmail,
  parseAllowedOrigins,
  parseInvitedUsers,
  loadConfig,
};
