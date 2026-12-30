import type { AppData, DerivedExercise, EffortLevel, Exercise } from '../types';
import { addCalendarDays, calendarDaysBetween } from './date';

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export interface WeekDayStatus {
  date: string;
  label: string;
  trained: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export type OverallLoadKind = 'empty' | 'neutral' | 'light' | 'good' | 'high';

export type RecoveryKind = 'empty' | 'today' | 'recovering' | 'ready' | 'overdue';

export interface BodyPartStatus {
  bodyPart: string;
  exerciseCount: number;
  lastTrainedDate: string | null;
  daysSinceLast: number | null;
  thisWeekEffectiveSets: number;
  thisWeekTrainingDays: number;
  thisWeekLegacyLogs: number;
  recoveryKind: RecoveryKind;
  recoveryLabel: string;
}

export interface TodayTrainedItem {
  exercise: Exercise;
  derived: DerivedExercise;
  setsCount: number | null;
  repFeeling: EffortLevel | null;
}

export interface ExerciseAlertItem {
  exercise: Exercise;
  derived: DerivedExercise;
  kind: 'increase' | 'overload' | 'returning' | 'goal';
  title: string;
  reasonText: string;
}

export interface TrainingOverview {
  weekStart: string;
  weekEnd: string;
  thisWeekDays: WeekDayStatus[];
  thisWeekTrainingDays: number;
  avg4WeekDays: number;
  thisWeekTotalSets: number;
  thisWeekEffectiveSets: number;
  thisWeekEasySets: number;
  thisWeekGoodSets: number;
  thisWeekHardSets: number;
  thisWeekLegacyLogs: number;
  hardRatio: number | null;
  overallLoadKind: OverallLoadKind;
  overallLoadLabel: string;
  todayTrained: TodayTrainedItem[];
  bodyPartStatuses: BodyPartStatus[];
  alerts: ExerciseAlertItem[];
}

/** 计算给定公历日期所在自然周（周一至周日）的周一 YYYY-MM-DD */
export function weekStartOf(date: string): string {
  const dt = new Date(`${date}T00:00:00Z`);
  // getUTCDay(): 0 = 周日, 1 = 周一 ... 6 = 周六
  const offsetToMonday = (dt.getUTCDay() + 6) % 7;
  return addCalendarDays(date, -offsetToMonday);
}

/** 全局与部位训练状态总览推导（纯函数，零持久化字段） */
export function deriveTrainingOverview(
  data: AppData,
  derivedMap: Record<string, DerivedExercise>,
  today: string,
): TrainingOverview {
  const weekStart = weekStartOf(today);
  const weekEnd = addCalendarDays(weekStart, 6);
  const window28Start = addCalendarDays(today, -27);

  const trainedDateSet = new Set<string>();
  const thisWeekDateSet = new Set<string>();
  const last28DateSet = new Set<string>();
  let earliestDate: string | null = null;

  let thisWeekTotalSets = 0;
  let thisWeekEffectiveSets = 0;
  let thisWeekEasySets = 0;
  let thisWeekGoodSets = 0;
  let thisWeekHardSets = 0;
  let thisWeekLegacyLogs = 0;

  for (const exercise of data.exercises) {
    for (const log of exercise.logs) {
      trainedDateSet.add(log.date);
      if (earliestDate === null || log.date < earliestDate) earliestDate = log.date;
      if (log.date >= window28Start && log.date <= today) {
        last28DateSet.add(log.date);
      }
      if (log.date >= weekStart && log.date <= today) {
        thisWeekDateSet.add(log.date);
        if (!log.entries || log.entries.length === 0) {
          thisWeekLegacyLogs += 1;
        } else {
          for (const entry of log.entries) {
            thisWeekTotalSets += 1;
            if (entry.feeling === 'easy') {
              thisWeekEasySets += 1;
            } else if (entry.feeling === 'good') {
              thisWeekGoodSets += 1;
              thisWeekEffectiveSets += 1;
            } else if (entry.feeling === 'hard') {
              thisWeekHardSets += 1;
              thisWeekEffectiveSets += 1;
            } else {
              thisWeekEffectiveSets += 1;
            }
          }
        }
      }
    }
  }

  const thisWeekDays: WeekDayStatus[] = WEEKDAY_LABELS.map((label, idx) => {
    const date = addCalendarDays(weekStart, idx);
    return {
      date,
      label,
      trained: trainedDateSet.has(date),
      isToday: date === today,
      isFuture: date > today,
    };
  });

  const thisWeekTrainingDays = thisWeekDateSet.size;
  let weeksCovered = 4;
  if (earliestDate !== null) {
    const daysSinceFirst = Math.max(0, calendarDaysBetween(earliestDate, today));
    weeksCovered = Math.min(4, Math.max(1, Math.ceil((daysSinceFirst + 1) / 7)));
  }
  const avg4WeekDays = Math.round((last28DateSet.size / weeksCovered) * 10) / 10;

  const hardRatio =
    thisWeekEffectiveSets > 0 ? Math.round((thisWeekHardSets / thisWeekEffectiveSets) * 100) : null;

  let overallLoadKind: OverallLoadKind = 'empty';
  let overallLoadLabel = '本周暂未记录';
  if (thisWeekTrainingDays > 0) {
    if (thisWeekTotalSets === 0) {
      overallLoadKind = 'neutral';
      overallLoadLabel = '已有出勤';
    } else if (hardRatio !== null && hardRatio >= 50 && thisWeekHardSets >= 3) {
      overallLoadKind = 'high';
      overallLoadLabel = '负荷偏重';
    } else if (thisWeekEasySets > thisWeekEffectiveSets && thisWeekEasySets >= 2) {
      overallLoadKind = 'light';
      overallLoadLabel = '整体偏轻松';
    } else {
      overallLoadKind = 'good';
      overallLoadLabel = '状态良好';
    }
  }

  // 今日已练动作快捷清单
  const todayTrained: TodayTrainedItem[] = [];
  for (const exercise of data.exercises) {
    const derived = derivedMap[exercise.id];
    if (derived?.trainedToday) {
      todayTrained.push({
        exercise,
        derived,
        setsCount: derived.todaySummary?.totalSets ?? derived.todaySetsCount ?? null,
        repFeeling: derived.todaySummary?.representative.feeling ?? null,
      });
    }
  }

  // 各部位恢复与周组数
  const bodyPartStatuses: BodyPartStatus[] = data.bodyParts.map((part) => {
    const partExercises = data.exercises.filter((ex) => ex.bodyPart === part);
    const weekDates = new Set<string>();
    let lastTrainedDate: string | null = null;
    let partWeekEffectiveSets = 0;
    let partWeekLegacyLogs = 0;

    for (const ex of partExercises) {
      for (const log of ex.logs) {
        if (lastTrainedDate === null || log.date > lastTrainedDate) lastTrainedDate = log.date;
        if (log.date >= weekStart && log.date <= today) {
          weekDates.add(log.date);
          if (!log.entries || log.entries.length === 0) {
            partWeekLegacyLogs += 1;
          } else {
            for (const entry of log.entries) {
              if (entry.feeling !== 'easy') partWeekEffectiveSets += 1;
            }
          }
        }
      }
    }

    const daysSinceLast = lastTrainedDate ? calendarDaysBetween(lastTrainedDate, today) : null;
    let recoveryKind: RecoveryKind = 'empty';
    let recoveryLabel = '未记录';
    if (partExercises.length === 0) {
      recoveryKind = 'empty';
      recoveryLabel = '暂无动作';
    } else if (daysSinceLast === null) {
      recoveryKind = 'empty';
      recoveryLabel = '尚未训练';
    } else if (daysSinceLast <= 0) {
      recoveryKind = 'today';
      recoveryLabel = '今天已练';
    } else if (daysSinceLast <= 2) {
      recoveryKind = 'recovering';
      recoveryLabel = '恢复中';
    } else if (daysSinceLast <= 6) {
      recoveryKind = 'ready';
      recoveryLabel = '已充分恢复';
    } else {
      recoveryKind = 'overdue';
      recoveryLabel = '较久未练';
    }

    return {
      bodyPart: part,
      exerciseCount: partExercises.length,
      lastTrainedDate,
      daysSinceLast,
      thisWeekEffectiveSets: partWeekEffectiveSets,
      thisWeekTrainingDays: weekDates.size,
      thisWeekLegacyLogs: partWeekLegacyLogs,
      recoveryKind,
      recoveryLabel,
    };
  });

  // 按「有动作优先 → 最久未练优先（今日已练放后）→ 0 动作放最后」排序
  bodyPartStatuses.sort((a, b) => {
    const aHas = a.exerciseCount > 0 ? 1 : 0;
    const bHas = b.exerciseCount > 0 ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    if (aHas === 0) return 0;
    const aScore = a.daysSinceLast === null ? 9999 : a.daysSinceLast;
    const bScore = b.daysSinceLast === null ? 9999 : b.daysSinceLast;
    return bScore - aScore;
  });

  // 动作状态提示清单：与首页卡片、详情使用同一理由（目标进度 / 查看表现 / 回归 / 吃力）
  const alerts: ExerciseAlertItem[] = [];
  for (const exercise of data.exercises) {
    const derived = derivedMap[exercise.id];
    if (!derived || !derived.hasLogs) continue;
    switch (derived.reminderKind) {
      case 'goal':
        alerts.push({
          exercise,
          derived,
          kind: 'goal',
          title: '训练目标进行中',
          reasonText: derived.goalProgress ? `目标 ${derived.goalProgress.achievedCount}/${derived.goalProgress.goalCount}` : '目标进行中',
        });
        break;
      case 'goal-done':
        alerts.push({ exercise, derived, kind: 'goal', title: '目标达成', reasonText: '已完成目标' });
        break;
      case 'goal-upper':
        alerts.push({ exercise, derived, kind: 'goal', title: '目标已达上限', reasonText: '可保留或设置新阶段' });
        break;
      case 'increase':
        alerts.push({
          exercise,
          derived,
          kind: 'increase',
          title: '查看表现',
          reasonText: derived.reminderText ?? '同重已练多天，查看表现',
        });
        break;
      case 'easy':
        alerts.push({
          exercise,
          derived,
          kind: 'increase',
          title: '可尝试调整',
          reasonText: derived.reminderText ?? '连续轻松',
        });
        break;
      case 'overload':
        alerts.push({
          exercise,
          derived,
          kind: 'overload',
          title: '注意负荷',
          reasonText: derived.reminderText ?? '近期连续吃力',
        });
        break;
      case 'returning':
        alerts.push({
          exercise,
          derived,
          kind: 'returning',
          title: '回归适应',
          reasonText: `中断 ${derived.returnGapDays ?? 0} 天回归`,
        });
        break;
      default:
        break;
    }
  }

  const alertPriority: Record<ExerciseAlertItem['kind'], number> = {
    goal: 0,
    increase: 1,
    overload: 2,
    returning: 3,
  };
  alerts.sort((a, b) => alertPriority[a.kind] - alertPriority[b.kind]);

  return {
    weekStart,
    weekEnd,
    thisWeekDays,
    thisWeekTrainingDays,
    avg4WeekDays,
    thisWeekTotalSets,
    thisWeekEffectiveSets,
    thisWeekEasySets,
    thisWeekGoodSets,
    thisWeekHardSets,
    thisWeekLegacyLogs,
    hardRatio,
    overallLoadKind,
    overallLoadLabel,
    todayTrained,
    bodyPartStatuses,
    alerts,
  };
}
