import type {
  AppData,
  CalcType,
  DayRepresentative,
  DaySummary,
  DerivedExercise,
  EffortLevel,
  Exercise,
  ExerciseStatusKind,
  HintReason,
  SetEntry,
  Settings,
  Stage,
  StageSnapshot,
  WorkoutLog,
} from '../types';
import {
  addCalendarDays,
  calendarDaysBetween,
  isValidDateString,
  validateTrainingDate,
} from './date';
import { createUniqueId, type IdFactory } from './id';
import { cleanUserProfile, validateUserProfile } from './metabolism';
import { canonicalizeAppData, isBodyGoal } from './bodyRecords';
import {
  buildLogFields,
  formatWeightMilli,
  normalizeUnit,
  numberToMilli,
  weightToMilli,
  type WeightStringValues,
} from './weight';

export const OVERVIEW_TAB = '总览';
export const LEGACY_ALL_PARTS = '全部';
export const ALL_PARTS = OVERVIEW_TAB;
export const DEFAULT_BODY_PARTS: readonly string[] = ['胸', '肩', '背', '腹'];
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  maintainAlertThreshold: 4,
  inactivityThresholdDays: 30,
});
export const MIN_MAINTAIN_THRESHOLD = 2;
export const MIN_INACTIVITY_THRESHOLD = 1;

export const EFFORT_LEVELS: readonly EffortLevel[] = ['easy', 'good', 'hard'];
export const EFFORT_LABELS: Record<EffortLevel, string> = {
  easy: '轻松',
  good: '合适',
  hard: '吃力',
};

export function isEffortLevel(value: unknown): value is EffortLevel {
  return value === 'easy' || value === 'good' || value === 'hard';
}

export function validateReps(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isSafeInteger(value) || value < 1) {
    return { ok: false, error: '次数必须是大于等于 1 的整数' };
  }
  return { ok: true, value };
}

export function validateSetCount(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10) {
    return { ok: false, error: '单次批量添加组数必须在 1 到 10 之间' };
  }
  return { ok: true, value };
}

/** 首次打开时的空数据：仅内置四个部位，零动作 */
export function createInitialData(): AppData {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    bodyParts: [...DEFAULT_BODY_PARTS],
    exercises: [],
  };
}

// ---------------------------------------------------------------------------
// 设置与名称校验
// ---------------------------------------------------------------------------

export type ValidationResult = { ok: true } | { ok: false; error: string };

export function validateMaintainThreshold(value: unknown): ValidationResult {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return { ok: false, error: '提示所需维持次数必须是整数' };
  }
  if (value < MIN_MAINTAIN_THRESHOLD) {
    return { ok: false, error: `提示所需维持次数必须大于等于 ${MIN_MAINTAIN_THRESHOLD}` };
  }
  if (!Number.isSafeInteger(value)) return { ok: false, error: '提示所需维持次数过大' };
  return { ok: true };
}

export function validateInactivityThreshold(value: unknown): ValidationResult {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return { ok: false, error: '搁置隐藏天数必须是整数' };
  }
  if (value < MIN_INACTIVITY_THRESHOLD) {
    return { ok: false, error: `搁置隐藏天数必须大于等于 ${MIN_INACTIVITY_THRESHOLD}` };
  }
  if (!Number.isSafeInteger(value)) return { ok: false, error: '搁置隐藏天数过大' };
  return { ok: true };
}

export function validateSettings(settings: Settings): ValidationResult {
  const a = validateMaintainThreshold(settings.maintainAlertThreshold);
  if (!a.ok) return a;
  const b = validateInactivityThreshold(settings.inactivityThresholdDays);
  if (!b.ok) return b;
  if (settings.profile !== undefined) {
    const p = validateUserProfile(settings.profile);
    if (!p.ok) return { ok: false, error: p.error };
  }
  if (settings.bodyGoal !== undefined && !isBodyGoal(settings.bodyGoal)) {
    return { ok: false, error: '身体变化关注点无效' };
  }
  return { ok: true };
}

export function validateExerciseName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: '动作名称必须是文本' };
  const value = raw.trim();
  if (value === '') return { ok: false, error: '动作名称不能为空' };
  return { ok: true, value };
}

export function validateBodyPartName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: '部位名称必须是文本' };
  const value = raw.trim();
  if (value === '') return { ok: false, error: '部位名称不能为空' };
  if (value === OVERVIEW_TAB || value === LEGACY_ALL_PARTS) {
    return { ok: false, error: `「${value}」为保留名称，不能用作部位名` };
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// 阶段推导与加重提示
// ---------------------------------------------------------------------------

export function sortLogsAsc(logs: readonly WorkoutLog[]): WorkoutLog[] {
  return logs
    .map((log, index) => ({ log, index }))
    .sort((a, b) => {
      if (a.log.date < b.log.date) return -1;
      if (a.log.date > b.log.date) return 1;
      return a.index - b.index;
    })
    .map((item) => item.log);
}

function latestLogOf(logs: readonly WorkoutLog[]): WorkoutLog | null {
  const sorted = sortLogsAsc(logs);
  return sorted.length > 0 ? sorted[sorted.length - 1] : null;
}

/**
 * 从日志动态推导重量阶段：
 * - 按日期升序逐条比较相邻记录，仅当总重（千分之一整数）与单位都相同才归入同一阶段；
 * - 即使间隔很久，相邻同重同单位仍属同一阶段；先升后降回原值形成新阶段；
 * - 每段首条计 1 次。
 */
export function deriveStages(logs: readonly WorkoutLog[]): Stage[] {
  const sorted = sortLogsAsc(logs);
  const stages: Stage[] = [];
  for (const log of sorted) {
    const milli = weightToMilli(log.totalWeight);
    const last = stages[stages.length - 1];
    if (last && last.totalMilli === milli && last.unit === log.unit) {
      last.logs.push(log);
      last.count += 1;
      last.endDate = log.date;
      last.spanDays = calendarDaysBetween(last.startDate, last.endDate);
    } else {
      stages.push({
        index: stages.length,
        totalMilli: milli,
        totalWeight: milli / 1000,
        unit: log.unit,
        count: 1,
        startDate: log.date,
        endDate: log.date,
        spanDays: 0,
        logs: [log],
        deltaMilli: null,
      });
    }
  }
  for (let i = 1; i < stages.length; i += 1) {
    const prev = stages[i - 1];
    const cur = stages[i];
    cur.deltaMilli = prev.unit === cur.unit ? cur.totalMilli - prev.totalMilli : null;
  }
  return stages;
}

/** 与 IMPLEMENTATION_RULES.md §1.1 一致的加重提示判断 */
export function showIncreaseHint(
  stage: { count: number; lastDate: string } | null,
  today: string,
  settings: Pick<Settings, 'maintainAlertThreshold' | 'inactivityThresholdDays'>,
): boolean {
  if (!stage) return false;
  const days = calendarDaysBetween(stage.lastDate, today);
  return (
    stage.count >= settings.maintainAlertThreshold &&
    days >= 0 &&
    days <= settings.inactivityThresholdDays
  );
}

export function stageToSnapshot(stage: Stage | null): StageSnapshot | null {
  if (!stage) return null;
  return {
    totalMilli: stage.totalMilli,
    totalWeight: stage.totalWeight,
    unit: stage.unit,
    count: stage.count,
    startDate: stage.startDate,
    endDate: stage.endDate,
    spanDays: stage.spanDays,
  };
}

// ---------------------------------------------------------------------------
// 单日多组汇总与主力工作重量推导
// ---------------------------------------------------------------------------

/** 从单组数组推导当日主力工作重量：优先「合适」组，同池比组数 → 更重 → 偏吃力 → 最新 */
export function deriveDayRepresentative(entries: readonly SetEntry[]): DayRepresentative {
  if (entries.length === 0) {
    throw new Error('deriveDayRepresentative 需要至少一条组记录');
  }
  const goodEntries = entries.filter((entry) => entry.feeling === 'good');
  const pool = goodEntries.length > 0 ? goodEntries : entries;

  interface Bucket {
    key: string;
    calcType: CalcType;
    totalMilli: number;
    unit: string;
    count: number;
    hardCount: number;
    easyCount: number;
    latestIndex: number;
    latestEntry: SetEntry;
  }

  const buckets = new Map<string, Bucket>();
  pool.forEach((entry, index) => {
    const milli = weightToMilli(entry.totalWeight);
    const key = `${entry.calcType}\0${entry.unit}\0${milli}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
      if (entry.feeling === 'hard') existing.hardCount += 1;
      if (entry.feeling === 'easy') existing.easyCount += 1;
      existing.latestIndex = index;
      existing.latestEntry = entry;
    } else {
      buckets.set(key, {
        key,
        calcType: entry.calcType,
        totalMilli: milli,
        unit: entry.unit,
        count: 1,
        hardCount: entry.feeling === 'hard' ? 1 : 0,
        easyCount: entry.feeling === 'easy' ? 1 : 0,
        latestIndex: index,
        latestEntry: entry,
      });
    }
  });

  const sorted = Array.from(buckets.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.unit === b.unit && b.totalMilli !== a.totalMilli) return b.totalMilli - a.totalMilli;
    if (b.hardCount !== a.hardCount) return b.hardCount - a.hardCount;
    if (a.calcType !== b.calcType) return a.calcType < b.calcType ? -1 : 1;
    return b.latestIndex - a.latestIndex;
  });

  const winner = sorted[0];
  let feeling: EffortLevel | null;
  if (goodEntries.length > 0) {
    feeling = 'good';
  } else if (winner.hardCount > 0 && winner.hardCount >= winner.count / 2) {
    feeling = 'hard';
  } else if (winner.easyCount > 0 && winner.easyCount >= winner.hardCount) {
    feeling = 'easy';
  } else {
    feeling = winner.latestEntry.feeling ?? null;
  }

  const rep: DayRepresentative = {
    calcType: winner.latestEntry.calcType,
    unit: winner.unit,
    totalMilli: winner.totalMilli,
    totalWeight: winner.totalMilli / 1000,
    feeling,
  };
  if (winner.latestEntry.calcType === 'barbell') {
    rep.baseWeight = winner.latestEntry.baseWeight;
    rep.sideWeight = winner.latestEntry.sideWeight;
  } else if (winner.latestEntry.calcType === 'dumbbell') {
    rep.sideWeight = winner.latestEntry.sideWeight;
  }
  return rep;
}

/** 真实组过滤：排除 legacyOrigin 占位组（复盘、身体变化等读取组明细时共用） */
export function realSetEntries(log: Pick<WorkoutLog, 'entries'>): SetEntry[] {
  return (log.entries ?? []).filter((entry) => !entry.legacyOrigin);
}

/** 无 entries，或 entries 全为 legacyOrigin 占位组：视为旧版未拆组日志，只显示日期 */
export function isUnsplitLegacyLog(log: Pick<WorkoutLog, 'entries'>): boolean {
  return realSetEntries(log).length === 0;
}

export interface RealDayPerformance {
  logId: string;
  date: string;
  representative: DayRepresentative;
  mainEntries: SetEntry[];
  realEntries: SetEntry[];
  filledMainSets: number;
  repsComplete: boolean;
  /** 主力重量下已填组的最佳次数（未填齐时仅供参考，比较函数不会使用） */
  bestReps: number | null;
}

/**
 * 基于真实组推导当日主力与主力次数（供身体变化比较使用，不改原有 deriveDaySummary 口径）：
 * - 排除 legacyOrigin 占位组后调用 deriveDayRepresentative；
 * - 仅在同计重方式、同单位、同主力总重的真实组中检查次数是否填齐并取单组最佳；
 * - 其他重量的组次数缺失不影响该日。
 */
export function deriveRealDayPerformance(log: WorkoutLog): RealDayPerformance | null {
  const realEntries = realSetEntries(log);
  if (realEntries.length === 0) return null;
  const representative = deriveDayRepresentative(realEntries);
  const mainEntries = realEntries.filter(
    (entry) =>
      entry.calcType === representative.calcType &&
      entry.unit === representative.unit &&
      weightToMilli(entry.totalWeight) === representative.totalMilli,
  );
  const filled = mainEntries.filter((entry) => entry.reps !== undefined);
  return {
    logId: log.id,
    date: log.date,
    representative,
    mainEntries,
    realEntries,
    filledMainSets: filled.length,
    repsComplete: mainEntries.length > 0 && filled.length === mainEntries.length,
    bestReps: filled.length > 0 ? Math.max(...filled.map((entry) => entry.reps as number)) : null,
  };
}

/** 汇总单条日志（含旧版无 entries 日志的无损兼容处理） */
export function deriveDaySummary(log: WorkoutLog): DaySummary {
  if (!log.entries || log.entries.length === 0) {
    const milli = weightToMilli(log.totalWeight);
    const rep: DayRepresentative = {
      calcType: log.calcType,
      unit: log.unit,
      totalMilli: milli,
      totalWeight: milli / 1000,
      feeling: null,
    };
    if (log.calcType === 'barbell') {
      rep.baseWeight = log.baseWeight;
      rep.sideWeight = log.sideWeight;
    } else if (log.calcType === 'dumbbell') {
      rep.sideWeight = log.sideWeight;
    }
    return {
      isLegacy: true,
      representative: rep,
      totalSets: null,
      effectiveSets: null,
      easySets: 0,
      goodSets: 0,
      hardSets: 0,
      peakHardAttempt: null,
    };
  }

  const rep = deriveDayRepresentative(log.entries);
  let easySets = 0;
  let goodSets = 0;
  let hardSets = 0;
  let effectiveSets = 0;
  let peakHardAttempt: DaySummary['peakHardAttempt'] = null;

  for (const entry of log.entries) {
    if (entry.feeling === 'easy') easySets += 1;
    else if (entry.feeling === 'good') {
      goodSets += 1;
      effectiveSets += 1;
    } else if (entry.feeling === 'hard') {
      hardSets += 1;
      effectiveSets += 1;
      const milli = weightToMilli(entry.totalWeight);
      if (entry.unit === rep.unit && milli > rep.totalMilli) {
        if (!peakHardAttempt || milli > peakHardAttempt.totalMilli) {
          peakHardAttempt = {
            totalMilli: milli,
            totalWeight: milli / 1000,
            unit: entry.unit,
          };
        }
      }
    } else {
      // 未标体感的正式组计入有效组
      effectiveSets += 1;
    }
  }

  return {
    isLegacy: false,
    representative: rep,
    totalSets: log.entries.length,
    effectiveSets,
    easySets,
    goodSets,
    hardSets,
    peakHardAttempt,
  };
}

/** 将 entries 推导出的当日主力工作重量同步到 WorkoutLog 顶层字段（清理无关分项） */
export function syncLogRepresentative(log: WorkoutLog): WorkoutLog {
  if (!log.entries || log.entries.length === 0) return log;
  const rep = deriveDayRepresentative(log.entries);
  const synced: WorkoutLog = {
    id: log.id,
    date: log.date,
    calcType: rep.calcType,
    unit: rep.unit,
    totalWeight: rep.totalWeight,
    entries: log.entries,
  };
  if (rep.calcType === 'barbell') {
    synced.baseWeight = rep.baseWeight;
    synced.sideWeight = rep.sideWeight;
  } else if (rep.calcType === 'dumbbell') {
    synced.sideWeight = rep.sideWeight;
  }
  return synced;
}

/**
 * 统一推导入口：首页、详情、曲线、提示与总览都使用这里的结果，不持久化任何派生字段。
 */
export function deriveExercise(exercise: Exercise, today: string, settings: Settings): DerivedExercise {
  const sortedLogs = sortLogsAsc(exercise.logs);
  const stages = deriveStages(sortedLogs);
  const currentStage = stages.length > 0 ? stages[stages.length - 1] : null;
  const lastLog = sortedLogs.length > 0 ? sortedLogs[sortedLogs.length - 1] : null;
  const prevLog = sortedLogs.length >= 2 ? sortedLogs[sortedLogs.length - 2] : null;
  const daysSinceLast = lastLog ? calendarDaysBetween(lastLog.date, today) : null;
  const todayLog = sortedLogs.find((log) => log.date === today) ?? null;
  const todaySummary = todayLog ? deriveDaySummary(todayLog) : null;
  const lastDaySummary = lastLog ? deriveDaySummary(lastLog) : null;

  // 同计重方式、同单位的历史最高主力
  let prMilli: number | null = null;
  let prRatio: number | null = null;
  if (currentStage) {
    for (const log of sortedLogs) {
      if (log.unit === currentStage.unit && log.calcType === lastLog?.calcType) {
        const milli = weightToMilli(log.totalWeight);
        if (prMilli === null || milli > prMilli) prMilli = milli;
      }
    }
    if (prMilli !== null && prMilli > 0) {
      prRatio = Math.min(1, currentStage.totalMilli / prMilli);
    }
  }

  // 长休回归检测：最近两条日志间隔 > inactivityThresholdDays 且当前仍处于活跃窗口内
  const isActive = daysSinceLast !== null && daysSinceLast >= 0 && daysSinceLast <= settings.inactivityThresholdDays;
  let isReturning = false;
  let returnGapDays: number | null = null;
  if (prevLog && lastLog && isActive) {
    const gap = calendarDaysBetween(prevLog.date, lastLog.date);
    if (gap > settings.inactivityThresholdDays) {
      isReturning = true;
      returnGapDays = gap;
    }
  }

  // 状态与加重提示判定
  let showHint = false;
  let hintReason: HintReason = null;
  let statusKind: ExerciseStatusKind = 'unrecorded';

  if (!lastLog || !currentStage) {
    statusKind = 'unrecorded';
  } else if (!isActive) {
    statusKind = 'steady';
  } else if (isReturning) {
    statusKind = 'returning';
  } else {
    // 采集当前阶段最近 2 次活跃（相邻间隔 <= inactivityThresholdDays）日志的主力体感
    const stageLogs = currentStage.logs;
    const latestStageLog = stageLogs[stageLogs.length - 1];
    const prevStageLog = stageLogs.length >= 2 ? stageLogs[stageLogs.length - 2] : null;
    const latestFeel = deriveDaySummary(latestStageLog).representative.feeling;
    const prevStageGapOk =
      prevStageLog !== null &&
      calendarDaysBetween(prevStageLog.date, latestStageLog.date) <= settings.inactivityThresholdDays;
    const prevFeel = prevStageGapOk && prevStageLog ? deriveDaySummary(prevStageLog).representative.feeling : null;

    if (latestFeel === 'hard') {
      showHint = false;
      hintReason = null;
      statusKind = prevFeel === 'hard' || todaySummary?.representative.feeling === 'hard' ? 'overload' : 'steady';
    } else if (latestFeel === 'easy' && prevFeel === 'easy') {
      showHint = true;
      hintReason = 'consecutive-easy';
      statusKind = 'increase';
    } else if (currentStage.count >= settings.maintainAlertThreshold) {
      showHint = true;
      hintReason = 'maintain-threshold';
      statusKind = 'increase';
    } else {
      statusKind = 'steady';
    }
  }

  return {
    stages,
    currentStage,
    hasLogs: lastLog !== null,
    trainedToday: todayLog !== null,
    daysSinceLast,
    showHint,
    lastLog,
    currentCalcType: lastLog ? lastLog.calcType : exercise.defaultCalcType,
    currentUnit: lastLog ? lastLog.unit : exercise.defaultUnit,
    todaySummary,
    lastDaySummary,
    isReturning,
    returnGapDays,
    statusKind,
    hintReason,
    prMilli,
    prRatio,
  };
}

/** 首页卡片右侧的摘要文案（次数与距上次训练时间统一格式） */
export function formatRelativeTrainingTime(daysSinceLast: number | null): string {
  if (daysSinceLast === null) return '';
  if (daysSinceLast <= 0) return '今天';
  return `${daysSinceLast} 天前`;
}

export function formatFrequencySummary(
  derived: Pick<DerivedExercise, 'currentStage' | 'daysSinceLast' | 'hasLogs'>,
): string {
  if (!derived.currentStage || !derived.hasLogs) return '未记录';
  const count = derived.currentStage.count;
  const time = formatRelativeTrainingTime(derived.daysSinceLast);
  return count === 1 ? `1 次 · ${time}` : `维持 ${count} 次 · ${time}`;
}

/** 从阶段数组生成图表数据点：每个阶段一个点，横轴为阶段起始日 */
export interface ChartPoint {
  stageIndex: number;
  totalMilli: number;
  totalWeight: number;
  unit: string;
  date: string;
  count: number;
  /** 所属“连续同单位区间”的序号，用于断线与独立刻度 */
  runIndex: number;
}

export interface ChartRun {
  runIndex: number;
  unit: string;
  points: ChartPoint[];
  minMilli: number;
  maxMilli: number;
  /** 只有 1 个数据点时为单点区间，不画折线，仅列重量和单位 */
  isSinglePoint: boolean;
}

/**
 * 将阶段按连续同单位切分为独立区间：
 * 单位变化即断开折线，跨单位不计算差值、涨跌或百分比。
 */
export function buildChartRuns(stages: readonly Stage[]): ChartRun[] {
  const runs: ChartRun[] = [];
  for (const stage of stages) {
    let run = runs[runs.length - 1];
    if (!run || run.unit !== stage.unit) {
      run = {
        runIndex: runs.length,
        unit: stage.unit,
        points: [],
        minMilli: stage.totalMilli,
        maxMilli: stage.totalMilli,
        isSinglePoint: true,
      };
      runs.push(run);
    }
    run.points.push({
      stageIndex: stage.index,
      totalMilli: stage.totalMilli,
      totalWeight: stage.totalWeight,
      unit: stage.unit,
      date: stage.startDate,
      count: stage.count,
      runIndex: run.runIndex,
    });
    run.minMilli = Math.min(run.minMilli, stage.totalMilli);
    run.maxMilli = Math.max(run.maxMilli, stage.totalMilli);
  }
  for (const run of runs) run.isSinglePoint = run.points.length === 1;
  return runs;
}

/** 阶段跃迁串：逐项带单位，时间正序 */
export function formatStageChain(stages: readonly Stage[]): string {
  return stages
    .map((stage) => `${formatWeightMilli(stage.totalMilli)} ${stage.unit}`)
    .join(' → ');
}

/** 阶段相对上一阶段的差值文案；跨单位或首段返回 null（不计算涨跌）。减号使用 U+2212（−） */
export function formatStageDelta(stage: Stage): string | null {
  if (stage.deltaMilli === null) return null;
  if (stage.deltaMilli === 0) return `±0 ${stage.unit}`;
  const abs = formatWeightMilli(Math.abs(stage.deltaMilli));
  return stage.deltaMilli > 0 ? `+${abs} ${stage.unit}` : `−${abs} ${stage.unit}`;
}

export function formatMonthDay(date: string, referenceToday?: string): string {
  if (!isValidDateString(date)) return date;
  const [year, month, day] = date.split('-').map(Number);
  const refYear = referenceToday && isValidDateString(referenceToday) ? Number(referenceToday.slice(0, 4)) : null;
  if (refYear !== null && refYear !== year) return `${year}年${month}月${day}日`;
  return `${month}月${day}日`;
}

// ---------------------------------------------------------------------------
// 动作 / 部位 / 设置 的不可变更新
// ---------------------------------------------------------------------------

export function resolveActivePart(activePart: string, bodyParts: readonly string[]): string {
  if (activePart === OVERVIEW_TAB || activePart === LEGACY_ALL_PARTS) return OVERVIEW_TAB;
  return bodyParts.includes(activePart) ? activePart : OVERVIEW_TAB;
}

export function filterExercises(exercises: readonly Exercise[], activePart: string): Exercise[] {
  if (activePart === OVERVIEW_TAB || activePart === LEGACY_ALL_PARTS) return [...exercises];
  return exercises.filter((exercise) => exercise.bodyPart === activePart);
}

export type BodyPartMutationResult =
  | { ok: true; data: AppData; changed: boolean }
  | { ok: false; error: string };

export function addBodyPart(data: AppData, rawName: string): BodyPartMutationResult {
  const validated = validateBodyPartName(rawName);
  if (!validated.ok) return validated;
  if (data.bodyParts.includes(validated.value)) {
    return { ok: false, error: `部位「${validated.value}」已存在` };
  }
  return {
    ok: true,
    changed: true,
    data: { ...data, bodyParts: [...data.bodyParts, validated.value] },
  };
}

export function renameBodyPart(data: AppData, oldName: string, rawName: string): BodyPartMutationResult {
  if (!data.bodyParts.includes(oldName)) return { ok: false, error: '原部位不存在' };
  const validated = validateBodyPartName(rawName);
  if (!validated.ok) return validated;
  const next = validated.value;
  if (next === oldName) return { ok: true, data, changed: false };
  if (data.bodyParts.includes(next)) return { ok: false, error: `部位「${next}」已存在` };
  return {
    ok: true,
    changed: true,
    data: {
      ...data,
      bodyParts: data.bodyParts.map((part) => (part === oldName ? next : part)),
      exercises: data.exercises.map((exercise) =>
        exercise.bodyPart === oldName ? { ...exercise, bodyPart: next } : exercise,
      ),
    },
  };
}

export function deleteBodyPart(data: AppData, name: string): BodyPartMutationResult {
  if (!data.bodyParts.includes(name)) return { ok: false, error: '部位不存在' };
  const referenced = data.exercises.filter((exercise) => exercise.bodyPart === name).length;
  if (referenced > 0) {
    return { ok: false, error: `「${name}」下还有 ${referenced} 个动作，请先移走或删除这些动作后再删除部位` };
  }
  return {
    ok: true,
    changed: true,
    data: { ...data, bodyParts: data.bodyParts.filter((part) => part !== name) },
  };
}

export function updateSettings(data: AppData, settings: Settings): AppData {
  const check = validateSettings(settings);
  if (!check.ok) throw new Error(check.error);
  const profile = cleanUserProfile(settings.profile);
  const nextSettings: Settings = {
    maintainAlertThreshold: settings.maintainAlertThreshold,
    inactivityThresholdDays: settings.inactivityThresholdDays,
  };
  if (profile) nextSettings.profile = profile;
  if (settings.bodyGoal !== undefined) nextSettings.bodyGoal = settings.bodyGoal;
  return canonicalizeAppData({
    ...data,
    settings: nextSettings,
  });
}

/** 最新日志决定动作的默认类型与单位；补录旧日期不覆盖它们 */
function withRecomputedDefaults(exercise: Exercise): Exercise {
  const latest = latestLogOf(exercise.logs);
  if (!latest) return exercise;
  return {
    ...exercise,
    defaultCalcType: latest.calcType,
    defaultUnit: latest.unit,
  };
}

export interface ExerciseDraftInput {
  name: string;
  bodyPart: string;
  calcType: CalcType;
  unit: string;
  values: WeightStringValues;
  date: string;
  today: string;
  feeling?: EffortLevel;
  reps?: number;
  setCount?: number;
}

export type CreateExerciseResult =
  | { ok: true; data: AppData; exercise: Exercise }
  | { ok: false; errors: string[] };

/** 新增动作：动作与首条日志一起保存；建档日取本地今天，训练日可早于建档日 */
export function createExercise(
  data: AppData,
  input: ExerciseDraftInput,
  idFactory: IdFactory,
): CreateExerciseResult {
  const errors: string[] = [];
  const nameCheck = validateExerciseName(input.name);
  if (!nameCheck.ok) errors.push(nameCheck.error);
  if (!data.bodyParts.includes(input.bodyPart)) errors.push('请选择有效的所属部位');
  const dateCheck = validateTrainingDate(input.date, input.today);
  if (!dateCheck.ok) errors.push(dateCheck.error);
  const built = buildLogFields(input.calcType, input.unit, input.values);
  if (!built.ok) errors.push(...built.errors);
  if (input.feeling !== undefined && !isEffortLevel(input.feeling)) errors.push('体感选项无效');
  if (input.reps !== undefined) {
    const repsCheck = validateReps(input.reps);
    if (!repsCheck.ok) errors.push(repsCheck.error);
  }
  const setCount = input.setCount ?? 1;
  const countCheck = validateSetCount(setCount);
  if (!countCheck.ok) errors.push(countCheck.error);

  if (errors.length > 0 || !built.ok || !nameCheck.ok) {
    return { ok: false, errors: errors.length > 0 ? errors : ['输入无效'] };
  }
  const exerciseId = createUniqueId('ex', data.exercises.map((ex) => ex.id), idFactory);
  const logId = createUniqueId(
    'log',
    data.exercises.flatMap((ex) => ex.logs.map((log) => log.id)),
    idFactory,
  );
  const log: WorkoutLog = { id: logId, date: input.date, ...built.fields };
  if (input.feeling !== undefined || input.reps !== undefined || setCount > 1) {
    const usedIds: string[] = [];
    const entries: SetEntry[] = [];
    for (let i = 0; i < setCount; i += 1) {
      const entryId = createUniqueId('set', usedIds, idFactory);
      usedIds.push(entryId);
      const entry: SetEntry = { id: entryId, ...built.fields };
      if (input.feeling !== undefined) entry.feeling = input.feeling;
      if (input.reps !== undefined) entry.reps = input.reps;
      entries.push(entry);
    }
    log.entries = entries;
  }
  const exercise: Exercise = {
    id: exerciseId,
    name: nameCheck.value,
    bodyPart: input.bodyPart,
    defaultCalcType: built.fields.calcType,
    defaultUnit: built.fields.unit,
    createdAt: input.today,
    logs: [log],
  };
  return {
    ok: true,
    exercise,
    data: { ...data, exercises: [...data.exercises, exercise] },
  };
}

export type RenameExerciseResult =
  | { ok: true; data: AppData }
  | { ok: false; error: string };

/** 编辑动作只改名称和部位，重量走日志；不改 ID、日志与默认类型/单位 */
export function renameExercise(
  data: AppData,
  exerciseId: string,
  rawName: string,
  bodyPart: string,
): RenameExerciseResult {
  const nameCheck = validateExerciseName(rawName);
  if (!nameCheck.ok) return { ok: false, error: nameCheck.error };
  if (!data.exercises.some((ex) => ex.id === exerciseId)) return { ok: false, error: '动作不存在' };
  if (!data.bodyParts.includes(bodyPart)) return { ok: false, error: '请选择有效的所属部位' };
  return {
    ok: true,
    data: {
      ...data,
      exercises: data.exercises.map((ex) =>
        ex.id === exerciseId ? { ...ex, name: nameCheck.value, bodyPart } : ex,
      ),
    },
  };
}

export type DeleteExerciseResult =
  | { ok: true; data: AppData }
  | { ok: false; error: string };

export function deleteExercise(data: AppData, exerciseId: string): DeleteExerciseResult {
  if (!data.exercises.some((ex) => ex.id === exerciseId)) return { ok: false, error: '动作不存在' };
  return {
    ok: true,
    data: { ...data, exercises: data.exercises.filter((ex) => ex.id !== exerciseId) },
  };
}

// ---------------------------------------------------------------------------
// 日志写入
// ---------------------------------------------------------------------------

export interface LogDraftInput {
  exerciseId: string;
  /** 传入时为“编辑既有日志”，必须保留该日志 ID；新增时省略 */
  logId?: string;
  date: string;
  calcType: CalcType;
  unit: string;
  values: WeightStringValues;
  today: string;
  /** 用户已在“原值/新值”确认框中确认覆盖目标日已有记录 */
  overwriteExisting?: boolean;
  feeling?: EffortLevel;
  reps?: number;
  setCount?: number;
}

export type SaveLogResult =
  | { status: 'saved'; data: AppData; outcome: 'created' | 'updated' | 'overwritten'; logId: string; log: WorkoutLog }
  | { status: 'exists'; data: AppData; existing: WorkoutLog }
  | { status: 'overwrite-confirmation'; existing: WorkoutLog; incoming: WorkoutLog }
  | { status: 'date-conflict'; conflict: WorkoutLog }
  | { status: 'unchanged'; data: AppData; existing: WorkoutLog }
  | { status: 'error'; errors: string[] };

/** 判断两条日志的全部训练字段是否一致（不比较 ID） */
export function trainingFieldsEqual(a: WorkoutLog, b: WorkoutLog): boolean {
  if (a.date !== b.date || a.calcType !== b.calcType || a.unit !== b.unit) return false;
  if (weightToMilli(a.totalWeight) !== weightToMilli(b.totalWeight)) return false;
  if (a.calcType === 'barbell') {
    if (
      weightToMilli(a.baseWeight ?? 0) !== weightToMilli(b.baseWeight ?? 0) ||
      weightToMilli(a.sideWeight ?? 0) !== weightToMilli(b.sideWeight ?? 0)
    ) {
      return false;
    }
  } else if (a.calcType === 'dumbbell') {
    if (weightToMilli(a.sideWeight ?? 0) !== weightToMilli(b.sideWeight ?? 0)) return false;
  }
  const ae = a.entries ?? [];
  const be = b.entries ?? [];
  if (ae.length !== be.length) return false;
  for (let i = 0; i < ae.length; i += 1) {
    if (
      ae[i].calcType !== be[i].calcType ||
      ae[i].unit !== be[i].unit ||
      weightToMilli(ae[i].totalWeight) !== weightToMilli(be[i].totalWeight) ||
      (ae[i].baseWeight ?? 0) !== (be[i].baseWeight ?? 0) ||
      (ae[i].sideWeight ?? 0) !== (be[i].sideWeight ?? 0) ||
      ae[i].feeling !== be[i].feeling ||
      ae[i].reps !== be[i].reps ||
      (ae[i].legacyOrigin ?? false) !== (be[i].legacyOrigin ?? false)
    ) {
      return false;
    }
  }
  return true;
}

/** 从表单构建一条待写入日志（不含最终 ID 决策） */
function buildIncomingLog(
  input: LogDraftInput,
  id: string,
  idFactory?: IdFactory,
): { ok: true; log: WorkoutLog } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const dateCheck = validateTrainingDate(input.date, input.today);
  if (!dateCheck.ok) errors.push(dateCheck.error);
  const built = buildLogFields(input.calcType, input.unit, input.values);
  if (!built.ok) errors.push(...built.errors);
  if (input.feeling !== undefined && !isEffortLevel(input.feeling)) errors.push('体感选项无效');
  if (input.reps !== undefined) {
    const repsCheck = validateReps(input.reps);
    if (!repsCheck.ok) errors.push(repsCheck.error);
  }
  const setCount = input.setCount ?? 1;
  const countCheck = validateSetCount(setCount);
  if (!countCheck.ok) errors.push(countCheck.error);
  if (errors.length > 0 || !built.ok) return { ok: false, errors: errors.length > 0 ? errors : ['输入无效'] };
  const log: WorkoutLog = { id, date: input.date, ...built.fields };
  if (input.feeling !== undefined || input.reps !== undefined || setCount > 1) {
    const usedIds: string[] = [];
    const entries: SetEntry[] = [];
    for (let i = 0; i < setCount; i += 1) {
      const entryId = createUniqueId('set', usedIds, idFactory);
      usedIds.push(entryId);
      const entry: SetEntry = { id: entryId, ...built.fields };
      if (input.feeling !== undefined) entry.feeling = input.feeling;
      if (input.reps !== undefined) entry.reps = input.reps;
      entries.push(entry);
    }
    log.entries = entries;
  }
  return { ok: true, log };
}

function replaceExercise(data: AppData, updated: Exercise): AppData {
  return {
    ...data,
    exercises: data.exercises.map((ex) => (ex.id === updated.id ? updated : ex)),
  };
}

/**
 * 保存日志（新增 / 补录 / 编辑 / 确认覆盖共用）：
 * - 同一动作每个本地日历日最多一条；未来与无效日期被拒绝；
 * - 历史记录改期若目标日已被另一条占用则阻止（date-conflict），不覆盖另一条；
 * - 新增时目标日已有记录：完全一致返回 exists；不同且未确认返回 overwrite-confirmation；
 *   确认后原位修改并保留原日志 ID；
 * - 编辑既有日志时保留其 ID；所有写入后按最新日志重算默认类型与单位。
 */
export function saveLog(data: AppData, input: LogDraftInput): SaveLogResult {
  const exercise = data.exercises.find((ex) => ex.id === input.exerciseId);
  if (!exercise) return { status: 'error', errors: ['动作不存在'] };

  if (input.logId) {
    const original = exercise.logs.find((log) => log.id === input.logId);
    if (!original) return { status: 'error', errors: ['要编辑的记录不存在，可能已被删除'] };
    const built = buildIncomingLog(input, original.id);
    if (!built.ok) return { status: 'error', errors: built.errors };
    const incoming = built.log;
    if (incoming.date !== original.date) {
      const occupied = exercise.logs.find((log) => log.date === incoming.date && log.id !== original.id);
      if (occupied) return { status: 'date-conflict', conflict: occupied };
    }
    if (trainingFieldsEqual(original, incoming)) {
      return { status: 'unchanged', data, existing: original };
    }
    const nextExercise = withRecomputedDefaults({
      ...exercise,
      logs: exercise.logs.map((log) => (log.id === original.id ? incoming : log)),
    });
    return {
      status: 'saved',
      outcome: 'updated',
      logId: incoming.id,
      log: incoming,
      data: replaceExercise(data, nextExercise),
    };
  }

  const built = buildIncomingLog(input, 'pending');
  if (!built.ok) return { status: 'error', errors: built.errors };
  const incomingFields = built.log;
  const occupied = exercise.logs.find((log) => log.date === incomingFields.date);

  if (occupied) {
    const incoming: WorkoutLog = { ...incomingFields, id: occupied.id };
    if (trainingFieldsEqual(occupied, incoming)) {
      return { status: 'exists', data, existing: occupied };
    }
    if (!input.overwriteExisting) {
      return { status: 'overwrite-confirmation', existing: occupied, incoming };
    }
    const nextExercise = withRecomputedDefaults({
      ...exercise,
      logs: exercise.logs.map((log) => (log.id === occupied.id ? incoming : log)),
    });
    return {
      status: 'saved',
      outcome: 'overwritten',
      logId: incoming.id,
      log: incoming,
      data: replaceExercise(data, nextExercise),
    };
  }

  const allIds = data.exercises.flatMap((ex) => ex.logs.map((log) => log.id));
  const newLog: WorkoutLog = { ...incomingFields, id: createUniqueId('log', allIds) };
  const nextExercise = withRecomputedDefaults({ ...exercise, logs: [...exercise.logs, newLog] });
  return {
    status: 'saved',
    outcome: 'created',
    logId: newLog.id,
    log: newLog,
    data: replaceExercise(data, nextExercise),
  };
}

export type DeleteLogResult =
  | { ok: true; data: AppData; removed: WorkoutLog }
  | { ok: false; error: string };

/**
 * 删除指定日志。删除最后一条时保留动作本身与最近的默认类型/单位，
 * 动作进入“未记录”态。
 */
export function deleteLog(data: AppData, exerciseId: string, logId: string): DeleteLogResult {
  const exercise = data.exercises.find((ex) => ex.id === exerciseId);
  if (!exercise) return { ok: false, error: '动作不存在' };
  const removed = exercise.logs.find((log) => log.id === logId);
  if (!removed) return { ok: false, error: '记录不存在' };
  const remaining = exercise.logs.filter((log) => log.id !== logId);
  let nextExercise: Exercise;
  if (remaining.length === 0) {
    // 保留动作与最近的默认类型、单位（被删除的最后一条即最近记录）
    nextExercise = {
      ...exercise,
      defaultCalcType: removed.calcType,
      defaultUnit: removed.unit,
      logs: [],
    };
  } else {
    nextExercise = withRecomputedDefaults({ ...exercise, logs: remaining });
  }
  return { ok: true, removed, data: replaceExercise(data, nextExercise) };
}

export type MaintainResult =
  | { status: 'saved'; data: AppData; log: WorkoutLog; count: number }
  | { status: 'already-recorded'; data: AppData; existing: WorkoutLog }
  | { status: 'no-logs' }
  | { status: 'not-found' };

export type AppendSetsInput = {
  exerciseId: string;
  date: string;
  calcType: CalcType;
  unit: string;
  values: WeightStringValues;
  today: string;
  feeling?: EffortLevel;
  reps?: number;
  count?: number;
};

export type AppendSetsResult =
  | {
      status: 'saved';
      data: AppData;
      log: WorkoutLog;
      addedEntryIds: string[];
      totalSetsToday: number;
      feedbackMessage: string;
      feedbackTone: 'easy' | 'good' | 'hard' | 'neutral';
    }
  | { status: 'error'; errors: string[] };

/** 将单条旧版无 entries 的 WorkoutLog 无损转为第 1 条占位 SetEntry（标记 legacyOrigin 以区别于真实补录组） */
function legacyLogToEntry(log: WorkoutLog, usedIds: string[], idFactory?: IdFactory): SetEntry {
  const entryId = createUniqueId('set', usedIds, idFactory);
  usedIds.push(entryId);
  const entry: SetEntry = {
    id: entryId,
    calcType: log.calcType,
    unit: log.unit,
    totalWeight: log.totalWeight,
    legacyOrigin: true,
  };
  if (log.calcType === 'barbell') {
    entry.baseWeight = log.baseWeight;
    entry.sideWeight = log.sideWeight;
  } else if (log.calcType === 'dumbbell') {
    entry.sideWeight = log.sideWeight;
  }
  return entry;
}

/**
 * 向指定日期追加 1..10 组独立 SetEntry（每条严格代表 1 组，顺序即「第 1 组、第 2 组…」）。
 * 若目标日为旧版无 entries 的记录，会无损保留为第 1 组后再追加新组，绝不丢数据。
 */
export function appendSetsToDay(
  data: AppData,
  input: AppendSetsInput,
  idFactory?: IdFactory,
): AppendSetsResult {
  const exercise = data.exercises.find((ex) => ex.id === input.exerciseId);
  if (!exercise) return { status: 'error', errors: ['动作不存在'] };

  const errors: string[] = [];
  const dateCheck = validateTrainingDate(input.date, input.today);
  if (!dateCheck.ok) errors.push(dateCheck.error);
  const built = buildLogFields(input.calcType, input.unit, input.values);
  if (!built.ok) errors.push(...built.errors);
  if (input.feeling !== undefined && !isEffortLevel(input.feeling)) errors.push('体感选项无效');
  if (input.reps !== undefined) {
    const repsCheck = validateReps(input.reps);
    if (!repsCheck.ok) errors.push(repsCheck.error);
  }
  const count = input.count ?? 1;
  const countCheck = validateSetCount(count);
  if (!countCheck.ok) errors.push(countCheck.error);

  if (errors.length > 0 || !built.ok) {
    return { status: 'error', errors: errors.length > 0 ? errors : ['输入无效'] };
  }

  const existing = exercise.logs.find((log) => log.date === input.date);
  const priorEntries: SetEntry[] = [];
  const usedEntryIds: string[] = [];

  if (existing) {
    if (existing.entries && existing.entries.length > 0) {
      for (const item of existing.entries) {
        priorEntries.push({ ...item });
        usedEntryIds.push(item.id);
      }
    } else {
      priorEntries.push(legacyLogToEntry(existing, usedEntryIds, idFactory));
    }
  }

  // 智能语境判断：当天之前同重量是否已有「合适」组
  const newMilli = built.totalMilli;
  const prevSameWeightGood = priorEntries.some(
    (entry) =>
      entry.unit === built.fields.unit &&
      weightToMilli(entry.totalWeight) === newMilli &&
      entry.feeling === 'good',
  );

  const newEntries: SetEntry[] = [];
  const addedEntryIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const entryId = createUniqueId('set', usedEntryIds, idFactory);
    usedEntryIds.push(entryId);
    addedEntryIds.push(entryId);
    const entry: SetEntry = { id: entryId, ...built.fields };
    if (input.feeling !== undefined) entry.feeling = input.feeling;
    if (input.reps !== undefined) entry.reps = input.reps;
    newEntries.push(entry);
  }

  const allEntries = [...priorEntries, ...newEntries];
  const allLogIds = data.exercises.flatMap((ex) => ex.logs.map((log) => log.id));
  const baseLog: WorkoutLog = {
    id: existing ? existing.id : createUniqueId('log', allLogIds, idFactory),
    date: input.date,
    ...built.fields,
    entries: allEntries,
  };
  const syncedLog = syncLogRepresentative(baseLog);

  const nextLogs = existing
    ? exercise.logs.map((log) => (log.id === existing.id ? syncedLog : log))
    : [...exercise.logs, syncedLog];
  const nextExercise = withRecomputedDefaults({ ...exercise, logs: nextLogs });
  const totalSetsToday = allEntries.length;

  const weightText = `${formatWeightMilli(newMilli)} ${built.fields.unit}`;
  const setLabel = count > 1 ? ` ×${count} 组` : '';
  let feedbackMessage = `已记 ${weightText}${setLabel}（今日第 ${totalSetsToday} 组）`;
  let feedbackTone: 'easy' | 'good' | 'hard' | 'neutral' = 'neutral';
  if (input.feeling === 'easy') {
    feedbackMessage = `已记 ${weightText} 轻松${setLabel} · 有余力，下一组可适当加点重量`;
    feedbackTone = 'easy';
  } else if (input.feeling === 'good') {
    feedbackMessage = `已记 ${weightText} 合适${setLabel} · 负荷刚好，保持动作质量继续`;
    feedbackTone = 'good';
  } else if (input.feeling === 'hard') {
    feedbackMessage = prevSameWeightGood
      ? `已记 ${weightText} 吃力${setLabel} · 后程力竭属正常刺激，变形时注意收工`
      : `已记 ${weightText} 吃力${setLabel} · 偏重了，建议适当减重注意安全`;
    feedbackTone = 'hard';
  }

  if (input.date !== input.today) {
    const feeling = input.feeling ? ' · ' + EFFORT_LABELS[input.feeling] : '';
    feedbackMessage = `已补录 ${input.date} · ${weightText} × ${count} 组${feeling}`;
  }

  return {
    status: 'saved',
    data: replaceExercise(data, nextExercise),
    log: syncedLog,
    addedEntryIds,
    totalSetsToday,
    feedbackMessage,
    feedbackTone,
  };
}

export interface UpdateSetEntryInput {
  exerciseId: string;
  logId: string;
  entryId: string;
  calcType: CalcType;
  unit: string;
  values: WeightStringValues;
  feeling?: EffortLevel;
  reps?: number;
}

export type UpdateSetEntryResult =
  | { ok: true; data: AppData; log: WorkoutLog; entry: SetEntry }
  | { ok: false; errors: string[] };

/** 原地编辑某一天的单条 SetEntry，并自动重新同步当日主力重量与默认配重 */
export function updateSetEntry(data: AppData, input: UpdateSetEntryInput): UpdateSetEntryResult {
  const exercise = data.exercises.find((ex) => ex.id === input.exerciseId);
  if (!exercise) return { ok: false, errors: ['动作不存在'] };
  const targetLog = exercise.logs.find((log) => log.id === input.logId);
  if (!targetLog || !targetLog.entries) return { ok: false, errors: ['要编辑的组记录不存在'] };
  const targetEntry = targetLog.entries.find((entry) => entry.id === input.entryId);
  if (!targetEntry) return { ok: false, errors: ['要编辑的组记录不存在'] };

  const errors: string[] = [];
  const built = buildLogFields(input.calcType, input.unit, input.values);
  if (!built.ok) errors.push(...built.errors);
  if (input.feeling !== undefined && !isEffortLevel(input.feeling)) errors.push('体感选项无效');
  if (input.reps !== undefined) {
    const repsCheck = validateReps(input.reps);
    if (!repsCheck.ok) errors.push(repsCheck.error);
  }
  if (errors.length > 0 || !built.ok) return { ok: false, errors: errors.length > 0 ? errors : ['输入无效'] };

  const updatedEntry: SetEntry = { id: targetEntry.id, ...built.fields };
  if (input.feeling !== undefined) updatedEntry.feeling = input.feeling;
  if (input.reps !== undefined) updatedEntry.reps = input.reps;
  if (targetEntry.legacyOrigin) updatedEntry.legacyOrigin = true;

  const updatedLog = syncLogRepresentative({
    ...targetLog,
    entries: targetLog.entries.map((entry) => (entry.id === targetEntry.id ? updatedEntry : entry)),
  });
  const nextExercise = withRecomputedDefaults({
    ...exercise,
    logs: exercise.logs.map((log) => (log.id === targetLog.id ? updatedLog : log)),
  });

  return { ok: true, data: replaceExercise(data, nextExercise), log: updatedLog, entry: updatedEntry };
}

export type DeleteSetEntriesResult =
  | { ok: true; data: AppData; removedLog: boolean; remainingEntries: number }
  | { ok: false; error: string };

/** 删除指定日期的一条或一批 SetEntry；删空后自动移除该日日志（保留动作本身） */
export function deleteSetEntries(
  data: AppData,
  exerciseId: string,
  logId: string,
  entryIds: readonly string[],
): DeleteSetEntriesResult {
  const exercise = data.exercises.find((ex) => ex.id === exerciseId);
  if (!exercise) return { ok: false, error: '动作不存在' };
  const targetLog = exercise.logs.find((log) => log.id === logId);
  if (!targetLog) return { ok: false, error: '记录不存在' };
  if (!targetLog.entries || targetLog.entries.length === 0) {
    return { ok: false, error: '该条记录没有逐组明细' };
  }
  const removeSet = new Set(entryIds);
  const remaining = targetLog.entries.filter((entry) => !removeSet.has(entry.id));
  if (remaining.length === targetLog.entries.length) {
    return { ok: false, error: '未找到要删除的组记录' };
  }
  if (remaining.length === 0) {
    const res = deleteLog(data, exerciseId, logId);
    if (!res.ok) return res;
    return { ok: true, data: res.data, removedLog: true, remainingEntries: 0 };
  }
  // 若剩余项全部来自旧版未拆组日志的占位组（真实补录组已删光），还原为原始无 entries 旧日志
  if (remaining.every((entry) => entry.legacyOrigin)) {
    const legacyEntry = remaining[0];
    const restoredLog: WorkoutLog = {
      id: targetLog.id,
      date: targetLog.date,
      calcType: legacyEntry.calcType,
      unit: legacyEntry.unit,
      totalWeight: legacyEntry.totalWeight,
    };
    if (legacyEntry.calcType === 'barbell') {
      restoredLog.baseWeight = legacyEntry.baseWeight;
      restoredLog.sideWeight = legacyEntry.sideWeight;
    } else if (legacyEntry.calcType === 'dumbbell') {
      restoredLog.sideWeight = legacyEntry.sideWeight;
    }
    const nextExercise = withRecomputedDefaults({
      ...exercise,
      logs: exercise.logs.map((log) => (log.id === targetLog.id ? restoredLog : log)),
    });
    return {
      ok: true,
      data: replaceExercise(data, nextExercise),
      removedLog: false,
      remainingEntries: 0,
    };
  }
  const updatedLog = syncLogRepresentative({ ...targetLog, entries: remaining });
  const nextExercise = withRecomputedDefaults({
    ...exercise,
    logs: exercise.logs.map((log) => (log.id === targetLog.id ? updatedLog : log)),
  });
  return {
    ok: true,
    data: replaceExercise(data, nextExercise),
    removedLog: false,
    remainingEntries: remaining.length,
  };
}

/**
 * 快捷维持（纯函数）：保留旧接口兼容测试与单次维持调用。
 * 提交时以传入的本地 today 为准，复制最近有效日志的类型、配重与单位；今天已有记录时不写入并返回 already-recorded。
 */
export function quickMaintain(data: AppData, exerciseId: string, today: string, idFactory?: IdFactory): MaintainResult {
  const exercise = data.exercises.find((ex) => ex.id === exerciseId);
  if (!exercise) return { status: 'not-found' };
  const latest = latestLogOf(exercise.logs);
  if (!latest) return { status: 'no-logs' };
  const existing = exercise.logs.find((log) => log.date === today);
  if (existing) return { status: 'already-recorded', data, existing };
  const allIds = data.exercises.flatMap((ex) => ex.logs.map((log) => log.id));
  const newId = idFactory ? createUniqueId('log', allIds, idFactory) : createUniqueId('log', allIds);
  const copy: WorkoutLog = { ...latest, date: today, id: newId };
  delete copy.entries;
  const nextExercise = withRecomputedDefaults({ ...exercise, logs: [...exercise.logs, copy] });
  const nextData = replaceExercise(data, nextExercise);
  const derived = deriveExercise(nextExercise, today, data.settings);
  return { status: 'saved', data: nextData, log: copy, count: derived.currentStage?.count ?? 0 };
}

// ---------------------------------------------------------------------------
// 表单副本模拟
// ---------------------------------------------------------------------------

export interface DraftSimulation {
  targetDate: string;
  /** 目标日早于最近有效训练日 */
  isBackfill: boolean;
  dateOccupied: boolean;
  identicalExisting: boolean;
  /** 目标日已有不同记录，保存前需二次确认 */
  requiresOverwrite: boolean;
  /** 仅当向末尾追加同重同单位且日期未占用时为 true */
  wouldBeMaintenance: boolean;
  before: StageSnapshot | null;
  after: StageSnapshot | null;
  /** 模拟保存后受影响的阶段（例如补录所在阶段） */
  affectedStageAfter: StageSnapshot | null;
  summary: string;
}

function snapshotOf(stage: Stage | undefined | null): StageSnapshot | null {
  return stage ? stageToSnapshot(stage) : null;
}

/**
 * 在日志副本上模拟保存，准确判断：
 * - 是否“将记为一次维持”；
 * - 补录后的阶段变化（不修改原数据）。
 */
export function simulateLogDraft(data: AppData, input: LogDraftInput): DraftSimulation {
  const exercise = data.exercises.find((ex) => ex.id === input.exerciseId);
  const beforeDerived = exercise
    ? deriveExercise(exercise, input.today, data.settings)
    : null;
  const before = snapshotOf(beforeDerived?.currentStage);
  const latestDate = beforeDerived?.lastLog?.date ?? null;
  const targetDate = input.date;
  const validDate = isValidDateString(targetDate);
  const isBackfill = validDate && latestDate !== null && targetDate < latestDate;
  const existingSameDay = exercise?.logs.find((log) => log.date === targetDate && log.id !== input.logId);
  const dateOccupied = Boolean(existingSameDay);

  const fallback: DraftSimulation = {
    targetDate,
    isBackfill,
    dateOccupied,
    identicalExisting: false,
    requiresOverwrite: false,
    wouldBeMaintenance: false,
    before,
    after: before,
    affectedStageAfter: null,
    summary: '',
  };
  if (!exercise) return { ...fallback, summary: '动作不存在' };

  const built = buildIncomingLog(input, input.logId ?? 'sim');
  if (!built.ok) {
    return { ...fallback, summary: built.errors[0] };
  }
  const incoming = built.log;

  // 对未确认覆盖的情况，用 overwriteExisting=true 的副本评估“若确认后”的阶段变化
  const simulated = saveLog(data, { ...input, overwriteExisting: true });
  if (simulated.status === 'error') return { ...fallback, summary: simulated.errors[0] };

  let afterData: AppData;
  let identicalExisting = false;
  let requiresOverwrite = false;
  let outcome: 'created' | 'updated' | 'overwritten' | 'unchanged' | 'exists' | 'none' = 'none';

  if (simulated.status === 'unchanged' || simulated.status === 'exists') {
    afterData = data;
    identicalExisting = true;
    outcome = simulated.status;
  } else if (simulated.status === 'saved') {
    afterData = simulated.data;
    outcome = simulated.outcome;
    requiresOverwrite = outcome === 'overwritten';
  } else {
    // date-conflict：改期到已被占用的日期，模拟不会写入，阶段保持不变
    return {
      ...fallback,
      summary: `目标日期 ${targetDate} 已有记录，改期冲突，无法保存`,
    };
  }

  const nextExercise = afterData.exercises.find((ex) => ex.id === input.exerciseId) ?? exercise;
  const afterDerived = deriveExercise(nextExercise, input.today, data.settings);
  const after = snapshotOf(afterDerived.currentStage);
  const targetStageAfter = afterDerived.stages.find((stage) =>
    stage.logs.some((log) => log.date === targetDate),
  );
  const affectedStageAfter = snapshotOf(targetStageAfter);

  let wouldBeMaintenance = false;
  if (
    !input.logId &&
    !dateOccupied &&
    outcome === 'created' &&
    latestDate !== null &&
    validDate &&
    targetDate > latestDate &&
    beforeDerived?.currentStage
  ) {
    const prevStage = beforeDerived.currentStage;
    wouldBeMaintenance =
      weightToMilli(incoming.totalWeight) === prevStage.totalMilli && incoming.unit === prevStage.unit;
  }

  const summary = buildSimulationSummary({
    targetDate,
    isBackfill,
    outcome,
    identicalExisting,
    requiresOverwrite,
    wouldBeMaintenance,
    beforeDerived,
    afterDerived,
    before,
    after,
    affectedStageAfter,
    hasLogsBefore: Boolean(exercise.logs.length),
  });

  return {
    targetDate,
    isBackfill,
    dateOccupied,
    identicalExisting,
    requiresOverwrite,
    wouldBeMaintenance,
    before,
    after,
    affectedStageAfter,
    summary,
  };
}

function stageText(snapshot: StageSnapshot | null): string {
  if (!snapshot) return '未记录';
  return `${formatWeightMilli(snapshot.totalMilli)} ${snapshot.unit} · ${snapshot.count} 次（起始 ${snapshot.startDate}，跨度 ${snapshot.spanDays} 天）`;
}

interface SummaryInput {
  targetDate: string;
  isBackfill: boolean;
  outcome: string;
  identicalExisting: boolean;
  requiresOverwrite: boolean;
  wouldBeMaintenance: boolean;
  beforeDerived: DerivedExercise | null;
  afterDerived: DerivedExercise;
  before: StageSnapshot | null;
  after: StageSnapshot | null;
  affectedStageAfter: StageSnapshot | null;
  hasLogsBefore: boolean;
}

function buildSimulationSummary(input: SummaryInput): string {
  const {
    targetDate,
    isBackfill,
    outcome,
    identicalExisting,
    requiresOverwrite,
    wouldBeMaintenance,
    beforeDerived,
    afterDerived,
    before,
    after,
    affectedStageAfter,
    hasLogsBefore,
  } = input;

  if (identicalExisting) {
    return outcome === 'exists'
      ? `${targetDate} 已有完全相同的记录，不会重复写入`
      : '内容未发生变化，无需保存';
  }
  if (wouldBeMaintenance && after) {
    return `将记为一次维持：当前阶段 ${stageText(after)}`;
  }
  if (!hasLogsBefore && after) {
    return `保存后记录首次重量：${stageText(after)}`;
  }
  if (isBackfill) {
    const targetStage = affectedStageAfter;
    if (!targetStage) return `补录 ${targetDate}`;
    const isCurrent = after && targetStage.totalMilli === after.totalMilli && targetStage.unit === after.unit && targetStage.startDate === after.startDate && targetStage.count === after.count;
    const prefix = requiresOverwrite ? `覆盖 ${targetDate} 原记录后` : `补录 ${targetDate}`;
    const affected = `${prefix}：${targetStage.totalWeight} ${targetStage.unit} 阶段共 ${targetStage.count} 次，起始 ${targetStage.startDate}，跨度 ${targetStage.spanDays} 天${isCurrent ? '（当前阶段）' : ''}`;
    if (isCurrent || !after) return affected;
    return `${affected}；当前阶段仍为 ${after.totalWeight} ${after.unit} · ${after.count} 次`;
  }
  if (!after) return '保存后该动作将没有训练记录';
  if (outcome === 'overwritten' && before && after && before.totalMilli === after.totalMilli && before.unit === after.unit) {
    return `将覆盖 ${targetDate} 的原记录并更新当前阶段：${stageText(after)}`;
  }
  if (outcome === 'updated' && before && after && before.totalMilli === after.totalMilli && before.unit === after.unit) {
    if (before.count === after.count && before.startDate === after.startDate && before.spanDays === after.spanDays) {
      return `配重明细已更新，阶段不变：${stageText(after)}`;
    }
    return `保存后当前阶段：${stageText(after)}`;
  }
  if (beforeDerived?.currentStage && after && outcome === 'created') {
    const sameAsBefore = before && before.totalMilli === after.totalMilli && before.unit === after.unit;
    if (!sameAsBefore) {
      return `保存后将开启新阶段：${stageText(after)}（原阶段 ${stageText(before)} 保留）`;
    }
  }
  if (outcome === 'overwritten') {
    const stageCount = afterDerived.stages.length;
    return `将覆盖 ${targetDate} 的原记录；保存后共 ${stageCount} 个阶段，当前阶段：${stageText(after)}`;
  }
  if (outcome === 'updated') {
    const stageCount = afterDerived.stages.length;
    return `保存后共 ${stageCount} 个阶段，当前阶段：${stageText(after)}`;
  }
  return `保存后当前阶段：${stageText(after)}`;
}

// ---------------------------------------------------------------------------
// 统计与展示辅助
// ---------------------------------------------------------------------------

export function countLogs(data: Pick<AppData, 'exercises'>): number {
  return data.exercises.reduce((sum, ex) => sum + ex.logs.length, 0);
}

export function countExercisesByPart(exercises: readonly Exercise[], part: string): number {
  return exercises.filter((ex) => ex.bodyPart === part).length;
}

/** 将日期字符串解析为安全的 number 校验输入（仅供调试与测试） */
export function safeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export { addCalendarDays, numberToMilli, normalizeUnit };
