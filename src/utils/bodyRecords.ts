import type { AppData, BodyGoal, BodyRecord, DataVersion, Settings } from '../types';
import { isValidDateString } from './date';

export const BODY_GOAL_OPTIONS: readonly { value: BodyGoal; label: string; description: string }[] = [
  { value: 'balanced', label: '综合观察', description: '同时查看身体测量与训练表现' },
  { value: 'fatLoss', label: '减脂', description: '先看腰围，再核对训练表现' },
  { value: 'muscleGain', label: '增肌', description: '先看动作进步，再观察腰围和体重' },
  { value: 'recomp', label: '身体重组', description: '同时看腰围和可重复的训练表现' },
  { value: 'strength', label: '提升力量', description: '先看可比动作的重量和次数' },
  { value: 'maintain', label: '保持状态', description: '留意测量变化和连续两次较低的表现' },
];

export const BODY_GOAL_LABELS: Record<BodyGoal, string> = {
  balanced: '综合观察',
  fatLoss: '减脂',
  muscleGain: '增肌',
  recomp: '身体重组',
  strength: '提升力量',
  maintain: '保持状态',
};

export function isBodyGoal(value: unknown): value is BodyGoal {
  return typeof value === 'string' && BODY_GOAL_OPTIONS.some((option) => option.value === value);
}

export function getBodyGoal(settings?: Pick<Settings, 'bodyGoal'> | null): BodyGoal {
  return settings?.bodyGoal && isBodyGoal(settings.bodyGoal) ? settings.bodyGoal : 'balanced';
}

export const BODY_METRIC_RULES = {
  weightKg: { label: '体重', unit: 'kg', min: 30, max: 250, thresholdText: '每段至少 3 天且首末相隔 ≥7 天' },
  waistCm: { label: '腰围', unit: 'cm', min: 30, max: 250, thresholdText: '每段至少 2 天且首末相隔 ≥5 天' },
} as const;

export type BodyMetricField = keyof typeof BODY_METRIC_RULES;
export type BodyMetricValueField = 'weightKg' | 'waistCm';

export type MetricValueCheck =
  | { ok: true; value: number; tenths: number }
  | { ok: false; error: string };

/** 数值校验（表单与导入共用）：30–250、最多一位小数；30–250 仅为防误输检查，不代表正常标准 */
export function validateBodyMetricValue(kind: BodyMetricField, value: unknown): MetricValueCheck {
  const rule = BODY_METRIC_RULES[kind];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: `${rule.label}必须是有效数字` };
  }
  const scaled = value * 10;
  const tenths = Math.round(scaled);
  if (Math.abs(scaled - tenths) > 1e-6) {
    return { ok: false, error: `${rule.label}最多保留一位小数` };
  }
  if (value < rule.min || value > rule.max) {
    return { ok: false, error: `${rule.label}需在 ${rule.min}–${rule.max} ${rule.unit} 之间` };
  }
  return { ok: true, value: tenths / 10, tenths };
}

/** 表单文本解析：空串表示未填该项（undefined）；严格限制一位小数 */
export function parseBodyMetricText(
  kind: BodyMetricField,
  raw: string,
): { ok: true; value?: number; tenths?: number } | { ok: false; error: string } {
  const text = raw.trim();
  if (text === '') return { ok: true, value: undefined, tenths: undefined };
  const rule = BODY_METRIC_RULES[kind];
  if (!/^\d+(\.\d)?$/.test(text)) {
    return { ok: false, error: `${rule.label}请填写 ${rule.min}–${rule.max} ${rule.unit}，最多一位小数` };
  }
  const check = validateBodyMetricValue(kind, Number(text));
  if (!check.ok) return check;
  return { ok: true, value: check.value, tenths: check.tenths };
}

export interface BodyRecordFieldError {
  field: 'date' | 'weightKg' | 'waistCm' | 'record';
  message: string;
}

/** 校验单条身体记录对象（不含日期唯一性；唯一性由数组级校验与写入函数负责） */
export function inspectBodyRecordObject(
  raw: Record<string, unknown>,
  options: { today?: string; allowFutureDates?: boolean } = {},
): { ok: true; record: BodyRecord } | { ok: false; errors: BodyRecordFieldError[] } {
  const errors: BodyRecordFieldError[] = [];
  let date = '';
  if (!isValidDateString(raw.date)) {
    errors.push({ field: 'date', message: '日期必须是有效的 YYYY-MM-DD 日历日期' });
  } else if (!options.allowFutureDates && options.today && raw.date > options.today) {
    errors.push({
      field: 'date',
      message: `测量日期 ${raw.date} 晚于今天（${options.today}），不能记录未来日期`,
    });
  } else {
    date = raw.date;
  }

  let weightKg: number | undefined;
  let waistCm: number | undefined;
  if (raw.weightKg !== undefined) {
    const check = validateBodyMetricValue('weightKg', raw.weightKg);
    if (!check.ok) errors.push({ field: 'weightKg', message: check.error });
    else weightKg = check.value;
  }
  if (raw.waistCm !== undefined) {
    const check = validateBodyMetricValue('waistCm', raw.waistCm);
    if (!check.ok) errors.push({ field: 'waistCm', message: check.error });
    else waistCm = check.value;
  }
  if (weightKg === undefined && waistCm === undefined) {
    errors.push({ field: 'record', message: '每条身体记录至少填写体重或腰围其中一项' });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    record: {
      date,
      ...(weightKg !== undefined ? { weightKg } : {}),
      ...(waistCm !== undefined ? { waistCm } : {}),
    },
  };
}

export function canonicalizeBodyRecords(records: readonly BodyRecord[]): BodyRecord[] {
  return records
    .map((record) => ({
      date: record.date,
      ...(record.weightKg !== undefined ? { weightKg: Math.round(record.weightKg * 10) / 10 } : {}),
      ...(record.waistCm !== undefined ? { waistCm: Math.round(record.waistCm * 10) / 10 } : {}),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function getBodyRecords(data: { bodyRecords?: readonly BodyRecord[] }): readonly BodyRecord[] {
  return data.bodyRecords ?? [];
}

export function hasNonDefaultBodyGoal(goal: BodyGoal | undefined): boolean {
  return goal !== undefined && goal !== 'balanced';
}

export function hasV3Payload(data: {
  settings: Pick<Settings, 'restTimerEnabled'>;
  exercises: readonly AppData['exercises'][number][];
}): boolean {
  if (data.settings.restTimerEnabled === true) return true;
  return data.exercises.some(
    (ex) =>
      (ex.trainingType !== undefined && ex.trainingType !== 'weighted') ||
      (ex.goals !== undefined && ex.goals.length > 0) ||
      ex.logs.some(
        (log) =>
          (log.trainingType !== undefined && log.trainingType !== 'weighted') ||
          (log.entries ?? []).some((entry) => entry.trainingType !== undefined && entry.trainingType !== 'weighted'),
      ),
  );
}

export function requiredDataVersion(data: {
  bodyRecords?: readonly BodyRecord[];
  settings: Pick<Settings, 'bodyGoal' | 'restTimerEnabled'>;
  exercises?: readonly AppData['exercises'][number][];
}): DataVersion {
  if (data.exercises && hasV3Payload({ settings: data.settings, exercises: data.exercises })) return 3;
  return getBodyRecords(data).length > 0 || hasNonDefaultBodyGoal(data.settings.bodyGoal) ? 2 : 1;
}

/**
 * 规范化内存中的 AppData 身体字段：
 * - bodyRecords 按日期升序，空数组省略（读取端 getBodyRecords 返回空数组）；
 * - bodyGoal 为 balanced（默认）时省略，非默认时写入 settings.bodyGoal；
 * - 只有存在旧客户端无法保留的字段时才把内部版本标为 2，纯训练数据始终为 1。
 */
export function canonicalizeAppData(data: AppData): AppData {
  const records = canonicalizeBodyRecords(getBodyRecords(data));
  const goal = getBodyGoal(data.settings);
  const settings: Settings = {
    maintainAlertThreshold: data.settings.maintainAlertThreshold,
    inactivityThresholdDays: data.settings.inactivityThresholdDays,
    ...(data.settings.profile ? { profile: data.settings.profile } : {}),
    ...(hasNonDefaultBodyGoal(goal) ? { bodyGoal: goal } : {}),
    ...(data.settings.restTimerEnabled === true ? { restTimerEnabled: true } : {}),
  };
  const hasV3 = hasV3Payload({ settings, exercises: data.exercises });
  const version: DataVersion = hasV3
    ? 3
    : records.length > 0 || hasNonDefaultBodyGoal(goal)
      ? 2
      : 1;
  return {
    version,
    settings,
    bodyParts: data.bodyParts,
    exercises: data.exercises,
    ...(records.length > 0 ? { bodyRecords: records } : {}),
  };
}

export type SaveBodyRecordResult =
  | { ok: true; data: AppData; record: BodyRecord; outcome: 'created' | 'updated' }
  | {
      ok: false;
      code: 'invalid' | 'duplicate-date' | 'not-found' | 'date-locked';
      error: string;
      field?: BodyRecordFieldError['field'];
    };

/**
 * 新增或编辑身体记录（纯函数，不触碰训练日志、代谢资料 profile 或提醒设置）。
 * - create：目标日已存在时拒绝（code: duplicate-date），绝不静默覆盖；
 * - edit：日期锁定为 originalDate，两个字段以提交值整体替换（表单预填原值，因此补腰围不会丢体重；
 *   若用户主动清空一项则移除该项，两项都空则拒绝，应走删除流程）。
 */
export function saveBodyRecord(
  data: AppData,
  input: {
    date: string;
    weightKg?: number;
    waistCm?: number;
    mode: 'create' | 'edit';
    originalDate?: string;
  },
  today: string,
): SaveBodyRecordResult {
  const current = getBodyRecords(data);
  let targetDate = input.date;

  if (input.mode === 'edit') {
    const originalDate = input.originalDate ?? '';
    const existing = current.find((item) => item.date === originalDate);
    if (!existing) {
      return { ok: false, code: 'not-found', error: '这条身体记录已不存在，未修改任何数据' };
    }
    if (input.date !== originalDate) {
      return {
        ok: false,
        code: 'date-locked',
        error: '编辑时日期已锁定；如记错日期，请先补记正确日期再删除原记录',
        field: 'date',
      };
    }
    targetDate = originalDate;
  }

  const checked = inspectBodyRecordObject(
    { date: targetDate, weightKg: input.weightKg, waistCm: input.waistCm },
    { today, allowFutureDates: false },
  );
  if (!checked.ok) {
    return {
      ok: false,
      code: 'invalid',
      error: checked.errors[0]?.message ?? '身体记录无效',
      field: checked.errors[0]?.field ?? 'record',
    };
  }

  const records = [...current];
  if (input.mode === 'create') {
    if (records.some((item) => item.date === checked.record.date)) {
      return {
        ok: false,
        code: 'duplicate-date',
        error: `${checked.record.date} 已有身体记录，请先打开原记录修改，本次未覆盖`,
      };
    }
    records.push(checked.record);
  } else {
    const index = records.findIndex((item) => item.date === targetDate);
    records[index] = checked.record;
  }

  return {
    ok: true,
    data: canonicalizeAppData({ ...data, bodyRecords: records }),
    record: checked.record,
    outcome: input.mode === 'create' ? 'created' : 'updated',
  };
}

export interface BodyEditValues {
  weightKg?: number;
  waistCm?: number;
}

export interface RebaseBodyEditArgs {
  /** 弹窗打开或上次同步时的记录基准 */
  baseline: BodyRecord;
  /** 最新持久化记录 */
  latest: BodyRecord;
  /** 用户表单中的草稿 */
  draft: BodyEditValues;
  /** 用户是否主动修改了该字段（未修改的字段以 latest 为准，保留他页改动） */
  dirty: Record<BodyMetricValueField, boolean>;
  /** 用户已对「同一字段冲突」显式选择保留草稿时对应的 latest 值（latest 再变仍需重选） */
  resolvedConflicts?: Partial<Record<BodyMetricValueField, number | undefined>>;
}

export interface RebaseBodyEditResult {
  /** 合并后的目标记录（未改字段取 latest，已改字段取草稿；未解决冲突暂取 latest 安全值） */
  merged: BodyEditValues;
  /** 同一字段双方都从基准改成了不同值，需要用户显式选择 */
  conflicts: BodyMetricValueField[];
  /** 自基准以来外部修改过的字段 */
  externallyChangedFields: BodyMetricValueField[];
  /** latest 是否与 baseline 完全一致 */
  unchangedSinceBaseline: boolean;
}

export function sameBodyRecordValues(a?: BodyEditValues | null, b?: BodyEditValues | null): boolean {
  if (!a || !b) return a === b;
  return a.weightKg === b.weightKg && a.waistCm === b.waistCm;
}

/**
 * 跨页/并发编辑合并：未由用户改动的字段保留最新持久化值（不覆盖另一页刚保存的腰围），
 * 用户改动的字段若也被外部从基准改成了不同值则判为同字段冲突，必须重新选择。
 */
export function rebaseBodyEdit(args: RebaseBodyEditArgs): RebaseBodyEditResult {
  const { baseline, latest, draft, dirty, resolvedConflicts = {} } = args;
  const merged: BodyEditValues = {};
  const conflicts: BodyMetricValueField[] = [];
  const externallyChangedFields: BodyMetricValueField[] = [];

  for (const field of ['weightKg', 'waistCm'] as const) {
    const b = baseline[field];
    const l = latest[field];
    const d = draft[field];
    if (l !== b) externallyChangedFields.push(field);

    if (!dirty[field]) {
      if (l !== undefined) merged[field] = l;
      continue;
    }
    const resolvedHere =
      Object.prototype.hasOwnProperty.call(resolvedConflicts, field) &&
      resolvedConflicts[field] === l;
    if (l === b || d === l || resolvedHere) {
      if (d !== undefined) merged[field] = d;
      continue;
    }
    conflicts.push(field);
    // 冲突未解决前绝不拿旧草稿覆盖外部新值：暂保留 latest
    if (l !== undefined) merged[field] = l;
  }

  return {
    merged,
    conflicts,
    externallyChangedFields,
    unchangedSinceBaseline: externallyChangedFields.length === 0,
  };
}

export function deleteBodyRecord(
  data: AppData,
  date: string,
): { ok: true; data: AppData } | { ok: false; error: string } {
  const current = getBodyRecords(data);
  if (!current.some((item) => item.date === date)) {
    return { ok: false, error: '当天没有可删除的身体记录' };
  }
  const next = current.filter((item) => item.date !== date);
  return { ok: true, data: canonicalizeAppData({ ...data, bodyRecords: next }) };
}

export function setBodyGoal(
  data: AppData,
  goal: BodyGoal,
): { ok: true; data: AppData } | { ok: false; error: string } {
  if (!isBodyGoal(goal)) return { ok: false, error: '未知的关注点选项' };
  return {
    ok: true,
    data: canonicalizeAppData({
      ...data,
      settings: { ...data.settings, bodyGoal: goal },
    }),
  };
}

export function bodyRecordDateRange(
  records: readonly BodyRecord[],
): { start: string; end: string } | null {
  if (records.length === 0) return null;
  let start = records[0].date;
  let end = records[0].date;
  for (const item of records) {
    if (item.date < start) start = item.date;
    if (item.date > end) end = item.date;
  }
  return { start, end };
}
