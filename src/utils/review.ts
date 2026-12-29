import type { CalcType, Exercise, SetEntry, WorkoutLog } from '../types';
import { addCalendarDays } from './date';
import { weightToMilli } from './weight';
import { sortLogsAsc } from './workout';

export interface ReviewDay {
  date: string;
  sets: (SetEntry & { position: number })[];
  filled: number;
  best?: number;
  total?: number;
}

export interface LoadHistory {
  key: string;
  calcType: CalcType;
  unit: string;
  weight: number;
  days: ReviewDay[];
  best?: number;
  matches: ReviewDay[];
}

export function isLoad(unit: string) {
  return unit === 'kg' || unit === 'lb';
}

function loadKey(item: WorkoutLog | SetEntry) {
  return JSON.stringify([item.calcType, item.unit, weightToMilli(item.totalWeight)]);
}

// Newest first. An empty set list represents a legacy log, never a synthetic set.
export function loadHistories(logs: WorkoutLog[]) {
  const sorted = sortLogsAsc(logs).reverse();
  const groups = new Map<string, LoadHistory>();
  for (const log of sorted) {
    // legacyOrigin 占位组代表旧版未拆组记录，不能当作真实补录组参与组数与纪录统计
    const realEntries = (log.entries ?? []).filter(entry => !entry.legacyOrigin);
    const items: (SetEntry | WorkoutLog)[] = realEntries.length ? realEntries : [log];
    items.forEach((item, i) => {
      const key = loadKey(item);
      let group = groups.get(key);
      if (!group) {
        group = { key, calcType: item.calcType, unit: item.unit, weight: item.totalWeight, days: [], matches: [] };
        groups.set(key, group);
      }
      let day = group.days.at(-1);
      if (!day || day.date !== log.date) {
        day = { date: log.date, sets: [], filled: 0 };
        group.days.push(day);
      }
      const entry = realEntries[i];
      if (!entry) return;
      day.sets.push({ ...entry, position: i + 1 });
      if (entry.reps !== undefined) {
        day.filled++;
        day.best = Math.max(day.best ?? 0, entry.reps);
        day.total = (day.total ?? 0) + entry.reps;
        group.best = Math.max(group.best ?? 0, entry.reps);
      }
    });
  }
  for (const group of groups.values()) {
    if (group.best) group.matches = group.days.filter(day => day.best === group.best);
  }
  const main = sorted.length ? (groups.get(loadKey(sorted[0])) ?? groups.values().next().value) : undefined;
  return { main, groups: [...groups.values()] };
}

export function performance(group: LoadHistory) {
  const days = group.days.filter(day => day.best !== undefined);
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
  return maximum(groups.filter(g => g.calcType === selected.calcType && g.unit === selected.unit)
    .flatMap(detailedDays), 'weight')?.group;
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
    if (!isLoad(group.unit)) continue;
    const results = detailedDays(group);
    compare(results, 'reps');
    const key = group.calcType + group.unit;
    const bucket = byEquipment.get(key) ?? [];
    for (const result of results) bucket.push(result);
    byEquipment.set(key, bucket);
  }
  for (const bucket of byEquipment.values()) compare(bucket, 'weight');
  return records.sort((a, b) => b.after.day.date.localeCompare(a.after.day.date));
}

function summarize(logs: WorkoutLog[]) {
  const dates = [...new Set(logs.map(log => log.date))].sort();
  const days = dates.length;
  const legacy = logs.filter(log => !log.entries?.length || log.entries.some(entry => entry.legacyOrigin)).length;
  const entries = logs.flatMap(log => (log.entries ?? []).filter(entry => !entry.legacyOrigin));
  const sets = entries.length;
  const marked = entries.filter(entry => entry.feeling).length;
  const hard = entries.filter(entry => entry.feeling === 'hard').length;
  return {
    days, first: dates[0], last: dates.at(-1), legacy, sets, marked, hard,
    filled: entries.filter(entry => entry.reps !== undefined).length,
    average: days && !legacy ? Number((sets / days).toFixed(1)) : null,
    hardPercent: marked ? Math.round(100 * hard / marked) : null,
  };
}

export function trainingReview(exercises: Exercise[]) {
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
  function periods(list: WorkoutLog[]) {
    return {
      current: summarize(list.filter(log => log.date >= start)),
      previous: summarize(list.filter(log => log.date >= previousStart && log.date < start)),
    };
  }
  const all = periods(logs);
  return {
    start, end, previousStart, previousEnd, all, breakthroughs,
    comparable: logs[0].date <= previousStart && all.previous.days > 0,
    parts: Array.from(byPart, ([name, list]) => ({ name, ...periods(list) })),
  };
}
