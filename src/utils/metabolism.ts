import type { AppData, Gender, Settings, UserProfile } from '../types';
import { addCalendarDays, calendarDaysBetween } from './date';

export const GENDER_LABELS: Record<Gender, string> = {
  male: '男',
  female: '女',
};

interface NumericFieldRule {
  min: number;
  max: number;
  integer?: boolean;
  label: string;
}

export const PROFILE_NUMERIC_RULES = {
  heightCm: { min: 100, max: 230, label: '身高（cm）' },
  weightKg: { min: 30, max: 250, label: '体重（kg）' },
  age: { min: 14, max: 100, integer: true, label: '年龄（周岁）' },
  bodyFatPercent: { min: 4, max: 60, label: '体脂率（%）' },
  referenceBmr: { min: 600, max: 4000, integer: true, label: '设备参考代谢（kcal/天）' },
} as const satisfies Record<string, NumericFieldRule>;

export type ProfileNumericKey = keyof typeof PROFILE_NUMERIC_RULES;

export type FieldCheck =
  | { ok: true; value: number }
  | { ok: false; error: string };

export function validateProfileNumeric(key: ProfileNumericKey, value: unknown): FieldCheck {
  const rule: NumericFieldRule = PROFILE_NUMERIC_RULES[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: `${rule.label}必须是有效数字` };
  }
  if (rule.integer && !Number.isInteger(value)) {
    return { ok: false, error: `${rule.label}必须是整数` };
  }
  if (value < rule.min || value > rule.max) {
    return { ok: false, error: `${rule.label}需在 ${rule.min}–${rule.max} 之间` };
  }
  return { ok: true, value };
}

export function isGender(value: unknown): value is Gender {
  return value === 'male' || value === 'female';
}

/** 校验完整 profile 对象；不拒绝未知键之外的已知键组合，由调用方处理错误定位 */
export function validateUserProfile(profile: unknown): { ok: true } | { ok: false; error: string; path: string } {
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) {
    return { ok: false, error: 'settings.profile 必须是对象', path: 'settings.profile' };
  }
  const p = profile as Record<string, unknown>;
  if (p.gender !== undefined && !isGender(p.gender)) {
    return { ok: false, error: '性别只能是 "male" 或 "female"', path: 'settings.profile.gender' };
  }
  for (const key of Object.keys(PROFILE_NUMERIC_RULES) as ProfileNumericKey[]) {
    if (p[key] === undefined) continue;
    const check = validateProfileNumeric(key, p[key]);
    if (!check.ok) return { ok: false, error: check.error, path: `settings.profile.${key}` };
  }
  return { ok: true };
}

/** 剔除 undefined 字段；若所有字段都为空则返回 undefined，保证空资料不写入 settings.profile */
export function cleanUserProfile(profile?: UserProfile | null): UserProfile | undefined {
  if (!profile) return undefined;
  const next: UserProfile = {};
  if (profile.gender !== undefined) next.gender = profile.gender;
  for (const key of Object.keys(PROFILE_NUMERIC_RULES) as ProfileNumericKey[]) {
    if (profile[key] !== undefined) next[key] = profile[key];
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

// ---------------------------------------------------------------------------
// 基础代谢预测公式（单位：kcal/天）
// ---------------------------------------------------------------------------

export interface MifflinInput {
  gender: Gender;
  heightCm: number;
  weightKg: number;
  age: number;
}

/** Mifflin–St Jeor（1990）：非肥胖与肥胖成人中综合误差最小的常用公式，严格说估计的是 RMR */
export function mifflinStJeorBmr(input: MifflinInput): number {
  const base = 10 * input.weightKg + 6.25 * input.heightCm - 5 * input.age;
  return base + (input.gender === 'male' ? 5 : -161);
}

/** Katch–McArdle：基于瘦体重（去脂体重），适合有可靠体脂率或肌肉量较高的力量训练者 */
export function katchMcArdleBmr(weightKg: number, bodyFatPercent: number): number {
  const leanMassKg = weightKg * (1 - bodyFatPercent / 100);
  return 370 + 21.6 * leanMassKg;
}

/** 修订版 Harris–Benedict（1984），供设置页/详情对照参考 */
export function revisedHarrisBenedictBmr(input: MifflinInput): number {
  const base = input.gender === 'male' ? 88.362 : 447.593;
  const w = input.gender === 'male' ? 13.397 : 9.247;
  const h = input.gender === 'male' ? 4.799 : 3.098;
  const a = input.gender === 'male' ? 5.677 : 4.33;
  return base + w * input.weightKg + h * input.heightCm - a * input.age;
}

// ---------------------------------------------------------------------------
// 结合力量训练数据的多维估算
// ---------------------------------------------------------------------------

export interface TrainingActivitySummary {
  /** 近 28 天有任意训练日志的自然日数（跨动作同日去重） */
  trainingDays28: number;
  /** 近 28 天周均训练频次（trainingDays28 / 4，保留 1 位小数） */
  weeklyTrainingDays: number;
  /** 近 28 天旧版未拆组日志条数（用于提示活动系数只看训练日频次） */
  legacyLogs28: number;
  /** 由周均训练频次推导的活动系数 PAL */
  factor: number;
  factorLabel: string;
}

export type BmrFormulaKind = 'mifflin-st-jeor' | 'katch-mcardle';

export interface MetabolismSummary {
  ready: boolean;
  /** 按标准 Mifflin 路径还缺少的字段中文名；填体脂率+体重走瘦体重路径时可补齐 */
  missingLabels: string[];
  profile: UserProfile | undefined;
  bmr: number | null;
  /** 公式估算常见的 ±10% 个体误差参考区间（取整） */
  uncertaintyRange: { min: number; max: number } | null;
  formula: BmrFormulaKind | null;
  formulaLabel: string;
  leanMassKg: number | null;
  /** 四项资料齐全时给出 Mifflin 对照值 */
  mifflinBmr: number | null;
  /** 修订版 Harris–Benedict 对照值 */
  harrisBenedictBmr: number | null;
  referenceBmr: number | null;
  /** 参考值 - 当前公式值（四舍五入到整数） */
  referenceDelta: number | null;
  activity: TrainingActivitySummary;
  /** 估算每日总消耗 TDEE = BMR × 活动系数；不等于严格基础代谢 */
  tdee: number | null;
}

/** 按近 28 天周均力量训练天数映射 PAL 活动系数 */
export function activityFactorForWeeklySessions(weeklySessions: number): { factor: number; label: string } {
  if (weeklySessions < 1) return { factor: 1.2, label: '久坐少动（周均训练 <1 天）' };
  if (weeklySessions < 3) return { factor: 1.375, label: '轻度活动（周均训练 1–2 天）' };
  if (weeklySessions < 5) return { factor: 1.55, label: '中度活动（周均训练 3–4 天）' };
  if (weeklySessions < 7) return { factor: 1.725, label: '较高活动（周均训练 5–6 天）' };
  return { factor: 1.9, label: '高活动（周均训练 7 天）' };
}

export function deriveTrainingActivity(
  exercises: AppData['exercises'],
  today: string,
): TrainingActivitySummary {
  const windowStart = addCalendarDays(today, -27);
  const dates = new Set<string>();
  let legacyLogs28 = 0;
  for (const ex of exercises) {
    for (const log of ex.logs) {
      if (log.date < windowStart || log.date > today) continue;
      if (calendarDaysBetween(windowStart, log.date) < 0) continue;
      dates.add(log.date);
      if (!log.entries || log.entries.length === 0) legacyLogs28 += 1;
    }
  }
  const trainingDays28 = dates.size;
  const weeklyTrainingDays = Math.round((trainingDays28 / 4) * 10) / 10;
  const { factor, label } = activityFactorForWeeklySessions(weeklyTrainingDays);
  return {
    trainingDays28,
    weeklyTrainingDays,
    legacyLogs28,
    factor,
    factorLabel: label,
  };
}

/**
 * 纯函数推导当前基础代谢与训练相关总消耗，不落库、不缓存。
 * - 体重 + 体脂率齐全：优先 Katch–McArdle 瘦体重公式（对肌肉量差异更敏感）；
 * - 否则性别 + 身高 + 体重 + 年龄齐全：Mifflin–St Jeor；
 * - 训练频次用于估算每日总消耗 TDEE，不直接给基础代谢乘活动倍数（避免把 TDEE 误标为 BMR）。
 */
export function deriveMetabolism(
  data: Pick<AppData, 'settings' | 'exercises'>,
  today: string,
): MetabolismSummary {
  const settings: Settings = data.settings;
  const profile = cleanUserProfile(settings.profile);
  const activity = deriveTrainingActivity(data.exercises, today);

  const hasGender = profile?.gender !== undefined;
  const hasHeight = profile?.heightCm !== undefined;
  const hasWeight = profile?.weightKg !== undefined;
  const hasAge = profile?.age !== undefined;
  const hasBf = profile?.bodyFatPercent !== undefined;

  const missingLabels: string[] = [];
  if (!hasGender) missingLabels.push('性别');
  if (!hasHeight) missingLabels.push('身高');
  if (!hasWeight) missingLabels.push('体重');
  if (!hasAge) missingLabels.push('年龄');

  const mifflinReady = missingLabels.length === 0 && profile !== undefined;
  const katchReady = hasWeight && hasBf;

  let mifflinBmr: number | null = null;
  let harrisBenedictBmr: number | null = null;
  if (mifflinReady && profile?.gender && profile.heightCm !== undefined && profile.weightKg !== undefined && profile.age !== undefined) {
    const input = {
      gender: profile.gender,
      heightCm: profile.heightCm,
      weightKg: profile.weightKg,
      age: profile.age,
    };
    mifflinBmr = Math.round(mifflinStJeorBmr(input));
    harrisBenedictBmr = Math.round(revisedHarrisBenedictBmr(input));
  }

  let bmrRaw: number | null = null;
  let formula: BmrFormulaKind | null = null;
  let formulaLabel = '';
  let leanMassKg: number | null = null;

  if (katchReady && profile?.weightKg !== undefined && profile.bodyFatPercent !== undefined) {
    bmrRaw = katchMcArdleBmr(profile.weightKg, profile.bodyFatPercent);
    formula = 'katch-mcardle';
    formulaLabel = 'Katch–McArdle 瘦体重公式';
    leanMassKg = Math.round(profile.weightKg * (1 - profile.bodyFatPercent / 100) * 10) / 10;
  } else if (mifflinReady) {
    bmrRaw = mifflinStJeorBmr({
      gender: profile!.gender!,
      heightCm: profile!.heightCm!,
      weightKg: profile!.weightKg!,
      age: profile!.age!,
    });
    formula = 'mifflin-st-jeor';
    formulaLabel = 'Mifflin–St Jeor 公式';
  }

  const bmr = bmrRaw !== null ? Math.round(bmrRaw) : null;
  const uncertaintyRange =
    bmr !== null ? { min: Math.round(bmr * 0.9), max: Math.round(bmr * 1.1) } : null;
  const referenceBmr = profile?.referenceBmr ?? null;
  const referenceDelta = referenceBmr !== null && bmr !== null ? referenceBmr - bmr : null;
  const tdee = bmr !== null ? Math.round(bmr * activity.factor) : null;

  return {
    ready: bmr !== null,
    missingLabels,
    profile,
    bmr,
    uncertaintyRange,
    formula,
    formulaLabel,
    leanMassKg,
    mifflinBmr,
    harrisBenedictBmr,
    referenceBmr,
    referenceDelta,
    activity,
    tdee,
  };
}
