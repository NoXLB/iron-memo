const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 校验 YYYY-MM-DD 是否为真实存在的公历日历日（拒绝 2026-02-30 等） */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 返回日历日期 b 减 a 的有符号自然日数。
 * 两个日期先映射到固定 UTC 零点，因此不受夏令时影响。
 */
export function calendarDaysBetween(a: string, b: string): number {
  if (!isValidDateString(a) || !isValidDateString(b)) {
    throw new Error('calendarDaysBetween 需要有效的 YYYY-MM-DD 日历日期');
  }
  const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);
  return (midnight(b) - midnight(a)) / 86_400_000;
}

/** 把 Date 对象按本地年/月/日格式化为 YYYY-MM-DD */
export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${month}-${day}`;
}

/** 读取本地今天（不经过 UTC 换算） */
export function localToday(now: Date = new Date()): string {
  return formatLocalDate(now);
}

/** 本地日期紧凑格式 YYYYMMDD，用于备份文件名 */
export function compactLocalDate(now: Date = new Date()): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

/** 日历日加减（按公历日期计算，不依赖运行时时区） */
export function addCalendarDays(date: string, days: number): string {
  if (!isValidDateString(date)) throw new Error('无效日期');
  const [year, month, day] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(
    2,
    '0',
  )}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** 距离下一个本地午夜的毫秒数（用于跨午夜重算） */
export function msUntilNextLocalMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return Math.max(1, next.getTime() - now.getTime());
}

export type DateValidation = { ok: true } | { ok: false; error: string };

/** 训练日期表单校验：必填、真实日期、拒绝未来日期 */
export function validateTrainingDate(date: string, today: string): DateValidation {
  if (typeof date !== 'string' || date.trim() === '') {
    return { ok: false, error: '请选择训练日期' };
  }
  if (!isValidDateString(date)) {
    return { ok: false, error: '训练日期无效，请使用 YYYY-MM-DD 格式的真实日期' };
  }
  if (isValidDateString(today) && date > today) {
    return { ok: false, error: `训练日期不能晚于今天（${today}）` };
  }
  return { ok: true };
}
