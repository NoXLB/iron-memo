import type { Exercise, SetEntry, TrainingType, WorkoutLog } from '../types';

export const TRAINING_TYPES: readonly TrainingType[] = ['weighted', 'bodyweight', 'assisted', 'timed'];

export const TRAINING_TYPE_LABELS: Record<TrainingType, string> = {
  weighted: '负重',
  bodyweight: '自重',
  assisted: '辅助',
  timed: '计时',
};

export const TRAINING_TYPE_DESCRIPTIONS: Record<TrainingType, string> = {
  weighted: '固定器械、杠铃或哑铃总重，次数选填',
  bodyweight: '只记次数，不出现 0 kg',
  assisted: '同一台器械的辅助量与次数',
  timed: '每组时长，精确到秒',
};

export function isTrainingType(value: unknown): value is TrainingType {
  return value === 'weighted' || value === 'bodyweight' || value === 'assisted' || value === 'timed';
}

/** 缺省（旧数据）一律视为普通负重，不凭动作名称猜测 */
export function getTrainingType(exercise: Pick<Exercise, 'trainingType'>): TrainingType {
  return isTrainingType(exercise.trainingType) ? exercise.trainingType : 'weighted';
}

export function getLogTrainingType(log: Pick<WorkoutLog, 'trainingType'>): TrainingType {
  return isTrainingType(log.trainingType) ? log.trainingType : 'weighted';
}

export function getEntryTrainingType(entry: Pick<SetEntry, 'trainingType'>): TrainingType {
  return isTrainingType(entry.trainingType) ? entry.trainingType : 'weighted';
}

/** 负重 / 辅助使用配重字段 */
export function usesWeight(type: TrainingType): boolean {
  return type === 'weighted' || type === 'assisted';
}

/** 次数类（负重 / 自重 / 辅助）以次数为成绩；计时以秒数为成绩 */
export function isTimedType(type: TrainingType): boolean {
  return type === 'timed';
}

/** 某组用于比较的成绩值：次数（负重/自重/辅助）或秒数（计时）；未填返回 undefined */
export function entryAchievement(
  entry: Pick<SetEntry, 'trainingType' | 'reps' | 'durationSec'>,
): number | undefined {
  if (getEntryTrainingType(entry) === 'timed') return entry.durationSec;
  return entry.reps;
}

/**
 * 格式化每组时长：不足 60 秒显示「45 秒」，整分钟显示「1 分钟」，其余「1 分 15 秒」。
 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (rest === 0) return `${minutes} 分钟`;
  return `${minutes} 分 ${rest} 秒`;
}

/** 紧凑格式：1:05 / 0:45，用于表格列与主数值 */
export function formatDurationClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export type DurationParseResult = { ok: true; value: number } | { ok: false; error: string };

/**
 * 解析每组时长：支持纯秒数（如 65）或「分:秒」（如 1:05，秒数 0–59），结果为正整数秒。
 */
export function parseDurationInput(raw: string): DurationParseResult {
  const text = String(raw ?? '').trim().replace(/：/g, ':');
  if (text === '') return { ok: false, error: '请填写每组时长' };
  if (/^\d+$/.test(text)) {
    const value = Number(text);
    if (!Number.isSafeInteger(value) || value < 1) return { ok: false, error: '时长需为大于等于 1 秒的整数' };
    if (value > 24 * 3600) return { ok: false, error: '单组时长过长' };
    return { ok: true, value };
  }
  const match = /^(\d+):(\d{1,2})$/.exec(text);
  if (!match) return { ok: false, error: '时长请填写秒数（如 65）或分:秒（如 1:05）' };
  const minutes = Number(match[1]);
  const secs = Number(match[2]);
  if (secs > 59) return { ok: false, error: '秒数需在 0–59 之间' };
  const value = minutes * 60 + secs;
  if (!Number.isSafeInteger(value) || value < 1) return { ok: false, error: '时长需大于 0 秒' };
  if (value > 24 * 3600) return { ok: false, error: '单组时长过长' };
  return { ok: true, value };
}

export function formatDurationInput(seconds: number): string {
  const total = Math.round(seconds);
  if (total % 60 === 0 && total >= 60) return `${total / 60}:00`;
  return formatDurationClock(total);
}

/** 将一组/一条记录的成绩值格式化为带单位的文案 */
export function formatAchievement(value: number, type: TrainingType): string {
  return type === 'timed' ? formatDuration(value) : `${value} 次`;
}

export function formatAchievementShort(value: number, type: TrainingType): string {
  return type === 'timed' ? formatDuration(value) : `${value} 次`;
}

/** 是否为负重类训练（可用于普通负重相关的「尝试成为主力」等规则） */
export function isOrdinaryWeighted(type: TrainingType): boolean {
  return type === 'weighted';
}