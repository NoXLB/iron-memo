import type {
  Exercise,
  GoalPausePeriod,
  GoalProgress,
  SetEntry,
  TrainingGoal,
  TrainingType,
  WorkoutLog,
} from '../types';
import { addCalendarDays, isValidDateString } from './date';
import {
  CALC_TYPES,
  formatWeightMilli,
  isUnitAllowedForType,
  milliToNumber,
  normalizeUnit,
  numberToMilli,
  weightToMilli,
} from './weight';
import {
  formatAchievement,
  formatDuration,
  getEntryTrainingType,
  getLogTrainingType,
  getTrainingType,
  usesWeight,
} from './trainingTypes';

export const MAX_GOAL_SET_COUNT = 20;

export interface GoalCondition {
  trainingType: TrainingType;
  calcType?: string;
  unit?: string;
  weightMilli?: number;
}

export function conditionKey(condition: GoalCondition): string {
  if (!usesWeight(condition.trainingType)) return condition.trainingType;
  return `${condition.trainingType}|${condition.calcType}|${condition.unit}|${condition.weightMilli ?? 0}`;
}

export function entryConditionKey(entry: SetEntry): string {
  const type = getEntryTrainingType(entry);
  if (!usesWeight(type)) return type;
  return `${type}|${entry.calcType}|${entry.unit}|${weightToMilli(entry.totalWeight ?? 0)}`;
}

export function logConditionKey(log: WorkoutLog): string {
  const type = getLogTrainingType(log);
  if (!usesWeight(type)) return type;
  return `${type}|${log.calcType}|${log.unit}|${weightToMilli(log.totalWeight ?? 0)}`;
}

export function goalConditionKey(goal: TrainingGoal): string {
  if (!usesWeight(goal.trainingType)) return goal.trainingType;
  return `${goal.trainingType}|${goal.calcType}|${goal.unit}|${weightToMilli(goal.weight ?? 0)}`;
}

/** 真实组（排除 legacyOrigin 占位组） */
export function realEntries(log: Pick<WorkoutLog, 'entries'> | undefined | null): SetEntry[] {
  return (log?.entries ?? []).filter((entry) => !entry.legacyOrigin);
}

export function currentGoalOf(exercise: Pick<Exercise, 'goals'>): TrainingGoal | null {
  const goals = exercise.goals ?? [];
  for (let i = goals.length - 1; i >= 0; i -= 1) {
    if (goals[i].status === 'active' || goals[i].status === 'paused') return goals[i];
  }
  return null;
}

export function activeGoalOf(exercise: Pick<Exercise, 'goals'>): TrainingGoal | null {
  const goal = currentGoalOf(exercise);
  return goal && goal.status === 'active' ? goal : null;
}

export function pausedGoalOf(exercise: Pick<Exercise, 'goals'>): TrainingGoal | null {
  const goal = currentGoalOf(exercise);
  return goal && goal.status === 'paused' ? goal : null;
}

export function goalValueText(value: number, type: TrainingType): string {
  return type === 'timed' ? formatDuration(value) : `${value} 次`;
}

/** 目标条件短文案：如「60 kg」「辅助 25 kg」「自重」「计时」 */
export function goalConditionText(goal: Pick<TrainingGoal, 'trainingType' | 'unit' | 'weight'>): string {
  if (goal.trainingType === 'bodyweight') return '自重';
  if (goal.trainingType === 'timed') return '每组时长';
  const weight = formatWeightMilli(weightToMilli(goal.weight ?? 0));
  return `${goal.trainingType === 'assisted' ? '辅助 ' : ''}${weight} ${goal.unit ?? ''}`.trim();
}

/** 一句自然语言复述目标规则，保存前展示 */
export function describeGoalRule(goal: Pick<TrainingGoal, 'trainingType' | 'unit' | 'weight' | 'setCount' | 'minValue' | 'maxValue'>): string {
  const condition = goalConditionText(goal);
  const unitText = goal.trainingType === 'timed' ? '' : '次';
  const minText = goal.trainingType === 'timed' ? formatDuration(goal.minValue) : `${goal.minValue} ${unitText}`;
  const maxPart =
    goal.maxValue !== undefined
      ? `，进阶到 ${goal.trainingType === 'timed' ? formatDuration(goal.maxValue) : `${goal.maxValue} ${unitText}`}`
      : '';
  if (goal.trainingType === 'bodyweight') {
    return `自重，${goal.setCount} 组，每组至少 ${minText}${maxPart}`;
  }
  if (goal.trainingType === 'timed') {
    return `${condition}，${goal.setCount} 组，每组至少 ${minText}${maxPart}`;
  }
  return `${condition}，${goal.setCount} 组，每组至少 ${minText}${maxPart}`;
}

/** 紧凑目标标题：例如「3 组 · 每组 8～12 次」 */
export function describeGoalTitle(goal: Pick<TrainingGoal, 'trainingType' | 'setCount' | 'minValue' | 'maxValue'>): string {
  if (goal.trainingType === 'timed') {
    const range = goal.maxValue !== undefined ? `${formatDuration(goal.minValue)}～${formatDuration(goal.maxValue)}` : formatDuration(goal.minValue);
    return `${goal.setCount} 组 · 每组 ${range}`;
  }
  const range = goal.maxValue !== undefined ? `${goal.minValue}～${goal.maxValue} 次` : `${goal.minValue} 次`;
  return `${goal.setCount} 组 · 每组 ${range}`;
}

/** 评估某一天的目标进度；只计当天、同条件的真实组 */
export function evaluateGoalOnDay(goal: TrainingGoal, date: string, log: WorkoutLog | undefined): GoalProgress {
  const key = goalConditionKey(goal);
  const entries = realEntries(log);
  const conditionEntries: { entry: SetEntry; setNumber: number }[] = [];
  let otherSetCount = 0;
  entries.forEach((entry, index) => {
    if (entryConditionKey(entry) === key) conditionEntries.push({ entry, setNumber: index + 1 });
    else otherSetCount += 1;
  });

  const valueOf = (entry: SetEntry): number | undefined =>
    goal.trainingType === 'timed' ? entry.durationSec : entry.reps;

  const matched: number[] = [];
  const upper: number[] = [];
  let missingCount = 0;
  let lastSetHard = false;
  for (const { entry, setNumber } of conditionEntries) {
    const value = valueOf(entry);
    if (value === undefined) {
      missingCount += 1;
      continue;
    }
    if (value >= goal.minValue && matched.length < goal.setCount) matched.push(setNumber);
    if (goal.maxValue !== undefined && value >= goal.maxValue && upper.length < goal.setCount) {
      upper.push(setNumber);
    }
  }
  if (conditionEntries.length > 0) {
    lastSetHard = conditionEntries[conditionEntries.length - 1].entry.feeling === 'hard';
  }

  return {
    goalId: goal.id,
    date,
    goalCount: goal.setCount,
    achievedCount: Math.min(matched.length, goal.setCount),
    matchedSetNumbers: matched,
    upperSetNumbers: upper,
    done: matched.length >= goal.setCount,
    upperDone: goal.maxValue !== undefined && upper.length >= goal.setCount,
    conditionSetCount: conditionEntries.length,
    missingCount,
    otherSetCount,
    lastSetHard,
    conditionMismatch: conditionEntries.length === 0 && otherSetCount > 0,
  };
}

export interface GoalHistoryDay {
  date: string;
  progress: GoalProgress;
}

/** 该日期是否落在目标暂停期间（含暂停开始日，不含恢复日） */
export function isDatePaused(goal: Pick<TrainingGoal, 'pausedPeriods'>, date: string): boolean {
  return (goal.pausedPeriods ?? []).some((period) => date >= period.start && (period.end === undefined || date < period.end));
}

/** 目标生效期间每个有训练记录的日子的进度（按日期升序）；暂停期间不补算 */
export function goalHistory(exercise: Exercise, goal: TrainingGoal): GoalHistoryDay[] {
  const start = goal.startDate;
  const end = goal.endDate ?? '9999-12-31';
  const list: GoalHistoryDay[] = [];
  for (const log of exercise.logs) {
    if (log.date < start || log.date > end) continue;
    if (getLogTrainingType(log) !== goal.trainingType) continue;
    if (isDatePaused(goal, log.date)) continue;
    list.push({ date: log.date, progress: evaluateGoalOnDay(goal, log.date, log) });
  }
  return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** 该目标达成的不同训练日（按日期升序）；重复达成按不同训练日计 */
export function goalAchievementDates(exercise: Exercise, goal: TrainingGoal): string[] {
  return goalHistory(exercise, goal)
    .filter((day) => day.progress.done)
    .map((day) => day.date);
}

export interface GoalProgressInput {
  trainingType: TrainingType;
  calcType?: string;
  unit?: string;
  weight?: number;
  setCount: number;
  minValue: number;
  maxValue?: number;
}

export type GoalValidation =
  | { ok: true; value: Omit<TrainingGoal, 'id' | 'status' | 'startDate'> }
  | { ok: false; errors: string[] };

export function validateGoalDraft(input: GoalProgressInput): GoalValidation {
  const errors: string[] = [];
  const trainingType = input.trainingType;
  if (trainingType !== 'weighted' && trainingType !== 'bodyweight' && trainingType !== 'assisted' && trainingType !== 'timed') {
    return { ok: false, errors: ['训练类型无效'] };
  }
  if (usesWeight(trainingType)) {
    const total = numberToMilli(input.weight, { label: trainingType === 'assisted' ? '辅助量' : '目标重量' });
    if (!total.ok) errors.push(total.error);
    if (trainingType === 'assisted') {
      if (input.calcType !== undefined && input.calcType !== 'machine') {
        errors.push('辅助目标只支持固定器械');
      }
    } else if (!CALC_TYPES.includes(input.calcType as (typeof CALC_TYPES)[number])) {
      errors.push('请选择计重方式');
    }
    if (typeof input.unit !== 'string' || input.unit.trim() === '') {
      errors.push('请选择单位');
    } else {
      const normalizedUnit = normalizeUnit(input.unit);
      const effectiveCalc = trainingType === 'assisted' ? 'machine' : (input.calcType as TrainingGoal['calcType']);
      if (trainingType === 'assisted' && normalizedUnit !== 'kg' && normalizedUnit !== 'lb') {
        errors.push('辅助目标的单位只支持 kg 或 lb');
      } else if (effectiveCalc && !isUnitAllowedForType(effectiveCalc, normalizedUnit)) {
        errors.push(`单位「${String(input.unit).trim()}」不适用于当前计重方式，请重新选择数值和单位`);
      }
    }
  }
  if (!Number.isInteger(input.setCount) || input.setCount < 1 || input.setCount > MAX_GOAL_SET_COUNT) {
    errors.push(`目标组数需为 1–${MAX_GOAL_SET_COUNT} 的整数`);
  }
  const maxValueLimit = 9999;
  if (!Number.isInteger(input.minValue) || input.minValue < 1 || input.minValue > maxValueLimit) {
    errors.push(trainingType === 'timed' ? '每组最短时长需为 1–9999 秒' : '每组最低次数需为 1–9999 的整数');
  }
  if (input.maxValue !== undefined) {
    if (!Number.isInteger(input.maxValue) || input.maxValue < 1 || input.maxValue > maxValueLimit) {
      errors.push(trainingType === 'timed' ? '进阶时长需为 1–9999 秒' : '进阶次数需为 1–9999 的整数');
    } else if (Number.isInteger(input.minValue) && input.maxValue <= input.minValue) {
      errors.push('进阶目标要高于最低要求；固定目标可留空');
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const value: Omit<TrainingGoal, 'id' | 'status' | 'startDate'> = {
    trainingType,
    setCount: input.setCount,
    minValue: input.minValue,
  };
  if (usesWeight(trainingType)) {
    const total = numberToMilli(input.weight, { label: '重量' });
    if (total.ok) value.weight = milliToNumber(total.milli);
    value.calcType = trainingType === 'assisted' ? 'machine' : (input.calcType as TrainingGoal['calcType']);
    value.unit = String(input.unit).trim().toLowerCase() === 'KG' || String(input.unit).trim().toLowerCase() === 'LB'
      ? String(input.unit).trim().toLowerCase()
      : String(input.unit).trim();
  }
  if (input.maxValue !== undefined) value.maxValue = input.maxValue;
  return { ok: true, value };
}

let goalCounter = 0;
function newGoalId(exercise: Exercise): string {
  goalCounter += 1;
  const existing = new Set((exercise.goals ?? []).map((g) => g.id));
  let id = `goal_${Date.now().toString(36)}_${goalCounter}`;
  while (existing.has(id)) {
    goalCounter += 1;
    id = `goal_${Date.now().toString(36)}_${goalCounter}`;
  }
  return id;
}

/**
 * 设置 / 修改目标：
 * - 旧的非结束目标在昨天结束（今天按新目标重算，以前的训练日保留原目标）；
 * - 若旧目标今天才建立（未覆盖任何历史训练日），直接替换，不留下空目标。
 */
export function saveGoal(
  exercise: Exercise,
  input: GoalProgressInput,
  today: string,
): { ok: true; exercise: Exercise; goal: TrainingGoal } | { ok: false; errors: string[] } {
  if (!isValidDateString(today)) return { ok: false, errors: ['日期无效'] };
  const checked = validateGoalDraft(input);
  if (!checked.ok) return checked;
  const actionType = getTrainingType(exercise);
  if (checked.value.trainingType !== actionType) {
    return { ok: false, errors: ['目标沿用动作当前的训练类型；如需更换训练类型，请先在「编辑动作」切换'] };
  }
  const goals = [...(exercise.goals ?? [])];
  const yesterday = addCalendarDays(today, -1);
  for (let i = goals.length - 1; i >= 0; i -= 1) {
    const g = goals[i];
    if (g.status === 'active' || g.status === 'paused') {
      if (g.startDate >= today) {
        goals.splice(i, 1);
      } else {
        goals[i] = { ...withPauseClosed(g, today), status: 'ended', endDate: yesterday };
      }
    }
  }
  const goal: TrainingGoal = {
    id: newGoalId(exercise),
    status: 'active',
    startDate: today,
    ...checked.value,
  };
  goals.push(goal);
  return { ok: true, exercise: { ...exercise, goals }, goal };
}

/** 给未闭合的暂停区间写入 end（不含）；若与 start 同日则移除该空区间 */
function closeOpenPause(goal: Pick<TrainingGoal, 'pausedPeriods'>, endDate: string): GoalPausePeriod[] | undefined {
  const periods = goal.pausedPeriods ?? [];
  if (periods.length === 0) return undefined;
  const last = periods[periods.length - 1];
  if (last.end !== undefined) return periods;
  const closed = { ...last, end: endDate };
  const next = closed.end! <= closed.start ? periods.slice(0, -1) : [...periods.slice(0, -1), closed];
  return next.length > 0 ? next : undefined;
}

function withPauseClosed(goal: TrainingGoal, endDate: string): TrainingGoal {
  const closed = closeOpenPause(goal, endDate);
  const copy = { ...goal };
  if (closed) copy.pausedPeriods = closed;
  else delete copy.pausedPeriods;
  return copy;
}

export function pauseGoal(exercise: Exercise, goalId: string, today: string): Exercise | null {
  const goals = exercise.goals ?? [];
  const target = goals.find((g) => g.id === goalId && g.status === 'active');
  if (!target) return null;
  const periods = target.pausedPeriods ?? [];
  // 同一天重复暂停不叠加区间
  if (isDatePaused({ pausedPeriods: periods }, today)) {
    return { ...exercise, goals: goals.map((g) => (g.id === goalId ? { ...g, status: 'paused' as const } : g)) };
  }
  return {
    ...exercise,
    goals: goals.map((g) =>
      g.id === goalId ? { ...g, status: 'paused' as const, pausedPeriods: [...periods, { start: today }] } : g,
    ),
  };
}

export function resumeGoal(exercise: Exercise, goalId: string, today: string): Exercise | null {
  const goals = exercise.goals ?? [];
  const target = goals.find((g) => g.id === goalId && g.status === 'paused');
  if (!target) return null;
  const closed = withPauseClosed({ ...target, status: 'active' }, today);
  return {
    ...exercise,
    goals: goals.map((g) => (g.id === goalId ? { ...closed, status: 'active' as const } : g)),
  };
}

export function endGoal(exercise: Exercise, goalId: string, today: string): Exercise | null {
  const goals = exercise.goals ?? [];
  const target = goals.find((g) => g.id === goalId && (g.status === 'active' || g.status === 'paused'));
  if (!target) return null;
  const yesterday = addCalendarDays(today, -1);
  const next: TrainingGoal[] = [];
  for (const g of goals) {
    if (g.id !== goalId) {
      next.push(g);
      continue;
    }
    if (target.startDate >= today) continue; // 今天刚建立且未覆盖历史：直接移除
    const closed = withPauseClosed(g, today);
    next.push({ ...closed, status: 'ended', endDate: yesterday });
  }
  return { ...exercise, goals: next };
}

/** 目标是否与新的训练类型不兼容（切换类型前需要确认结束） */
export function goalIncompatibleWithType(goal: TrainingGoal, nextType: TrainingType): boolean {
  return goal.trainingType !== nextType;
}

/** 某一天生效的目标（用于历史训练日保留原目标） */
export function goalEffectiveOn(exercise: Exercise, date: string): TrainingGoal | null {
  const goals = exercise.goals ?? [];
  for (let i = goals.length - 1; i >= 0; i -= 1) {
    const g = goals[i];
    if (g.startDate > date) continue;
    if (g.endDate !== undefined && date > g.endDate) continue;
    return g;
  }
  return null;
}

/** 目标的训练类型 / 计重方式 / 单位组合是否有效（用于识别旧数据中的异常组合，不做换算） */
export function isGoalConditionValid(goal: Pick<TrainingGoal, 'trainingType' | 'calcType' | 'unit'>): boolean {
  if (!usesWeight(goal.trainingType)) return true;
  if (goal.trainingType === 'assisted') {
    return goal.calcType === 'machine' && (goal.unit === 'kg' || goal.unit === 'lb');
  }
  if (!goal.calcType || !CALC_TYPES.includes(goal.calcType)) return false;
  return isUnitAllowedForType(goal.calcType, goal.unit ?? '');
}

/** 目标的简短进度文案（统一用于卡片、详情与总览） */
export function describeGoalProgress(goal: TrainingGoal, progress: GoalProgress): string {
  const minText = formatAchievement(goal.minValue, goal.trainingType);
  if (progress.done && progress.upperDone && goal.maxValue !== undefined) {
    return `${goal.setCount} 组都达到上限 ${formatAchievement(goal.maxValue, goal.trainingType)}`;
  }
  if (progress.done) {
    return `已完成 ${goal.setCount} 组，每组至少 ${minText}`;
  }
  if (progress.conditionMismatch) {
    return `今日记录的条件与目标不同，原目标仍为 ${goalConditionText(goal)}`;
  }
  if (progress.achievedCount > 0) {
    const missing = progress.missingCount > 0 ? `，${progress.missingCount} 组未填` : '';
    return `已有 ${progress.achievedCount}/${goal.setCount} 组达到 ${minText}${missing}`;
  }
  if (progress.missingCount > 0) {
    return `已确认 0/${goal.setCount} 组，${progress.missingCount} 组未填`;
  }
  return `0/${goal.setCount} 组达到 ${minText}`;
}

/** 今日目标在卡片上的短文案，如「目标 2/3」/「目标达成」/「目标已达上限」 */
export function goalShortLabel(progress: GoalProgress): string {
  if (progress.upperDone) return '目标已达上限';
  if (progress.done) return '目标达成';
  return `目标 ${progress.achievedCount}/${progress.goalCount}`;
}

export { getTrainingType };