import type { CalcType, EffortLevel, Exercise, SetEntry, TrainingType, WorkoutLog } from '../types';
import { deriveDayRepresentative } from './workout';
import { formatWeightMilli, weightToMilli, type BuiltLogFields } from './weight';
import {
  formatAchievement,
  formatDuration,
  formatDurationClock,
  getEntryTrainingType,
  getLogTrainingType,
  getTrainingType,
  usesWeight,
} from './trainingTypes';
import { entryConditionKey, realEntries } from './goals';

export interface ComparisonSet {
  /** 该条件下的第几组（出现顺序，不因缺次数前移） */
  setNumber: number;
  /** 当日原始组号 */
  originalSetNumber: number | null;
  /** 次数（负重/自重/辅助）或秒数（计时） */
  value: number | null;
  feeling: EffortLevel | null;
  /** 配重/辅助档位的展示文案；自重为「自重」，计时为时长 */
  weightText: string;
  entry: SetEntry | null;
}

export interface ComparisonRow {
  setNumber: number;
  prev: ComparisonSet | null;
  today: ComparisonSet | null;
  /** 组间突出「下一行」：今天尚未记录的第一行 */
  isNext: boolean;
  deltaText: string;
  deltaTone: 'up' | 'down' | 'same' | 'none' | 'good';
}

export interface SetComparison {
  today: string;
  trainingType: TrainingType;
  hasPrevious: boolean;
  /** 上次训练日（同一动作、同一训练类型、目标日期之前最近的训练日） */
  lastDate: string | null;
  lastLogId: string | null;
  /** 上次是否练了今天相同的重量/辅助档位 */
  sameCondition: boolean;
  /** 最近同条件（同重量/同辅助档位）训练日；上次不是同重时单独展示 */
  lastSameConditionDate: string | null;
  /** 上次实际对齐的组所对应的条件文案（与今天不同时仍显示上次真实条件） */
  conditionLabel: string;
  prevConditionLabel: string;
  deltaDimension: string;
  prevSets: ComparisonSet[];
  todaySets: ComparisonSet[];
  rows: ComparisonRow[];
  /** 今天其他条件的组数（如热身组） */
  todayOtherSets: number;
  prevOtherSets: number;
  prevLegacy: boolean;
  /** 总次数比较：组数相同且逐组填齐才比较 */
  totalPrev: number | null;
  totalToday: number | null;
  totalDelta: number | null;
  /** 单组最佳 */
  bestPrev: number | null;
  bestToday: number | null;
  /** 前三组最少/最短（三组填齐才有） */
  first3Prev: number | null;
  first3Today: number | null;
  /** 下一个待记录组对应的上次参考（用于「用上次」） */
  nextReference: ComparisonSet | null;
  note: string;
}

function valueOf(entry: SetEntry, type: TrainingType): number | undefined {
  return type === 'timed' ? entry.durationSec : entry.reps;
}

function weightTextOf(entry: SetEntry, type: TrainingType): string {
  if (type === 'bodyweight') return '自重';
  if (type === 'timed') return '计时';
  const weight = formatWeightMilli(weightToMilli(entry.totalWeight ?? 0));
  return `${type === 'assisted' ? '辅助 ' : ''}${weight} ${entry.unit ?? ''}`.trim();
}

function toComparisonSet(entry: SetEntry, index: number, originalSetNumber: number, type: TrainingType): ComparisonSet {
  const v = valueOf(entry, type);
  return {
    setNumber: index + 1,
    originalSetNumber,
    value: v ?? null,
    feeling: entry.feeling ?? null,
    weightText: weightTextOf(entry, type),
    entry,
  };
}

function signedDeltaText(diff: number, type: TrainingType): string {
  if (diff === 0) return '持平';
  const abs = Math.abs(diff);
  const sign = diff > 0 ? '+' : '−';
  return type === 'timed' ? `${sign}${formatDuration(abs)}` : `${sign}${abs} 次`;
}

function sumFilled(sets: ComparisonSet[]): number | null {
  if (sets.length === 0) return null;
  let total = 0;
  for (const set of sets) {
    if (set.value === null) return null;
    total += set.value;
  }
  return total;
}

function minFirst3(sets: ComparisonSet[]): number | null {
  if (sets.length < 3) return null;
  const first3 = sets.slice(0, 3);
  if (first3.some((s) => s.value === null)) return null;
  return Math.min(...first3.map((s) => s.value as number));
}

export interface ComparisonCondition {
  calcType: CalcType;
  unit: string;
  totalWeight: number;
}

function conditionLabelFromKey(type: TrainingType, key: string | null): string {
  if (type === 'bodyweight') return '自重';
  if (type === 'timed') return '计时';
  if (key) {
    const [, , unit, milli] = key.split('|');
    return `${type === 'assisted' ? '辅助 ' : ''}${formatWeightMilli(Number(milli))} ${unit}`;
  }
  return '';
}

function prevConditionLabelOf(lastLog: WorkoutLog | null, type: TrainingType): string {
  if (!lastLog) return '';
  if (type === 'bodyweight') return '自重';
  if (type === 'timed') return '计时';
  const entries = realEntries(lastLog).filter((e) => getEntryTrainingType(e) === type);
  if (entries.length > 0) {
    const labels: string[] = [];
    for (const entry of entries) {
      const label = weightTextOf(entry, type);
      if (!labels.includes(label)) labels.push(label);
    }
    return labels.join(' / ');
  }
  if (lastLog.totalWeight !== undefined) {
    const weight = formatWeightMilli(weightToMilli(lastLog.totalWeight));
    return `${type === 'assisted' ? '辅助 ' : ''}${weight} ${lastLog.unit ?? ''}`.trim();
  }
  return `${type === 'assisted' ? '辅助 ' : ''}${lastLog.unit ?? ''}`.trim();
}

/**
 * 逐组对照：以上次同条件（同重量/辅助档位）的组序对齐今天的组。
 * - 上次指目标日期之前最近一个同训练类型的训练日；上次先做 40 kg 再做 60 kg，今天直接做 60 kg 时
 *   从上次第一个 60 kg 对齐，展开可看原始顺序；
 * - 上次没练相同重量时保留上次真实数值与条件（sameCondition=false），不悄悄换成更早的成绩；
 *   另给出 lastSameConditionDate 供「最近同重 · 日期」查看；
 * - 缺次数保留原位，后续组不前移；旧版无逐组明细只展示日期和配重；
 * - draftCondition 为当前待记录草稿的配重（或补记目标日），对照随草稿实时更新。
 */
export function buildSetComparison(
  exercise: Exercise,
  today: string,
  draftCondition?: ComparisonCondition | null,
): SetComparison {
  const trainingType = getTrainingType(exercise);
  const sortedLogs = [...exercise.logs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const typeLogs = sortedLogs.filter((log) => getLogTrainingType(log) === trainingType);
  const todayLog = typeLogs.find((log) => log.date === today) ?? null;
  const earlierLogs = typeLogs.filter((log) => log.date < today);
  const lastLog: WorkoutLog | null = earlierLogs.length > 0 ? earlierLogs[earlierLogs.length - 1] : null;

  const todayReal = realEntries(todayLog).filter((e) => getEntryTrainingType(e) === trainingType);
  const lastReal = realEntries(lastLog).filter((e) => getEntryTrainingType(e) === trainingType);

  // 当前对照条件：优先取待记录草稿的配重；否则有当天记录用当天主力，否则用最近一条（含当天）的主力
  let currentKey: string | null = null;
  if (usesWeight(trainingType)) {
    if (draftCondition) {
      currentKey = `${trainingType}|${draftCondition.calcType}|${draftCondition.unit}|${weightToMilli(draftCondition.totalWeight)}`;
    } else {
      const anchorEntries = todayReal.length > 0 ? todayReal : realEntries(typeLogs.length > 0 ? typeLogs[typeLogs.length - 1] : null);
      const weighted = anchorEntries.filter((e) => getEntryTrainingType(e) === trainingType);
      if (weighted.length > 0) {
        const rep = deriveDayRepresentative(weighted);
        currentKey = `${trainingType}|${rep.calcType}|${rep.unit}|${rep.totalMilli}`;
      }
    }
  } else {
    currentKey = trainingType;
  }

  const conditionLabel =
    conditionLabelFromKey(trainingType, currentKey) ||
    `${trainingType === 'assisted' ? '辅助 ' : ''}${exercise.defaultUnit}`;

  const prevConditionLabel = prevConditionLabelOf(lastLog, trainingType);
  const prevLegacy = Boolean(lastLog && lastReal.length === 0);
  let prevMatching: SetEntry[] = [];
  if (currentKey && lastLog && lastReal.length > 0) {
    prevMatching = lastReal
      .map((entry, idx) => ({ entry, original: originalSetNumber(lastLog, entry, idx) }))
      .filter(({ entry }) => entryConditionKey(entry) === currentKey)
      .map(({ entry }) => entry);
  }
  const sameCondition = prevLegacy || trainingType === 'bodyweight' || trainingType === 'timed'
    ? !prevLegacy
    : prevMatching.length > 0;

  // 上次实际对齐的组：同条件优先；没有同条件时保留上次真实数值（不换更早成绩）
  const prevSourceRaw = sameCondition ? prevMatching : lastReal;
  const prevSets: ComparisonSet[] = prevSourceRaw.map((entry, idx) => {
    const original = lastLog ? originalSetNumber(lastLog, entry, idx) : idx + 1;
    return toComparisonSet(entry, idx, original, trainingType);
  });

  const todayMatching = currentKey
    ? todayReal.filter((entry) => entryConditionKey(entry) === currentKey)
    : [];
  const todaySource = trainingType === 'bodyweight' || trainingType === 'timed' ? todayReal : todayMatching;
  const todaySets: ComparisonSet[] = todaySource.map((entry, idx) => {
    const original = todayLog ? originalSetNumber(todayLog, entry, idx) : idx + 1;
    return toComparisonSet(entry, idx, original, trainingType);
  });
  const todayOtherSets = Math.max(0, todayReal.length - todaySets.length);
  const prevOtherSets = Math.max(0, lastReal.length - prevSets.length);

  // 最近同条件训练日（上次不是同重时另给参考，不替换主对照）
  let lastSameConditionDate: string | null = null;
  if (currentKey) {
    for (let i = earlierLogs.length - 1; i >= 0; i -= 1) {
      const log = earlierLogs[i];
      const entries = realEntries(log);
      if (entries.some((entry) => getEntryTrainingType(entry) === trainingType && entryConditionKey(entry) === currentKey)) {
        lastSameConditionDate = log.date;
        break;
      }
    }
  }

  const rowCount = Math.max(prevSets.length, todaySets.length, todaySets.length === 0 && prevSets.length > 0 ? 1 : 0);
  const rows: ComparisonRow[] = [];
  for (let i = 0; i < rowCount; i += 1) {
    const prev = prevSets[i] ?? null;
    const cur = todaySets[i] ?? null;
    const isNext = cur === null && i === todaySets.length && (hasAnyPrev(lastLog, prevSets, prevLegacy));
    let deltaText = '—';
    let deltaTone: ComparisonRow['deltaTone'] = 'none';

    if (prev && cur) {
      if (typeDeltaComparable(trainingType, sameCondition)) {
        if (prev.value !== null && cur.value !== null) {
          const diff = cur.value - prev.value;
          deltaText = signedDeltaText(diff, trainingType);
          deltaTone = diff > 0 ? 'up' : diff < 0 ? 'down' : 'same';
        } else {
          deltaText = '未填';
          deltaTone = 'none';
        }
      } else if (trainingType === 'assisted') {
        // 辅助档位不同：只在次数相同且同一器械时说明辅助量变化
        if (
          prev.entry &&
          cur.entry &&
          prev.entry.calcType === cur.entry.calcType &&
          prev.entry.unit === cur.entry.unit &&
          prev.value !== null &&
          cur.value !== null &&
          prev.value === cur.value
        ) {
          const diffMilli = weightToMilli(prev.entry.totalWeight ?? 0) - weightToMilli(cur.entry.totalWeight ?? 0);
          if (diffMilli > 0) {
            deltaText = `相同次数，辅助少 ${formatWeightMilli(diffMilli)} ${cur.entry.unit ?? ''}`.trim();
            deltaTone = 'good';
          } else if (diffMilli < 0) {
            deltaText = `相同次数，辅助多 ${formatWeightMilli(-diffMilli)} ${cur.entry.unit ?? ''}`.trim();
            deltaTone = 'none';
          } else {
            deltaText = '持平';
            deltaTone = 'same';
          }
        } else {
          // 次数不同 / 器械或单位不同：只列原值，不推断轻松程度
          deltaText = '—';
          deltaTone = 'none';
        }
      } else {
        deltaText = '条件不同';
        deltaTone = 'none';
      }
    } else if (cur && !prev && i >= prevSets.length) {
      deltaText = '—';
    }

    rows.push({ setNumber: i + 1, prev, today: cur, isNext, deltaText, deltaTone });
  }

  const totalComparable =
    sameCondition &&
    prevSets.length > 0 &&
    prevSets.length === todaySets.length &&
    sumFilled(prevSets) !== null &&
    sumFilled(todaySets) !== null;
  const totalPrev = totalComparable ? sumFilled(prevSets) : null;
  const totalToday = totalComparable ? sumFilled(todaySets) : null;

  const filledValues = (sets: ComparisonSet[]) => sets.map((s) => s.value).filter((v): v is number => v !== null);
  const bestPrevRaw = filledValues(prevSets);
  const bestTodayRaw = filledValues(todaySets);

  const noteParts: string[] = [];
  if (prevLegacy) {
    noteParts.push('上次只有旧版重量记录，仅展示日期与配重，不比较组次。');
  } else if (lastLog && usesWeight(trainingType) && !sameCondition) {
    noteParts.push(
      `上次 ${lastLog.date} 没有练 ${conditionLabel}，下表保留上次的真实数值与条件，不换成更早的成绩。` +
        (lastSameConditionDate ? `最近同重 · ${lastSameConditionDate}，可另行查看。` : '此前没有相同条件的记录。'),
    );
  } else if (trainingType === 'assisted' && !sameCondition && usesWeight(trainingType)) {
    noteParts.push('上次辅助档位不同，只在次数相同时比较辅助量。');
  } else if (lastLog) {
    noteParts.push('当天截至目前 · 点当天的组次可修改，空白不按 0 计算。');
  } else {
    noteParts.push('目标日期之前没有更早记录，暂无可复用的上次参考。');
  }
  if (todayOtherSets > 0 && sameCondition) {
    noteParts.push(`今天另有 ${todayOtherSets} 组其他重量单列，不参与本次对齐。`);
  }

  return {
    today,
    trainingType,
    hasPrevious: lastLog !== null,
    lastDate: lastLog?.date ?? null,
    lastLogId: lastLog?.id ?? null,
    sameCondition,
    lastSameConditionDate,
    conditionLabel,
    prevConditionLabel,
    deltaDimension: trainingType === 'assisted' ? '辅助量' : '变化',
    prevSets,
    todaySets,
    rows,
    todayOtherSets,
    prevOtherSets,
    prevLegacy,
    totalPrev,
    totalToday,
    totalDelta: totalPrev !== null && totalToday !== null ? totalToday - totalPrev : null,
    bestPrev: bestPrevRaw.length > 0 ? Math.max(...bestPrevRaw) : null,
    bestToday: bestTodayRaw.length > 0 ? Math.max(...bestTodayRaw) : null,
    first3Prev: minFirst3(prevSets),
    first3Today: minFirst3(todaySets),
    nextReference: prevSets[todaySets.length] ?? null,
    note: noteParts.join(' '),
  };
}

function hasAnyPrev(lastLog: WorkoutLog | null, prevSets: ComparisonSet[], prevLegacy: boolean): boolean {
  return lastLog !== null && (prevLegacy || prevSets.length > 0 || lastLog !== null);
}

function typeDeltaComparable(type: TrainingType, sameCondition: boolean): boolean {
  if (type === 'bodyweight' || type === 'timed') return true;
  return sameCondition;
}

function originalSetNumber(log: WorkoutLog, target: SetEntry, fallbackIndex: number): number {
  const entries = log.entries ?? [];
  const pos = entries.findIndex((e) => e.id === target.id);
  return pos >= 0 ? pos + 1 : fallbackIndex + 1;
}

export interface ReuseDraft {
  count: 1;
  reps?: number;
  durationSec?: number;
  weight?: BuiltLogFields;
}

/**
 * 「用上次」：只把对应组的配重和已填次数/时长带入一组草稿，缺次数则留空，体感永不复制。
 * 不是记录，用户仍需选择体感并保存成功才记组。
 */
export function draftFromComparisonSet(set: ComparisonSet | null, type: TrainingType): ReuseDraft | null {
  if (!set || !set.entry) return null;
  if (type === 'bodyweight') {
    return { count: 1, ...(set.value !== null ? { reps: set.value } : {}) };
  }
  if (type === 'timed') {
    return { count: 1, ...(set.value !== null ? { durationSec: set.value } : {}) };
  }
  const entry = set.entry;
  const weight: BuiltLogFields = {
    calcType: entry.calcType as CalcType,
    unit: entry.unit as string,
    totalWeight: entry.totalWeight as number,
  };
  if (entry.calcType === 'barbell') {
    weight.baseWeight = entry.baseWeight ?? 0;
    weight.sideWeight = entry.sideWeight ?? 0;
  } else if (entry.calcType === 'dumbbell') {
    weight.sideWeight = entry.sideWeight ?? 0;
  }
  return {
    count: 1,
    weight,
    ...(set.value !== null ? { reps: set.value } : {}),
  };
}

/** 展开某天原始组序（含其他重量/热身），用于逐组对照的「查看原始顺序」 */
export function originalOrder(exercise: Exercise, date: string): { setNumber: number; entry: SetEntry; type: TrainingType; text: string }[] {
  const log = exercise.logs.find((item) => item.date === date);
  if (!log) return [];
  return realEntries(log).map((entry, idx) => {
    const entryType = getEntryTrainingType(entry);
    const value = valueOf(entry, entryType);
    const amount =
      entryType === 'timed'
        ? value !== undefined ? formatDuration(value) : '未填时长'
        : value !== undefined ? `${value} 次` : '未填次数';
    const weightPart =
      entryType === 'weighted' || entryType === 'assisted'
        ? weightTextOf(entry, entryType)
        : entryType === 'bodyweight'
          ? '自重'
          : '';
    return {
      setNumber: idx + 1,
      entry,
      type: entryType,
      text: `${weightPart ? `${weightPart} · ` : ''}${amount}`.trim(),
    };
  });
}

/** 计时表格用的紧凑秒数格式 */
export function compactValue(value: number | null, type: TrainingType): string {
  if (value === null) return '未填';
  if (type === 'timed') return formatDurationClock(value);
  return `${value} 次`;
}

/** 辅助展示：计时为 mm:ss，次数为 N 次 */
export function displayValue(value: number | null, type: TrainingType): string {
  if (value === null) return '未填';
  if (type === 'timed') return formatDuration(value);
  return formatAchievement(value, type);
}