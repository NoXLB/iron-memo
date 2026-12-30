import type { EffortLevel, Exercise, SetEntry, Settings, TrainingType } from '../types';
import { calendarDaysBetween } from './date';
import { formatWeightMilli, weightToMilli } from './weight';
import {
  formatAchievement,
  formatDuration,
  getEntryTrainingType,
  getLogTrainingType,
  usesWeight,
} from './trainingTypes';
import { entryConditionKey, logConditionKey, realEntries } from './goals';
import { deriveDayRepresentative } from './workout';

export type ProgressKind =
  | 'attempt-main'
  | 'first3-high'
  | 'first3-first'
  | 'back-to-form'
  | 'later-sets'
  | 'easier-feeling';

export const PROGRESS_PRIORITY: Record<ProgressKind, number> = {
  'attempt-main': 1,
  'first3-high': 2,
  'back-to-form': 3,
  'later-sets': 4,
  'easier-feeling': 5,
  'first3-first': 6,
};

export const PROGRESS_KIND_LABELS: Record<ProgressKind, string> = {
  'attempt-main': '曾经的尝试成为主力',
  'first3-high': '前三组新高',
  'first3-first': '首次三组完整',
  'back-to-form': '回到以前的成绩',
  'later-sets': '后几组多做了',
  'easier-feeling': '同样的组次，体感更轻松',
};

export interface ProgressEvidenceSet {
  setNumber: number;
  value: number | null;
  feeling: EffortLevel | null;
}

export interface ProgressEvidenceDay {
  date: string;
  logId: string;
  label: string;
  sets: ProgressEvidenceSet[];
  legacy?: boolean;
}

export interface ProgressAchievement {
  id: string;
  exerciseId: string;
  exerciseName: string;
  kind: ProgressKind;
  /** 是否算作「进步」（首次三组完整只是基准说明，不算刷新） */
  isRecord: boolean;
  /** 达成日期（决定是否落入 28 天复盘） */
  date: string;
  trainingType: TrainingType;
  conditionKey: string;
  conditionLabel: string;
  headline: string;
  detail: string;
  todayValue: number;
  previousValue?: number;
  previousDate?: string;
  setNumbers: number[];
  previousSetNumbers?: number[];
  evidence: ProgressEvidenceDay[];
}

interface ConditionDay {
  date: string;
  logId: string;
  type: TrainingType;
  conditionKey: string;
  /** 该条件下当天的真实组（按原始顺序，保留原始组号） */
  entries: SetEntry[];
  setNumbers: number[];
  values: (number | undefined)[];
  legacy: boolean;
}

const FEELING_RANK: Record<EffortLevel, number> = { easy: 0, good: 1, hard: 2 };

function entryValue(entry: SetEntry, type: TrainingType): number | undefined {
  return type === 'timed' ? entry.durationSec : entry.reps;
}

function conditionLabelOf(key: string, type: TrainingType): string {
  if (!usesWeight(type)) return type === 'bodyweight' ? '自重' : '计时';
  const [t, calcType, unit, milliText] = key.split('|');
  const milli = Number(milliText);
  const weight = formatWeightMilli(milli);
  return `${t === 'assisted' ? '辅助 ' : ''}${weight} ${unit}${calcType === 'dumbbell' ? '（双侧总重）' : ''}`;
}

/** 自定义单位（片、分钟、档等）没有明确换算关系：不自动参与新纪录与进步识别 */
function isComparableUnit(type: TrainingType, unit: string | undefined): boolean {
  if (!usesWeight(type)) return true;
  return unit === 'kg' || unit === 'lb';
}

function collectConditionDays(exercise: Exercise): Map<string, ConditionDay[]> {
  const map = new Map<string, ConditionDay[]>();
  const logs = [...exercise.logs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const log of logs) {
    const type = getLogTrainingType(log);
    const entries = realEntries(log);
    if (entries.length === 0) {
      // 旧版无逐组明细：只在 matching weighted/assisted 条件下记为一天（仅用于「上次记录」占位，不产生成绩）
      if (!isComparableUnit(type, log.unit)) continue;
      const key = logConditionKey(log);
      const list = map.get(key) ?? [];
      list.push({
        date: log.date,
        logId: log.id,
        type,
        conditionKey: key,
        entries: [],
        setNumbers: [],
        values: [],
        legacy: true,
      });
      map.set(key, list);
      continue;
    }
    const grouped = new Map<string, { entries: SetEntry[]; setNumbers: number[] }>();
    entries.forEach((entry, index) => {
      const entryType = getEntryTrainingType(entry);
      // 一条日志属于一个训练类型；组级类型必须与日志一致才计入
      if (entryType !== type) return;
      if (!isComparableUnit(type, entry.unit)) return;
      const key = entryConditionKey(entry);
      const bucket = grouped.get(key) ?? { entries: [], setNumbers: [] };
      bucket.entries.push(entry);
      bucket.setNumbers.push(index + 1);
      grouped.set(key, bucket);
    });
    for (const [key, bucket] of grouped) {
      const list = map.get(key) ?? [];
      list.push({
        date: log.date,
        logId: log.id,
        type,
        conditionKey: key,
        entries: bucket.entries,
        setNumbers: bucket.setNumbers,
        values: bucket.entries.map((entry) => entryValue(entry, type)),
        legacy: false,
      });
      map.set(key, list);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  return map;
}

function first3Value(day: ConditionDay): number | null {
  if (day.values.length < 3) return null;
  const [a, b, c] = day.values;
  if (a === undefined || b === undefined || c === undefined) return null;
  return Math.min(a, b, c);
}

function evidenceOf(day: ConditionDay, label: string, limit?: number): ProgressEvidenceDay {
  const entries = limit !== undefined ? day.entries.slice(0, limit) : day.entries;
  const setNumbers = limit !== undefined ? day.setNumbers.slice(0, limit) : day.setNumbers;
  const values = limit !== undefined ? day.values.slice(0, limit) : day.values;
  return {
    date: day.date,
    logId: day.logId,
    label,
    legacy: day.legacy,
    sets: entries.map((entry, index) => ({
      setNumber: setNumbers[index],
      value: values[index] ?? null,
      feeling: entry.feeling ?? null,
    })),
  };
}

function valueList(day: ConditionDay): string {
  return day.values.map((v) => (v === undefined ? '未填' : String(v))).join('、');
}

function buildForCondition(
  exercise: Exercise,
  key: string,
  days: ConditionDay[],
  settings: Settings,
): ProgressAchievement[] {
  const type = days[0].type;
  const label = conditionLabelOf(key, type);
  const out: ProgressAchievement[] = [];
  const unitWord = type === 'timed' ? '' : ' 次';
  const valueWord = (v: number) => formatAchievement(v, type);

  // 1) 前三组新高 / 首次完整；5) 回到以前的成绩
  let bestPrior: { value: number; date: string } | null = null;
  // 长休回归后暂时低于中断前最佳：把首次追平保留到实际追平那天；超过则只报新高
  let pendingReturn: { gap: number; prevValue: number; prevDate: string } | null = null;
  for (let i = 0; i < days.length; i += 1) {
    const day = days[i];
    const gap = i > 0 ? calendarDaysBetween(days[i - 1].date, day.date) : 0;
    const longGap = i > 0 && gap > settings.inactivityThresholdDays;
    if (longGap) pendingReturn = null;
    const f3 = first3Value(day);
    if (f3 === null) {
      if (longGap && bestPrior) pendingReturn = { gap, prevValue: bestPrior.value, prevDate: bestPrior.date };
      continue;
    }
    const prior = bestPrior;
    if (prior === null) {
      out.push({
        id: `${exercise.id}|first3-first|${key}|${day.date}`,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        kind: 'first3-first',
        isRecord: false,
        date: day.date,
        trainingType: type,
        conditionKey: key,
        conditionLabel: label,
        headline: `${label} 三组都做到了 ${valueWord(f3)}`,
        detail: `这是有完整三组记录以来第一次三组都达到 ${valueWord(f3)}，已记为基准；下次提高后才会刷新。`,
        todayValue: f3,
        setNumbers: day.setNumbers.slice(0, 3),
        evidence: [evidenceOf(day, '今天', 3)],
      });
      bestPrior = { value: f3, date: day.date };
      continue;
    }
    if (f3 > prior.value) {
      out.push({
        id: `${exercise.id}|first3-high|${key}|${day.date}`,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        kind: 'first3-high',
        isRecord: true,
        date: day.date,
        trainingType: type,
        conditionKey: key,
        conditionLabel: label,
        headline: `${label} 前三组都至少做到了 ${valueWord(f3)}`,
        detail: `比较前三组里${type === 'timed' ? '最短的时长' : '最少的次数'}，此前最好为 ${valueWord(prior.value)}（${prior.date}），今天为 ${valueWord(f3)}。`,
        todayValue: f3,
        previousValue: prior.value,
        previousDate: prior.date,
        setNumbers: day.setNumbers.slice(0, 3),
        evidence: [evidenceOf(day, '今天', 3)],
      });
      pendingReturn = null;
      bestPrior = { value: f3, date: day.date };
      continue;
    }
    // f3 <= 此前最佳
    if (longGap && f3 === prior.value) {
      out.push({
        id: `${exercise.id}|back-to-form|${key}|${day.date}`,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        kind: 'back-to-form',
        isRecord: true,
        date: day.date,
        trainingType: type,
        conditionKey: key,
        conditionLabel: label,
        headline: '回到以前的成绩',
        detail: `间隔 ${gap} 天后，再次以 ${label} 完成三组，每组至少 ${valueWord(prior.value)}。`,
        todayValue: f3,
        previousValue: prior.value,
        previousDate: prior.date,
        setNumbers: day.setNumbers.slice(0, 3),
        evidence: [evidenceOf(day, '今天', 3)],
      });
      pendingReturn = null;
    } else if (longGap) {
      pendingReturn = { gap, prevValue: prior.value, prevDate: prior.date };
    } else if (pendingReturn && f3 === pendingReturn.prevValue) {
      const recovered = pendingReturn;
      out.push({
        id: `${exercise.id}|back-to-form|${key}|${day.date}`,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        kind: 'back-to-form',
        isRecord: true,
        date: day.date,
        trainingType: type,
        conditionKey: key,
        conditionLabel: label,
        headline: '回到以前的成绩',
        detail: `间隔 ${recovered.gap} 天后首次回到以前的成绩：再次以 ${label} 完成三组，每组至少 ${valueWord(recovered.prevValue)}（中断前最佳 ${recovered.prevDate}）。`,
        todayValue: f3,
        previousValue: recovered.prevValue,
        previousDate: recovered.prevDate,
        setNumbers: day.setNumbers.slice(0, 3),
        evidence: [evidenceOf(day, '今天', 3)],
      });
      pendingReturn = null;
    }
  }

  // 2) 后几组多做了：与上一个同条件训练日相比（上次缺次数时不跳过，直接不判断）
  for (let i = 1; i < days.length; i += 1) {
    const prev = days[i - 1];
    const day = days[i];
    if (prev.values.length < 3 || day.values.length < 3) continue;
    const p = prev.values.slice(0, 3);
    const t = day.values.slice(0, 3);
    if ([...p, ...t].some((v) => v === undefined)) continue;
    const pn = p as number[];
    const tn = t as number[];
    const noDecrease = tn.every((v, idx) => v >= pn[idx]);
    const increasedAt = [1, 2].filter((idx) => tn[idx] > pn[idx]);
    if (!noDecrease || increasedAt.length === 0) continue;
    const firstIdx = increasedAt[0];
    const bits = increasedAt.map((idx) => {
      const diff = tn[idx] - pn[idx];
      const diffText = type === 'timed' ? `多了 ${formatDuration(diff)}` : `多做了 ${diff} 次`;
      return `第 ${idx + 1} 组${diffText}`;
    });
    const prefixSame = tn.slice(0, firstIdx).every((v, idx) => v === pn[idx]);
    out.push({
      id: `${exercise.id}|later-sets|${key}|${day.date}`,
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      kind: 'later-sets',
      isRecord: true,
      date: day.date,
      trainingType: type,
      conditionKey: key,
      conditionLabel: label,
      headline: '后面的组也有进步',
      detail: `${valueList({ ...day, values: tn })}${unitWord ? '' : '（秒）'}；上次 ${valueList({ ...prev, values: pn })}。${prefixSame ? `前 ${firstIdx} 组相同，` : '前面各组没有减少，'}${bits.join('，')}。`,
      todayValue: tn[increasedAt[increasedAt.length - 1]],
      previousValue: pn[increasedAt[increasedAt.length - 1]],
      previousDate: prev.date,
      setNumbers: day.setNumbers.slice(0, 3),
      previousSetNumbers: prev.setNumbers.slice(0, 3),
      evidence: [evidenceOf(prev, '上次'), evidenceOf(day, '今天')],
    });
  }

  // 4) 同样的组次，体感更轻松
  for (let i = 1; i < days.length; i += 1) {
    const prev = days[i - 1];
    const day = days[i];
    const count = day.entries.length;
    if (count < 2 || prev.entries.length !== count) continue;
    if (day.values.some((v) => v === undefined) || prev.values.some((v) => v === undefined)) continue;
    if (day.values.some((v, idx) => v !== prev.values[idx])) continue;
    const allFeelings = [...prev.entries, ...day.entries];
    if (allFeelings.some((e) => e.feeling === undefined)) continue;
    const prevRanks = prev.entries.map((e) => FEELING_RANK[e.feeling as EffortLevel]);
    const dayRanks = day.entries.map((e) => FEELING_RANK[e.feeling as EffortLevel]);
    const noneHarder = dayRanks.every((r, idx) => r <= prevRanks[idx]);
    const someEasier = dayRanks.some((r, idx) => r < prevRanks[idx]);
    if (!noneHarder || !someEasier) continue;
    const feelingText = (dayItem: ConditionDay) =>
      dayItem.entries.map((e) => (e.feeling === 'easy' ? '轻松' : e.feeling === 'good' ? '合适' : '吃力')).join('→');
    out.push({
      id: `${exercise.id}|easier-feeling|${key}|${day.date}`,
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      kind: 'easier-feeling',
      isRecord: true,
      date: day.date,
      trainingType: type,
      conditionKey: key,
      conditionLabel: label,
      headline: '同样的组次，体感更轻松',
      detail: `${label} 同样做 ${count} 组，各组${type === 'timed' ? '时长' : '次数'}一致（${day.values.join('、')}），体感从 ${feelingText(prev)} 变成 ${feelingText(day)}，没有一组更吃力。体感是主观记录，不是体能测量。`,
      todayValue: day.values[0] as number,
      previousValue: prev.values[0] as number,
      previousDate: prev.date,
      setNumbers: [...day.setNumbers],
      previousSetNumbers: [...prev.setNumbers],
      evidence: [evidenceOf(prev, '上次'), evidenceOf(day, '今天')],
    });
  }

  return out;
}

/** 曾经的尝试成为主力：仅普通负重，取该动作的全部训练日 */
function buildAttemptToMain(exercise: Exercise): ProgressAchievement[] {
  interface DayInfo {
    date: string;
    logId: string;
    entries: SetEntry[];
    mainWeightMilli: number | null;
    mainCalcType: string | null;
    mainUnit: string | null;
  }
  const days: DayInfo[] = [];
  const logs = [...exercise.logs]
    .filter((log) => {
      if (getLogTrainingType(log) !== 'weighted') return false;
      const type = getLogTrainingType(log);
      const unit = log.unit ?? realEntries(log).find((e) => getEntryTrainingType(e) === 'weighted')?.unit;
      return isComparableUnit(type, unit);
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const log of logs) {
    const entries = realEntries(log).filter((entry) => getEntryTrainingType(entry) === 'weighted');
    if (entries.length === 0) continue;
    const rep = deriveDayRepresentative(entries);
    days.push({
      date: log.date,
      logId: log.id,
      entries,
      mainWeightMilli: rep.totalMilli,
      mainCalcType: rep.calcType,
      mainUnit: rep.unit,
    });
  }
  const out: ProgressAchievement[] = [];
  const achievedWeights = new Set<string>();
  for (let i = 0; i < days.length; i += 1) {
    const day = days[i];
    if (day.mainWeightMilli === null || !day.mainCalcType || !day.mainUnit) continue;
    // 找出当天的「摸高试探」：高于主力、同计重方式与单位、当天该重量总共只做 1 组、且这唯一一组标为吃力
    // 必须统计同条件全部组：如果做了 2 组（即使只有 1 组标吃力）就不是「只试了一组」
    const setsByWeight = new Map<string, SetEntry[]>();
    for (const entry of day.entries) {
      if (entry.calcType !== day.mainCalcType || entry.unit !== day.mainUnit) continue;
      const milli = weightToMilli(entry.totalWeight ?? 0);
      if (milli <= day.mainWeightMilli) continue;
      const key = `${day.mainCalcType}|${day.mainUnit}|${milli}`;
      const list = setsByWeight.get(key) ?? [];
      list.push(entry);
      setsByWeight.set(key, list);
    }
    for (const [weightKey, entriesAtWeight] of setsByWeight) {
      if (entriesAtWeight.length !== 1) continue;
      const candidate = { entry: entriesAtWeight[0] };
      if (candidate.entry.feeling !== 'hard') continue;
      if (achievedWeights.has(weightKey)) continue;
      const milli = weightToMilli(candidate.entry.totalWeight ?? 0);
      const following = days.slice(i + 1, i + 4);
      if (following.length < 3) continue;
      const allMain = following.every((d) => {
        if (d.mainCalcType !== day.mainCalcType || d.mainUnit !== day.mainUnit) return false;
        if (d.mainWeightMilli !== milli) return false;
        const setsAtWeight = d.entries.filter(
          (e) =>
            e.calcType === day.mainCalcType &&
            e.unit === day.mainUnit &&
            weightToMilli(e.totalWeight ?? 0) === milli,
        );
        return setsAtWeight.length >= 2;
      });
      if (!allMain) continue;
      achievedWeights.add(weightKey);
      const third = following[2];
      const condLabel = `${formatWeightMilli(milli)} ${day.mainUnit}`;
      const thirdEntries = third.entries.filter(
        (e) => e.calcType === day.mainCalcType && e.unit === day.mainUnit && weightToMilli(e.totalWeight ?? 0) === milli,
      );
      const attemptSet = day.entries.findIndex((e) => e.id === candidate.entry.id) + 1;
      const attemptReps = candidate.entry.reps !== undefined ? `${candidate.entry.reps} 次` : '未填次数';
      out.push({
        id: `${exercise.id}|attempt-main|${weightKey}|${third.date}`,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        kind: 'attempt-main',
        isRecord: true,
        date: third.date,
        trainingType: 'weighted',
        conditionKey: `weighted|${weightKey}`,
        conditionLabel: condLabel,
        headline: `${condLabel} 已成为主力`,
        detail: `${day.date} 主力 ${formatWeightMilli(day.mainWeightMilli)} ${day.mainUnit}，另试 ${condLabel} × ${attemptReps}，标为吃力。${following.map((d) => d.date).join('、')} 三个训练日均以 ${condLabel} 为主力，每天至少 2 组。`,
        todayValue: thirdEntries.length,
        previousDate: day.date,
        setNumbers: thirdEntries.map((e) => third.entries.findIndex((x) => x.id === e.id) + 1),
        previousSetNumbers: [attemptSet],
        evidence: [
          {
            date: day.date,
            logId: day.logId,
            label: '最初尝试',
            sets: day.entries.map((e, idx) => ({
              setNumber: idx + 1,
              value: e.reps ?? null,
              feeling: e.feeling ?? null,
            })),
          },
          ...following.map((d) => ({
            date: d.date,
            logId: d.logId,
            label: '主力训练日',
            sets: d.entries.map((e, idx) => ({
              setNumber: idx + 1,
              value: e.reps ?? null,
              feeling: e.feeling ?? null,
            })),
          })),
        ],
      });
    }
  }
  return out;
}

/** 某动作的全部进步事实（按日期升序；含基准说明） */
export function findProgress(exercise: Exercise, settings: Pick<Settings, 'inactivityThresholdDays'>): ProgressAchievement[] {
  const byCondition = collectConditionDays(exercise);
  const all: ProgressAchievement[] = [];
  for (const [key, days] of byCondition) {
    all.push(...buildForCondition(exercise, key, days, settings as Settings));
  }
  all.push(...buildAttemptToMain(exercise));
  // 同一事实按 id 去重；按日期升序、优先级排序
  const seen = new Set<string>();
  return all
    .filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return PROGRESS_PRIORITY[a.kind] - PROGRESS_PRIORITY[b.kind];
    });
}

/** 某训练日发生的进步（组间 / 练后展示，按优先级） */
export function progressOnDate(
  exercise: Exercise,
  date: string,
  settings: Pick<Settings, 'inactivityThresholdDays'>,
): ProgressAchievement[] {
  return findProgress(exercise, settings)
    .filter((item) => item.date === date)
    .sort((a, b) => PROGRESS_PRIORITY[a.kind] - PROGRESS_PRIORITY[b.kind]);
}

/** 动作复盘「最近的进步」：只含实际刷新纪录的事实，最新在前 */
export function recentProgress(
  exercise: Exercise,
  settings: Pick<Settings, 'inactivityThresholdDays'>,
  limit = 5,
): ProgressAchievement[] {
  return findProgress(exercise, settings)
    .filter((item) => item.isRecord)
    .sort((a, b) => (a.date === b.date ? PROGRESS_PRIORITY[a.kind] - PROGRESS_PRIORITY[b.kind] : a.date < b.date ? 1 : -1))
    .slice(0, limit);
}

/** 训练复盘「其他进步」：按达成日期落入本期，历史基准可早于本期；按动作合并 */
export function periodProgress(
  exercises: readonly Exercise[],
  start: string,
  end: string,
  settings: Pick<Settings, 'inactivityThresholdDays'>,
): { exercise: Exercise; items: ProgressAchievement[] }[] {
  const result: { exercise: Exercise; items: ProgressAchievement[] }[] = [];
  for (const exercise of exercises) {
    const items = findProgress(exercise, settings)
      .filter((item) => item.isRecord && item.date >= start && item.date <= end)
      .sort((a, b) => (a.date === b.date ? PROGRESS_PRIORITY[a.kind] - PROGRESS_PRIORITY[b.kind] : a.date < b.date ? 1 : -1));
    if (items.length > 0) result.push({ exercise, items });
  }
  return result;
}

/** 有成绩的组号与值，供 UI 展示 */
export function formatSetValues(values: readonly (number | undefined)[]): string {
  return values.map((v) => (v === undefined ? '未填' : String(v))).join(' / ');
}