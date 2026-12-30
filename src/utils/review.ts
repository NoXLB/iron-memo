import type { CalcType, Exercise, SetEntry, Settings, TrainingType, WorkoutLog } from '../types';
import { addCalendarDays } from './date';
import { formatDuration, getEntryTrainingType, getLogTrainingType, getTrainingType, usesWeight } from './trainingTypes';
import { periodProgress, type ProgressAchievement } from './progress';
import { weightToMilli } from './weight';
import { deriveDayRepresentative, realSetEntries, sortLogsAsc } from './workout';

export interface ReviewDay {
  date: string;
  sets: (SetEntry & { position: number })[];
  filled: number;
  /** 单组最佳成绩：次数（负重/自重/辅助）或秒数（计时） */
  best?: number;
  total?: number;
}

export interface LoadHistory {
  key: string;
  trainingType: TrainingType;
  calcType?: CalcType;
  unit: string;
  weight: number;
  days: ReviewDay[];
  best?: number;
  matches: ReviewDay[];
}

export function isLoad(unit: string) {
  return unit === 'kg' || unit === 'lb';
}

function historyKey(item: { trainingType?: TrainingType; calcType?: CalcType; unit?: string; totalWeight?: number }): string {
  const type = item.trainingType ?? 'weighted';
  if (!usesWeight(type)) return JSON.stringify([type]);
  return JSON.stringify([type, item.calcType, item.unit ?? '', weightToMilli(item.totalWeight ?? 0)]);
}

function entryScore(entry: SetEntry, type: TrainingType): number | undefined {
  return type === 'timed' ? entry.durationSec : entry.reps;
}

// Newest first. An empty set list represents a legacy log, never a synthetic set.
export function loadHistories(logs: WorkoutLog[]) {
  const sorted = sortLogsAsc(logs).reverse();
  const groups = new Map<string, LoadHistory>();
  const ensureGroup = (log: WorkoutLog, type: TrainingType, template: WorkoutLog | SetEntry) => {
    const key = historyKey({
      trainingType: type,
      calcType: template.calcType,
      unit: template.unit,
      totalWeight: template.totalWeight,
    });
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        trainingType: type,
        calcType: template.calcType,
        unit: template.unit ?? '',
        weight: template.totalWeight ?? 0,
        days: [],
        matches: [],
      };
      groups.set(key, group);
    }
    let day = group.days.at(-1);
    if (!day || day.date !== log.date) {
      day = { date: log.date, sets: [], filled: 0 };
      group.days.push(day);
    }
    return { group, day };
  };

  for (const log of sorted) {
    const logType = getLogTrainingType(log);
    // legacyOrigin 占位组代表旧版未拆组记录，不能当作真实补录组参与组数与纪录统计
    const entries = realSetEntries(log).filter((entry) => getEntryTrainingType(entry) === logType);
    if (entries.length === 0) {
      ensureGroup(log, logType, log);
      continue;
    }
    entries.forEach((entry, i) => {
      const type = getEntryTrainingType(entry);
      const { group, day } = ensureGroup(log, type, entry);
      day.sets.push({ ...entry, position: i + 1 });
      const score = entryScore(entry, type);
      if (score !== undefined) {
        day.filled++;
        day.best = Math.max(day.best ?? 0, score);
        day.total = (day.total ?? 0) + score;
        group.best = Math.max(group.best ?? 0, score);
      }
    });
  }
  for (const group of groups.values()) {
    if (group.best) group.matches = group.days.filter((day) => day.best === group.best);
  }
  const first = sorted[0];
  let main: LoadHistory | undefined;
  if (first) {
    const firstType = getLogTrainingType(first);
    const real = realSetEntries(first).filter((entry) => getEntryTrainingType(entry) === firstType);
    // 默认入口应与当天主力一致（如 40 kg 热身 + 60 kg 三组 → 默认 60 kg），热身组仍保留在分组中可手动查看
    const rep = real.length > 0 && (firstType === 'weighted' || firstType === 'assisted') ? deriveDayRepresentative(real) : null;
    const template: { calcType?: CalcType; unit?: string; totalWeight?: number } = rep
      ? { calcType: rep.calcType, unit: rep.unit, totalWeight: rep.totalMilli / 1000 }
      : real[0] ?? first;
    main = groups.get(historyKey({
      trainingType: firstType,
      calcType: template.calcType,
      unit: template.unit,
      totalWeight: template.totalWeight,
    })) ?? groups.values().next().value;
  }
  return { main, groups: [...groups.values()] };
}

export function performance(group: LoadHistory) {
  const days = group.days.filter((day) => day.best !== undefined);
  const [latest, prior] = days;
  const compareTotals = !!prior && prior.sets.length === latest.sets.length &&
    prior.filled === prior.sets.length && latest.filled === latest.sets.length;
  const recent = days.slice(0, 6);
  return { latest, prior, compareTotals, recent, other: group.days.filter(day => !recent.includes(day)) };
}

interface Result {
  group: LoadHistory;
  day: ReviewDay;
}

interface RecordChange {
  kind: 'weight' | 'reps';
  before: Result;
  after: Result;
}

// On ties keep the first achievement. For weight alone, even a set without reps counts.
function maximum(results: Result[], kind: RecordChange['kind']) {
  const score = ({ group, day }: Result) => kind === 'weight' ? weightToMilli(group.weight) : day.best;
  let winner: Result | undefined;
  for (const result of results) {
    const value = score(result);
    if (value === undefined) continue;
    const top = winner && score(winner);
    if (!winner || top === undefined || value > top || (value === top && result.day.date < winner.day.date)) {
      winner = result;
    }
  }
  return winner;
}

function detailedDays(group: LoadHistory) {
  return group.days.filter(day => day.sets.length).map(day => ({ group, day }));
}

export function heaviest(groups: LoadHistory[], selected: LoadHistory) {
  if (selected.trainingType !== 'weighted') return undefined;
  return maximum(
    groups
      .filter(
        (g) =>
          g.trainingType === 'weighted' &&
          g.calcType === selected.calcType &&
          g.unit === selected.unit &&
          isLoad(g.unit),
      )
      .flatMap(detailedDays),
    'weight',
  )?.group;
}

function changes(logs: WorkoutLog[], start: string) {
  const records: RecordChange[] = [];
  const byEquipment = new Map<string, Result[]>();
  function compare(results: Result[], kind: RecordChange['kind']) {
    const before = maximum(results.filter(r => r.day.date < start), kind);
    const after = maximum(results.filter(r => r.day.date >= start), kind);
    if (!before || !after) return;
    if (kind === 'weight' ? after.group.weight > before.group.weight : after.day.best! > before.day.best!) {
      records.push({ kind, before, after });
    }
  }
  for (const group of loadHistories(logs).groups) {
    // 自定义单位只展示原值，不判负重或次数突破
    if (group.trainingType === 'weighted' && !isLoad(group.unit)) continue;
    if (group.trainingType === 'assisted' && !isLoad(group.unit)) continue;
    const results = detailedDays(group);
    // 次数/时长纪录：负重、辅助（同档位）、自重、计时都按自身含义比较（更高更好）
    compare(results, 'reps');
    // 单组重量新高只对普通负重 kg/lb 判定
    if (group.trainingType === 'weighted' && isLoad(group.unit)) {
      const key = group.calcType + group.unit;
      const bucket = byEquipment.get(key) ?? [];
      for (const result of results) bucket.push(result);
      byEquipment.set(key, bucket);
    }
  }
  for (const bucket of byEquipment.values()) compare(bucket, 'weight');
  return records.sort((a, b) => b.after.day.date.localeCompare(a.after.day.date));
}

function summarize(logs: WorkoutLog[]) {
  const dates = [...new Set(logs.map(log => log.date))].sort();
  const days = dates.length;
  const legacy = logs.filter(log => !log.entries?.length || log.entries.some(entry => entry.legacyOrigin)).length;
  const entries = logs.flatMap(log => realSetEntries(log));
  const sets = entries.length;
  const marked = entries.filter(entry => entry.feeling).length;
  const hard = entries.filter(entry => entry.feeling === 'hard').length;
  return {
    days, first: dates[0], last: dates.at(-1), legacy, sets, marked, hard,
    filled: entries.filter(entry => (getEntryTrainingType(entry) === 'timed' ? entry.durationSec !== undefined : entry.reps !== undefined)).length,
    average: days && !legacy ? Number((sets / days).toFixed(1)) : null,
    hardPercent: marked ? Math.round(100 * hard / marked) : null,
  };
}

export interface OtherProgressGroup {
  exercise: Exercise;
  items: ProgressAchievement[];
}

export function trainingReview(
  exercises: Exercise[],
  settings: Pick<Settings, 'inactivityThresholdDays'> = { inactivityThresholdDays: 30 },
) {
  const logs = sortLogsAsc(exercises.flatMap(e => e.logs));
  const end = logs.at(-1)?.date;
  if (!end) return null;
  const start = addCalendarDays(end, -27);
  const previousStart = addCalendarDays(start, -28);
  const previousEnd = addCalendarDays(start, -1);
  const byPart = new Map<string, WorkoutLog[]>();
  const breakthroughs = [];
  for (const exercise of exercises) {
    const part = byPart.get(exercise.bodyPart) ?? [];
    for (const log of exercise.logs) {
      if (log.date >= previousStart) part.push(log);
    }
    if (part.length) byPart.set(exercise.bodyPart, part);
    const records = changes(exercise.logs, start);
    if (records.length) breakthroughs.push({ exercise, records });
  }
  const otherProgress = periodProgress(exercises, start, end, settings);
  function periods(list: WorkoutLog[]) {
    return {
      current: summarize(list.filter(log => log.date >= start)),
      previous: summarize(list.filter(log => log.date >= previousStart && log.date < start)),
    };
  }
  const all = periods(logs);
  return {
    start, end, previousStart, previousEnd, all, breakthroughs, otherProgress,
    comparable: logs[0].date <= previousStart && all.previous.days > 0,
    parts: Array.from(byPart, ([name, list]) => ({ name, ...periods(list) })),
  };
}

/** 训练类型文案（供复盘展示） */
export function trainingTypeOfExercise(exercise: Pick<Exercise, 'trainingType'>): TrainingType {
  return getTrainingType(exercise);
}

export function formatScore(score: number, type: TrainingType): string {
  return type === 'timed' ? formatDuration(score) : `${score} 次`;
}