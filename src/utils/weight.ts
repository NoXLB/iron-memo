import type { CalcType } from '../types';

export const CALC_TYPES: CalcType[] = ['machine', 'barbell', 'dumbbell'];

export const CALC_TYPE_LABELS: Record<CalcType, string> = {
  machine: '固定器械',
  barbell: '杠铃',
  dumbbell: '哑铃',
};

/** 各计重类型可选单位；自定义单位仅固定器械允许 */
export const UNIT_PRESETS: Record<CalcType, string[]> = {
  machine: ['kg', 'lb', '片'],
  barbell: ['kg', 'lb'],
  dumbbell: ['kg', 'lb'],
};

export function isCalcType(value: unknown): value is CalcType {
  return value === 'machine' || value === 'barbell' || value === 'dumbbell';
}

/** 单位去首尾空白，kg / lb 统一小写，其他自定义单位保留原文 */
export function normalizeUnit(unit: string): string {
  const trimmed = unit.trim();
  const lower = trimmed.toLowerCase();
  return lower === 'kg' || lower === 'lb' ? lower : trimmed;
}

export function isUnitAllowedForType(calcType: CalcType, unit: string): boolean {
  if (calcType === 'machine') return unit.length > 0;
  return unit === 'kg' || unit === 'lb';
}

/** 浮点 JSON 数字转千分之一整数（仅用于已经校验过的值） */
export function weightToMilli(weight: number): number {
  return Math.round(weight * 1000);
}

export function milliToNumber(milli: number): number {
  return milli / 1000;
}

/** 展示重量：去掉末尾无意义的零（整数千分之一运算，不引入浮点误差） */
export function formatWeightMilli(milli: number): string {
  if (!Number.isFinite(milli)) return '0';
  const rounded = Math.round(milli);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const integer = Math.floor(abs / 1000);
  const fraction = abs % 1000;
  if (fraction === 0) return `${sign}${integer}`;
  return `${sign}${integer}.${String(fraction).padStart(3, '0').replace(/0+$/, '')}`;
}

export type MilliParseResult = { ok: true; milli: number } | { ok: false; error: string };

/**
 * 解析输入框中的十进制重量字符串为千分之一整数。
 * 拒绝空值、负数、非有限/非数字、超过三位小数。
 */
export function parseDecimalToMilli(
  raw: string,
  options: { allowZero?: boolean; label?: string } = {},
): MilliParseResult {
  const { allowZero = false, label = '重量' } = options;
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: false, error: `${label}不能为空` };
  if (/^[-−]/.test(text)) return { ok: false, error: `${label}不能为负数` };
  if (!/^\+?(\d+(\.\d*)?|\.\d+)$/.test(text)) {
    return { ok: false, error: `${label}必须是有效数字` };
  }
  const unsigned = text.replace(/^\+/, '');
  const [intRaw, fracRaw = ''] = unsigned.split('.');
  if (fracRaw.length > 3) return { ok: false, error: `${label}最多保留三位小数` };
  const intPart = intRaw === '' ? 0 : Number(intRaw);
  const fracPart = Number((fracRaw + '000').slice(0, 3));
  const milli = intPart * 1000 + fracPart;
  if (!Number.isSafeInteger(milli)) return { ok: false, error: `${label}数值过大` };
  if (!allowZero && milli <= 0) return { ok: false, error: `${label}必须大于 0` };
  return { ok: true, milli };
}

/**
 * 校验 JSON 数字重量并转为千分之一整数。
 * 浮点误差（如 0.1 + 0.2）在 1e-6 容差内被接受并四舍五入到整数。
 */
export function numberToMilli(
  value: unknown,
  options: { allowZero?: boolean; label?: string } = {},
): MilliParseResult {
  const { allowZero = false, label = '重量' } = options;
  if (typeof value !== 'number') return { ok: false, error: `${label}必须是数字` };
  if (!Number.isFinite(value)) return { ok: false, error: `${label}必须是有限数字` };
  if (value < 0) return { ok: false, error: `${label}不能为负数` };
  const scaled = value * 1000;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) {
    return { ok: false, error: `${label}最多保留三位小数` };
  }
  if (!Number.isSafeInteger(rounded)) return { ok: false, error: `${label}数值过大` };
  if (!allowZero && rounded <= 0) return { ok: false, error: `${label}必须大于 0` };
  return { ok: true, milli: rounded };
}

export interface BuiltLogFields {
  calcType: CalcType;
  unit: string;
  totalWeight: number;
  baseWeight?: number;
  sideWeight?: number;
}

export type BuildLogFieldsResult =
  | { ok: true; fields: BuiltLogFields; totalMilli: number }
  | { ok: false; errors: string[] };

export interface WeightStringValues {
  weight?: string;
  baseWeight?: string;
  sideWeight?: string;
}

/** 从已校验的配重还原输入值，保留杠铃空杆和单边重量。 */
export function weightToInputs(source: {
  calcType?: CalcType;
  totalWeight?: number;
  baseWeight?: number;
  sideWeight?: number;
}): WeightStringValues {
  const format = (value: number) => formatWeightMilli(weightToMilli(value));
  const calcType: CalcType = source.calcType ?? 'machine';
  if (calcType === 'machine') return { weight: format(source.totalWeight ?? 0) };
  const sideWeight = format(source.sideWeight ?? 0);
  return calcType === 'barbell'
    ? { baseWeight: format(source.baseWeight ?? 0), sideWeight }
    : { sideWeight };
}

/**
 * 表单/写入共用：校验单位与各分项，以千分之一整数计算总重。
 * 只输出当前计重类型相关的分项字段，切换类型后不保留无关字段。
 */
export function buildLogFields(
  calcType: CalcType,
  rawUnit: string,
  values: WeightStringValues,
): BuildLogFieldsResult {
  if (!isCalcType(calcType)) return { ok: false, errors: ['计重类型无效'] };
  const errors: string[] = [];
  const unit = normalizeUnit(String(rawUnit ?? ''));
  if (unit === '') {
    errors.push('请输入单位');
  } else if (!isUnitAllowedForType(calcType, unit)) {
    errors.push(`${CALC_TYPE_LABELS[calcType]}仅支持 kg 或 lb 单位`);
  }

  let totalMilli = 0;
  let baseMilli = 0;
  let sideMilli = 0;

  if (calcType === 'machine') {
    const weight = parseDecimalToMilli(values.weight ?? '', { label: '重量' });
    if (!weight.ok) errors.push(weight.error);
    else totalMilli = weight.milli;
  } else if (calcType === 'barbell') {
    const base = parseDecimalToMilli(values.baseWeight ?? '', {
      allowZero: true,
      label: '空杆重量',
    });
    const side = parseDecimalToMilli(values.sideWeight ?? '', {
      allowZero: true,
      label: '单边重量',
    });
    if (!base.ok) errors.push(base.error);
    if (!side.ok) errors.push(side.error);
    if (base.ok && side.ok) {
      baseMilli = base.milli;
      sideMilli = side.milli;
      totalMilli = baseMilli + sideMilli * 2;
      if (totalMilli <= 0) errors.push('总重必须大于 0');
    }
  } else {
    const side = parseDecimalToMilli(values.sideWeight ?? '', {
      allowZero: true,
      label: '单边重量',
    });
    if (!side.ok) errors.push(side.error);
    else {
      sideMilli = side.milli;
      totalMilli = sideMilli * 2;
      if (totalMilli <= 0) errors.push('总重必须大于 0');
    }
  }

  if (!Number.isSafeInteger(totalMilli)) errors.push('总重数值过大');
  if (errors.length > 0) return { ok: false, errors };
  const fields: BuiltLogFields = {
    calcType,
    unit,
    totalWeight: milliToNumber(totalMilli),
  };
  if (calcType === 'barbell') {
    fields.baseWeight = milliToNumber(baseMilli);
    fields.sideWeight = milliToNumber(sideMilli);
  } else if (calcType === 'dumbbell') {
    fields.sideWeight = milliToNumber(sideMilli);
  }
  return { ok: true, fields, totalMilli };
}

export interface FormulaSource {
  calcType?: CalcType;
  baseWeight?: number;
  sideWeight?: number;
}

/** 首页第二行左侧的紧凑公式 */
export function formulaCompact(log: FormulaSource): string {
  if (log.calcType === 'machine' || log.calcType === undefined) return '固定器械';
  if (log.calcType === 'barbell') {
    const base = formatWeightMilli(weightToMilli(log.baseWeight ?? 0));
    const side = formatWeightMilli(weightToMilli(log.sideWeight ?? 0));
    return `${base}+${side}×2`;
  }
  const side = formatWeightMilli(weightToMilli(log.sideWeight ?? 0));
  return `${side}×2`;
}

/** 详情页的完整配重公式 */
export function formulaLong(log: FormulaSource): string {
  if (log.calcType === 'machine' || log.calcType === undefined) return '固定器械';
  if (log.calcType === 'barbell') {
    const base = formatWeightMilli(weightToMilli(log.baseWeight ?? 0));
    const side = formatWeightMilli(weightToMilli(log.sideWeight ?? 0));
    return `空杆 ${base} + 单边 ${side} × 2`;
  }
  const side = formatWeightMilli(weightToMilli(log.sideWeight ?? 0));
  return `单边 ${side} × 2`;
}

/** 带符号重量差，如 +2.5 / −5（减号使用 U+2212）；单位另附 */
export function formatSignedWeight(milli: number): string {
  if (milli > 0) return `+${formatWeightMilli(milli)}`;
  if (milli < 0) return `−${formatWeightMilli(Math.abs(milli))}`;
  return '0';
}
