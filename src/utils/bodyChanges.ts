import type {
  BodyGoal,
  BodyRecord,
  CalcType,
  EffortLevel,
  Exercise,
  SetEntry,
  Settings,
  TrainingType,
} from '../types';
import { addCalendarDays, calendarDaysBetween } from './date';
import { BODY_METRIC_RULES } from './bodyRecords';
import { CALC_TYPE_LABELS, formatWeightMilli } from './weight';
import {
  TRAINING_TYPE_LABELS,
  getLogTrainingType,
  getTrainingType,
} from './trainingTypes';
import { findProgress } from './progress';
import { describeGoalRule, goalAchievementDates } from './goals';
import {
  EFFORT_LABELS,
  deriveRealDayPerformance,
  isUnsplitLegacyLog,
  realSetEntries,
} from './workout';

export type BodyPeriod = 28 | 90;
export type MetricKey = 'weight' | 'waist';
export type MetricSegmentKey = 'first' | 'middle' | 'last';
export type ActionStatus = 'up' | 'down' | 'same' | 'mixed' | 'skip';
export type MetricDirection = 'increase' | 'decrease' | 'small' | null;

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  up: '提升',
  down: '较低',
  same: '持平',
  mixed: '交错',
  skip: '未比较',
};

export const MEASUREMENT_RULES = {
  weight: { minCount: 3, minSpanDays: 7 },
  waist: { minCount: 2, minSpanDays: 5 },
} as const;

// ---------------------------------------------------------------------------
// 格式化辅助（纯函数；十分之一整数避免浮点误差）
// ---------------------------------------------------------------------------

export function formatTenths(tenths: number): string {
  const value = Math.abs(tenths) / 10;
  const fixed = value.toFixed(1);
  return tenths < 0 ? `−${fixed}` : fixed;
}

export function formatSignedTenths(tenths: number): string {
  if (tenths > 0) return `+${formatTenths(tenths)}`;
  if (tenths < 0) return formatTenths(tenths);
  return '0.0';
}

/** 与今天不同年的日期自动带年份（跨年展示规范）；同年显示 M/D */
export function formatShortDate(date: string, today: string): string {
  const [y, m, d] = date.split('-');
  const md = `${Number(m)}/${Number(d)}`;
  return y !== today.slice(0, 4) ? `${y}/${md}` : md;
}

export function formatFullDate(date: string): string {
  return date.replace(/-/g, '/');
}

export function formatDateRangeShort(start: string, end: string, today: string): string {
  return `${formatShortDate(start, today)} – ${formatShortDate(end, today)}`;
}

export function formatFeeling(feeling: EffortLevel | undefined): string {
  return feeling ? EFFORT_LABELS[feeling] : '未标体感';
}

export function formatCalcType(calcType: CalcType | null): string {
  if (!calcType) return '';
  const label = CALC_TYPE_LABELS[calcType];
  return calcType === 'dumbbell' ? `${label}双侧总重` : label;
}

// ---------------------------------------------------------------------------
// 观察窗口：以本地 today 为终点（含今天），首尾各 14 天均含起止日
// ---------------------------------------------------------------------------

export interface BodyTimeline {
  today: string;
  period: BodyPeriod;
  windowStart: string;
  windowEnd: string;
  firstStart: string;
  firstEnd: string;
  lastStart: string;
  lastEnd: string;
  middleStart: string;
  middleEnd: string;
}

export function deriveBodyTimeline(today: string, period: BodyPeriod = 28): BodyTimeline {
  const windowStart = addCalendarDays(today, 1 - period);
  const firstStart = windowStart;
  const firstEnd = addCalendarDays(firstStart, 13);
  const lastStart = addCalendarDays(today, -13);
  const lastEnd = today;
  return {
    today,
    period,
    windowStart,
    windowEnd: today,
    firstStart,
    firstEnd,
    lastStart,
    lastEnd,
    middleStart: addCalendarDays(firstEnd, 1),
    middleEnd: addCalendarDays(lastStart, -1),
  };
}

function segmentOfDate(date: string, timeline: BodyTimeline): MetricSegmentKey {
  if (date >= timeline.firstStart && date <= timeline.firstEnd) return 'first';
  if (date >= timeline.lastStart && date <= timeline.lastEnd) return 'last';
  return 'middle';
}

// ---------------------------------------------------------------------------
// 体重与腰围：段内中位数（十分之一整数）、门槛、差值与文案方向
// ---------------------------------------------------------------------------

export interface MetricReading {
  date: string;
  tenths: number;
  value: number;
  segment: MetricSegmentKey;
}

export interface SegmentMeasurementStats {
  key: 'first' | 'last';
  label: '首段' | '末段';
  startDate: string;
  endDate: string;
  readings: MetricReading[];
  count: number;
  spanDays: number | null;
  earliestDate: string | null;
  latestDate: string | null;
  medianTenths: number | null;
  median: number | null;
  ready: boolean;
  minCount: number;
  minSpanDays: number;
  missingReason: string;
}

export interface MetricPairSample {
  earlier: MetricReading;
  later: MetricReading;
  gapDays: number;
}

export interface BodyMetricResult {
  key: MetricKey;
  field: 'weightKg' | 'waistCm';
  label: '体重' | '腰围';
  unit: 'kg' | 'cm';
  minCount: number;
  minSpanDays: number;
  all: MetricReading[];
  /** 本期最近两次不同日期实测读数（轻量对照用，非阶段结论，不改动阶段门槛） */
  recentPair: MetricPairSample | null;
  first: SegmentMeasurementStats;
  last: SegmentMeasurementStats;
  medianFirstTenths: number | null;
  medianLastTenths: number | null;
  diffTenths: number | null;
  delta: number | null;
  direction: MetricDirection;
  isSmall: boolean | null;
  latest: MetricReading | null;
  qualified: boolean;
}

export function medianTenthsOf(values: readonly number[]): number {
  if (values.length === 0) throw new Error('中位数计算需要非空样本');
  const a = [...values].sort((x, y) => x - y);
  const n = a.length;
  return Math.round((a[(n - 1) >> 1] + a[n >> 1]) / 2);
}

function buildMissingReason(
  count: number,
  spanDays: number | null,
  minCount: number,
  minSpanDays: number,
): string {
  if (count === 0) return `本段暂无记录（需 ${minCount} 天、首末相隔 ≥${minSpanDays} 天）`;
  const span = spanDays ?? 0;
  if (count === 1) {
    return `本段仅 1 天读数（需 ${minCount} 天且首末相隔 ≥${minSpanDays} 天）`;
  }
  if (count < minCount && span < minSpanDays) {
    return `当前 ${count} 天、首末相隔 ${span} 天（需 ${minCount} 天且相隔 ≥${minSpanDays} 天）`;
  }
  if (count < minCount) {
    return `当前 ${count} 天记录，还需 ${minCount - count} 个不同日期`;
  }
  if (span < minSpanDays) {
    return `当前首末跨度 ${span} 天，还需延长 ${minSpanDays - span} 天至 ≥${minSpanDays} 天`;
  }
  return '';
}

function buildSegmentStats(
  key: 'first' | 'last',
  all: readonly MetricReading[],
  startDate: string,
  endDate: string,
  minCount: number,
  minSpanDays: number,
): SegmentMeasurementStats {
  const readings = all.filter((r) => r.date >= startDate && r.date <= endDate);
  const count = readings.length;
  const firstDate = count > 0 ? readings[0].date : null;
  const lastDate = count > 0 ? readings[count - 1].date : null;
  const spanDays = firstDate && lastDate ? calendarDaysBetween(firstDate, lastDate) : null;
  const ready =
    count >= minCount && spanDays !== null && spanDays >= minSpanDays;
  const medianT = ready
    ? medianTenthsOf(readings.map((r) => r.tenths))
    : null;
  return {
    key,
    label: key === 'first' ? '首段' : '末段',
    startDate,
    endDate,
    readings,
    count,
    spanDays,
    earliestDate: firstDate,
    latestDate: lastDate,
    medianTenths: medianT,
    median: medianT === null ? null : medianT / 10,
    ready,
    minCount,
    minSpanDays,
    missingReason: ready ? '' : buildMissingReason(count, spanDays, minCount, minSpanDays),
  };
}

function deriveMetricResult(
  key: MetricKey,
  records: readonly BodyRecord[],
  timeline: BodyTimeline,
): BodyMetricResult {
  const field = key === 'weight' ? 'weightKg' : 'waistCm';
  const meta = BODY_METRIC_RULES[field];
  const rules = MEASUREMENT_RULES[key];
  // 同一日期只取一条有效值（正常数据已由存储层保证唯一，这里防御性去重）
  const byDate = new Map<string, number>();
  for (const record of records) {
    if (record.date < timeline.windowStart || record.date > timeline.today) continue;
    const raw = record[field];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const tenths = Math.round(raw * 10);
    if (!byDate.has(record.date)) byDate.set(record.date, tenths);
  }
  const all: MetricReading[] = Array.from(byDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, tenths]) => ({
      date,
      tenths,
      value: tenths / 10,
      segment: segmentOfDate(date, timeline),
    }));

  const first = buildSegmentStats(
    'first',
    all,
    timeline.firstStart,
    timeline.firstEnd,
    rules.minCount,
    rules.minSpanDays,
  );
  const last = buildSegmentStats(
    'last',
    all,
    timeline.lastStart,
    timeline.lastEnd,
    rules.minCount,
    rules.minSpanDays,
  );

  const medianFirstTenths = first.medianTenths;
  const medianLastTenths = last.medianTenths;
  const diffTenths =
    medianFirstTenths !== null && medianLastTenths !== null
      ? medianLastTenths - medianFirstTenths
      : null;
  const isSmall =
    diffTenths === null
      ? null
      : key === 'weight'
        ? Math.abs(diffTenths) * 200 < (medianFirstTenths as number)
        : Math.abs(diffTenths) < 10;
  const direction: MetricDirection =
    diffTenths === null || isSmall === null
      ? null
      : isSmall
        ? 'small'
        : diffTenths > 0
          ? 'increase'
          : 'decrease';

  const recentPair: MetricPairSample | null =
    all.length >= 2
      ? (() => {
          const earlier = all[all.length - 2];
          const later = all[all.length - 1];
          return {
            earlier,
            later,
            gapDays: calendarDaysBetween(earlier.date, later.date),
          };
        })()
      : null;

  return {
    key,
    field,
    label: meta.label,
    unit: meta.unit,
    minCount: rules.minCount,
    minSpanDays: rules.minSpanDays,
    all,
    recentPair,
    first,
    last,
    medianFirstTenths,
    medianLastTenths,
    diffTenths,
    delta: diffTenths === null ? null : diffTenths / 10,
    direction,
    isSmall,
    latest: all.length > 0 ? all[all.length - 1] : null,
    qualified: diffTenths !== null,
  };
}

export function describeMetric(m: BodyMetricResult): string {
  if (m.diffTenths === null || m.direction === null) return '';
  if (m.direction === 'small') return `${m.label}变化较小`;
  if (m.direction === 'increase') {
    return `${m.label}增加了 ${formatTenths(m.diffTenths)} ${m.unit}`;
  }
  return `${m.label}减少了 ${formatTenths(-m.diffTenths)} ${m.unit}`;
}

function shortSegmentGap(seg: SegmentMeasurementStats): string {
  const span = seg.spanDays ?? 0;
  if (seg.count === 0) return `${seg.label}暂无记录`;
  if (seg.count === 1) return `${seg.label}仅 1 天读数`;
  if (seg.count < seg.minCount && span < seg.minSpanDays) {
    return `${seg.label} ${seg.count} 天、首末相隔 ${span} 天`;
  }
  if (seg.count < seg.minCount) return `${seg.label} ${seg.count} 天（需 ${seg.minCount} 天）`;
  return `${seg.label}跨度 ${span} 天（需 ≥${seg.minSpanDays} 天）`;
}

export function describeMetricGap(m: BodyMetricResult): string {
  if (m.qualified) return '';
  if (m.all.length === 0) return `${m.label}本期未记录，暂缺可比数据`;
  const parts: string[] = [];
  if (!m.first.ready) parts.push(shortSegmentGap(m.first));
  if (!m.last.ready) parts.push(shortSegmentGap(m.last));
  const detail = parts.length > 0 ? `（${parts.join('，')}）` : '';
  return `${m.label}暂缺可比数据${detail}`;
}

// ---------------------------------------------------------------------------
// 动作表现：首段与末段各最后 2 个不同训练日，四对二元组互斥规则
// ---------------------------------------------------------------------------

export interface ActionDaySample {
  segment: 'first' | 'last';
  segmentLabel: '首段' | '末段';
  date: string;
  logId: string;
  isLegacy: boolean;
  calcType: CalcType | null;
  unit: string | null;
  weightMilli: number | null;
  weight: number | null;
  bestReps: number | null;
  filledMainSets: number;
  totalMainSets: number;
  repsComplete: boolean;
  realEntries: SetEntry[];
  mainSetIds: string[];
}

export interface ActionComparison {
  exerciseId: string;
  name: string;
  orderIndex: number;
  status: ActionStatus;
  why: string;
  first: ActionDaySample[];
  last: ActionDaySample[];
  samples: ActionDaySample[];
  calcType: CalcType | null;
  unit: string | null;
  /** 整组或目标成绩等独立证据（列在动作证据下，不计入四日比较的票数/分母） */
  extraNotes: string[];
}

function toDaySample(
  log: Exercise['logs'][number],
  segment: 'first' | 'last',
): ActionDaySample {
  const segmentLabel = segment === 'first' ? '首段' : '末段';
  const legacy = isUnsplitLegacyLog(log);
  const perf = legacy ? null : deriveRealDayPerformance(log);
  if (!perf) {
    return {
      segment,
      segmentLabel,
      date: log.date,
      logId: log.id,
      isLegacy: true,
      calcType: null,
      unit: null,
      weightMilli: null,
      weight: null,
      bestReps: null,
      filledMainSets: 0,
      totalMainSets: 0,
      repsComplete: false,
      realEntries: realSetEntries(log),
      mainSetIds: [],
    };
  }
  const bestReps = perf.repsComplete ? perf.bestReps : null;
  return {
    segment,
    segmentLabel,
    date: log.date,
    logId: perf.logId,
    isLegacy: false,
    calcType: perf.representative.calcType,
    unit: perf.representative.unit,
    weightMilli: perf.representative.totalMilli,
    weight: perf.representative.totalWeight,
    bestReps,
    filledMainSets: perf.filledMainSets,
    totalMainSets: perf.mainEntries.length,
    repsComplete: perf.repsComplete,
    realEntries: perf.realEntries,
    mainSetIds: perf.mainEntries.map((entry) => entry.id),
  };
}

interface PairPoint {
  k: number;
  r: number;
}

/** x 相对 y 是否「至少一项提高，另一项不降低」 */
function pairAbove(x: PairPoint, y: PairPoint): boolean {
  return x.k >= y.k && x.r >= y.r && (x.k > y.k || x.r > y.r);
}

function allPairsAbove(a: readonly PairPoint[], b: readonly PairPoint[]): boolean {
  return a.every((pa) => b.every((pb) => pairAbove(pa, pb)));
}

function multisetKey(points: readonly PairPoint[]): string {
  return points
    .map((p) => `${p.k}x${p.r}`)
    .sort()
    .join('|');
}

function skipReason(first: readonly ActionDaySample[], last: readonly ActionDaySample[]): string | null {
  if (first.length < 2 || last.length < 2) {
    if (first.length === 0 && last.length >= 2) {
      return `只在末段练过（${last.length} 个训练日），首段未练；首尾各需 2 个不同训练日。`;
    }
    if (last.length === 0 && first.length >= 2) {
      return `首段练过 ${first.length} 天，末段未练；首尾各需 2 个不同训练日。`;
    }
    return `首尾各需 2 个不同训练日（首段 ${first.length}/2 天，末段 ${last.length}/2 天）。`;
  }
  const samples = [...first, ...last];
  const legacyDays = samples.filter((s) => s.isLegacy);
  if (legacyDays.length > 0) {
    const dates = legacyDays.slice(0, 2).map((d) => d.date).join('、');
    const suffix = legacyDays.length > 2 ? ` 等 ${legacyDays.length} 天` : '';
    return `${dates}${suffix} 为旧版未拆组记录（占位组不算真实组），只显示日期。`;
  }
  const incomplete = samples.filter((s) => !s.repsComplete);
  if (incomplete.length > 0) {
    const d = incomplete[0];
    const more = incomplete.length > 1 ? `（另有 ${incomplete.length - 1} 天也未填齐）` : '';
    return `${d.date} 主力重量下次数未填齐（已填 ${d.filledMainSets}/${d.totalMainSets} 组）${more}，避免按已填部分误判变弱。`;
  }
  const nonLoad = samples.find((s) => s.unit !== 'kg' && s.unit !== 'lb');
  if (nonLoad) {
    return `单位「${nonLoad.unit}」不参与比较，只比较 kg 或 lb。`;
  }
  const baseKey = `${samples[0].calcType}|${samples[0].unit}`;
  const mismatch = samples.find((s) => `${s.calcType}|${s.unit}` !== baseKey);
  if (mismatch) {
    const firstDesc = `${formatCalcType(samples[0].calcType)} ${samples[0].unit}`;
    const otherDesc = `${formatCalcType(mismatch.calcType)} ${mismatch.unit}`;
    return `四天计重方式或单位不一致（${firstDesc} 与 ${otherDesc}），不混算。`;
  }
  return null;
}

export function compareExerciseAction(
  exercise: Pick<Exercise, 'id' | 'name' | 'trainingType'>,
  logsInWindow: readonly Exercise['logs'][number][],
  timeline: BodyTimeline,
  orderIndex = 0,
): ActionComparison {
  // 新训练类型（自重 / 辅助 / 计时）或窗口内包含新类型记录：四日比较暂未就绪，明确列为「暂未比较」，不计入分母
  const currentType: TrainingType = getTrainingType(exercise);
  const nonWeightedTypes = new Set<TrainingType>();
  if (currentType !== 'weighted') nonWeightedTypes.add(currentType);
  for (const log of logsInWindow) {
    const logType = getLogTrainingType(log);
    if (logType !== 'weighted') nonWeightedTypes.add(logType);
  }
  if (nonWeightedTypes.size > 0) {
    const labels = Array.from(nonWeightedTypes).map((type) => TRAINING_TYPE_LABELS[type]).join(' / ');
    return {
      exerciseId: exercise.id,
      name: exercise.name,
      orderIndex,
      status: 'skip',
      why: `该动作使用${labels}训练类型，身体变化的四日主力单组表现比较暂未就绪；列为暂未比较，不挤入分母，原始记录照常保留。`,
      first: [],
      last: [],
      samples: [],
      calcType: null,
      unit: null,
      extraNotes: [],
    };
  }
  const sorted = [...logsInWindow]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // 每个本地日算一天（防御性去重，正常存储已保证同动作同日唯一）
  const uniqueByDate = new Map<string, Exercise['logs'][number]>();
  for (const log of sorted) {
    if (!uniqueByDate.has(log.date)) uniqueByDate.set(log.date, log);
  }
  const days = Array.from(uniqueByDate.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  // 各取首段、末段「最后」两个不同训练日
  const firstLogs = days
    .filter((l) => l.date >= timeline.firstStart && l.date <= timeline.firstEnd)
    .slice(-2);
  const lastLogs = days
    .filter((l) => l.date >= timeline.lastStart && l.date <= timeline.lastEnd)
    .slice(-2);

  const first = firstLogs.map((l) => toDaySample(l, 'first'));
  const last = lastLogs.map((l) => toDaySample(l, 'last'));
  const samples = [...first, ...last];

  const skipWhy = skipReason(first, last);
  let status: ActionStatus = 'skip';
  let why = skipWhy ?? '';
  if (!skipWhy) {
    const f = first.map((s) => ({ k: s.weightMilli as number, r: s.bestReps as number }));
    const l = last.map((s) => ({ k: s.weightMilli as number, r: s.bestReps as number }));
    if (allPairsAbove(l, f)) {
      status = 'up';
      why = '末段两天分别与首段两天相比，4 对成绩均至少一项提高、另一项未降低。';
    } else if (allPairsAbove(f, l)) {
      status = 'down';
      why = '末段两天分别与首段两天相比，4 对成绩均至少一项降低、另一项未提高。可结合主动减量、停练回归或动作幅度核对。';
    } else if (multisetKey(f) === multisetKey(l)) {
      status = 'same';
      why = '两段「重量 × 主力单组最佳次数」按无序多重集比较完全相同。';
    } else {
      status = 'mixed';
      why = '四对成绩存在交叉或个别组合相同，方向无法确认；交错不等于持平。';
    }
  }

  const uniformMeta =
    status !== 'skip' || samples.every(
      (s) => !s.isLegacy && s.calcType === samples[0]?.calcType && s.unit === samples[0]?.unit,
    )
      ? { calcType: samples[0]?.calcType ?? null, unit: samples[0]?.unit ?? null }
      : { calcType: null, unit: null };

  return {
    exerciseId: exercise.id,
    name: exercise.name,
    orderIndex,
    status,
    why,
    first,
    last,
    samples,
    calcType: uniformMeta.calcType,
    unit: uniformMeta.unit,
    extraNotes: [],
  };
}

function rangeText(values: readonly number[]): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? String(min) : `${min}–${max}`;
}

export function briefAction(item: ActionComparison): string {
  if (item.status === 'skip') return item.why.replace(/。$/, '');
  const weights = item.samples.map((s) => s.weightMilli as number);
  const reps = item.samples.map((s) => s.bestReps as number);
  const unit = item.unit ?? 'kg';
  const firstReps = item.first.map((s) => s.bestReps as number);
  const lastReps = item.last.map((s) => s.bestReps as number);
  if (weights.every((w) => w === weights[0])) {
    return `${formatWeightMilli(weights[0])} ${unit}　${rangeText(firstReps)} → ${rangeText(lastReps)} 次`;
  }
  if (reps.every((r) => r === reps[0])) {
    const firstW = item.first.map((s) => s.weight as number);
    const lastW = item.last.map((s) => s.weight as number);
    const wText = (nums: number[]) =>
      nums.every((n) => n === nums[0])
        ? formatWeightMilli(Math.round(nums[0] * 1000))
        : `${formatWeightMilli(Math.round(Math.min(...nums) * 1000))}–${formatWeightMilli(Math.round(Math.max(...nums) * 1000))}`;
    return `${reps[0]} 次　${wText(firstW)} → ${wText(lastW)} ${unit}`;
  }
  return '重量与次数均有变化';
}

/** 展示顺序：默认严格保持动作数组固定顺序；增肌/力量把「提升」稳定置顶，不改变任何标签与分母 */
export function orderActionItems(
  items: readonly ActionComparison[],
  goal: BodyGoal,
): ActionComparison[] {
  if (goal !== 'muscleGain' && goal !== 'strength') return [...items];
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ra = a.item.status === 'up' ? 0 : 1;
      const rb = b.item.status === 'up' ? 0 : 1;
      return ra !== rb ? ra - rb : a.index - b.index;
    })
    .map((entry) => entry.item);
}

export function metricDisplayOrder(goal: BodyGoal): [MetricKey, MetricKey] {
  if (goal === 'muscleGain' || goal === 'strength') return ['weight', 'waist'];
  return ['waist', 'weight'];
}

// ---------------------------------------------------------------------------
// 报告、摘要与可点依据
// ---------------------------------------------------------------------------

export type BodyEvidenceTarget =
  | { kind: 'metric'; metric: MetricKey; label: string }
  | { kind: 'exercise'; exerciseId: string; label: string }
  | { kind: 'history'; label: string };

export interface BodySummary {
  title: string;
  sub: string;
  evidence: BodyEvidenceTarget | null;
}

export interface BodyChangesReport {
  timeline: BodyTimeline;
  period: BodyPeriod;
  today: string;
  goal: BodyGoal;
  weight: BodyMetricResult;
  waist: BodyMetricResult;
  hasRecentBody: boolean;
  allBodyRecordCount: number;
  items: ActionComparison[];
  orderedItems: ActionComparison[];
  displayItems: ActionComparison[];
  comparableItems: ActionComparison[];
  skippedItems: ActionComparison[];
  up: number;
  down: number;
  same: number;
  mixed: number;
  skip: number;
  comparable: number;
  n: number;
  actionListFirst: boolean;
  metricOrder: [MetricKey, MetricKey];
  summary: BodySummary;
}

function actionFocusShort(counts: { up: number; down: number; same: number; mixed: number; n: number }): string {
  const { up, down, same, mixed, n } = counts;
  if (!n) return '动作暂无可比样本';
  if (down > 0) return `${down} 个动作主力单组表现较低`;
  if (up > 0) return `${up} 个动作主力单组表现提升`;
  if (same === n) return '可比动作主力单组表现持平';
  if (mixed > 0) return '主力单组表现交错';
  return '可比动作已列出';
}

function uniqueStrings(values: string[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

function buildSummary(args: {
  weight: BodyMetricResult;
  waist: BodyMetricResult;
  goal: BodyGoal;
  today: string;
  items: ActionComparison[]; // canonical fixed order
  counts: { up: number; down: number; same: number; mixed: number; skip: number; n: number };
  allBodyRecordCount: number;
}): BodySummary {
  const { weight: w, waist: c, goal, today, items, counts, allBodyRecordCount } = args;
  const { up, down, same, mixed, n } = counts;
  const comparableItems = items.filter((i) => i.status !== 'skip');
  const firstUp = items.find((i) => i.status === 'up');
  const firstDown = items.find((i) => i.status === 'down');

  const trainingText = n
    ? `${n} 个可比动作中，${[
        up ? `${up} 个提升` : '',
        down ? `${down} 个较低` : '',
        same ? `${same} 个持平` : '',
        mixed ? `${mixed} 个交错` : '',
      ]
        .filter(Boolean)
        .join('，')}`
    : '';

  const exerciseEvidence = (item: ActionComparison | undefined): BodyEvidenceTarget | null => {
    if (!item) return null;
    return {
      kind: 'exercise',
      exerciseId: item.exerciseId,
      label: `核对「${item.name}」四个训练日`,
    };
  };

  const defaultEvidence = (): BodyEvidenceTarget | null => {
    if (c.all.length > 0 && !c.qualified) {
      return {
        kind: 'metric',
        metric: 'waist',
        label: `腰围记了 ${c.all.length} 天，查看各段缺多少记录`,
      };
    }
    if (firstDown) {
      return {
        kind: 'exercise',
        exerciseId: firstDown.exerciseId,
        label:
          firstDown.last.length === 2 &&
          firstDown.last[0].bestReps !== null &&
          firstDown.last[0].bestReps === firstDown.last[1].bestReps &&
          firstDown.last[0].weightMilli === firstDown.last[1].weightMilli
            ? `${firstDown.name} 末段两次 ${formatWeightMilli(firstDown.last[0].weightMilli as number)} ${firstDown.unit} × ${firstDown.last[0].bestReps} 次均较低，查看记录`
            : `${firstDown.name} 末段两次表现都较低${down > 1 ? `（共 ${down} 个）` : ''}，查看训练记录`,
      };
    }
    if (firstUp) {
      const l0 = firstUp.last[0];
      const l1 = firstUp.last[1];
      const sameLast =
        l0 && l1 && l0.weightMilli !== null && l0.weightMilli === l1.weightMilli && l0.bestReps === l1.bestReps;
      return {
        kind: 'exercise',
        exerciseId: firstUp.exerciseId,
        label: sameLast
          ? `${firstUp.name} ${formatWeightMilli(l0.weightMilli as number)} ${firstUp.unit} × ${l0.bestReps} 次，末段已做到两次`
          : `查看${firstUp.name}前后四次的表现`,
      };
    }
    if (comparableItems[0]) {
      return {
        kind: 'exercise',
        exerciseId: comparableItems[0].exerciseId,
        label: `查看${comparableItems[0].name}前后四次表现（${ACTION_STATUS_LABELS[comparableItems[0].status]}）`,
      };
    }
    if (w.all.length > 0 && !w.qualified) {
      return {
        kind: 'metric',
        metric: 'weight',
        label: `体重记了 ${w.all.length} 天，查看各段读数与跨度`,
      };
    }
    if (w.qualified && c.all.length === 0) {
      return {
        kind: 'metric',
        metric: 'weight',
        label: `查看体重两段中位数依据（${w.all.length} 天原始读数）`,
      };
    }
    if (c.qualified) {
      return {
        kind: 'metric',
        metric: 'waist',
        label: `查看腰围两段中位数依据（${c.all.length} 天原始读数）`,
      };
    }
    if (allBodyRecordCount > 0) {
      return {
        kind: 'history',
        label: `查看历史身体记录（共 ${allBodyRecordCount} 天）`,
      };
    }
    return null;
  };

  // A. 两项测量均未达标
  if (!w.qualified && !c.qualified) {
    // A1. 本期没有任何身体测量
    if (w.all.length === 0 && c.all.length === 0) {
      if (items.length === 0) {
        const sub = allBodyRecordCount > 0
          ? `所选期间没有身体测量；历史中有 ${allBodyRecordCount} 天记录可在「历史」查看，旧资料不当作本期测量。体重或腰围任选一项即可补记。`
          : '体重、腰围任选一项即可保存。主力单组表现会从训练记录中自动整理，不需要先填性别、年龄等资料。';
        return { title: '从一笔体重或腰围开始', sub, evidence: defaultEvidence() };
      }
      if (n > 0) {
        const title = up > 0 ? `${up} 个动作主力单组表现提升` : trainingText;
        const subParts = uniqueStrings([
          up > 0 ? trainingText : '',
          '本期没有身体测量，身体记录可以一直留空；只记体重或腰围也能逐步看到身体变化。',
        ]);
        return { title, sub: subParts.join('。'), evidence: defaultEvidence() };
      }
      return {
        title: '本期动作还不足以首尾比较',
        sub: `${items[0].name}：${items[0].why}身体记录可以留空，也可任选一项测量开始记录。`,
        evidence: exerciseEvidence(items[0]),
      };
    }

    // A2. 有近期读数，但首尾都不足（初次记录 / 偶尔测量尚未成段）
    const points: Array<{ date: string; tenths: number; unit: string }> = [
      ...w.all.map((r) => ({ date: r.date, tenths: r.tenths, unit: w.unit })),
      ...c.all.map((r) => ({ date: r.date, tenths: r.tenths, unit: c.unit })),
    ];
    if (points.length === 1) {
      const p = points[0];
      const onlyMetric: MetricKey = w.all.length === 1 ? 'weight' : 'waist';
      const onlyLabel = onlyMetric === 'weight' ? '体重' : '腰围';
      const subParts = uniqueStrings([
        `已记下读数与日期，下次在相近时间再记一笔${onlyLabel}即可；分段与中位数规则见「比较依据」`,
        trainingText ? `训练：${trainingText}` : '',
      ]);
      return {
        title: `${formatShortDate(p.date, today)} · ${formatTenths(p.tenths)} ${p.unit}`,
        sub: subParts.join('。'),
        evidence: {
          kind: 'metric',
          metric: onlyMetric,
          label: `查看这条${onlyLabel}原始读数`,
        },
      };
    }
    const title = [
      c.all.length > 0 ? `已记 ${c.all.length} 天腰围` : '',
      w.all.length > 0 ? `已记 ${w.all.length} 天体重` : '',
    ]
      .filter(Boolean)
      .join('，');
    const subParts = uniqueStrings([
      c.all.length > 0 ? describeMetricGap(c) : '',
      w.all.length > 0 ? describeMetricGap(w) : '',
      '下次在相近时间再记即可，分段规则见「比较依据」',
      trainingText ? `训练：${trainingText}` : '',
    ]);
    const initialEvidence: BodyEvidenceTarget =
      c.all.length > 0 && w.all.length === 0
        ? { kind: 'metric', metric: 'waist', label: `腰围记了 ${c.all.length} 天，点此核对原始读数` }
        : w.all.length > 0 && c.all.length === 0
          ? { kind: 'metric', metric: 'weight', label: `体重记了 ${w.all.length} 天，点此核对原始读数` }
          : defaultEvidence() ?? { kind: 'metric', metric: 'weight', label: '核对本期原始读数' };
    return { title, sub: subParts.join('。'), evidence: initialEvidence };
  }

  // B. 至少一项测量达标
  const mLine = (m: BodyMetricResult) => (m.qualified ? describeMetric(m) : describeMetricGap(m));
  const wLine = mLine(w);
  const cLine = mLine(c);
  const bodyBoth = [c.qualified ? describeMetric(c) : '', w.qualified ? describeMetric(w) : '']
    .filter(Boolean)
    .join('，');
  const focusCounts = { up, down, same, mixed, n };

  switch (goal) {
    case 'fatLoss': {
      const title = c.qualified ? describeMetric(c) : '腰围暂缺可比数据';
      const subParts = uniqueStrings([
        c.qualified ? '' : cLine,
        wLine,
        trainingText || (items.length > 0 ? '动作首尾样本不足，暂无可比动作' : '本期暂无动作训练记录'),
      ]);
      return { title, sub: subParts.join('。'), evidence: defaultEvidence() };
    }
    case 'muscleGain':
    case 'strength': {
      const title = actionFocusShort(focusCounts);
      const metricLines = goal === 'muscleGain' ? [cLine, wLine] : [wLine, cLine];
      const subParts = uniqueStrings([
        ...metricLines,
        down > 0 && title !== `${down} 个动作主力单组表现较低` ? `${down} 个动作同时表现较低` : '',
        up === 0 && down === 0 && n > 0 ? trainingText : '',
      ]);
      return { title, sub: subParts.join('。'), evidence: defaultEvidence() };
    }
    case 'recomp': {
      const title = c.qualified
        ? `${describeMetric(c)}${n > 0 ? `，${actionFocusShort(focusCounts)}` : ''}`
        : `腰围暂缺可比数据${n > 0 ? `，${actionFocusShort(focusCounts)}` : ''}`;
      const wForRecomp = w.qualified
        ? w.isSmall
          ? `体重变化较小（差值 ${formatSignedTenths(w.diffTenths as number)} kg）`
          : describeMetric(w)
        : describeMetricGap(w);
      const subParts = uniqueStrings([
        c.qualified ? '' : cLine,
        wForRecomp,
        up > 0 && down > 0 ? `同时有 ${up} 个动作提升、${down} 个较低` : '',
      ]);
      return { title, sub: subParts.join('。'), evidence: defaultEvidence() };
    }
    case 'maintain': {
      if (down > 0 && n > 0) {
        return {
          title: `${down} 个动作末段两次表现较低`,
          sub: uniqueStrings([cLine, wLine, trainingText]).join('。'),
          evidence: defaultEvidence(),
        };
      }
      const changed = [c, w].filter((m) => m.qualified && m.diffTenths !== 0);
      const smallOnly = [c, w].filter((m) => m.qualified && m.isSmall);
      let title: string;
      if (changed.length > 0) {
        title = changed.map(describeMetric).join('，');
      } else if (smallOnly.length > 0) {
        title = smallOnly.map(describeMetric).join('，');
      } else {
        title = '数据不足，暂不判断变化';
      }
      const subParts: string[] = [];
      for (const m of [c, w]) {
        const line = mLine(m);
        if (line && !title.includes(line) && (m.qualified || m.all.length > 0)) {
          subParts.push(line);
        }
      }
      if (n > 0) subParts.push(trainingText);
      else if (items.length > 0) subParts.push('动作首尾样本不足，不据此报持平');
      return { title, sub: uniqueStrings(subParts).join('。'), evidence: defaultEvidence() };
    }
    case 'balanced':
    default: {
      if (w.qualified && c.qualified) {
        const title = bodyBoth;
        const subParts = uniqueStrings([
          trainingText || (items.length > 0 ? '动作首尾样本不足，暂未比较' : '本期暂无动作训练记录'),
        ]);
        return { title, sub: subParts.join('。'), evidence: defaultEvidence() };
      }
      const qualifiedOnly = c.qualified ? describeMetric(c) : describeMetric(w);
      const missingLine = c.qualified ? wLine : cLine;
      const subParts = uniqueStrings([
        missingLine,
        trainingText || (items.length > 0 ? '动作首尾样本不足，暂未比较' : ''),
      ]);
      return { title: qualifiedOnly, sub: subParts.join('。'), evidence: defaultEvidence() };
    }
  }
}

export function deriveBodyChanges(input: {
  exercises: readonly Exercise[];
  bodyRecords?: readonly BodyRecord[];
  today: string;
  period?: BodyPeriod;
  goal?: BodyGoal;
  settings?: Pick<Settings, 'inactivityThresholdDays'>;
}): BodyChangesReport {
  const period: BodyPeriod = input.period === 90 ? 90 : 28;
  const goal: BodyGoal = input.goal && input.goal !== undefined ? input.goal : 'balanced';
  const timeline = deriveBodyTimeline(input.today, period);
  const allBodyRecords: readonly BodyRecord[] = input.bodyRecords ?? [];
  const threshold = input.settings ?? { inactivityThresholdDays: 30 };

  const weight = deriveMetricResult('weight', allBodyRecords, timeline);
  const waist = deriveMetricResult('waist', allBodyRecords, timeline);

  const items: ActionComparison[] = [];
  const seenIds = new Set<string>();
  input.exercises.forEach((exercise, index) => {
    if (seenIds.has(exercise.id)) return;
    seenIds.add(exercise.id);
    const logsInWindow = exercise.logs.filter(
      (log) => log.date >= timeline.windowStart && log.date <= timeline.windowEnd,
    );
    if (logsInWindow.length === 0) return;
    const item = compareExerciseAction(exercise, logsInWindow, timeline, index);
    // 整组或目标成绩独立列在动作证据下，同一动作不多投一票（不改变 status / 分母）
    if (item.status !== 'skip') {
      const notes: string[] = [];
      for (const ach of findProgress(exercise, threshold)) {
        if (ach.isRecord && ach.date >= timeline.windowStart && ach.date <= timeline.windowEnd) {
          notes.push(`${ach.date} · ${ach.headline}`);
        }
      }
      for (const g of exercise.goals ?? []) {
        for (const date of goalAchievementDates(exercise, g)) {
          if (date >= timeline.windowStart && date <= timeline.windowEnd) {
            notes.push(`${date} · 目标达成：${describeGoalRule(g)}`);
          }
        }
      }
      item.extraNotes = Array.from(new Set(notes));
    }
    items.push(item);
  });

  const countStatus = (status: ActionStatus) =>
    items.filter((item) => item.status === status).length;
  const up = countStatus('up');
  const down = countStatus('down');
  const same = countStatus('same');
  const mixed = countStatus('mixed');
  const skip = countStatus('skip');
  const n = up + down + same + mixed;

  const counts = { up, down, same, mixed, skip, n };
  const summary = buildSummary({
    weight,
    waist,
    goal,
    today: input.today,
    items,
    counts,
    allBodyRecordCount: allBodyRecords.length,
  });

  return {
    timeline,
    period,
    today: input.today,
    goal,
    weight,
    waist,
    hasRecentBody: weight.all.length > 0 || waist.all.length > 0,
    allBodyRecordCount: allBodyRecords.length,
    items,
    orderedItems: orderActionItems(items, goal),
    displayItems: orderActionItems(items, goal).filter((item) => item.status !== 'skip'),
    comparableItems: items.filter((item) => item.status !== 'skip'),
    skippedItems: items.filter((item) => item.status === 'skip'),
    up,
    down,
    same,
    mixed,
    skip,
    comparable: n,
    n,
    actionListFirst: goal === 'strength' && n > 0,
    metricOrder: metricDisplayOrder(goal),
    summary,
  };
}

export { realSetEntries };
