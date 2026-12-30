import type { AppData, CalcType, Exercise, WorkoutLog } from '../types';
import { createInitialData } from '../utils/workout';

export const TODAY = '2026-12-16';

export function makeLog(
  date: string,
  totalWeight: number,
  unit = 'kg',
  calcType: CalcType = 'machine',
  extra: Partial<WorkoutLog> = {},
): WorkoutLog {
  const log: WorkoutLog = {
    id: `log_${date}_${totalWeight}_${unit}_${calcType}_${Math.random().toString(36).slice(2, 8)}`,
    date,
    calcType,
    unit,
    totalWeight,
  };
  if (calcType === 'barbell') {
    log.baseWeight = extra.baseWeight ?? 20;
    log.sideWeight = extra.sideWeight ?? (totalWeight - (log.baseWeight as number)) / 2;
  } else if (calcType === 'dumbbell') {
    log.sideWeight = extra.sideWeight ?? totalWeight / 2;
  }
  return { ...log, ...extra, id: extra.id ?? log.id };
}

export function makeBarbellLog(
  date: string,
  baseWeight: number,
  sideWeight: number,
  unit = 'kg',
  id?: string,
): WorkoutLog {
  return {
    id: id ?? `log_b_${date}_${baseWeight}_${sideWeight}`,
    date,
    calcType: 'barbell',
    baseWeight,
    sideWeight,
    totalWeight: Math.round((baseWeight + sideWeight * 2) * 1000) / 1000,
    unit,
  };
}

export function makeDumbbellLog(date: string, sideWeight: number, unit = 'kg', id?: string): WorkoutLog {
  return {
    id: id ?? `log_d_${date}_${sideWeight}`,
    date,
    calcType: 'dumbbell',
    sideWeight,
    totalWeight: Math.round(sideWeight * 2 * 1000) / 1000,
    unit,
  };
}

export function makeExercise(
  logs: WorkoutLog[],
  overrides: Partial<Exercise> = {},
): Exercise {
  return {
    id: overrides.id ?? 'ex_test',
    name: overrides.name ?? '测试动作',
    bodyPart: overrides.bodyPart ?? '胸',
    ...(overrides.trainingType ? { trainingType: overrides.trainingType } : {}),
    defaultCalcType: overrides.defaultCalcType ?? 'machine',
    defaultUnit: overrides.defaultUnit ?? 'kg',
    createdAt: overrides.createdAt ?? '2026-12-01',
    logs,
    ...(overrides.goals ? { goals: overrides.goals } : {}),
  };
}

export function makeData(exercises: Exercise[], overrides: Partial<AppData> = {}): AppData {
  return {
    ...createInitialData(),
    exercises,
    ...overrides,
    settings: overrides.settings ?? { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
  };
}

export function kgSeries(dates: string[], weight = 45, unit = 'kg'): WorkoutLog[] {
  return dates.map((date, index) => makeLog(date, weight, unit, 'machine', { id: `log_${date}_${index}` }));
}
