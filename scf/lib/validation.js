'use strict';

const { normalizeEmail } = require('./config');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_RE = /^(?:0[1-9]|[1-5]\d|60)$/;
const COMMIT_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const OTP_RE = /^\d{6}$/;
const BACKUP_KINDS = new Set(['auto', 'manual', 'protect']);

function isValidEmailFormat(raw) {
  const email = normalizeEmail(raw);
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidOtpFormat(raw) {
  return typeof raw === 'string' && OTP_RE.test(raw.trim());
}

function isValidDateParam(raw) {
  if (typeof raw !== 'string' || !DATE_RE.test(raw)) return false;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw;
}

function isValidSlotParam(raw) {
  return typeof raw === 'string' && SLOT_RE.test(raw);
}

function isValidCommitId(raw) {
  return typeof raw === 'string' && COMMIT_ID_RE.test(raw);
}

function isValidSha256(raw) {
  return typeof raw === 'string' && SHA256_RE.test(raw);
}

function isValidBackupKind(raw) {
  return raw === undefined || (typeof raw === 'string' && BACKUP_KINDS.has(raw));
}

function isValidVersionRef(raw) {
  if (raw === null || raw === undefined) return true;
  if (typeof raw !== 'string') return false;
  const m = /^(\d{4}-\d{2}-\d{2})\/((?:0[1-9]|[1-5]\d|60))$/.exec(raw);
  return Boolean(m && isValidDateParam(m[1]));
}

/**
 * Lightweight structural validation for Iron Memo V1 backup JSON before persisting to COS.
 * Client still performs full field-level validation via prepareImport() during restore.
 */
function inspectV1BackupJson(compactJsonText) {
  let parsed;
  try {
    parsed = JSON.parse(compactJsonText);
  } catch {
    return { ok: false, error: '备份内容不是合法 JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份内容必须是 JSON 对象' };
  }
  if (parsed.version !== 1) {
    return { ok: false, error: '仅支持 version: 1 的备份格式' };
  }
  if (!Array.isArray(parsed.bodyParts) || !Array.isArray(parsed.exercises)) {
    return { ok: false, error: '备份缺少 bodyParts 或 exercises 数组' };
  }
  let logCount = 0;
  for (const ex of parsed.exercises) {
    if (!ex || typeof ex !== 'object' || !Array.isArray(ex.logs)) {
      return { ok: false, error: '备份中的动作结构无效' };
    }
    logCount += ex.logs.length;
  }
  return {
    ok: true,
    compactText: JSON.stringify(parsed),
    exerciseCount: parsed.exercises.length,
    logCount,
    bodyPartCount: parsed.bodyParts.length,
  };
}

module.exports = {
  isValidEmailFormat,
  isValidOtpFormat,
  isValidDateParam,
  isValidSlotParam,
  isValidCommitId,
  isValidSha256,
  isValidBackupKind,
  isValidVersionRef,
  inspectV1BackupJson,
};
