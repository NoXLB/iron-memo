export type CalcType = 'machine' | 'barbell' | 'dumbbell';

export type Theme = 'light' | 'dark';

export type EffortLevel = 'easy' | 'good' | 'hard';

/**
 * 训练类型（与「怎么计算重量」calcType 分开）：
 * - weighted 负重（含额外负重引体），默认类型；
 * - bodyweight 自重；
 * - assisted 辅助（数值为辅助量，越少越轻松）；
 * - timed 计时（每组时长，精确到秒）。
 */
export type TrainingType = 'weighted' | 'bodyweight' | 'assisted' | 'timed';

export type GoalStatus = 'active' | 'paused' | 'ended';

/**
 * 个人训练目标：每个动作最多一个进行中 / 暂停的目标。
 * 修改目标时旧目标在昨天结束（今天按新目标重算），历史训练日保留原目标。
 */
export interface TrainingGoal {
  id: string;
  trainingType: TrainingType;
  /** weighted / assisted 使用：计重方式 */
  calcType?: CalcType;
  /** weighted / assisted 使用：单位 */
  unit?: string;
  /** weighted 目标重量 / assisted 目标辅助档位（数值，单位同 unit） */
  weight?: number;
  /** 目标组数 N（1–20） */
  setCount: number;
  /** 每组最低次数（自重/负重/辅助）或每组最短秒数（计时） */
  minValue: number;
  /** 可选下一阶段参考（更高次数 / 更长时长） */
  maxValue?: number;
  status: GoalStatus;
  /** 生效起始训练日（含） */
  startDate: string;
  /** 结束日（含）；ended 或已被修改替换的目标才有 */
  endDate?: string;
  /** 暂停区间（start 含，end 不含）；暂停期间不补算目标进度，恢复时写入 end */
  pausedPeriods?: GoalPausePeriod[];
}

export interface GoalPausePeriod {
  start: string;
  end?: string;
}

/** 单组记录：每一条严格代表 1 组，数组顺序即「第 1 组、第 2 组…」 */
export interface SetEntry {
  id: string;
  /** 缺省视为 weighted（旧版数据无此字段）；新类型写入后不可误读 */
  trainingType?: TrainingType;
  /** weighted / assisted 必填 */
  calcType?: CalcType;
  /** 规范化后的单位：kg / lb 小写，自定义单位保留原文（weighted / assisted） */
  unit?: string;
  totalWeight?: number;
  /** 仅 barbell 保存 */
  baseWeight?: number;
  /** 仅 barbell / dumbbell 保存 */
  sideWeight?: number;
  /** 可选体感：轻松 / 合适 / 吃力 */
  feeling?: EffortLevel;
  /** 可选单组次数：正整数 >= 1（weighted / assisted / bodyweight） */
  reps?: number;
  /** timed：本组时长（秒，正整数）；允许留空 */
  durationSec?: number;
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

export type DataVersion = 1 | 2 | 3;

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
  /** 可选组间计时（默认关闭）；只影响组间显示，不计入训练表现 */
  restTimerEnabled?: boolean;
}

export interface WorkoutLog {
  id: string;
  /** 本地日历日 YYYY-MM-DD */
  date: string;
  /** 缺省视为 weighted（旧版数据） */
  trainingType?: TrainingType;
  /** weighted / assisted 必填 */
  calcType?: CalcType;
  /** 规范化后的单位（weighted / assisted） */
  unit?: string;
  totalWeight?: number;
  /** 仅 barbell 保存 */
  baseWeight?: number;
  /** 仅 barbell / dumbbell 保存 */
  sideWeight?: number;
  /** timed：单条日志时长（秒）；新数据以 entries 为准 */
  durationSec?: number;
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
  /** 缺省视为 weighted（老动作不凭名称猜测） */
  trainingType?: TrainingType;
  defaultCalcType: CalcType;
  defaultUnit: string;
  createdAt: string;
  logs: WorkoutLog[];
  /** 个人训练目标历史（最多一个 active / paused）；随动作与备份一起保存 */
  goals?: TrainingGoal[];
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

/** 目标在某个训练日的进度（纯函数推导，不持久化） */
export interface GoalProgress {
  goalId: string;
  date: string;
  goalCount: number;
  /** 已确认达标的组数（最多 goalCount） */
  achievedCount: number;
  /** 计入基础目标的今日组号（1 起，按当日真实组序） */
  matchedSetNumbers: number[];
  /** 计入上限的今日组号 */
  upperSetNumbers: number[];
  done: boolean;
  upperDone: boolean;
  /** 同条件下今日真实组数 / 未填数值组数 / 其他条件组数 */
  conditionSetCount: number;
  missingCount: number;
  otherSetCount: number;
  /** 最近一组（同条件最后一组）是否吃力，用于收起进阶邀请 */
  lastSetHard: boolean;
  /** 目标条件与今日记录的重量/辅助档位不同时的已记录提示（不跨重量折算） */
  conditionMismatch: boolean;
}

/** 非负重类训练类型的最近一次表现摘要（不持久化） */
export interface TypePerformanceState {
  trainingType: TrainingType;
  /** 有记录的训练日数 */
  dayCount: number;
  lastDate: string | null;
  lastSetCount: number | null;
  /** 最近训练日：自重=单组最佳次数，计时=单组最长秒数；负重/辅助为 null */
  lastBest: number | null;
  /** 最近训练日前 3 组完整时的最少次数 / 最短秒数 */
  lastFirst3: number | null;
}

export interface DerivedExercise {
  /** 当前训练类型（缺省 weighted） */
  trainingType: TrainingType;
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
  /** 进行中的目标（active）与暂停中的目标（paused） */
  activeGoal: TrainingGoal | null;
  pausedGoal: TrainingGoal | null;
  /** 进行中目标在今天（或目标当天）的进度 */
  goalProgress: GoalProgress | null;
  /** 今日实际记组数（所有类型通用） */
  todaySetsCount: number | null;
  /** 非负重类型的最近表现摘要；负重/辅助也为通用统计 */
  typeState: TypePerformanceState;
  /** 首页卡片 / 总览 / 详情统一的提醒文案（同一动作同一理由） */
  reminderText: string | null;
  reminderKind: 'goal' | 'goal-done' | 'goal-upper' | 'increase' | 'easy' | 'returning' | 'overload' | null;
}
