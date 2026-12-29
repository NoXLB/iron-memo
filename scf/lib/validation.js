'use strict';

const { normalizeEmail } = require('./config');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_RE = /^(?:0[1-9]|[1-5]\d|60)$/;
const COMMIT_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const OTP_RE = /^\d{6}$/;
const BACKUP_KINDS = new Set(['auto', 'manual', 'protect']);
const BODY_GOALS = new Set([
  'balanced',
  'fatLoss',
  'muscleGain',
  'recomp',
  'strength',
  'maintain',
]);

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

function isBodyMeasurementNumber(value) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 30 &&
    value <= 250 &&
    Math.abs(value * 10 - Math.round(value * 10)) < 1e-6
  );
}

/**
 * Lightweight structural validation for Iron Memo v1 / v2 backup JSON before persisting to COS.
 * Client still performs full field-level validation via prepareImport() during restore.
 * v2 carries bodyRecords and/or non-default settings.bodyGoal; v1 must not carry them so old
 * clients never re-save a v1 file while silently dropping body data.
 */
function inspectBackupJson(compactJsonText) {
  let parsed;
  try {
    parsed = JSON.parse(compactJsonText);
  } catch {
    return { ok: false, error: '备份内容不是合法 JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份内容必须是 JSON 对象' };
  }
  if (parsed.version !== 1 && parsed.version !== 2) {
    return { ok: false, error: '仅支持 version: 1 或 version: 2 的备份格式' };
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

  let bodyGoal = null;
  if (parsed.settings !== undefined) {
    if (!parsed.settings || typeof parsed.settings !== 'object' || Array.isArray(parsed.settings)) {
      return { ok: false, error: 'settings 必须是对象' };
    }
    if (parsed.settings.bodyGoal !== undefined) {
      if (!BODY_GOALS.has(parsed.settings.bodyGoal)) {
        return { ok: false, error: 'settings.bodyGoal 不是有效的关注点' };
      }
      bodyGoal = parsed.settings.bodyGoal;
    }
  }

  let bodyRecordCount = 0;
  if (parsed.bodyRecords !== undefined) {
    if (!Array.isArray(parsed.bodyRecords)) {
      return { ok: false, error: 'bodyRecords 必须是数组' };
    }
    bodyRecordCount = parsed.bodyRecords.length;
    const dates = new Set();
    for (const item of parsed.bodyRecords) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, error: 'bodyRecords 中的记录必须是对象' };
      }
      if (!isValidDateParam(item.date)) {
        return { ok: false, error: `身体记录日期无效：${String(item.date ?? '缺失')}` };
      }
      if (dates.has(item.date)) {
        return { ok: false, error: `身体记录日期重复：${item.date}` };
      }
      dates.add(item.date);
      if (item.weightKg !== undefined && !isBodyMeasurementNumber(item.weightKg)) {
        return { ok: false, error: `身体记录 ${item.date} 的 weightKg 无效（需 30–250 且最多一位小数）` };
      }
      if (item.waistCm !== undefined && !isBodyMeasurementNumber(item.waistCm)) {
        return { ok: false, error: `身体记录 ${item.date} 的 waistCm 无效（需 30–250 且最多一位小数）` };
      }
      if (item.weightKg === undefined && item.waistCm === undefined) {
        return { ok: false, error: `身体记录 ${item.date} 至少需要体重或腰围一项` };
      }
    }
  }

  const nonDefaultGoal = bodyGoal !== null && bodyGoal !== 'balanced';
  if (parsed.version === 1 && (bodyRecordCount > 0 || nonDefaultGoal)) {
    return {
      ok: false,
      error: 'version: 1 不能包含非空 bodyRecords 或非默认 bodyGoal（旧客户端会丢失数据），请使用 version: 2',
    };
  }

  return {
    ok: true,
    compactText: JSON.stringify(parsed),
    exerciseCount: parsed.exercises.length,
    logCount,
    bodyPartCount: parsed.bodyParts.length,
    bodyRecordCount,
    formatVersion: parsed.version,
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
  inspectV1BackupJson: inspectBackupJson,
  inspectBackupJson,
};
