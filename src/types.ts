export type CalcType = 'machine' | 'barbell' | 'dumbbell';

export type Theme = 'light' | 'dark';

export type EffortLevel = 'easy' | 'good' | 'hard';

/** 单组记录：每一条严格代表 1 组，数组顺序即「第 1 组、第 2 组…」 */
export interface SetEntry {
  id: string;
  calcType: CalcType;
  /** 规范化后的单位：kg / lb 小写，自定义单位保留原文 */
  unit: string;
  totalWeight: number;
  /** 仅 barbell 保存 */
  baseWeight?: number;
  /** 仅 barbell / dumbbell 保存 */
  sideWeight?: number;
  /** 可选体感：轻松 / 合适 / 吃力 */
  feeling?: EffortLevel;
  /** 可选单组次数：正整数 >= 1 */
  reps?: number;
  /** 追加逐组时由旧版无 entries 日志转换出的占位组标记；非真实补录组，删除补记组后据此还原未拆组旧日志 */
  legacyOrigin?: boolean;
}

export type Gender = 'male' | 'female';

/** 用户身体与代谢资料（全部可选；保存时至少包含一项才会写入 settings.profile） */
export interface UserProfile {
  gender?: Gender;
  /** 身高 cm，100–230 */
  heightCm?: number;
  /** 体重 kg，30–250 */
  weightKg?: number;
  /** 年龄（周岁），14–100 整数 */
  age?: number;
  /** 选填体脂率 %，4–60；与体重齐全时优先按瘦体重公式估算 */
  bodyFatPercent?: number;
  /** 选填外部设备/报告的参考基础代谢（kcal/天），600–4000 整数，仅作对照不覆盖公式 */
  referenceBmr?: number;
}

export type BodyGoal =
  | 'balanced'
  | 'fatLoss'
  | 'muscleGain'
  | 'recomp'
  | 'strength'
  | 'maintain';

export type DataVersion = 1 | 2;

/** 身体测量记录：每个本地日历日最多一条；体重与腰围至少一项 */
export interface BodyRecord {
  /** 本地日历日 YYYY-MM-DD（唯一键） */
  date: string;
  /** 体重 kg，30–250，最多一位小数 */
  weightKg?: number;
  /** 腰围 cm，30–250，最多一位小数 */
  waistCm?: number;
}

export interface Settings {
  /** 提示所需维持次数，整数且 >= 2，默认 4 */
  maintainAlertThreshold: number;
  /** 超过多少天未练后隐藏提示，整数且 >= 1，默认 30 */
  inactivityThresholdDays: number;
  /** 选填身体资料；向后兼容旧版 v1（缺省即未填写）。其中体重无测量日期，不自动计入身体记录 */
  profile?: UserProfile;
  /** 身体变化关注点偏好；缺省或 balanced 均为「综合观察」 */
  bodyGoal?: BodyGoal;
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
  /** 可选逐组明细（旧版 V1 日志无此字段，不伪造） */
  entries?: SetEntry[];
}

export interface DayRepresentative {
  calcType: CalcType;
  unit: string;
  totalMilli: number;
  totalWeight: number;
  baseWeight?: number;
  sideWeight?: number;
  feeling: EffortLevel | null;
}

export interface DaySummary {
  /** 无 entries 时为 true（旧版 V1 单条日志） */
  isLegacy: boolean;
  representative: DayRepresentative;
  /** 旧版日志无组明细时为 null */
  totalSets: number | null;
  /** 有效组数（合适 + 吃力 + 未标体感的正式组）；旧版日志为 null */
  effectiveSets: number | null;
  easySets: number;
  goodSets: number;
  hardSets: number;
  /** 比当日主力更重的「吃力」摸高试探（同单位） */
  peakHardAttempt: {
    totalMilli: number;
    totalWeight: number;
    unit: string;
  } | null;
}

export type ExerciseStatusKind = 'unrecorded' | 'returning' | 'increase' | 'overload' | 'steady';

export type HintReason = 'consecutive-easy' | 'maintain-threshold' | null;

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
  /** 含非空身体记录或非默认身体关注点时为 2，纯训练数据保持 1，避免旧客户端误读覆盖 */
  version: DataVersion;
  settings: Settings;
  bodyParts: string[];
  exercises: Exercise[];
  /** 身体测量记录（按本地日期唯一）；为空时可省略，读取方用 getBodyRecords 取空数组 */
  bodyRecords?: BodyRecord[];
}

export interface ExportBackup {
  version: DataVersion;
  exportedAt: string;
  settings: Settings & { theme: Theme };
  bodyParts: string[];
  exercises: Exercise[];
  bodyRecords?: BodyRecord[];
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
  todaySummary: DaySummary | null;
  lastDaySummary: DaySummary | null;
  isReturning: boolean;
  returnGapDays: number | null;
  statusKind: ExerciseStatusKind;
  hintReason: HintReason;
  /** 同单位历史最高总重（千分值） */
  prMilli: number | null;
  /** 当前主力相对 PR 的比值 0..1 */
  prRatio: number | null;
}
