import type {
  AppData,
  BodyGoal,
  BodyRecord,
  CalcType,
  DataVersion,
  EffortLevel,
  Exercise,
  ExportBackup,
  SetEntry,
  Settings,
  Theme,
  TrainingGoal,
  TrainingType,
  UserProfile,
  WorkoutLog,
} from '../types';
import {
  addCalendarDays,
  compactLocalDate,
  isValidDateString,
  localToday,
} from './date';
import {
  DEFAULT_SETTINGS,
  LEGACY_ALL_PARTS,
  OVERVIEW_TAB,
  createInitialData,
  isEffortLevel,
  resolveActivePart,
  syncLogRepresentative,
  validateBodyPartName,
  validateExerciseName,
  validateInactivityThreshold,
  validateMaintainThreshold,
  validateReps,
  validateDurationSec,
} from './workout';
import {
  TRAINING_TYPE_LABELS,
  isTrainingType,
  usesWeight,
} from './trainingTypes';
import { MAX_GOAL_SET_COUNT } from './goals';
import {
  isCalcType,
  isUnitAllowedForType,
  milliToNumber,
  normalizeUnit,
  numberToMilli,
} from './weight';
import { cleanUserProfile, validateUserProfile } from './metabolism';
import {
  bodyRecordDateRange,
  canonicalizeAppData,
  canonicalizeBodyRecords,
  getBodyRecords,
  hasNonDefaultBodyGoal,
  inspectBodyRecordObject,
  isBodyGoal,
} from './bodyRecords';

export const DATA_KEY = 'fitness_tracker_data_v1';
export const THEME_KEY = 'fitness_tracker_theme';
export const ACTIVE_PART_KEY = 'fitness_tracker_active_part';
export const STORAGE_KEYS = [DATA_KEY, THEME_KEY, ACTIVE_PART_KEY] as const;

export type StorageKey = (typeof STORAGE_KEYS)[number];

export type SnapshotStorage = StorageLike;

/** 与 window.localStorage 兼容的最小存储接口，便于测试注入失败场景 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserStorage(): StorageLike {
  return window.localStorage;
}

// ---------------------------------------------------------------------------
// 主题与筛选
// ---------------------------------------------------------------------------

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/** 首次跟随系统；仅有合法的本地偏好时优先使用 */
export function resolveInitialTheme(stored: string | null, prefersDark: boolean): Theme {
  if (isTheme(stored)) return stored;
  return prefersDark ? 'dark' : 'light';
}

export function loadTheme(storage: StorageLike, prefersDark: boolean): Theme {
  let stored: string | null = null;
  try {
    stored = storage.getItem(THEME_KEY);
  } catch {
    stored = null;
  }
  return resolveInitialTheme(stored, prefersDark);
}

export function saveTheme(storage: StorageLike, theme: Theme): boolean {
  try {
    storage.setItem(THEME_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function loadActivePartRaw(storage: StorageLike): string {
  try {
    const raw = storage.getItem(ACTIVE_PART_KEY);
    if (!raw || raw === LEGACY_ALL_PARTS) return OVERVIEW_TAB;
    return raw;
  } catch {
    return OVERVIEW_TAB;
  }
}

export function saveActivePart(storage: StorageLike, activePart: string): boolean {
  try {
    storage.setItem(ACTIVE_PART_KEY, activePart);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 校验问题模型
// ---------------------------------------------------------------------------

export interface ValidationIssue {
  /** 可定位的路径，例如 exercises[0].logs[2].totalWeight */
  path: string;
  /** 中文原因，包含动作与日志标识 */
  message: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeLog(index: number, log: Record<string, unknown>): string {
  const id = typeof log.id === 'string' && log.id !== '' ? log.id : `#${index + 1}`;
  const date = typeof log.date === 'string' && log.date !== '' ? log.date : '日期未知';
  return `日志 ${id}（${date}）`;
}

const WEIGHT_ONLY_FIELDS = ['calcType', 'unit', 'totalWeight', 'baseWeight', 'sideWeight'] as const;

/** 归一化自重 / 计时的单条日志（仅逐组记录，不含配重字段） */
function normalizeNonWeightLog(
  log: Record<string, unknown>,
  logPath: string,
  logLabel: string,
  type: TrainingType,
  push: (path: string, message: string) => void,
): WorkoutLog | null {
  let ok = true;
  const typeLabel = TRAINING_TYPE_LABELS[type];
  for (const field of WEIGHT_ONLY_FIELDS) {
    if (log[field] !== undefined) {
      push(`${logPath}.${field}`, `${logLabel}：${typeLabel}记录不包含配重字段 ${field}`);
      ok = false;
    }
  }
  if (!Array.isArray(log.entries) || log.entries.length === 0) {
    push(`${logPath}.entries`, `${logLabel}：${typeLabel}记录需要非空逐组明细`);
    return null;
  }
  const entries: SetEntry[] = [];
  const entryIds = new Set<string>();
  log.entries.forEach((rawEntry, entryIndex) => {
    const entryPath = `${logPath}.entries[${entryIndex}]`;
    if (!isPlainObject(rawEntry)) {
      push(entryPath, `${logLabel}：第 ${entryIndex + 1} 组记录必须是对象`);
      ok = false;
      return;
    }
    const entryLabel = `${logLabel} 第 ${entryIndex + 1} 组`;
    let entryOk = true;
    if (typeof rawEntry.id !== 'string' || rawEntry.id.trim() === '') {
      push(`${entryPath}.id`, `${entryLabel}：组 ID 不能为空`);
      entryOk = false;
    } else if (entryIds.has(rawEntry.id)) {
      push(`${entryPath}.id`, `${entryLabel}：同日组 ID「${rawEntry.id}」重复`);
      entryOk = false;
    } else {
      entryIds.add(rawEntry.id);
    }
    if (rawEntry.trainingType !== undefined && rawEntry.trainingType !== type) {
      push(`${entryPath}.trainingType`, `${entryLabel}：训练类型与所属日志不一致`);
      entryOk = false;
    }
    for (const field of WEIGHT_ONLY_FIELDS) {
      if (rawEntry[field] !== undefined) {
        push(`${entryPath}.${field}`, `${entryLabel}：${typeLabel}组记录不包含配重字段 ${field}`);
        entryOk = false;
      }
    }
    let feeling: EffortLevel | undefined;
    if (rawEntry.feeling !== undefined) {
      if (!isEffortLevel(rawEntry.feeling)) {
        push(`${entryPath}.feeling`, `${entryLabel}：体感必须是 easy / good / hard`);
        entryOk = false;
      } else feeling = rawEntry.feeling;
    }
    let reps: number | undefined;
    if (rawEntry.reps !== undefined) {
      if (type === 'timed') {
        push(`${entryPath}.reps`, `${entryLabel}：计时组不记录次数`);
        entryOk = false;
      } else {
        const repsCheck = validateReps(rawEntry.reps);
        if (!repsCheck.ok) {
          push(`${entryPath}.reps`, `${entryLabel}：${repsCheck.error}`);
          entryOk = false;
        } else reps = repsCheck.value;
      }
    }
    let durationSec: number | undefined;
    if (rawEntry.durationSec !== undefined) {
      if (type !== 'timed') {
        push(`${entryPath}.durationSec`, `${entryLabel}：只有计时组记录时长`);
        entryOk = false;
      } else {
        const durationCheck = validateDurationSec(rawEntry.durationSec);
        if (!durationCheck.ok) {
          push(`${entryPath}.durationSec`, `${entryLabel}：${durationCheck.error}`);
          entryOk = false;
        } else durationSec = durationCheck.value;
      }
    }
    if (rawEntry.legacyOrigin !== undefined && typeof rawEntry.legacyOrigin !== 'boolean') {
      push(`${entryPath}.legacyOrigin`, `${entryLabel}：legacyOrigin 必须是布尔值`);
      entryOk = false;
    }
    if (entryOk) {
      const entry: SetEntry = { id: rawEntry.id as string, trainingType: type };
      if (feeling !== undefined) entry.feeling = feeling;
      if (reps !== undefined) entry.reps = reps;
      if (durationSec !== undefined) entry.durationSec = durationSec;
      if (rawEntry.legacyOrigin === true) entry.legacyOrigin = true;
      entries.push(entry);
    } else {
      ok = false;
    }
  });
  if (!ok) return null;
  return {
    id: log.id as string,
    date: log.date as string,
    trainingType: type,
    entries,
  };
}

/** 归一化并校验个人目标数组 */
function normalizeGoals(
  rawGoals: unknown,
  basePath: string,
  exLabel: string,
  push: (path: string, message: string) => void,
): TrainingGoal[] | undefined {
  if (!Array.isArray(rawGoals)) {
    push(basePath, `${exLabel}：goals 必须是数组`);
    return undefined;
  }
  const goals: TrainingGoal[] = [];
  const ids = new Set<string>();
  let activeOrPaused = 0;
  rawGoals.forEach((raw, index) => {
    const path = `${basePath}[${index}]`;
    if (!isPlainObject(raw)) {
      push(path, `${exLabel}：第 ${index + 1} 个目标必须是对象`);
      return;
    }
    let ok = true;
    if (typeof raw.id !== 'string' || raw.id.trim() === '') {
      push(`${path}.id`, `${exLabel}：目标 ID 不能为空`);
      ok = false;
    } else if (ids.has(raw.id)) {
      push(`${path}.id`, `${exLabel}：目标 ID「${raw.id}」重复`);
      ok = false;
    } else ids.add(raw.id);

    const trainingType = raw.trainingType;
    if (!isTrainingType(trainingType)) {
      push(`${path}.trainingType`, `${exLabel}：目标训练类型无效`);
      return;
    }
    if (raw.status !== 'active' && raw.status !== 'paused' && raw.status !== 'ended') {
      push(`${path}.status`, `${exLabel}：目标状态无效`);
      ok = false;
    }
    if (raw.status === 'active' || raw.status === 'paused') activeOrPaused += 1;

    if (!Number.isInteger(raw.setCount) || (raw.setCount as number) < 1 || (raw.setCount as number) > MAX_GOAL_SET_COUNT) {
      push(`${path}.setCount`, `${exLabel}：目标组数需为 1–${MAX_GOAL_SET_COUNT} 的整数`);
      ok = false;
    }
    if (!Number.isInteger(raw.minValue) || (raw.minValue as number) < 1 || (raw.minValue as number) > 9999) {
      push(`${path}.minValue`, `${exLabel}：每组最低要求需为 1–9999 的整数`);
      ok = false;
    }
    if (raw.maxValue !== undefined) {
      if (!Number.isInteger(raw.maxValue) || (raw.maxValue as number) < 1 || (raw.maxValue as number) > 9999) {
        push(`${path}.maxValue`, `${exLabel}：进阶目标需为 1–9999 的整数`);
        ok = false;
      } else if (Number.isInteger(raw.minValue) && (raw.maxValue as number) <= (raw.minValue as number)) {
        push(`${path}.maxValue`, `${exLabel}：进阶目标必须高于最低要求`);
        ok = false;
      }
    }
    if (!isValidDateString(raw.startDate)) {
      push(`${path}.startDate`, `${exLabel}：目标生效日期无效`);
      ok = false;
    }
    if (raw.endDate !== undefined) {
      if (!isValidDateString(raw.endDate)) {
        push(`${path}.endDate`, `${exLabel}：目标结束日期无效`);
        ok = false;
      } else if (isValidDateString(raw.startDate) && raw.endDate < raw.startDate) {
        push(`${path}.endDate`, `${exLabel}：目标结束日期不能早于生效日期`);
        ok = false;
      }
    }
    if ((raw.status === 'active' || raw.status === 'paused') && raw.endDate !== undefined) {
      push(`${path}.endDate`, `${exLabel}：进行中或暂停的目标不应有结束日期`);
      ok = false;
    }

    const normalized: TrainingGoal = {
      id: String(raw.id ?? ''),
      trainingType,
      status: raw.status as TrainingGoal['status'],
      setCount: raw.setCount as number,
      minValue: raw.minValue as number,
      startDate: raw.startDate as string,
    };
    if (raw.maxValue !== undefined) normalized.maxValue = raw.maxValue as number;
    if (raw.endDate !== undefined) normalized.endDate = raw.endDate as string;
    if (raw.pausedPeriods !== undefined) {
      if (!Array.isArray(raw.pausedPeriods)) {
        push(`${path}.pausedPeriods`, `${exLabel}：暂停区间必须是数组`);
        ok = false;
      } else {
        const periods: { start: string; end?: string }[] = [];
        let prevStart = '';
        const goalEnd = raw.status === 'ended' && isValidDateString(raw.endDate) ? (raw.endDate as string) : null;
        const afterGoalEnd = goalEnd ? addCalendarDays(goalEnd, 1) : null;
        for (let p = 0; p < raw.pausedPeriods.length; p += 1) {
          const item = raw.pausedPeriods[p];
          const pp = `${path}.pausedPeriods[${p}]`;
          if (!isPlainObject(item)) {
            push(pp, `${exLabel}：暂停区间必须是对象`);
            ok = false;
            continue;
          }
          if (!isValidDateString(item.start)) {
            push(`${pp}.start`, `${exLabel}：暂停开始日期无效`);
            ok = false;
            continue;
          }
          if (item.end !== undefined && !isValidDateString(item.end)) {
            push(`${pp}.end`, `${exLabel}：暂停结束日期无效`);
            ok = false;
            continue;
          }
          const start = item.start as string;
          let end: string | undefined = item.end as string | undefined;
          if (end !== undefined && end < start) {
            push(`${pp}.end`, `${exLabel}：暂停结束日期不能早于开始日期`);
            ok = false;
            continue;
          }
          if (isValidDateString(raw.startDate) && start < raw.startDate) {
            push(`${pp}.start`, `${exLabel}：暂停开始日期不能早于目标生效日期`);
            ok = false;
            continue;
          }
          // 同日暂停并恢复产生的零长度区间：静默移除（不是数据损坏）
          if (end !== undefined && end === start) continue;
          if (end === undefined) {
            if (raw.status === 'ended') {
              // 已结束目标不能保留未闭合暂停：位于结束日之后的异常区间移除；覆盖到结束日的部分按结束日次日闭合
              if (!goalEnd || !afterGoalEnd || start > goalEnd) continue;
              end = afterGoalEnd;
            } else if (p < raw.pausedPeriods.length - 1) {
              push(`${pp}.end`, `${exLabel}：非末尾的暂停区间必须有结束日期`);
              ok = false;
              continue;
            } else if (raw.status === 'active') {
              // 进行中的目标不应停留在未闭合的暂停区间：移除
              continue;
            }
          }
          if (goalEnd && afterGoalEnd) {
            if (start > goalEnd) continue;
            if (end !== undefined && end > afterGoalEnd) end = afterGoalEnd;
          }
          if (prevStart && start < prevStart) {
            push(`${pp}.start`, `${exLabel}：暂停区间需按时间升序且不能重叠`);
            ok = false;
            continue;
          }
          prevStart = end ?? start;
          const period: { start: string; end?: string } = { start };
          if (end !== undefined) period.end = end;
          periods.push(period);
        }
        if (periods.length > 0) normalized.pausedPeriods = periods;
      }
    }

    if (usesWeight(trainingType)) {
      let calcType: CalcType = 'machine';
      if (!isCalcType(raw.calcType)) {
        push(`${path}.calcType`, `${exLabel}：目标计重类型无效`);
        ok = false;
      } else if (trainingType === 'assisted' && raw.calcType !== 'machine') {
        push(`${path}.calcType`, `${exLabel}：辅助目标只支持固定器械`);
        ok = false;
      } else calcType = raw.calcType;
      let unit = '';
      if (typeof raw.unit !== 'string') {
        push(`${path}.unit`, `${exLabel}：目标单位必须是文本`);
        ok = false;
      } else {
        unit = normalizeUnit(raw.unit);
        if (unit === '') {
          push(`${path}.unit`, `${exLabel}：目标单位不能为空`);
          ok = false;
        }
        // 注意：历史/旧客户端异常写入的「计重方式 + 单位」不匹配组合（如 barbell + 片）
        // 这里保留原值并允许读取，避免整份记录被写入保护锁死；不猜测换算关系。
        // 新的目标保存由 validateGoalDraft 严格拦截，界面会提示用户重新确认数值和单位或结束目标。
      }
      const weight = numberToMilli(raw.weight, { label: trainingType === 'assisted' ? '辅助量' : '目标重量' });
      if (!weight.ok) {
        push(`${path}.weight`, `${exLabel}：${weight.error}`);
        ok = false;
      } else normalized.weight = milliToNumber(weight.milli);
      normalized.calcType = calcType;
      normalized.unit = unit;
    } else {
      for (const field of ['calcType', 'unit', 'weight'] as const) {
        if (raw[field] !== undefined) {
          push(`${path}.${field}`, `${exLabel}：${TRAINING_TYPE_LABELS[trainingType]}目标不包含字段 ${field}`);
          ok = false;
        }
      }
    }
    if (ok) goals.push(normalized);
  });
  if (activeOrPaused > 1) {
    push(basePath, `${exLabel}：每个动作最多设置一个进行中或暂停的目标`);
  }
  return goals;
}

// ---------------------------------------------------------------------------
// 核心数据归一化与全量校验（本地读取与备份导入共用）
// ---------------------------------------------------------------------------

export interface NormalizeOptions {
  /** 用于校验“拒绝未来日期”的本地今天；缺省时取系统本地今天 */
  today?: string;
  /**
   * 是否允许未来训练日期（缺省 false，备份导入严格拒绝未来日期）。
   * 本地已有数据读取时传 true：跨时区或手机时钟回拨不应否定整份本地数据。
   */
  allowFutureDates?: boolean;
}

export type NormalizeResult =
  | { ok: true; data: AppData; theme: Theme | undefined; exportedAt: string | undefined }
  | { ok: false; errors: ValidationIssue[] };

/**
 * 逐字段归一化并校验一份 v1 / v2 数据：
 * - 缺省的阈值按 4 / 30 补全，已有合法值原样保留，存在但非法直接报错；
 * - 拒绝不支持的版本（非 1 / 2）、错误类型、非法名称、无效部位引用、重复 ID、同日冲突、
 *   无效或未来日期、错误计重公式、非法单位、非法阈值与非法身体记录；
 * - 身体记录按本地日期唯一，缺省 bodyRecords 解析为空数组；
 * - version: 1 不得携带非空 bodyRecords 或非默认 bodyGoal（防止旧客户端重存丢数据）；
 * - 清理与计重类型无关的分项字段，并统一用千分之一整数校验总重。
 */
export function normalizeBackupObject(
  raw: unknown,
  options: NormalizeOptions = {},
): NormalizeResult {
  // 将“今天”归一化为本地日历日：调用方传入的 today 优先，否则取系统本地今天
  // （避免 options.today 缺省时依赖真实系统时钟，导致测试/跨时区行为不一致）
  const today = options.today ?? localToday();
  const errors: ValidationIssue[] = [];
  const push = (path: string, message: string) => errors.push({ path, message });

  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ path: '$', message: '备份内容必须是一个 JSON 对象' }] };
  }
  if (raw.version !== 1 && raw.version !== 2 && raw.version !== 3) {
    push('version', `不支持的备份版本：${String(raw.version ?? '缺失')}（支持 version: 1、2 或 3）`);
    return { ok: false, errors };
  }

  let exportedAt: string | undefined;
  if (raw.exportedAt !== undefined) {
    if (typeof raw.exportedAt !== 'string') {
      push('exportedAt', 'exportedAt 必须是字符串时间戳');
    } else {
      exportedAt = raw.exportedAt;
    }
  }

  // ---- settings ----
  let maintainAlertThreshold = DEFAULT_SETTINGS.maintainAlertThreshold;
  let inactivityThresholdDays = DEFAULT_SETTINGS.inactivityThresholdDays;
  let theme: Theme | undefined;
  let bodyGoal: BodyGoal | undefined;
  let restTimerEnabled: boolean | undefined;
  if (raw.settings !== undefined) {
    if (!isPlainObject(raw.settings)) {
      push('settings', 'settings 必须是对象');
    } else {
      const s = raw.settings;
      if (s.maintainAlertThreshold !== undefined) {
        const check = validateMaintainThreshold(s.maintainAlertThreshold);
        if (!check.ok) push('settings.maintainAlertThreshold', check.error);
        else maintainAlertThreshold = s.maintainAlertThreshold as number;
      }
      if (s.inactivityThresholdDays !== undefined) {
        const check = validateInactivityThreshold(s.inactivityThresholdDays);
        if (!check.ok) push('settings.inactivityThresholdDays', check.error);
        else inactivityThresholdDays = s.inactivityThresholdDays as number;
      }
      if (s.theme !== undefined) {
        if (!isTheme(s.theme)) push('settings.theme', 'settings.theme 只能是 "light" 或 "dark"');
        else theme = s.theme;
      }
      if (s.bodyGoal !== undefined) {
        if (!isBodyGoal(s.bodyGoal)) {
          push('settings.bodyGoal', 'settings.bodyGoal 必须是有效的关注点枚举值');
        } else {
          bodyGoal = s.bodyGoal;
        }
      }
      if (s.restTimerEnabled !== undefined) {
        if (typeof s.restTimerEnabled !== 'boolean') {
          push('settings.restTimerEnabled', 'settings.restTimerEnabled 必须是布尔值');
        } else if (s.restTimerEnabled) {
          restTimerEnabled = true;
        }
      }
    }
  }
  let profile: UserProfile | undefined;
  if (raw.settings !== undefined && isPlainObject(raw.settings) && raw.settings.profile !== undefined) {
    const pCheck = validateUserProfile(raw.settings.profile);
    if (!pCheck.ok) push(pCheck.path, pCheck.error);
    else profile = cleanUserProfile(raw.settings.profile as UserProfile);
  }
  const settings: Settings = { maintainAlertThreshold, inactivityThresholdDays };
  if (profile) settings.profile = profile;
  if (bodyGoal && hasNonDefaultBodyGoal(bodyGoal)) settings.bodyGoal = bodyGoal;
  if (restTimerEnabled) settings.restTimerEnabled = true;

  // ---- bodyParts ----
  const bodyParts: string[] = [];
  if (!Array.isArray(raw.bodyParts)) {
    push('bodyParts', 'bodyParts 必须是字符串数组');
  } else {
    const seen = new Set<string>();
    raw.bodyParts.forEach((item, index) => {
      const path = `bodyParts[${index}]`;
      const check = validateBodyPartName(item);
      if (!check.ok) {
        push(path, `部位名称无效：${check.error}`);
        return;
      }
      if (seen.has(check.value)) {
        push(path, `部位名称重复：「${check.value}」`);
        return;
      }
      seen.add(check.value);
      bodyParts.push(check.value);
    });
  }
  const bodyPartSet = new Set(bodyParts);

  // ---- exercises ----
  const exercises: Exercise[] = [];
  if (!Array.isArray(raw.exercises)) {
    push('exercises', 'exercises 必须是数组');
  } else {
    const exerciseIds = new Set<string>();
    raw.exercises.forEach((rawExercise, exIndex) => {
      const base = `exercises[${exIndex}]`;
      if (!isPlainObject(rawExercise)) {
        push(base, `第 ${exIndex + 1} 个动作必须是对象`);
        return;
      }
      const ex = rawExercise;
      const exLabel =
        typeof ex.name === 'string' && ex.name.trim() !== '' ? `「${ex.name.trim()}」` : `第 ${exIndex + 1} 个动作`;

      // id
      let id = '';
      if (typeof ex.id !== 'string' || ex.id.trim() === '') {
        push(`${base}.id`, `${exLabel}：动作 ID 不能为空`);
      } else {
        id = ex.id;
        if (exerciseIds.has(id)) push(`${base}.id`, `${exLabel}：动作 ID「${id}」重复`);
        else exerciseIds.add(id);
      }

      // name
      let name = '';
      const nameCheck = validateExerciseName(ex.name);
      if (!nameCheck.ok) push(`${base}.name`, `${exLabel}：${nameCheck.error}`);
      else name = nameCheck.value;

      // bodyPart
      let bodyPart = '';
      if (typeof ex.bodyPart !== 'string' || !bodyPartSet.has(ex.bodyPart)) {
        push(`${base}.bodyPart`, `${exLabel}：所属部位「${String(ex.bodyPart ?? '缺失')}」不在 bodyParts 中`);
      } else {
        bodyPart = ex.bodyPart;
      }

      // createdAt（缺省时按日志推断，仅作建档日）
      let createdAt = '';
      if (ex.createdAt !== undefined) {
        if (!isValidDateString(ex.createdAt)) {
          push(`${base}.createdAt`, `${exLabel}：建档日 createdAt 不是有效的 YYYY-MM-DD 日期`);
        } else {
          createdAt = ex.createdAt;
        }
      }

      // defaultCalcType / defaultUnit 先记录原始值，稍后结合最新日志归一
      let rawDefaultType: CalcType | null = null;
      if (ex.defaultCalcType !== undefined) {
        if (!isCalcType(ex.defaultCalcType)) {
          push(`${base}.defaultCalcType`, `${exLabel}：默认计重类型无效`);
        } else {
          rawDefaultType = ex.defaultCalcType;
        }
      }
      let rawDefaultUnit: string | null = null;
      if (ex.defaultUnit !== undefined) {
        if (typeof ex.defaultUnit !== 'string' || normalizeUnit(ex.defaultUnit) === '') {
          push(`${base}.defaultUnit`, `${exLabel}：默认单位不能为空`);
        } else {
          rawDefaultUnit = normalizeUnit(ex.defaultUnit);
        }
      }

      // 归一后的训练类型（缺省为 weighted，不写入显式 weighted 以保持旧数据形状）
      let exerciseTrainingType: TrainingType | undefined;
      if (ex.trainingType !== undefined) {
        if (!isTrainingType(ex.trainingType)) {
          push(`${base}.trainingType`, `${exLabel}：训练类型无效（仅支持 weighted / bodyweight / assisted / timed）`);
        } else if (ex.trainingType !== 'weighted') {
          exerciseTrainingType = ex.trainingType;
        }
      }

      // logs
      const logs: WorkoutLog[] = [];
      const logIds = new Set<string>();
      const dateSeen = new Map<string, number>();
      if (!Array.isArray(ex.logs)) {
        push(`${base}.logs`, `${exLabel}：logs 必须是数组`);
      } else {
        ex.logs.forEach((rawLog, logIndex) => {
          const logPath = `${base}.logs[${logIndex}]`;
          if (!isPlainObject(rawLog)) {
            push(logPath, `${exLabel}：第 ${logIndex + 1} 条日志必须是对象`);
            return;
          }
          const log = rawLog;
          const logLabel = `${exLabel} 的 ${describeLog(logIndex, log)}`;
          let logOk = true;

          let logId = '';
          if (typeof log.id !== 'string' || log.id.trim() === '') {
            push(`${logPath}.id`, `${logLabel}：日志 ID 不能为空`);
            logOk = false;
          } else {
            logId = log.id;
            if (logIds.has(logId)) {
              push(`${logPath}.id`, `${logLabel}：同一动作内日志 ID「${logId}」重复`);
              logOk = false;
            } else {
              logIds.add(logId);
            }
          }

          let date = '';
          if (!isValidDateString(log.date)) {
            push(`${logPath}.date`, `${logLabel}：训练日期「${String(log.date ?? '缺失')}」无效（需为 YYYY-MM-DD 真实日期）`);
            logOk = false;
          } else if (!options.allowFutureDates && log.date > today) {
            push(`${logPath}.date`, `${logLabel}：训练日期 ${log.date} 晚于今天（${today}），未来日期不允许导入`);
            logOk = false;
          } else {
            date = log.date;
            const prev = dateSeen.get(date);
            if (prev !== undefined) {
              push(
                `${logPath}.date`,
                `${exLabel}：同动作同日冲突 — ${date} 已有多条记录（第 ${prev + 1} 条与第 ${logIndex + 1} 条）`,
              );
              logOk = false;
            } else {
              dateSeen.set(date, logIndex);
            }
          }

          // 训练类型：缺省 weighted（旧版数据）
          let logTrainingType: TrainingType = 'weighted';
          if (log.trainingType !== undefined) {
            if (!isTrainingType(log.trainingType)) {
              push(`${logPath}.trainingType`, `${logLabel}：训练类型无效`);
              logOk = false;
            } else {
              logTrainingType = log.trainingType;
            }
          }
          if (!usesWeight(logTrainingType)) {
            if (logOk) {
              const simpleLog = normalizeNonWeightLog(log, logPath, logLabel, logTrainingType, push);
              if (simpleLog) logs.push(simpleLog);
            }
            return;
          }

          let calcType: CalcType = 'machine';
          if (!isCalcType(log.calcType)) {
            push(`${logPath}.calcType`, `${logLabel}：计重类型无效（仅支持 machine / barbell / dumbbell）`);
            logOk = false;
          } else {
            calcType = log.calcType;
          }
          if (logTrainingType === 'assisted' && calcType !== 'machine') {
            push(`${logPath}.calcType`, `${logLabel}：辅助动作只支持固定器械`);
            logOk = false;
          }

          let unit = '';
          if (typeof log.unit !== 'string') {
            push(`${logPath}.unit`, `${logLabel}：单位必须是文本`);
            logOk = false;
          } else {
            unit = normalizeUnit(log.unit);
            if (unit === '') {
              push(`${logPath}.unit`, `${logLabel}：单位不能为空`);
              logOk = false;
            } else if (!isUnitAllowedForType(calcType, unit)) {
              push(`${logPath}.unit`, `${logLabel}：${calcType === 'machine' ? '固定器械' : calcType === 'barbell' ? '杠铃' : '哑铃'}不支持单位「${unit}」`);
              logOk = false;
            }
          }

          const total = numberToMilli(log.totalWeight, { label: '总重' });
          if (!total.ok) {
            push(`${logPath}.totalWeight`, `${logLabel}：${total.error}`);
            logOk = false;
          }

          let baseWeight: number | undefined;
          let sideWeight: number | undefined;

          if (calcType === 'barbell') {
            const baseResult = numberToMilli(log.baseWeight, { allowZero: true, label: '空杆重量' });
            const sideResult = numberToMilli(log.sideWeight, { allowZero: true, label: '单边重量' });
            if (!baseResult.ok) {
              push(`${logPath}.baseWeight`, `${logLabel}：${baseResult.error}`);
              logOk = false;
            }
            if (!sideResult.ok) {
              push(`${logPath}.sideWeight`, `${logLabel}：${sideResult.error}`);
              logOk = false;
            }
            if (baseResult.ok && sideResult.ok) {
              const expected = baseResult.milli + sideResult.milli * 2;
              if (total.ok && expected !== total.milli) {
                push(
                  `${logPath}.totalWeight`,
                  `${logLabel}：总重 ${log.totalWeight} 与公式不一致（空杆 ${log.baseWeight} + 单边 ${log.sideWeight} × 2 = ${milliToNumber(expected)}）`,
                );
                logOk = false;
              }
              baseWeight = milliToNumber(baseResult.milli);
              sideWeight = milliToNumber(sideResult.milli);
            }
          } else if (calcType === 'dumbbell') {
            const sideResult = numberToMilli(log.sideWeight, { allowZero: true, label: '单边重量' });
            if (!sideResult.ok) {
              push(`${logPath}.sideWeight`, `${logLabel}：${sideResult.error}`);
              logOk = false;
            } else {
              const expected = sideResult.milli * 2;
              if (total.ok && expected !== total.milli) {
                push(
                  `${logPath}.totalWeight`,
                  `${logLabel}：总重 ${log.totalWeight} 与公式不一致（单边 ${log.sideWeight} × 2 = ${milliToNumber(expected)}）`,
                );
                logOk = false;
              }
              sideWeight = milliToNumber(sideResult.milli);
            }
          } else if (total.ok && total.milli === 0) {
            // machine 总重必须大于零（numberToMilli 已拒绝 <=0）
          }

          // 可选逐组明细 entries[] 校验（旧版 V1 无此字段时完全跳过，不伪造）
          let normalizedEntries: SetEntry[] | undefined;
          if (log.entries !== undefined) {
            if (!Array.isArray(log.entries) || log.entries.length === 0) {
              push(`${logPath}.entries`, `${logLabel}：entries 必须是非空数组`);
              logOk = false;
            } else {
              const entryList: SetEntry[] = [];
              const entryIds = new Set<string>();
              log.entries.forEach((rawEntry, entryIndex) => {
                const entryPath = `${logPath}.entries[${entryIndex}]`;
                if (!isPlainObject(rawEntry)) {
                  push(entryPath, `${logLabel}：第 ${entryIndex + 1} 组记录必须是对象`);
                  logOk = false;
                  return;
                }
                const entryLabel = `${logLabel} 第 ${entryIndex + 1} 组`;
                let entryOk = true;
                if (rawEntry.trainingType !== undefined && rawEntry.trainingType !== logTrainingType) {
                  push(`${entryPath}.trainingType`, `${entryLabel}：训练类型与所属日志不一致`);
                  entryOk = false;
                }

                let entryId = '';
                if (typeof rawEntry.id !== 'string' || rawEntry.id.trim() === '') {
                  push(`${entryPath}.id`, `${entryLabel}：组 ID 不能为空`);
                  entryOk = false;
                } else {
                  entryId = rawEntry.id;
                  if (entryIds.has(entryId)) {
                    push(`${entryPath}.id`, `${entryLabel}：同日组 ID「${entryId}」重复`);
                    entryOk = false;
                  } else {
                    entryIds.add(entryId);
                  }
                }

                let entryCalcType: CalcType = 'machine';
                if (!isCalcType(rawEntry.calcType)) {
                  push(`${entryPath}.calcType`, `${entryLabel}：计重类型无效`);
                  entryOk = false;
                } else if (logTrainingType === 'assisted' && rawEntry.calcType !== 'machine') {
                  push(`${entryPath}.calcType`, `${entryLabel}：辅助动作只支持固定器械`);
                  entryOk = false;
                } else {
                  entryCalcType = rawEntry.calcType;
                }

                let entryUnit = '';
                if (typeof rawEntry.unit !== 'string') {
                  push(`${entryPath}.unit`, `${entryLabel}：单位必须是文本`);
                  entryOk = false;
                } else {
                  entryUnit = normalizeUnit(rawEntry.unit);
                  if (entryUnit === '') {
                    push(`${entryPath}.unit`, `${entryLabel}：单位不能为空`);
                    entryOk = false;
                  } else if (!isUnitAllowedForType(entryCalcType, entryUnit)) {
                    push(`${entryPath}.unit`, `${entryLabel}：计重类型不支持单位「${entryUnit}」`);
                    entryOk = false;
                  }
                }

                const entryTotal = numberToMilli(rawEntry.totalWeight, { label: '总重' });
                if (!entryTotal.ok) {
                  push(`${entryPath}.totalWeight`, `${entryLabel}：${entryTotal.error}`);
                  entryOk = false;
                }

                let entryBaseWeight: number | undefined;
                let entrySideWeight: number | undefined;
                if (entryCalcType === 'barbell') {
                  const baseResult = numberToMilli(rawEntry.baseWeight, { allowZero: true, label: '空杆重量' });
                  const sideResult = numberToMilli(rawEntry.sideWeight, { allowZero: true, label: '单边重量' });
                  if (!baseResult.ok) {
                    push(`${entryPath}.baseWeight`, `${entryLabel}：${baseResult.error}`);
                    entryOk = false;
                  }
                  if (!sideResult.ok) {
                    push(`${entryPath}.sideWeight`, `${entryLabel}：${sideResult.error}`);
                    entryOk = false;
                  }
                  if (baseResult.ok && sideResult.ok) {
                    const expected = baseResult.milli + sideResult.milli * 2;
                    if (entryTotal.ok && expected !== entryTotal.milli) {
                      push(
                        `${entryPath}.totalWeight`,
                        `${entryLabel}：总重 ${rawEntry.totalWeight} 与公式不一致（空杆 ${rawEntry.baseWeight} + 单边 ${rawEntry.sideWeight} × 2 = ${milliToNumber(expected)}）`,
                      );
                      entryOk = false;
                    }
                    entryBaseWeight = milliToNumber(baseResult.milli);
                    entrySideWeight = milliToNumber(sideResult.milli);
                  }
                } else if (entryCalcType === 'dumbbell') {
                  const sideResult = numberToMilli(rawEntry.sideWeight, { allowZero: true, label: '单边重量' });
                  if (!sideResult.ok) {
                    push(`${entryPath}.sideWeight`, `${entryLabel}：${sideResult.error}`);
                    entryOk = false;
                  } else {
                    const expected = sideResult.milli * 2;
                    if (entryTotal.ok && expected !== entryTotal.milli) {
                      push(
                        `${entryPath}.totalWeight`,
                        `${entryLabel}：总重 ${rawEntry.totalWeight} 与公式不一致（单边 ${rawEntry.sideWeight} × 2 = ${milliToNumber(expected)}）`,
                      );
                      entryOk = false;
                    }
                    entrySideWeight = milliToNumber(sideResult.milli);
                  }
                }

                let feeling: EffortLevel | undefined;
                if (rawEntry.feeling !== undefined) {
                  if (!isEffortLevel(rawEntry.feeling)) {
                    push(`${entryPath}.feeling`, `${entryLabel}：体感必须是 easy / good / hard`);
                    entryOk = false;
                  } else {
                    feeling = rawEntry.feeling;
                  }
                }

                let reps: number | undefined;
                if (rawEntry.reps !== undefined) {
                  const repsCheck = validateReps(rawEntry.reps);
                  if (!repsCheck.ok) {
                    push(`${entryPath}.reps`, `${entryLabel}：${repsCheck.error}`);
                    entryOk = false;
                  } else {
                    reps = repsCheck.value;
                  }
                }

                if (rawEntry.legacyOrigin !== undefined && typeof rawEntry.legacyOrigin !== 'boolean') {
                  push(`${entryPath}.legacyOrigin`, `${entryLabel}：legacyOrigin 必须是布尔值`);
                  entryOk = false;
                }

                if (entryOk && entryTotal.ok) {
                  const normalizedEntry: SetEntry = {
                    id: entryId,
                    calcType: entryCalcType,
                    unit: entryUnit,
                    totalWeight: milliToNumber(entryTotal.milli),
                  };
                  if (logTrainingType === 'assisted') normalizedEntry.trainingType = 'assisted';
                  if (entryCalcType === 'barbell') {
                    normalizedEntry.baseWeight = entryBaseWeight;
                    normalizedEntry.sideWeight = entrySideWeight;
                  } else if (entryCalcType === 'dumbbell') {
                    normalizedEntry.sideWeight = entrySideWeight;
                  }
                  if (feeling !== undefined) normalizedEntry.feeling = feeling;
                  if (reps !== undefined) normalizedEntry.reps = reps;
                  if (rawEntry.legacyOrigin === true) normalizedEntry.legacyOrigin = true;
                  entryList.push(normalizedEntry);
                } else {
                  logOk = false;
                }
              });
              if (logOk && entryList.length > 0) {
                normalizedEntries = entryList;
              }
            }
          }

          if (logOk && total.ok && date !== '') {
            const normalizedLog: WorkoutLog = {
              id: logId,
              date,
              calcType,
              unit,
              totalWeight: milliToNumber(total.milli),
            };
            if (logTrainingType === 'assisted') normalizedLog.trainingType = 'assisted';
            if (calcType === 'barbell') {
              normalizedLog.baseWeight = baseWeight;
              normalizedLog.sideWeight = sideWeight;
            } else if (calcType === 'dumbbell') {
              normalizedLog.sideWeight = sideWeight;
            }
            if (normalizedEntries !== undefined) {
              normalizedLog.entries = normalizedEntries;
              logs.push(syncLogRepresentative(normalizedLog));
            } else {
              // 旧版无 entries 日志保持原结构，不附加多余字段
              logs.push(normalizedLog);
            }
          }
        });
      }

      // 默认类型与单位：以日期最新的日志为准（与阶段推导一致）
      const sortedLogs = [...logs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const latest = sortedLogs.length > 0 ? sortedLogs[sortedLogs.length - 1] : null;
      let defaultCalcType: CalcType;
      let defaultUnit: string;
      if (latest && latest.calcType !== undefined && latest.unit !== undefined) {
        defaultCalcType = latest.calcType;
        defaultUnit = latest.unit;
      } else if (latest) {
        defaultCalcType = 'machine';
        defaultUnit = exerciseTrainingType === 'bodyweight' ? '次' : exerciseTrainingType === 'timed' ? '秒' : 'kg';
      } else {
        defaultCalcType = rawDefaultType ?? 'machine';
        if (!rawDefaultType) {
          // 无日志且缺少默认类型：如果提供了默认单位，尝试按单位推断类型
          if (rawDefaultUnit && rawDefaultUnit !== 'kg' && rawDefaultUnit !== 'lb') {
            defaultCalcType = 'machine';
          } else if (rawDefaultType === null && ex.defaultCalcType === undefined) {
            // 旧版空动作缺省：保留 machine 默认
            defaultCalcType = 'machine';
          }
        }
        defaultUnit = rawDefaultUnit ?? 'kg';
        if (!isUnitAllowedForType(defaultCalcType, defaultUnit)) {
          push(
            `${base}.defaultUnit`,
            `${exLabel}：默认单位「${defaultUnit}」不适用于${defaultCalcType === 'barbell' ? '杠铃' : defaultCalcType === 'dumbbell' ? '哑铃' : '固定器械'}`,
          );
        }
      }

      if (!createdAt) {
        createdAt = sortedLogs.length > 0 ? sortedLogs[0].date : today;
      }

      let goals: TrainingGoal[] | undefined;
      if (ex.goals !== undefined) {
        const normalizedGoals = normalizeGoals(ex.goals, `${base}.goals`, exLabel, push);
        if (normalizedGoals && normalizedGoals.length > 0) goals = normalizedGoals;
      }

      exercises.push({
        id,
        name,
        bodyPart,
        ...(exerciseTrainingType ? { trainingType: exerciseTrainingType } : {}),
        defaultCalcType,
        defaultUnit,
        createdAt,
        logs,
        ...(goals ? { goals } : {}),
      });
    });
  }

  // ---- bodyRecords（缺省解析为空数组；按本地日历日唯一） ----
  const bodyRecords: BodyRecord[] = [];
  if (raw.bodyRecords !== undefined) {
    if (!Array.isArray(raw.bodyRecords)) {
      push('bodyRecords', 'bodyRecords 必须是数组');
    } else {
      const bodyDateSeen = new Map<string, number>();
      raw.bodyRecords.forEach((rawItem, index) => {
        const itemPath = `bodyRecords[${index}]`;
        if (!isPlainObject(rawItem)) {
          push(itemPath, `第 ${index + 1} 条身体记录必须是对象`);
          return;
        }
        let duplicateDate = false;
        if (typeof rawItem.date === 'string' && bodyDateSeen.has(rawItem.date)) {
          const prev = bodyDateSeen.get(rawItem.date) as number;
          push(
            `${itemPath}.date`,
            `身体记录日期重复：${rawItem.date} 已有多条记录（第 ${prev + 1} 条与第 ${index + 1} 条），不会静默覆盖`,
          );
          duplicateDate = true;
        } else if (typeof rawItem.date === 'string') {
          bodyDateSeen.set(rawItem.date, index);
        }

        const check = inspectBodyRecordObject(rawItem, {
          today,
          allowFutureDates: options.allowFutureDates,
        });
        if (!check.ok) {
          for (const issue of check.errors) {
            const path = issue.field === 'record' ? itemPath : `${itemPath}.${issue.field}`;
            push(path, `第 ${index + 1} 条身体记录：${issue.message}`);
          }
          return;
        }
        if (!duplicateDate) bodyRecords.push(check.record);
      });
    }
  }

  const sortedBodyRecords = canonicalizeBodyRecords(bodyRecords);
  const hasV2OnlyPayload =
    sortedBodyRecords.length > 0 || hasNonDefaultBodyGoal(settings.bodyGoal);
  const hasV3OnlyPayload =
    settings.restTimerEnabled === true ||
    exercises.some(
      (ex) =>
        ex.trainingType !== undefined ||
        (ex.goals && ex.goals.length > 0) ||
        ex.logs.some(
          (log) => log.trainingType !== undefined || (log.entries ?? []).some((entry) => entry.trainingType !== undefined),
        ),
    );
  if (raw.version === 1 && hasV2OnlyPayload) {
    push(
      'version',
      'version: 1 不能包含非空 bodyRecords 或非默认 bodyGoal（旧客户端重新保存会丢失这些数据）；含身体数据时请使用 version: 2',
    );
  } else if (raw.version === 1 && hasV3OnlyPayload) {
    push(
      'version',
      'version: 1 不能包含训练类型、个人目标或组间计时设置（旧客户端重新保存会丢失这些数据）；请使用 version: 3',
    );
  }
  if (raw.version === 2 && hasV3OnlyPayload) {
    push(
      'version',
      'version: 2 不能包含训练类型、个人目标或组间计时设置；含这些数据时请使用 version: 3',
    );
  }

  if (errors.length > 0) return { ok: false, errors };

  const version: DataVersion = hasV3OnlyPayload ? 3 : hasV2OnlyPayload ? 2 : 1;
  return {
    ok: true,
    data: {
      version,
      settings,
      bodyParts,
      exercises,
      bodyRecords: sortedBodyRecords,
    },
    theme,
    exportedAt,
  };
}

/** 从 JSON 文本解析并校验；JSON 语法错误与字段错误都返回可定位原因 */
export function parseBackupText(text: string, options: NormalizeOptions = {}): NormalizeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      errors: [{ path: '$', message: `JSON 解析失败：${err instanceof Error ? err.message : '格式错误'}` }],
    };
  }
  return normalizeBackupObject(parsed, options);
}

export interface LoadDataResult {
  data: AppData;
  /** 本地数据无法读取或校验失败时的原因；不覆盖原存储 */
  error?: string;
  issues?: ValidationIssue[];
  /** 本地原始字符串是否损坏 */
  corrupted: boolean;
  /** 读取到的本地原始字符串（损坏时用于导出原始数据排查/恢复） */
  rawText: string | null;
}

/**
 * 读取本地核心数据：首次（无数据）返回零动作默认数据；
 * 旧版 v1 缺省阈值按 4 / 30 补全；存在但非法的值报错，且不在启动时重置用户设置。
 *
 * 本地读取不因“未来日期”否定整份数据：用户跨时区或设备时钟往回调时，
 * 已保存的日志日期可能晚于当前系统日期，应原样展示与保留，仅在备份导入时拒绝未来日期。
 * 读取失败时调用方应禁止写入（以 rawText 导出原始数据兜底），避免用空数据覆盖原值。
 */
export function loadData(storage: StorageLike, options: NormalizeOptions = {}): LoadDataResult {
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(DATA_KEY);
  } catch {
    return {
      data: createInitialData(),
      error: '无法读取本地存储，已保留原始内容；为避免覆盖数据，写入保护已启用',
      corrupted: true,
      rawText: null,
    };
  }
  if (rawText === null || rawText === undefined) {
    return { data: createInitialData(), corrupted: false, rawText: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      data: createInitialData(),
      error: '本地训练数据不是有效的 JSON，已保留原始内容未覆盖；写入保护已启用，请导出原始数据排查或从备份恢复',
      corrupted: true,
      rawText,
    };
  }
  const result = normalizeBackupObject(parsed, { ...options, allowFutureDates: true });
  if (!result.ok) {
    const first = result.errors[0];
    return {
      data: createInitialData(),
      error: `本地训练数据校验失败${first?.path ? `（${first.path}）` : ''}：${first?.message ?? '数据无效'}。已保留原始内容未覆盖，写入保护已启用`,
      issues: result.errors,
      corrupted: true,
      rawText,
    };
  }
  return { data: canonicalizeAppData(result.data), corrupted: false, rawText };
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

/**
 * 构造导出备份：写入当前主题、选填身体资料、非默认关注点与身体记录；不含派生字段。
 * 无身体记录且关注点为默认「综合观察」时保持 version: 1（不携带多余字段）；
 * 含身体记录或非默认关注点时导出 version: 2，让旧客户端明确拒绝而不是静默丢弃。
 */
export function buildExportBackup(data: AppData, theme: Theme, now: Date = new Date()): ExportBackup {
  const canonical = canonicalizeAppData(data);
  const profile = cleanUserProfile(canonical.settings.profile);
  const records = getBodyRecords(canonical);
  return {
    version: canonical.version,
    exportedAt: now.toISOString(),
    settings: {
      maintainAlertThreshold: canonical.settings.maintainAlertThreshold,
      inactivityThresholdDays: canonical.settings.inactivityThresholdDays,
      ...(profile ? { profile } : {}),
      ...(canonical.settings.bodyGoal ? { bodyGoal: canonical.settings.bodyGoal } : {}),
      ...(canonical.settings.restTimerEnabled ? { restTimerEnabled: true } : {}),
      theme,
    },
    bodyParts: [...canonical.bodyParts],
    exercises: canonical.exercises.map((ex) => ({
      ...ex,
      logs: ex.logs.map((log) =>
        log.entries !== undefined
          ? { ...log, entries: log.entries.map((entry) => ({ ...entry })) }
          : { ...log },
      ),
    })),
    ...(records.length > 0
      ? { bodyRecords: records.map((item) => ({ ...item })) }
      : {}),
  };
}

export function serializeExport(data: AppData, theme: Theme, now: Date = new Date()): string {
  return `${JSON.stringify(buildExportBackup(data, theme, now), null, 2)}\n`;
}

export function backupFileName(now: Date = new Date()): string {
  return `fitness-log-${compactLocalDate(now)}.json`;
}

// ---------------------------------------------------------------------------
// 导入预览、快照与回滚
// ---------------------------------------------------------------------------

export interface BackupCounts {
  exerciseCount: number;
  logCount: number;
  bodyPartCount: number;
}

export interface NormalizedBackup {
  version: DataVersion;
  exportedAt?: string;
  settings: Settings;
  theme?: Theme;
  bodyParts: string[];
  exercises: Exercise[];
  bodyRecords?: BodyRecord[];
}

export interface BodyRecordSummary {
  count: number;
  startDate?: string;
  endDate?: string;
}

export interface BodyRecordImportComparison {
  local: BodyRecordSummary;
  incoming: BodyRecordSummary;
  /** 本地存在、待导入备份中没有的日期条数：覆盖后这些本地记录会被移除 */
  removedLocalCount: number;
  /** 两边都有同一日期、将被待导入值替换的本地条数 */
  overwrittenLocalCount: number;
  /** 待导入新增、本地原本没有的日期条数 */
  addedCount: number;
  /** 待导入备份是否显式带有 bodyRecords 字段（false 表示旧备份缺省，按空数组处理） */
  incomingHasField: boolean;
}

export interface ImportPreview {
  fileName: string;
  local: BackupCounts;
  incoming: BackupCounts & {
    settings: Settings;
    theme?: Theme;
    bodyParts: string[];
  };
  /** 身体记录单独对比，不改变既有 local / incoming 计数字段形状 */
  bodyRecords: BodyRecordImportComparison;
  backup: NormalizedBackup;
  /** 备份没有任何动作与日志：导入将清空本地训练数据 */
  isEmpty: boolean;
  /** 备份训练数据（动作与日志）为空（含纯身体备份） */
  isTrainingEmpty: boolean;
  /** 整个备份既无训练数据也无身体记录（真正的全空备份） */
  isWholeBackupEmpty: boolean;
  /** 本地当前有训练数据且备份训练为空时的清空警告 */
  willClearLocal: boolean;
  /** 覆盖后会移除本地身体记录（日期在待导入备份中不存在） */
  willRemoveLocalBodyRecords: boolean;
  warnings: string[];
}

export function countBackup(data: Pick<AppData, 'exercises' | 'bodyParts'>): BackupCounts {
  return {
    exerciseCount: data.exercises.length,
    logCount: data.exercises.reduce((sum, ex) => sum + ex.logs.length, 0),
    bodyPartCount: data.bodyParts.length,
  };
}

export type PrepareImportResult =
  | { ok: true; preview: ImportPreview }
  | { ok: false; errors: ValidationIssue[] };

/**
 * 导入前完成全量内存校验并构造本地/待导入对比预览。
 * 不写任何存储；校验失败保持原值。
 */
export function prepareImport(
  text: string,
  localData: AppData,
  options: NormalizeOptions & { fileName?: string } = {},
): PrepareImportResult {
  const result = parseBackupText(text, options);
  if (!result.ok) return { ok: false, errors: result.errors };
  const incomingData = result.data;
  const local = countBackup(localData);
  const incomingCounts = countBackup(incomingData);
  const isTrainingEmpty = incomingCounts.exerciseCount === 0 && incomingCounts.logCount === 0;
  const isEmpty = isTrainingEmpty;
  const localRecords = getBodyRecords(localData);
  const incomingRecords = getBodyRecords(incomingData);
  const isWholeBackupEmpty = isTrainingEmpty && incomingRecords.length === 0;
  const willClearLocal = isTrainingEmpty && (local.exerciseCount > 0 || local.logCount > 0);
  const incomingDates = new Set(incomingRecords.map((item) => item.date));
  const localDates = new Set(localRecords.map((item) => item.date));
  const removedLocalCount = localRecords.filter((item) => !incomingDates.has(item.date)).length;
  const overwrittenLocalCount = localRecords.filter((item) => incomingDates.has(item.date)).length;
  const addedCount = incomingRecords.filter((item) => !localDates.has(item.date)).length;
  const localRange = bodyRecordDateRange(localRecords);
  const incomingRange = bodyRecordDateRange(incomingRecords);
  const toSummary = (
    records: readonly BodyRecord[],
    range: { start: string; end: string } | null,
  ): BodyRecordSummary => ({
    count: records.length,
    ...(range ? { startDate: range.start, endDate: range.end } : {}),
  });
  // 旧备份（version 1 或缺省 bodyRecords 字段）解析为空数组；通过原始文本判断字段是否显式存在
  let incomingHasField = true;
  try {
    const rawParsed = JSON.parse(text) as Record<string, unknown> | null;
    incomingHasField = Boolean(rawParsed && typeof rawParsed === 'object' && rawParsed.bodyRecords !== undefined);
  } catch {
    incomingHasField = false;
  }
  const bodyRecordComparison: BodyRecordImportComparison = {
    local: toSummary(localRecords, localRange),
    incoming: toSummary(incomingRecords, incomingRange),
    removedLocalCount,
    overwrittenLocalCount,
    addedCount,
    incomingHasField,
  };
  const willRemoveLocalBodyRecords = removedLocalCount > 0;

  const warnings: string[] = [];
  if (willClearLocal) {
    warnings.push(
      `空备份警告：待导入备份不含任何动作和训练日志，导入后将清空本地现有的 ${local.exerciseCount} 个动作、${local.logCount} 条记录。`,
    );
  } else if (isTrainingEmpty) {
    if (isWholeBackupEmpty) {
      warnings.push('待导入备份为空（0 个动作、0 条记录、0 天身体记录），导入后训练数据仍为空。');
    } else {
      warnings.push(
        `待导入备份不含训练数据（0 个动作、0 条训练记录），但包含 ${incomingRecords.length} 天身体记录；导入后训练数据为空，身体记录按上方预览恢复。`,
      );
    }
  }
  if (removedLocalCount > 0 || overwrittenLocalCount > 0) {
    const localRangeText = localRange
      ? `（${localRange.start} 至 ${localRange.end}）`
      : '';
    if (!incomingHasField) {
      warnings.push(
        `身体记录覆盖提醒：待导入为不含 bodyRecords 字段的旧备份（解析为 0 条）。本地现有 ${localRecords.length} 天身体记录${localRangeText}，覆盖后将移除本地 ${removedLocalCount} 天记录（全部清空），不会保留。`,
      );
    } else if (removedLocalCount > 0) {
      warnings.push(
        `身体记录覆盖提醒：本地现有 ${localRecords.length} 天身体记录${localRangeText}，待导入含 ${incomingRecords.length} 天。覆盖后将移除本地 ${removedLocalCount} 天记录${overwrittenLocalCount > 0 ? `，并替换 ${overwrittenLocalCount} 天同日期记录` : ''}（不会合并）。`,
      );
    } else {
      warnings.push(
        `身体记录覆盖提醒：本地与备份日期相同的 ${overwrittenLocalCount} 天身体记录将被待导入数值替换（不会合并）。`,
      );
    }
  }
  warnings.push('导入将覆盖本地现有训练数据与身体记录（不会合并）；原数据仅在确认写入前保留快照用于失败回滚。');
  if (result.theme === undefined) {
    warnings.push('备份未包含主题设置，导入后将保留当前主题。');
  }
  return {
    ok: true,
    preview: {
      fileName: options.fileName ?? 'backup.json',
      local,
      incoming: {
        ...incomingCounts,
        settings: incomingData.settings,
        theme: result.theme,
        bodyParts: [...incomingData.bodyParts],
      },
      bodyRecords: bodyRecordComparison,
      backup: {
        version: incomingData.version,
        exportedAt: result.exportedAt,
        settings: incomingData.settings,
        theme: result.theme,
        bodyParts: incomingData.bodyParts,
        exercises: incomingData.exercises,
        bodyRecords: [...incomingRecords],
      },
      isEmpty,
      isTrainingEmpty,
      isWholeBackupEmpty,
      willClearLocal,
      willRemoveLocalBodyRecords,
      warnings,
    },
  };
}

export interface StorageSnapshot {
  capturedAt: string;
  data: string | null;
  theme: string | null;
  activePart: string | null;
}

/** 读取三个本地键的原始字符串作为旧快照 */
export function captureSnapshot(storage: StorageLike, now: Date = new Date()): StorageSnapshot {

  return {
    capturedAt: now.toISOString(),
    data: storage.getItem(DATA_KEY),
    theme: storage.getItem(THEME_KEY),
    activePart: storage.getItem(ACTIVE_PART_KEY),
  };
}

/** 本地存储写入后的核心数据（不含主题，主题在独立键；版本号按是否含身体数据规范化） */
export function toStoredData(
  backup: Pick<NormalizedBackup, 'settings' | 'bodyParts' | 'exercises' | 'bodyRecords'>,
): AppData {
  return canonicalizeAppData({
    version: 1,
    settings: { ...backup.settings },
    bodyParts: [...backup.bodyParts],
    exercises: backup.exercises,
    bodyRecords: backup.bodyRecords ? [...backup.bodyRecords] : [],
  });
}

export interface ImportWriteOptions {
  /** 当前主题；备份未带主题时保留 */
  currentTheme: Theme;
  /** 当前筛选；恢复后若仍有效则保留，否则回到「全部」 */
  currentActivePart: string;
  now?: Date;
  onSnapshot?: (snapshot: StorageSnapshot) => void;
  /**
   * 用户预览时看到的持久化 DATA_KEY 原文（null 表示当时键不存在）。
   * 传入后会在捕获写入快照后、任何写入前比对最新 DATA_KEY，不一致立即停止且不写任何键。
   */
  expectedDataRaw?: string | null;
}

export type ImportWriteResult =
  | {
      ok: false;
      error: string;
      snapshot: null;
      rolledBack: false;
      fallback?: undefined;
      rollbackErrors: [];
      /** true 表示本地持久化数据与预览时不一致，本次写入已在落盘前停止 */
      staleLocal?: boolean;
    }
  | {
      ok: true;
      data: AppData;
      theme: Theme;
      activePart: string;
      snapshot: StorageSnapshot;
      staleLocal?: undefined;
    }
  | {
      ok: false;
      error: string;
      snapshot: StorageSnapshot;
      /** true 表示已成功回滚到原快照 */
      rolledBack: boolean;
      rollbackErrors: string[];
      /** 可导出的旧快照（即使回滚失败也保留） */
      fallback: SnapshotFallback;
      staleLocal?: undefined;
    };

export interface SnapshotFallback {
  fileName: string;
  content: string;
}

/** 旧快照兜底导出：完整保留三个键的原始内容，供手动恢复 */
export function buildSnapshotFallback(snapshot: StorageSnapshot, now: Date = new Date()): SnapshotFallback {
  const stamp = `${compactLocalDate(now)}-${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes(),
  ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const payload = {
    version: 1,
    kind: 'iron-memo-local-snapshot',
    exportedAt: now.toISOString(),
    note: '导入写入异常前的本地存储原始快照（三个键的原始字符串）',
    localStorage: {
      [DATA_KEY]: snapshot.data,
      [THEME_KEY]: snapshot.theme,
      [ACTIVE_PART_KEY]: snapshot.activePart,
    },
  };
  return {
    fileName: `fitness-log-snapshot-${stamp}.json`,
    content: `${JSON.stringify(payload, null, 2)}\n`,
  };
}

/** 尝试把三个键恢复到快照值，返回失败的键与原因 */
function rollbackToSnapshot(
  storage: StorageLike,
  snapshot: StorageSnapshot,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const entries: Array<[StorageKey, string | null]> = [
    [DATA_KEY, snapshot.data],
    [THEME_KEY, snapshot.theme],
    [ACTIVE_PART_KEY, snapshot.activePart],
  ];
  for (const [key, value] of entries) {
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    } catch (err) {
      errors.push(`${key}：${err instanceof Error ? err.message : '恢复失败'}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * 将已通过校验的备份写入本地：
 * 1. 先保留原始快照并回调 onSnapshot（即使之后失败也持有旧快照）；
 * 2. 依次写入数据、主题（若备份带主题）与归一后的筛选；
 * 3. 任一键失败即尝试回滚三个键，并返回可导出的旧快照；
 * 4. 只有全部写入成功才返回 ok:true。
 */
export function applyImport(
  storage: StorageLike,
  backup: NormalizedBackup,
  options: ImportWriteOptions,
): ImportWriteResult {
  const now = options.now ?? new Date();
  let snapshot: StorageSnapshot;
  try {
    snapshot = captureSnapshot(storage, now);
  } catch {
    // 读取异常不能视作键不存在，否则回滚可能删除原始数据。
    return {
      ok: false, error: '无法读取完整的本地快照，已停止导入，未写入任何数据。',
      snapshot: null, rolledBack: false, fallback: undefined, rollbackErrors: [],
    };
  }
  if (
    options.expectedDataRaw !== undefined &&
    snapshot.data !== options.expectedDataRaw
  ) {
    return {
      ok: false,
      error: '预览后本地数据已发生变化，已停止本次导入且未写入任何数据。请按最新预览重新确认。',
      snapshot: null,
      rolledBack: false,
      fallback: undefined,
      rollbackErrors: [],
      staleLocal: true,
    };
  }
  options.onSnapshot?.(snapshot);

  const data = toStoredData(backup);
  const theme = backup.theme ?? options.currentTheme;
  const activePart = resolveActivePart(options.currentActivePart, backup.bodyParts);

  const dataPayload = JSON.stringify(data);
  const writes: Array<[StorageKey, string]> = [[DATA_KEY, dataPayload]];
  if (backup.theme !== undefined) writes.push([THEME_KEY, backup.theme]);
  if (activePart !== options.currentActivePart) writes.push([ACTIVE_PART_KEY, activePart]);

  let failure: string | null = null;
  let failedKey: StorageKey | null = null;
  for (const [key, value] of writes) {
    try {
      storage.setItem(key, value);
    } catch (err) {
      failure = `写入 ${key} 失败：${err instanceof Error ? err.message : '未知存储错误'}`;
      failedKey = key;
      break;
    }
  }

  if (failure === null) {
    return { ok: true, data, theme, activePart, snapshot };
  }

  const rollback = rollbackToSnapshot(storage, snapshot);
  const fallback = buildSnapshotFallback(snapshot, now);
  let error = `导入失败，${failure}`;
  if (rollback.ok) {
    error += '。已回滚到导入前的数据，本地数据保持不变。';
  } else {
    error += `。回滚未完全成功，恢复异常，请立即导出旧快照兜底并检查本地数据。失败键：${failedKey ?? '未知'}。`;
  }
  return {
    ok: false,
    error,
    snapshot,
    rolledBack: rollback.ok,
    rollbackErrors: rollback.errors,
    fallback,
  };
}

/** 供界面与测试使用的“触发下载”辅助（不在纯函数测试中执行） */
export function triggerDownload(fileName: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 新增日历日辅助导出，便于测试跨午夜场景 */
export { addCalendarDays, localToday };
