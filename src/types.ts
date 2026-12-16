export type CalcType = 'machine' | 'barbell' | 'dumbbell';

export type Theme = 'light' | 'dark';

export interface Settings {
  /** 提示所需维持次数，整数且 >= 2，默认 4 */
  maintainAlertThreshold: number;
  /** 超过多少天未练后隐藏提示，整数且 >= 1，默认 30 */
  inactivityThresholdDays: number;
}

export interface WorkoutLog {
  id: string;
  /** 本地日历日 YYYY-MM-DD */
  date: string;
  calcType: CalcType;
  /** 规范化后的单位：kg / lb 小写，自定义单位保留原文 */
  unit: string;
  totalWeight: number;
  /** 仅 barbell 保存 */
  baseWeight?: number;
  /** 仅 barbell / dumbbell 保存 */
  sideWeight?: number;
}

export interface Exercise {
  id: string;
  name: string;
  bodyPart: string;
  defaultCalcType: CalcType;
  defaultUnit: string;
  createdAt: string;
  logs: WorkoutLog[];
}

export interface AppData {
  version: 1;
  settings: Settings;
  bodyParts: string[];
  exercises: Exercise[];
}

export interface ExportBackup {
  version: 1;
  exportedAt: string;
  settings: Settings & { theme: Theme };
  bodyParts: string[];
  exercises: Exercise[];
}

/** 由 logs 动态推导出的重量阶段（不持久化） */
export interface Stage {
  /** 时间正序下标，0 为最早阶段 */
  index: number;
  totalMilli: number;
  totalWeight: number;
  unit: string;
  count: number;
  startDate: string;
  endDate: string;
  /** 当前阶段最后训练日减去首个训练日的自然日差 */
  spanDays: number;
  logs: WorkoutLog[];
  /** 相对上一阶段同单位的差值（千分之一单位）；跨单位或首段为 null */
  deltaMilli: number | null;
}

export interface StageSnapshot {
  totalMilli: number;
  totalWeight: number;
  unit: string;
  count: number;
  startDate: string;
  endDate: string;
  spanDays: number;
}

export interface DerivedExercise {
  stages: Stage[];
  currentStage: Stage | null;
  hasLogs: boolean;
  trainedToday: boolean;
  /** 本地今天与最近有效训练日期的自然日差；无记录为 null */
  daysSinceLast: number | null;
  showHint: boolean;
  lastLog: WorkoutLog | null;
  currentCalcType: CalcType;
  currentUnit: string;
}
