import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  calendarDaysBetween,
  formatLocalDate,
  isValidDateString,
  localToday,
  msUntilNextLocalMidnight,
  validateTrainingDate,
} from '../date';
import {
  buildLogFields,
  formatSignedWeight,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  normalizeUnit,
  numberToMilli,
  parseDecimalToMilli,
  weightToMilli,
} from '../weight';
import {
  ALL_PARTS,
  DEFAULT_BODY_PARTS,
  DEFAULT_SETTINGS,
  OVERVIEW_TAB,
  addBodyPart,
  appendSetsToDay,
  buildChartRuns,
  countLogs,
  createExercise,
  createInitialData,
  deleteBodyPart,
  deleteExercise,
  deleteLog,
  deleteSetEntries,
  deriveDayRepresentative,
  deriveDaySummary,
  deriveExercise,
  deriveStages,
  filterExercises,
  formatFrequencySummary,
  formatRelativeTrainingTime,
  formatStageChain,
  formatStageDelta,
  quickMaintain,
  renameBodyPart,
  renameExercise,
  resolveActivePart,
  saveLog,
  showIncreaseHint,
  simulateLogDraft,
  syncLogRepresentative,
  trainingFieldsEqual,
  updateSetEntry,
  updateSettings,
  validateInactivityThreshold,
  validateMaintainThreshold,
  type LogDraftInput,
} from '../workout';
import { kgSeries, makeBarbellLog, makeData, makeDumbbellLog, makeExercise, makeLog, TODAY } from '../../test/fixtures';
import type { AppData, CalcType, Exercise, SetEntry, WorkoutLog } from '../../types';

const settings = DEFAULT_SETTINGS;

function derive(logs: WorkoutLog[], dataSettings = settings) {
  return deriveExercise(makeExercise(logs), TODAY, dataSettings);
}

function stableFactory() {
  let n = 0;
  return (prefix: string) => {
    n += 1;
    return `${prefix}_fixed_${n}`;
  };
}

function baseInput(overrides: Partial<LogDraftInput> = {}): LogDraftInput {
  return {
    exerciseId: 'ex_test',
    date: TODAY,
    calcType: 'machine',
    unit: 'kg',
    values: { weight: '45' },
    today: TODAY,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 基础：日期、计重、校验
// ---------------------------------------------------------------------------
describe('日期纯函数', () => {
  it('calendarDaysBetween 按固定 UTC 零点计算自然日差（不受夏令时影响）', () => {
    expect(calendarDaysBetween('2026-12-16', '2026-12-16')).toBe(0);
    expect(calendarDaysBetween('2026-11-16', '2026-12-16')).toBe(30);
    expect(calendarDaysBetween('2026-12-16', '2026-11-16')).toBe(-30);
    expect(calendarDaysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(calendarDaysBetween('2026-11-01', '2026-12-16')).toBe(45);
    expect(calendarDaysBetween('2026-02-28', '2026-03-01')).toBe(1);
    expect(() => calendarDaysBetween('2026-02-30', '2026-03-01')).toThrow();
  });

  it('isValidDateString 拒绝无效日期与错误格式', () => {
    expect(isValidDateString('2026-12-16')).toBe(true);
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2024-02-29')).toBe(true);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('2026-1-1')).toBe(false);
    expect(isValidDateString('2026-12-16T00:00:00Z')).toBe(false);
    expect(isValidDateString(null)).toBe(false);
  });

  it('localToday 取本地年月日而非 UTC', () => {
    // 本地 2026-12-16 00:05（若用 UTC 会得到前一天）
    expect(localToday(new Date(2026, 11, 16, 0, 5, 0))).toBe('2026-12-16');
    expect(formatLocalDate(new Date(2026, 0, 5, 23, 59, 59))).toBe('2026-01-05');
  });

  it('validateTrainingDate 拒绝空值、无效日期与未来日期，允许补录', () => {
    expect(validateTrainingDate('', TODAY)).toEqual({ ok: false, error: '请选择训练日期' });
    expect(validateTrainingDate('2026-02-30', TODAY).ok).toBe(false);
    expect(validateTrainingDate('2026-12-17', TODAY)).toMatchObject({ ok: false });
    expect(validateTrainingDate('2026-12-16', TODAY).ok).toBe(true);
    expect(validateTrainingDate('2025-01-01', TODAY).ok).toBe(true);
  });

  it('addCalendarDays 与跨午夜毫秒数', () => {
    expect(addCalendarDays('2026-12-16', 1)).toBe('2026-12-17');
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2026-03-01', -1)).toBe('2026-02-28');
    const now = new Date(2026, 11, 16, 23, 59, 30, 0);
    expect(msUntilNextLocalMidnight(now)).toBe(30_000);
  });
});

describe('重量与单位：千分之一整数运算与输入校验', () => {
  it('parseDecimalToMilli 精确解析并拒绝非法输入', () => {
    expect(parseDecimalToMilli('47.5')).toEqual({ ok: true, milli: 47500 });
    expect(parseDecimalToMilli('0.1')).toEqual({ ok: true, milli: 100 });
    expect(parseDecimalToMilli('0.001')).toEqual({ ok: true, milli: 1 });
    expect(parseDecimalToMilli(' 12.50 ')).toEqual({ ok: true, milli: 12500 });
    expect(parseDecimalToMilli('0', { allowZero: true })).toEqual({ ok: true, milli: 0 });
    expect(parseDecimalToMilli('0').ok).toBe(false);
    expect(parseDecimalToMilli('-1').ok).toBe(false);
    expect(parseDecimalToMilli('abc').ok).toBe(false);
    expect(parseDecimalToMilli('Infinity').ok).toBe(false);
    expect(parseDecimalToMilli('NaN').ok).toBe(false);
    expect(parseDecimalToMilli('').ok).toBe(false);
    expect(parseDecimalToMilli('1.2345').ok).toBe(false);
    expect(parseDecimalToMilli('1.234').ok).toBe(true);
  });

  it('numberToMilli 校验 JSON 数字：负数/非有限/超过三位小数被拒绝', () => {
    expect(numberToMilli(47.5)).toEqual({ ok: true, milli: 47500 });
    expect(numberToMilli(0.3, { allowZero: true })).toEqual({ ok: true, milli: 300 });
    expect(numberToMilli(1.2345).ok).toBe(false);
    expect(numberToMilli(-2).ok).toBe(false);
    expect(numberToMilli(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(numberToMilli('45').ok).toBe(false);
    expect(numberToMilli(0).ok).toBe(false);
    expect(numberToMilli(0, { allowZero: true }).ok).toBe(true);
  });

  it('避免浮点误差：0.1 + 0.2 千分之一整数比较精确', () => {
    const barbell = buildLogFields('barbell', 'kg', { baseWeight: '0.1', sideWeight: '0.1' });
    expect(barbell.ok).toBe(true);
    if (barbell.ok) {
      expect(barbell.totalMilli).toBe(300);
      expect(barbell.fields.totalWeight).toBe(0.3);
      expect(barbell.fields.baseWeight).toBe(0.1);
      expect(barbell.fields.sideWeight).toBe(0.1);
    }
    const a = makeLog('2026-12-01', 0.3, 'kg', 'machine');
    const b = makeLog('2026-12-02', 0.1 + 0.2, 'kg', 'machine');
    expect(deriveStages([a, b])).toHaveLength(1);
  });

  it('formatWeightMilli 去掉无意义末尾零，formatSignedWeight 带符号', () => {
    expect(formatWeightMilli(45000)).toBe('45');
    expect(formatWeightMilli(47500)).toBe('47.5');
    expect(formatWeightMilli(12340)).toBe('12.34');
    expect(formatWeightMilli(1001)).toBe('1.001');
    expect(formatWeightMilli(0)).toBe('0');
    expect(formatWeightMilli(-5000)).toBe('-5');
    expect(formatSignedWeight(2500)).toBe('+2.5');
    expect(formatSignedWeight(-5000)).toBe('−5'); // U+2212 减号，不是 ASCII hyphen
    expect(formatSignedWeight(-5000).charCodeAt(0)).toBe(0x2212);
    expect(formatSignedWeight(0)).toBe('0');
    expect(weightToMilli(0.1 + 0.2)).toBe(300);
  });

  it('buildLogFields 按类型计算总重并仅输出相关分项', () => {
    const machine = buildLogFields('machine', ' 片 ', { weight: '3', baseWeight: '99', sideWeight: '99' });
    expect(machine).toMatchObject({
      ok: true,
      totalMilli: 3000,
      fields: { calcType: 'machine', unit: '片', totalWeight: 3 },
    });
    if (machine.ok) {
      expect(machine.fields).not.toHaveProperty('baseWeight');
      expect(machine.fields).not.toHaveProperty('sideWeight');
    }

    const barbell = buildLogFields('barbell', ' KG ', { baseWeight: '0', sideWeight: '15' });
    expect(barbell).toMatchObject({
      ok: true,
      totalMilli: 30000,
      fields: { calcType: 'barbell', unit: 'kg', totalWeight: 30, baseWeight: 0, sideWeight: 15 },
    });
    const dumbbell = buildLogFields('dumbbell', 'kg', { sideWeight: '7.5', baseWeight: '99', weight: '99' });
    expect(dumbbell).toMatchObject({
      ok: true,
      totalMilli: 15000,
      fields: { calcType: 'dumbbell', unit: 'kg', totalWeight: 15, sideWeight: 7.5 },
    });
    if (dumbbell.ok) expect(dumbbell.fields).not.toHaveProperty('baseWeight');
  });

  it('buildLogFields 拒绝非法单位、空值与非法重量', () => {
    expect(buildLogFields('barbell', '片', { baseWeight: '20', sideWeight: '10' }).ok).toBe(false);
    expect(buildLogFields('dumbbell', 'kg', { sideWeight: '0' }).ok).toBe(false);
    expect(buildLogFields('barbell', 'kg', { baseWeight: '0', sideWeight: '0' }).ok).toBe(false);
    expect(buildLogFields('barbell', 'kg', { baseWeight: '', sideWeight: '10' }).ok).toBe(false);
    expect(buildLogFields('machine', '', { weight: '10' }).ok).toBe(false);
    expect(buildLogFields('machine', 'kg', { weight: '-3' }).ok).toBe(false);
    expect(buildLogFields('machine', 'kg', { weight: '1.2345' }).ok).toBe(false);
    const custom = buildLogFields('machine', ' 格 ', { weight: '2' });
    expect(custom.ok && custom.fields.unit).toBe('格');
  });

  it('normalizeUnit 统一 kg/lb 小写，自定义单位保留原文', () => {
    expect(normalizeUnit(' KG ')).toBe('kg');
    expect(normalizeUnit('Lb')).toBe('lb');
    expect(normalizeUnit(' 片 ')).toBe('片');
    expect(normalizeUnit('Kg/片')).toBe('Kg/片');
  });

  it('公式展示：紧凑与完整两种格式', () => {
    const barbell = makeBarbellLog('2026-12-10', 20, 12.5);
    expect(formulaCompact(barbell)).toBe('20+12.5×2');
    expect(formulaLong(barbell)).toBe('空杆 20 + 单边 12.5 × 2');
    const dumbbell = makeDumbbellLog('2026-12-10', 7.5);
    expect(formulaCompact(dumbbell)).toBe('7.5×2');
    expect(formulaLong(dumbbell)).toBe('单边 7.5 × 2');
    const machine = makeLog('2026-12-10', 3, '片', 'machine');
    expect(formulaCompact(machine)).toBe('固定器械');
    expect(formulaLong(machine)).toBe('固定器械');
  });
});

// ---------------------------------------------------------------------------
// 阶段推导
// ---------------------------------------------------------------------------
describe('阶段推导（从 logs 单一真相动态计算）', () => {
  it('初始数据：仅四个内置部位、零动作、默认阈值 4/30', () => {
    const data = createInitialData();
    expect(data.version).toBe(1);
    expect(data.bodyParts).toEqual(['胸', '肩', '背', '腹']);
    expect(data.bodyParts).toEqual([...DEFAULT_BODY_PARTS]);
    expect(data.exercises).toEqual([]);
    expect(data.settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30 });
  });

  it('同重同单位相邻合并：首条计 1 次，间隔长也不拆段', () => {
    const d = derive(kgSeries(['2026-10-01', '2026-11-01', '2026-12-01', '2026-12-15']));
    expect(d.stages).toHaveLength(1);
    expect(d.currentStage).toMatchObject({
      count: 4,
      startDate: '2026-10-01',
      endDate: '2026-12-15',
      spanDays: 75,
      totalWeight: 45,
      unit: 'kg',
    });
    expect(d.daysSinceLast).toBe(1);
    expect(d.hasLogs).toBe(true);
    expect(d.trainedToday).toBe(false);
  });

  it('重量或单位变化开启新阶段；先升后降回原值形成第三段', () => {
    const logs = [
      makeLog('2026-12-10', 40),
      makeLog('2026-12-12', 45),
      makeLog('2026-12-16', 40),
    ];
    const stages = deriveStages(logs);
    expect(stages.map((s) => [s.totalWeight, s.count, s.startDate, s.endDate, s.spanDays])).toEqual([
      [40, 1, '2026-12-10', '2026-12-10', 0],
      [45, 1, '2026-12-12', '2026-12-12', 0],
      [40, 1, '2026-12-16', '2026-12-16', 0],
    ]);
    expect(stages[0].deltaMilli).toBeNull();
    expect(stages[1].deltaMilli).toBe(5000);
    expect(stages[2].deltaMilli).toBe(-5000);
    expect(formatStageDelta(stages[2])).toBe('−5 kg');
    expect(formatStageDelta(stages[2])?.charCodeAt(0)).toBe(0x2212);
  });

  it('输入顺序打乱仍按日期升序推导；同日写入顺序作为次序', () => {
    const logs = [
      makeLog('2026-12-16', 45),
      makeLog('2026-12-10', 45),
      makeLog('2026-12-13', 45),
    ];
    const d = derive(logs);
    expect(d.currentStage).toMatchObject({ count: 3, startDate: '2026-12-10', endDate: '2026-12-16', spanDays: 6 });
  });

  it('数值相同但单位变化也开启新段，且不跨单位计算差值', () => {
    const stages = deriveStages([
      makeLog('2026-12-01', 45, 'kg'),
      makeLog('2026-12-02', 45, 'lb'),
      makeLog('2026-12-03', 3, '片'),
    ]);
    expect(stages).toHaveLength(3);
    expect(stages.map((s) => s.unit)).toEqual(['kg', 'lb', '片']);
    expect(stages.every((s) => s.deltaMilli === null)).toBe(true);
    expect(stages.every((s) => formatStageDelta(s) === null)).toBe(true);
  });

  it('总重相同但计重类型或配重拆分变化时保留明细并合并为同阶段', () => {
    // T10: 20+12.5×2 与 15+15×2 均为 45 kg → 同一阶段，每次明细保留
    const first = makeBarbellLog('2026-12-10', 20, 12.5);
    const second = makeBarbellLog('2026-12-12', 15, 15);
    const d = derive([first, second]);
    expect(d.stages).toHaveLength(1);
    expect(d.currentStage?.count).toBe(2);
    expect(d.currentStage?.logs.map((l) => [l.baseWeight, l.sideWeight])).toEqual([
      [20, 12.5],
      [15, 15],
    ]);
  });

  it('formatRelativeTrainingTime / formatFrequencySummary 统一次数与时间格式', () => {
    expect(formatRelativeTrainingTime(null)).toBe('');
    expect(formatRelativeTrainingTime(0)).toBe('今天');
    expect(formatRelativeTrainingTime(1)).toBe('1 天前');
    expect(formatRelativeTrainingTime(45)).toBe('45 天前');
    expect(formatFrequencySummary({ currentStage: null, daysSinceLast: null, hasLogs: false })).toBe('未记录');
    const d3 = derive(kgSeries(['2026-12-14', '2026-12-15', '2026-12-16']));
    expect(formatFrequencySummary(d3)).toBe('维持 3 次 · 今天');
    const d1 = derive(kgSeries(['2026-11-01']));
    expect(formatFrequencySummary(d1)).toBe('1 次 · 45 天前');
  });
});

// ---------------------------------------------------------------------------
// 加重提示双条件（A01–A10）
// ---------------------------------------------------------------------------
describe('A01–A10 加重提示与长期搁置（本地今天固定 2026-12-16，默认 4 次 / 30 天）', () => {
  it('A01: 12 月 10、13、16 日各一次 45 kg → 3 次，今日绿点亮，无加重提示', () => {
    const d = derive(kgSeries(['2026-12-10', '2026-12-13', '2026-12-16']));
    expect(d.currentStage).toMatchObject({ count: 3, startDate: '2026-12-10', spanDays: 6 });
    expect(d.trainedToday).toBe(true);
    expect(d.daysSinceLast).toBe(0);
    expect(d.showHint).toBe(false);
    expect(formatFrequencySummary(d)).toBe('维持 3 次 · 今天');
  });

  it('A02: 12 月 7、10、13、16 日各一次 45 kg → 4 次，跨度 9 天，今日绿点与加重提示同时出现', () => {
    const d = derive(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16']));
    expect(d.currentStage).toMatchObject({ count: 4, startDate: '2026-12-07', endDate: '2026-12-16', spanDays: 9 });
    expect(d.trainedToday).toBe(true);
    expect(d.showHint).toBe(true);
    expect(d.daysSinceLast).toBe(0);
    expect(formatFrequencySummary(d)).toBe('维持 4 次 · 今天');
  });

  it('A03: 11 月 7、10、13、16 日各一次 45 kg → 30 天前有提示；跨到 12 月 17 日 31 天前提示消失，次数/跨度/日志不变', () => {
    const logs = kgSeries(['2026-11-07', '2026-11-10', '2026-11-13', '2026-11-16']);
    const before = derive(logs);
    expect(before.currentStage).toMatchObject({ count: 4, startDate: '2026-11-07', endDate: '2026-11-16', spanDays: 9 });
    expect(before.daysSinceLast).toBe(30);
    expect(before.showHint).toBe(true);
    expect(formatFrequencySummary(before)).toBe('维持 4 次 · 30 天前');

    const after = deriveExercise(makeExercise(logs), '2026-12-17', settings);
    expect(after.currentStage).toMatchObject({ count: 4, startDate: '2026-11-07', endDate: '2026-11-16', spanDays: 9 });
    expect(after.daysSinceLast).toBe(31);
    expect(after.showHint).toBe(false);
    expect(after.stages[0].logs).toHaveLength(4);
    expect(formatFrequencySummary(after)).toBe('维持 4 次 · 31 天前');
  });

  it('A04: 11 月 6、9、12、15 日初始数据 → 4 次、31 天前无提示；搁置阈值改 45 天立即恢复，刷新后仍显示', () => {
    const logs = kgSeries(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    const initial = derive(logs);
    expect(initial.currentStage?.count).toBe(4);
    expect(initial.daysSinceLast).toBe(31);
    expect(initial.showHint).toBe(false);
    expect(formatFrequencySummary(initial)).toBe('维持 4 次 · 31 天前');

    const data = makeData([makeExercise(logs)]);
    const updated = updateSettings(data, { maintainAlertThreshold: 4, inactivityThresholdDays: 45 });
    expect(updated.settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 45 });
    expect(deriveExercise(updated.exercises[0], TODAY, updated.settings).showHint).toBe(true);
    // 原始数据不被修改
    expect(data.settings.inactivityThresholdDays).toBe(30);
    // 边界：恰好 45 天显示，46 天隐藏
    expect(showIncreaseHint({ count: 4, lastDate: '2026-11-01' }, TODAY, updated.settings)).toBe(true);
    expect(showIncreaseHint({ count: 4, lastDate: '2026-10-31' }, TODAY, updated.settings)).toBe(false);
  });

  it('A05: 中断 31 天后今天以 45 kg 维持 → 5 次、今天、进入回归适应期不误催加重；撤销后恢复 4 次、31 天前', () => {
    const logs = kgSeries(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    const data = makeData([makeExercise(logs, { id: 'ex_a' })]);
    const maintained = quickMaintain(data, 'ex_a', TODAY, stableFactory());
    expect(maintained.status).toBe('saved');
    if (maintained.status !== 'saved') return;
    expect(maintained.count).toBe(5);
    expect(maintained.log.date).toBe(TODAY);
    expect(maintained.log.totalWeight).toBe(45);
    const afterMaintain = deriveExercise(maintained.data.exercises[0], TODAY, settings);
    expect(afterMaintain.currentStage).toMatchObject({ count: 5, startDate: '2026-11-06', spanDays: 40 });
    expect(afterMaintain.trainedToday).toBe(true);
    expect(afterMaintain.isReturning).toBe(true);
    expect(afterMaintain.returnGapDays).toBe(31);
    expect(afterMaintain.statusKind).toBe('returning');
    expect(afterMaintain.showHint).toBe(false);

    const revoked = deleteLog(maintained.data, 'ex_a', maintained.log.id);
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    const afterRevoke = deriveExercise(revoked.data.exercises[0], TODAY, settings);
    expect(afterRevoke.currentStage).toMatchObject({ count: 4, startDate: '2026-11-06', spanDays: 9 });
    expect(afterRevoke.daysSinceLast).toBe(31);
    expect(afterRevoke.showHint).toBe(false);
    expect(afterRevoke.trainedToday).toBe(false);
  });

  it('A06: 今天改为 47.5 kg → 新阶段 1 次，绿点显示，无提示；旧阶段 4 次仍可查', () => {
    const logs = kgSeries(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    const data = makeData([makeExercise(logs, { id: 'ex_a' })]);
    const saved = saveLog(data, baseInput({ exerciseId: 'ex_a', values: { weight: '47.5' } }));
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') return;
    const d = deriveExercise(saved.data.exercises[0], TODAY, settings);
    expect(d.stages).toHaveLength(2);
    expect(d.stages[0]).toMatchObject({ totalWeight: 45, count: 4, startDate: '2026-11-06' });
    expect(d.currentStage).toMatchObject({ totalWeight: 47.5, count: 1, startDate: TODAY, spanDays: 0 });
    expect(d.trainedToday).toBe(true);
    expect(d.showHint).toBe(false);
    expect(formatStageDelta(d.currentStage!)).toBe('+2.5 kg');
  });

  it('A07: 今天补录 11 月 16 日 45 kg → 5 次、30 天前、显示提示但无今日绿点；删除补录后回到 4 次、31 天前、隐藏提示', () => {
    const logs = kgSeries(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    const data = makeData([makeExercise(logs, { id: 'ex_a' })]);
    const backfill = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', date: '2026-11-16', values: { weight: '45' } }),
    );
    expect(backfill.status).toBe('saved');
    if (backfill.status !== 'saved') return;
    const afterBackfill = deriveExercise(backfill.data.exercises[0], TODAY, settings);
    expect(afterBackfill.currentStage).toMatchObject({ count: 5, startDate: '2026-11-06', endDate: '2026-11-16', spanDays: 10 });
    expect(afterBackfill.daysSinceLast).toBe(30);
    expect(afterBackfill.showHint).toBe(true);
    expect(afterBackfill.trainedToday).toBe(false);

    const removed = deleteLog(backfill.data, 'ex_a', backfill.logId);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const afterDelete = deriveExercise(removed.data.exercises[0], TODAY, settings);
    expect(afterDelete.currentStage).toMatchObject({ count: 4, endDate: '2026-11-15', spanDays: 9 });
    expect(afterDelete.daysSinceLast).toBe(31);
    expect(afterDelete.showHint).toBe(false);
    expect(afterDelete.trainedToday).toBe(false);
  });

  it('A08: 10/1、11/1、12/1、12/15 各一次 45 kg → 4 次、1 天前、显示提示；跨度超过 30 天不影响判断', () => {
    const d = derive(kgSeries(['2026-10-01', '2026-11-01', '2026-12-01', '2026-12-15']));
    expect(d.currentStage).toMatchObject({ count: 4, startDate: '2026-10-01', endDate: '2026-12-15', spanDays: 75 });
    expect(d.daysSinceLast).toBe(1);
    expect(d.showHint).toBe(true);
    expect(formatFrequencySummary(d)).toBe('维持 4 次 · 1 天前');
  });

  it('A09: 搁置阈值 45 天，末条从 11 月 1 日改至 10 月 31 日 → D 45→46，提示显示→隐藏', () => {
    const logs = kgSeries(['2026-09-20', '2026-09-25', '2026-09-28', '2026-11-01']);
    const data = makeData([makeExercise(logs, { id: 'ex_a' })], {
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 45 },
    });
    const before = deriveExercise(data.exercises[0], TODAY, data.settings);
    expect(before.daysSinceLast).toBe(45);
    expect(before.showHint).toBe(true);

    const last = data.exercises[0].logs[3];
    const moved = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', logId: last.id, date: '2026-10-31', values: { weight: '45' } }),
    );
    expect(moved.status).toBe('saved');
    if (moved.status !== 'saved') return;
    expect(moved.logId).toBe(last.id);
    const after = deriveExercise(moved.data.exercises[0], TODAY, data.settings);
    expect(after.daysSinceLast).toBe(46);
    expect(after.showHint).toBe(false);
    expect(after.currentStage).toMatchObject({ count: 4, startDate: '2026-09-20', endDate: '2026-10-31', spanDays: 41 });
  });

  it('A10: 两个动作均达 4 次，甲最近 11/15（隐藏）、乙今天（显示）；改甲名称后甲仍隐藏、乙仍显示；其他动作打卡/改名不刷新甲训练日', () => {
    const logsA = kgSeries(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    const logsB = kgSeries(['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16']);
    const data = makeData([
      makeExercise(logsA, { id: 'ex_a', name: '甲' }),
      makeExercise(logsB, { id: 'ex_b', name: '乙' }),
    ]);
    const before = {
      a: deriveExercise(data.exercises[0], TODAY, data.settings),
      b: deriveExercise(data.exercises[1], TODAY, data.settings),
    };
    expect(before.a.showHint).toBe(false);
    expect(before.b.showHint).toBe(true);

    const renamed = renameExercise(data, 'ex_a', '甲改名', '胸');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const afterRenameA = deriveExercise(renamed.data.exercises[0], TODAY, renamed.data.settings);
    const afterRenameB = deriveExercise(renamed.data.exercises[1], TODAY, renamed.data.settings);
    expect(afterRenameA.daysSinceLast).toBe(31);
    expect(afterRenameA.showHint).toBe(false);
    expect(afterRenameA.lastLog?.date).toBe('2026-11-15');
    expect(afterRenameB.showHint).toBe(true);

    // 乙改名、乙继续打卡都不影响甲的训练日与提示
    const renamedB = renameExercise(renamed.data, 'ex_b', '乙改名', '背');
    expect(renamedB.ok).toBe(true);
    if (!renamedB.ok) return;
    const maintained = quickMaintain(renamedB.data, 'ex_b', TODAY, stableFactory());
    expect(maintained.status).toBe('already-recorded');
    const aFinal = deriveExercise(renamedB.data.exercises[0], TODAY, renamedB.data.settings);
    expect(aFinal.lastLog?.date).toBe('2026-11-15');
    expect(aFinal.daysSinceLast).toBe(31);
    expect(aFinal.showHint).toBe(false);
  });

  it('showIncreaseHint 双条件与阈值边界', () => {
    expect(showIncreaseHint(null, TODAY, settings)).toBe(false);
    expect(showIncreaseHint({ count: 4, lastDate: TODAY }, TODAY, settings)).toBe(true);
    expect(showIncreaseHint({ count: 3, lastDate: TODAY }, TODAY, settings)).toBe(false);
    expect(showIncreaseHint({ count: 100, lastDate: '2026-11-16' }, TODAY, settings)).toBe(true); // 30 天
    expect(showIncreaseHint({ count: 100, lastDate: '2026-11-15' }, TODAY, settings)).toBe(false); // 31 天
    expect(showIncreaseHint({ count: 4, lastDate: '2026-12-17' }, TODAY, settings)).toBe(false); // 未来（days<0）
    expect(showIncreaseHint({ count: 2, lastDate: TODAY }, TODAY, { maintainAlertThreshold: 2, inactivityThresholdDays: 1 })).toBe(true);
    expect(showIncreaseHint({ count: 4, lastDate: TODAY }, TODAY, { maintainAlertThreshold: 5, inactivityThresholdDays: 30 })).toBe(false);
    // 双条件：次数达标但搁置阈值为 1、上次为昨天（1 天）→ 显示；前天（2 天）→ 隐藏
    expect(showIncreaseHint({ count: 4, lastDate: '2026-12-15' }, TODAY, { maintainAlertThreshold: 4, inactivityThresholdDays: 1 })).toBe(true);
    expect(showIncreaseHint({ count: 4, lastDate: '2026-12-14' }, TODAY, { maintainAlertThreshold: 4, inactivityThresholdDays: 1 })).toBe(false);
  });

  it('阈值设置校验：次数 >=2 整数，搁置 >=1 整数', () => {
    expect(validateMaintainThreshold(4).ok).toBe(true);
    expect(validateMaintainThreshold(2).ok).toBe(true);
    expect(validateMaintainThreshold(1).ok).toBe(false);
    expect(validateMaintainThreshold(4.5).ok).toBe(false);
    expect(validateMaintainThreshold('4').ok).toBe(false);
    expect(validateMaintainThreshold(Number.NaN).ok).toBe(false);
    expect(validateInactivityThreshold(30).ok).toBe(true);
    expect(validateInactivityThreshold(1).ok).toBe(true);
    expect(validateInactivityThreshold(0).ok).toBe(false);
    expect(validateInactivityThreshold(-3).ok).toBe(false);
    expect(validateInactivityThreshold(2.5).ok).toBe(false);
    expect(() => updateSettings(createInitialData(), { maintainAlertThreshold: 1, inactivityThresholdDays: 30 })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// 写入与边界（T03–T12 的纯逻辑部分）
// ---------------------------------------------------------------------------
describe('记录写入：单日唯一、覆盖确认、改期冲突、撤销与未记录态', () => {
  it('新增动作与首条日志一起保存；建档日取本地今天，训练日可早于建档日', () => {
    const result = createExercise(
      createInitialData(),
      {
        name: '  卧推  ',
        bodyPart: '胸',
        calcType: 'barbell',
        unit: 'KG',
        values: { baseWeight: '20', sideWeight: '12.5' },
        date: '2026-12-10',
        today: TODAY,
      },
      stableFactory(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exercise).toMatchObject({
      name: '卧推',
      bodyPart: '胸',
      defaultCalcType: 'barbell',
      defaultUnit: 'kg',
      createdAt: TODAY,
    });
    expect(result.exercise.logs).toHaveLength(1);
    expect(result.exercise.logs[0]).toMatchObject({
      date: '2026-12-10',
      calcType: 'barbell',
      baseWeight: 20,
      sideWeight: 12.5,
      totalWeight: 45,
      unit: 'kg',
    });
    expect(result.data.exercises).toHaveLength(1);
  });

  it('新增动作校验：空名称、无效部位、未来日期与非法重量都拒绝且不产生半成品', () => {
    const initial = createInitialData();
    const base = {
      name: '深蹲',
      bodyPart: '腿',
      calcType: 'machine' as const,
      unit: 'kg',
      values: { weight: '50' },
      date: TODAY,
      today: TODAY,
    };
    expect(createExercise(initial, base, stableFactory()).ok).toBe(false);
    expect(createExercise(initial, { ...base, bodyPart: '胸', name: '   ' }, stableFactory()).ok).toBe(false);
    expect(createExercise(initial, { ...base, bodyPart: '胸', date: '2026-12-17' }, stableFactory()).ok).toBe(false);
    expect(createExercise(initial, { ...base, bodyPart: '胸', values: { weight: '' } }, stableFactory()).ok).toBe(false);
    expect(createExercise(initial, { ...base, bodyPart: '胸', values: { weight: '0' } }, stableFactory()).ok).toBe(false);
  });

  it('T03: 固定器械 3 片、杠铃 0+15×2 kg、哑铃 7.5×2 kg 的总重与分项', () => {
    let data = createInitialData();
    const specs = [
      { calcType: 'machine' as const, unit: '片', values: { weight: '3' }, expectedTotal: 3 },
      { calcType: 'barbell' as const, unit: 'kg', values: { baseWeight: '0', sideWeight: '15' }, expectedTotal: 30 },
      { calcType: 'dumbbell' as const, unit: 'kg', values: { sideWeight: '7.5' }, expectedTotal: 15 },
    ];
    specs.forEach((spec, i) => {
      const r = createExercise(
        data,
        { name: `动作${i}`, bodyPart: '胸', date: TODAY, today: TODAY, ...spec },
        stableFactory(),
      );
      expect(r.ok).toBe(true);
      if (r.ok) data = r.data;
    });
    const [m, b, d] = data.exercises.map((ex) => ex.logs[0]);
    expect(m).toMatchObject({ calcType: 'machine', unit: '片', totalWeight: 3 });
    expect(m).not.toHaveProperty('baseWeight');
    expect(m).not.toHaveProperty('sideWeight');
    expect(b).toMatchObject({ calcType: 'barbell', unit: 'kg', baseWeight: 0, sideWeight: 15, totalWeight: 30 });
    expect(d).toMatchObject({ calcType: 'dumbbell', unit: 'kg', sideWeight: 7.5, totalWeight: 15 });
    expect(d).not.toHaveProperty('baseWeight');
  });

  it('T04: 今日快速连续两次维持只新增一条，累计 4 次，提示出现', () => {
    const data = makeData([makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13']), { id: 'ex_a' })]);
    const first = quickMaintain(data, 'ex_a', TODAY, stableFactory());
    expect(first.status).toBe('saved');
    if (first.status !== 'saved') return;
    expect(first.count).toBe(4);
    // 使用写入后的数据再次提交同一今天（等价于连点第二次）
    const second = quickMaintain(first.data, 'ex_a', TODAY, stableFactory());
    expect(second.status).toBe('already-recorded');
    if (second.status === 'already-recorded') {
      expect(second.data).toBe(first.data);
      expect(second.existing.id).toBe(first.log.id);
    }
    expect(first.data.exercises[0].logs).toHaveLength(4);
    expect(new Set(first.data.exercises[0].logs.map((l) => l.date)).size).toBe(4);
    const d = deriveExercise(first.data.exercises[0], TODAY, data.settings);
    expect(d.currentStage?.count).toBe(4);
    expect(d.showHint).toBe(true);
  });

  it('今日维持复制最近一条的类型、配重与单位；无记录时不写入', () => {
    const data = makeData([makeExercise([], { id: 'ex_a' })]);
    expect(quickMaintain(data, 'ex_a', TODAY)).toEqual({ status: 'no-logs' });
    expect(quickMaintain(data, 'missing', TODAY)).toEqual({ status: 'not-found' });

    const logs = [makeBarbellLog('2026-12-10', 20, 12.5), makeDumbbellLog('2026-12-12', 7.5, 'lb')];
    const d2 = makeData([makeExercise(logs, { id: 'ex_b' })]);
    const m = quickMaintain(d2, 'ex_b', TODAY, stableFactory());
    expect(m.status).toBe('saved');
    if (m.status !== 'saved') return;
    expect(m.log).toMatchObject({ date: TODAY, calcType: 'dumbbell', sideWeight: 7.5, totalWeight: 15, unit: 'lb' });
    expect(m.log).not.toHaveProperty('baseWeight');
    expect(m.log.id).not.toBe(logs[1].id);
    expect(m.count).toBe(2);
    // 原日志不被修改
    expect(d2.exercises[0].logs[1]).toBe(logs[1]);
  });

  it('今日维持复制最近配重且最早配重不变（T10 后半）', () => {
    const data = makeData([
      makeExercise([makeBarbellLog('2026-12-10', 20, 12.5), makeBarbellLog('2026-12-12', 15, 15)], {
        id: 'ex_a',
        defaultCalcType: 'barbell',
      }),
    ]);
    const m = quickMaintain(data, 'ex_a', TODAY, stableFactory());
    expect(m.status).toBe('saved');
    if (m.status !== 'saved') return;
    const ex = m.data.exercises[0];
    expect(ex.logs).toHaveLength(3);
    expect(ex.logs[0]).toMatchObject({ baseWeight: 20, sideWeight: 12.5, totalWeight: 45 });
    expect(ex.logs[2]).toMatchObject({ baseWeight: 15, sideWeight: 15, totalWeight: 45, date: TODAY });
    const d = deriveExercise(ex, TODAY, data.settings);
    expect(d.stages).toHaveLength(1);
    expect(d.currentStage?.count).toBe(3);
    expect(d.showHint).toBe(false);
  });

  it('新增日志目标日已有完全相同记录 → exists，不重复写入', () => {
    const existing = makeLog('2026-12-10', 45, 'kg', 'machine', { id: 'log_existing' });
    const data = makeData([makeExercise([existing], { id: 'ex_a' })]);
    const result = saveLog(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-10', values: { weight: '45' } }));
    expect(result.status).toBe('exists');
    if (result.status === 'exists') expect(result.existing.id).toBe('log_existing');
    expect(data.exercises[0].logs).toHaveLength(1);
  });

  it('新增日志目标日已有不同记录 → 先返回 overwrite-confirmation（原值/新值），确认后原位修改并保留日志 ID', () => {
    const existing = makeLog('2026-12-10', 45, 'kg', 'machine', { id: 'log_keep' });
    const data = makeData([makeExercise([existing], { id: 'ex_a' })]);
    const pending = saveLog(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-10', values: { weight: '50' } }));
    expect(pending.status).toBe('overwrite-confirmation');
    if (pending.status !== 'overwrite-confirmation') return;
    expect(pending.existing).toMatchObject({ id: 'log_keep', totalWeight: 45 });
    expect(pending.incoming).toMatchObject({ id: 'log_keep', totalWeight: 50 });
    // 未确认前不修改数据
    expect(data.exercises[0].logs).toHaveLength(1);
    expect(data.exercises[0].logs[0].totalWeight).toBe(45);

    const confirmed = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', date: '2026-12-10', values: { weight: '50' }, overwriteExisting: true }),
    );
    expect(confirmed.status).toBe('saved');
    if (confirmed.status !== 'saved') return;
    expect(confirmed.outcome).toBe('overwritten');
    expect(confirmed.logId).toBe('log_keep');
    expect(confirmed.data.exercises[0].logs).toHaveLength(1);
    expect(confirmed.data.exercises[0].logs[0]).toMatchObject({ id: 'log_keep', totalWeight: 50, date: '2026-12-10' });
  });

  it('T05: 今天改为 47.5 kg（编辑今日日志）→ 总计仍 4 条，旧段 3 次，新段 1 次，差值 +2.5 kg，提示消失', () => {
    const data = makeData([
      makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16']), { id: 'ex_a' }),
    ]);
    const todayLog = data.exercises[0].logs[3];
    const unchanged = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', logId: todayLog.id, date: TODAY, values: { weight: '45' } }),
    );
    expect(unchanged.status).toBe('unchanged');
    expect(data.exercises[0].logs[3].totalWeight).toBe(45);

    const changed = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', logId: todayLog.id, date: TODAY, values: { weight: '47.5' } }),
    );
    expect(changed.status).toBe('saved');
    if (changed.status !== 'saved') return;
    expect(changed.outcome).toBe('updated');
    expect(changed.logId).toBe(todayLog.id);
    expect(changed.data.exercises[0].logs).toHaveLength(4);
    const d = deriveExercise(changed.data.exercises[0], TODAY, data.settings);
    expect(d.stages).toHaveLength(2);
    expect(d.stages[0]).toMatchObject({ totalWeight: 45, count: 3, startDate: '2026-12-07', endDate: '2026-12-13', spanDays: 6 });
    expect(d.currentStage).toMatchObject({ totalWeight: 47.5, count: 1, startDate: TODAY, spanDays: 0 });
    expect(formatStageDelta(d.currentStage!)).toBe('+2.5 kg');
    expect(d.showHint).toBe(false);
    expect(d.trainedToday).toBe(true);
  });

  it('T06: 12/10 40、12/16 45，补录 12/12 40 → 旧段 2 次、跨度 2 天；当前仍是 45、1 次、起始 16 日', () => {
    const data = makeData([
      makeExercise([makeLog('2026-12-10', 40), makeLog('2026-12-16', 45)], { id: 'ex_a' }),
    ]);
    const saved = saveLog(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-12', values: { weight: '40' } }));
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') return;
    const d = deriveExercise(saved.data.exercises[0], TODAY, data.settings);
    expect(d.stages).toHaveLength(2);
    expect(d.stages[0]).toMatchObject({ totalWeight: 40, count: 2, startDate: '2026-12-10', endDate: '2026-12-12', spanDays: 2 });
    expect(d.currentStage).toMatchObject({ totalWeight: 45, count: 1, startDate: '2026-12-16', endDate: '2026-12-16', spanDays: 0 });
    expect(d.stages[1].deltaMilli).toBe(5000);
    // 补录旧日期不改变最新日志决定的默认类型与单位
    expect(saved.data.exercises[0].defaultCalcType).toBe('machine');
  });

  it('T07: 12/10 40、12/16 45，补录 12/12 45 → 当前 2 次，起始提前至 12 日，跨度 4 天', () => {
    const data = makeData([
      makeExercise([makeLog('2026-12-10', 40), makeLog('2026-12-16', 45)], { id: 'ex_a' }),
    ]);
    const saved = saveLog(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-12', values: { weight: '45' } }));
    expect(saved.status).toBe('saved');
    if (saved.status !== 'saved') return;
    const d = deriveExercise(saved.data.exercises[0], TODAY, data.settings);
    expect(d.stages).toHaveLength(2);
    expect(d.currentStage).toMatchObject({ totalWeight: 45, count: 2, startDate: '2026-12-12', endDate: '2026-12-16', spanDays: 4 });
  });

  it('T08: 12/10 40、12/12 45、12/16 40 → 删除前 3 段、末段差值 −5 kg；删除中间后合并为 1 段、2 次、跨度 6 天', () => {
    const logs = [makeLog('2026-12-10', 40), makeLog('2026-12-12', 45), makeLog('2026-12-16', 40)];
    const data = makeData([makeExercise(logs, { id: 'ex_a' })]);
    const before = deriveExercise(data.exercises[0], TODAY, data.settings);
    expect(before.stages).toHaveLength(3);
    expect(formatStageDelta(before.currentStage!)).toBe('−5 kg');
    const middle = data.exercises[0].logs[1];
    const removed = deleteLog(data, 'ex_a', middle.id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.data.exercises[0].logs).toHaveLength(2);
    const after = deriveExercise(removed.data.exercises[0], TODAY, data.settings);
    expect(after.stages).toHaveLength(1);
    expect(after.currentStage).toMatchObject({ totalWeight: 40, count: 2, startDate: '2026-12-10', endDate: '2026-12-16', spanDays: 6 });
  });

  it('T09: 45 kg、45 lb、3 片 → 3 段，不跨单位连线或显示差值；相同数值不同单位也开新段', () => {
    const data = createInitialData();
    let current = data;
    const entries: Array<{ unit: string; value: string; date: string }> = [
      { unit: 'kg', value: '45', date: '2026-12-01' },
      { unit: 'lb', value: '45', date: '2026-12-02' },
      { unit: '片', value: '3', date: '2026-12-03' },
    ];
    for (const entry of entries) {
      const r = saveLog(
        { ...current, exercises: current.exercises.length ? current.exercises : [makeExercise([], { id: 'ex_a' })] },
        { exerciseId: 'ex_a', date: entry.date, calcType: 'machine', unit: entry.unit, values: { weight: entry.value }, today: TODAY },
      );
      expect(r.status).toBe('saved');
      if (r.status === 'saved') current = r.data;
    }
    const d = deriveExercise(current.exercises[0], TODAY, current.settings);
    expect(d.stages).toHaveLength(3);
    expect(d.stages.map((s) => s.unit)).toEqual(['kg', 'lb', '片']);
    expect(d.stages.every((s) => s.deltaMilli === null)).toBe(true);
    expect(formatStageDelta(d.stages[2])).toBeNull();
    expect(formatStageChain(d.stages)).toBe('45 kg → 45 lb → 3 片');
    const runs = buildChartRuns(d.stages);
    expect(runs).toHaveLength(3);
    expect(runs.every((r) => r.isSinglePoint && r.points.length === 1)).toBe(true);
  });

  it('连续同单位区间合并为一个 run，单位变化后断开；单点区间单独标记', () => {
    const stages = deriveStages([
      makeLog('2026-12-01', 40, 'kg'),
      makeLog('2026-12-02', 45, 'kg'),
      makeLog('2026-12-03', 45, 'lb'),
      makeLog('2026-12-04', 50, 'lb'),
      makeLog('2026-12-05', 3, '片'),
      makeLog('2026-12-06', 40, 'kg'),
    ]);
    const runs = buildChartRuns(stages);
    expect(runs.map((r) => [r.unit, r.points.length, r.isSinglePoint])).toEqual([
      ['kg', 2, false],
      ['lb', 2, false],
      ['片', 1, true],
      ['kg', 1, true],
    ]);
    expect(runs[0].minMilli).toBe(40000);
    expect(runs[0].maxMilli).toBe(45000);
    expect(runs[1].minMilli).toBe(45000);
    expect(runs[1].maxMilli).toBe(50000);
    // 跨单位的阶段 deltaMilli 为 null；回到 kg 时与上一阶段（片）单位不同也为 null
    expect(stages[2].deltaMilli).toBeNull();
    expect(stages[5].deltaMilli).toBeNull();
    expect(stages[1].deltaMilli).toBe(5000);
    expect(stages[3].deltaMilli).toBe(5000);
  });

  it('T11: 只有今天一条日志 → 撤销后动作保留并进入未记录态（无绿点、无提示、今日维持禁用）；重录首重后为 1 次', () => {
    const data = createInitialData();
    const created = createExercise(
      data,
      {
        name: '腿举',
        bodyPart: '胸',
        calcType: 'dumbbell',
        unit: 'lb',
        values: { sideWeight: '7.5' },
        date: TODAY,
        today: TODAY,
      },
      stableFactory(),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const logId = created.exercise.logs[0].id;
    const removed = deleteLog(created.data, created.exercise.id, logId);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.data.exercises).toHaveLength(1);
    const ex = removed.data.exercises[0];
    expect(ex.id).toBe(created.exercise.id);
    expect(ex.logs).toEqual([]);
    expect(ex.defaultCalcType).toBe('dumbbell');
    expect(ex.defaultUnit).toBe('lb');
    const d = deriveExercise(ex, TODAY, removed.data.settings);
    expect(d.hasLogs).toBe(false);
    expect(d.currentStage).toBeNull();
    expect(d.trainedToday).toBe(false);
    expect(d.showHint).toBe(false);
    expect(d.daysSinceLast).toBeNull();
    expect(d.stages).toEqual([]);
    expect(formatFrequencySummary(d)).toBe('未记录');
    // 未记录时 quickMaintain 不会写入
    expect(quickMaintain(removed.data, ex.id, TODAY)).toEqual({ status: 'no-logs' });

    const reRecorded = saveLog(removed.data, {
      exerciseId: ex.id,
      date: TODAY,
      calcType: 'dumbbell',
      unit: 'lb',
      values: { sideWeight: '7.5' },
      today: TODAY,
    });
    expect(reRecorded.status).toBe('saved');
    if (reRecorded.status !== 'saved') return;
    const d2 = deriveExercise(reRecorded.data.exercises[0], TODAY, removed.data.settings);
    expect(d2.currentStage?.count).toBe(1);
    expect(d2.trainedToday).toBe(true);
    expect(d2.showHint).toBe(false);
  });

  it('T12: 将历史日志改期至已有记录的日期 → 明确提示冲突，两条原记录均不变', () => {
    const a = makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_a' });
    const b = makeLog('2026-12-16', 45, 'kg', 'machine', { id: 'log_b' });
    const data = makeData([makeExercise([a, b], { id: 'ex_a' })]);
    const snapshotBefore = JSON.stringify(data);
    const result = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', logId: 'log_a', date: '2026-12-16', values: { weight: '40' } }),
    );
    expect(result.status).toBe('date-conflict');
    if (result.status === 'date-conflict') {
      expect(result.conflict.id).toBe('log_b');
      expect(result.conflict.date).toBe('2026-12-16');
    }
    expect(JSON.stringify(data)).toBe(snapshotBefore);
    expect(data.exercises[0].logs.map((l) => [l.id, l.date, l.totalWeight])).toEqual([
      ['log_a', '2026-12-10', 40],
      ['log_b', '2026-12-16', 45],
    ]);
  });

  it('编辑既有日志到空日期保留原 ID；拒绝未来与无效日期；不存在日志报错', () => {
    const data = makeData([makeExercise([makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_a' })], { id: 'ex_a' })]);
    const moved = saveLog(
      data,
      baseInput({ exerciseId: 'ex_a', logId: 'log_a', date: '2026-12-12', values: { weight: '42' } }),
    );
    expect(moved.status).toBe('saved');
    if (moved.status === 'saved') {
      expect(moved.logId).toBe('log_a');
      expect(moved.data.exercises[0].logs[0]).toMatchObject({ id: 'log_a', date: '2026-12-12', totalWeight: 42 });
    }
    expect(saveLog(data, baseInput({ exerciseId: 'ex_a', logId: 'log_a', date: '2026-12-17' })).status).toBe('error');
    expect(saveLog(data, baseInput({ exerciseId: 'ex_a', logId: 'log_a', date: '2026-02-30' })).status).toBe('error');
    expect(saveLog(data, baseInput({ exerciseId: 'ex_a', logId: 'missing' })).status).toBe('error');
    expect(saveLog(data, baseInput({ exerciseId: 'missing' })).status).toBe('error');
  });

  it('编辑日志只改配重明细（同总重同单位）时保留日志 ID 且阶段不变', () => {
    const original = makeBarbellLog('2026-12-10', 20, 12.5, 'kg', 'log_b');
    const data = makeData([makeExercise([original], { id: 'ex_a' })]);
    const edited = saveLog(data, {
      exerciseId: 'ex_a',
      logId: 'log_b',
      date: '2026-12-10',
      calcType: 'barbell',
      unit: 'kg',
      values: { baseWeight: '15', sideWeight: '15' },
      today: TODAY,
    });
    expect(edited.status).toBe('saved');
    if (edited.status !== 'saved') return;
    expect(edited.outcome).toBe('updated');
    expect(edited.logId).toBe('log_b');
    expect(edited.data.exercises[0].logs[0]).toMatchObject({ id: 'log_b', baseWeight: 15, sideWeight: 15, totalWeight: 45 });
    expect(trainingFieldsEqual(original, edited.log)).toBe(false);
  });

  it('训练字段完全一致判断不比较 ID，且区分单位与分项', () => {
    const a = makeBarbellLog('2026-12-10', 20, 12.5, 'kg', 'id1');
    const b = { ...a, id: 'id2' };
    expect(trainingFieldsEqual(a, b)).toBe(true);
    expect(trainingFieldsEqual(a, { ...b, unit: 'lb' })).toBe(false);
    expect(trainingFieldsEqual(a, { ...b, baseWeight: 15, sideWeight: 15 })).toBe(false);
    expect(trainingFieldsEqual(makeLog('2026-12-10', 45), { ...makeLog('2026-12-10', 45), id: 'x' })).toBe(true);
  });

  it('保存后默认类型与单位由最新日志决定；删除最新日志后重新确定', () => {
    let data = createInitialData();
    const c = createExercise(
      data,
      { name: '测试', bodyPart: '胸', calcType: 'machine', unit: 'kg', values: { weight: '30' }, date: '2026-12-10', today: TODAY },
      stableFactory(),
    );
    if (!c.ok) throw new Error('create failed');
    data = c.data;
    const exId = c.exercise.id;
    const s1 = saveLog(data, {
      exerciseId: exId,
      date: '2026-12-12',
      calcType: 'dumbbell',
      unit: 'lb',
      values: { sideWeight: '10' },
      today: TODAY,
    });
    if (s1.status !== 'saved') throw new Error('save failed');
    expect(s1.data.exercises[0]).toMatchObject({ defaultCalcType: 'dumbbell', defaultUnit: 'lb' });
    // 补录旧日期（barbell kg）不覆盖默认类型/单位
    const backfill = saveLog(s1.data, {
      exerciseId: exId,
      date: '2026-12-11',
      calcType: 'barbell',
      unit: 'kg',
      values: { baseWeight: '20', sideWeight: '10' },
      today: TODAY,
    });
    if (backfill.status !== 'saved') throw new Error('backfill failed');
    expect(backfill.data.exercises[0]).toMatchObject({ defaultCalcType: 'dumbbell', defaultUnit: 'lb' });
    // 删除最新日志后，默认类型回到剩余日志中最新的那条（barbell kg）
    const removed = deleteLog(backfill.data, exId, s1.logId);
    if (!removed.ok) throw new Error('delete failed');
    expect(removed.data.exercises[0]).toMatchObject({ defaultCalcType: 'barbell', defaultUnit: 'kg' });
  });

  it('同一动作每个本地日历日最多一条；不同动作可在同一天记录', () => {
    const data = makeData([
      makeExercise([makeLog('2026-12-16', 40)], { id: 'ex_a' }),
      makeExercise([], { id: 'ex_b' }),
    ]);
    expect(saveLog(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '40' } })).status).toBe('exists');
    const b = saveLog(data, baseInput({ exerciseId: 'ex_b', date: TODAY, values: { weight: '20' } }));
    expect(b.status).toBe('saved');
    if (b.status !== 'saved') return;
    expect(b.data.exercises[0].logs).toHaveLength(1);
    expect(b.data.exercises[1].logs).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 表单副本模拟
// ---------------------------------------------------------------------------
describe('表单副本模拟：是否“将记为一次维持”与补录后的阶段变化', () => {
  it('向末尾追加同重同单位且日期未占用 → wouldBeMaintenance=true，原数据不被修改', () => {
    const data = makeData([makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13']), { id: 'ex_a' })]);
    const before = JSON.stringify(data);
    const sim = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '45' } }));
    expect(sim.wouldBeMaintenance).toBe(true);
    expect(sim.isBackfill).toBe(false);
    expect(sim.dateOccupied).toBe(false);
    expect(sim.after).toMatchObject({ count: 4, startDate: '2026-12-07', spanDays: 9 });
    expect(sim.summary).toContain('将记为一次维持');
    expect(JSON.stringify(data)).toBe(before);
  });

  it('重量或单位不同 → 不提示维持，提示开启新阶段', () => {
    const data = makeData([makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13']), { id: 'ex_a' })]);
    const heavier = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '47.5' } }));
    expect(heavier.wouldBeMaintenance).toBe(false);
    expect(heavier.summary).toContain('新阶段');
    expect(heavier.summary).toContain('47.5 kg');
    expect(heavier.summary).toContain('原阶段 45 kg');
    const unitChanged = simulateLogDraft(
      data,
      baseInput({ exerciseId: 'ex_a', date: TODAY, calcType: 'machine', unit: 'lb', values: { weight: '45' } }),
    );
    expect(unitChanged.wouldBeMaintenance).toBe(false);
    expect(unitChanged.after).toMatchObject({ unit: 'lb', count: 1 });
  });

  it('日期已被占用 → 不提示维持；相同内容提示已记录，不同内容要求确认覆盖', () => {
    const data = makeData([makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-16']), { id: 'ex_a' })]);
    const same = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '45' } }));
    expect(same.wouldBeMaintenance).toBe(false);
    expect(same.dateOccupied).toBe(true);
    expect(same.identicalExisting).toBe(true);
    expect(same.summary).toContain('完全相同的记录');
    const diff = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '50' } }));
    expect(diff.wouldBeMaintenance).toBe(false);
    expect(diff.requiresOverwrite).toBe(true);
    // 覆盖今天 45 → 50：旧段 12/07、12/10 两次 45 kg，新段 12/16 一次 50 kg
    expect(diff.after).toMatchObject({ totalWeight: 50, count: 1, startDate: '2026-12-16', spanDays: 0 });
    expect(diff.before).toMatchObject({ totalWeight: 45, count: 3, startDate: '2026-12-07', endDate: '2026-12-16', spanDays: 9 });
    expect(diff.summary).toContain('覆盖');
    expect(diff.summary).toContain('2 个阶段');
  });

  it('补录旧日期同重：展示对应日期与重算后的阶段变化，不提示“维持”', () => {
    const data = makeData([
      makeExercise([makeLog('2026-12-10', 40), makeLog('2026-12-16', 45)], { id: 'ex_a' }),
    ]);
    const sim = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-12', values: { weight: '45' } }));
    expect(sim.isBackfill).toBe(true);
    expect(sim.wouldBeMaintenance).toBe(false);
    expect(sim.after).toMatchObject({ totalWeight: 45, count: 2, startDate: '2026-12-12', spanDays: 4 });
    expect(sim.summary).toContain('补录 2026-12-12');
    expect(sim.summary).toContain('起始 2026-12-12');
    expect(sim.summary).toContain('跨度 4 天');
    expect(sim.summary).toContain('当前阶段');

    const sim40 = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: '2026-12-12', values: { weight: '40' } }));
    expect(sim40.after).toMatchObject({ totalWeight: 45, count: 1, startDate: '2026-12-16' });
    expect(sim40.affectedStageAfter).toMatchObject({ totalWeight: 40, count: 2, startDate: '2026-12-10', spanDays: 2 });
    expect(sim40.summary).toContain('补录 2026-12-12');
    expect(sim40.summary).toContain('40 kg 阶段共 2 次');
    expect(sim40.summary).toContain('当前阶段仍为 45 kg · 1 次');
  });

  it('历史记录改期至已占用日期 → 模拟返回冲突提示，阶段保持不变', () => {
    const data = makeData([
      makeExercise([makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_a' }), makeLog('2026-12-16', 45, 'kg', 'machine', { id: 'log_b' })], { id: 'ex_a' }),
    ]);
    const sim = simulateLogDraft(
      data,
      baseInput({ exerciseId: 'ex_a', logId: 'log_a', date: '2026-12-16', values: { weight: '40' } }),
    );
    expect(sim.summary).toContain('冲突');
    expect(sim.after).toMatchObject({ totalWeight: 45, count: 1, startDate: '2026-12-16' });
  });

  it('首次记录（动作未记录态）→ 提示记录首次重量', () => {
    const data = makeData([makeExercise([], { id: 'ex_a', defaultCalcType: 'machine', defaultUnit: 'kg' })]);
    const sim = simulateLogDraft(data, baseInput({ exerciseId: 'ex_a', date: TODAY, values: { weight: '20' } }));
    expect(sim.wouldBeMaintenance).toBe(false);
    expect(sim.after).toMatchObject({ totalWeight: 20, count: 1, startDate: TODAY });
    expect(sim.summary).toContain('首次重量');
  });
});

// ---------------------------------------------------------------------------
// 动作 / 部位管理
// ---------------------------------------------------------------------------
describe('动作与部位管理', () => {
  it('部位新增：去首尾空白，拒绝空名、重名与保留名“总览”/“全部”', () => {
    const data = createInitialData();
    const added = addBodyPart(data, '  腿  ');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.data.bodyParts).toEqual(['胸', '肩', '背', '腹', '腿']);
    expect(data.bodyParts).toEqual(['胸', '肩', '背', '腹']); // 不修改原数据
    expect(addBodyPart(data, '').ok).toBe(false);
    expect(addBodyPart(data, '   ').ok).toBe(false);
    expect(addBodyPart(data, '胸').ok).toBe(false);
    expect(addBodyPart(data, '全部').ok).toBe(false);
    expect(addBodyPart(data, '总览').ok).toBe(false);
    expect(addBodyPart(data, ' 总览 ').ok).toBe(false);
  });

  it('部位改名：同步关联动作，拒绝重名/空名/保留名，且保持动作顺序', () => {
    const data = makeData([
      makeExercise(kgSeries(['2026-12-10']), { id: 'ex_a', name: 'A', bodyPart: '背' }),
      makeExercise(kgSeries(['2026-12-11']), { id: 'ex_b', name: 'B', bodyPart: '胸' }),
      makeExercise(kgSeries(['2026-12-12']), { id: 'ex_c', name: 'C', bodyPart: '背' }),
    ]);
    const renamed = renameBodyPart(data, '背', ' 背部 ');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.data.bodyParts).toEqual(['胸', '肩', '背部', '腹']);
    expect(renamed.data.exercises.map((ex) => [ex.id, ex.bodyPart])).toEqual([
      ['ex_a', '背部'],
      ['ex_b', '胸'],
      ['ex_c', '背部'],
    ]);
    expect(renameBodyPart(data, '背', '胸').ok).toBe(false);
    expect(renameBodyPart(data, '背', '全部').ok).toBe(false);
    expect(renameBodyPart(data, '背', '总览').ok).toBe(false);
    expect(renameBodyPart(data, '背', ' ').ok).toBe(false);
    expect(renameBodyPart(data, '不存在', '腿').ok).toBe(false);
    const same = renameBodyPart(data, '背', '背');
    expect(same).toMatchObject({ ok: true, changed: false });
  });

  it('部位删除：已有动作引用时阻止；空部位可删；删除后筛选回退到“全部”', () => {
    const data = makeData([makeExercise(kgSeries(['2026-12-10']), { id: 'ex_a', bodyPart: '背' })]);
    const blocked = deleteBodyPart(data, '背');
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toContain('背');
    const deleted = deleteBodyPart(data, '腹');
    expect(deleted.ok).toBe(true);
    if (deleted.ok) expect(deleted.data.bodyParts).toEqual(['胸', '肩', '背']);
    expect(resolveActivePart('腹', ['胸', '肩', '背'])).toBe(OVERVIEW_TAB);
    expect(resolveActivePart('全部', ['胸', '肩', '背'])).toBe(OVERVIEW_TAB);
    expect(resolveActivePart('背', ['胸', '肩', '背'])).toBe('背');
    expect(resolveActivePart(ALL_PARTS, ['胸', '肩', '背'])).toBe(OVERVIEW_TAB);
  });

  it('动作改名：只改名称与部位，保留 ID、日志与默认类型/单位；空名称被拒绝', () => {
    const logs = kgSeries(['2026-12-10', '2026-12-12'], 45, 'lb');
    const data = makeData([makeExercise(logs, { id: 'ex_a', name: '旧名', bodyPart: '背', defaultUnit: 'lb' })]);
    const renamed = renameExercise(data, 'ex_a', '  新名  ', '肩');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const ex = renamed.data.exercises[0];
    expect(ex).toMatchObject({ id: 'ex_a', name: '新名', bodyPart: '肩', defaultUnit: 'lb' });
    expect(ex.logs).toEqual(logs);
    expect(renameExercise(data, 'ex_a', '   ', '肩').ok).toBe(false);
    expect(renameExercise(data, 'ex_a', '新名', '腿').ok).toBe(false);
    expect(renameExercise(data, 'missing', '新名', '肩').ok).toBe(false);
  });

  it('筛选保留动作数组顺序；新动作追加到末尾，打卡后不重排', () => {
    const data = makeData([
      makeExercise(kgSeries(['2026-12-01']), { id: 'ex_1', name: '一', bodyPart: '胸' }),
      makeExercise(kgSeries(['2026-12-02']), { id: 'ex_2', name: '二', bodyPart: '背' }),
      makeExercise(kgSeries(['2026-12-03']), { id: 'ex_3', name: '三', bodyPart: '胸' }),
    ]);
    expect(filterExercises(data.exercises, '胸').map((ex) => ex.id)).toEqual(['ex_1', 'ex_3']);
    expect(filterExercises(data.exercises, ALL_PARTS).map((ex) => ex.id)).toEqual(['ex_1', 'ex_2', 'ex_3']);
    const created = createExercise(
      data,
      { name: '四', bodyPart: '胸', calcType: 'machine', unit: 'kg', values: { weight: '10' }, date: TODAY, today: TODAY },
      stableFactory(),
    );
    if (!created.ok) throw new Error('create failed');
    expect(created.data.exercises.map((ex) => ex.id)).toEqual(['ex_1', 'ex_2', 'ex_3', created.exercise.id]);
    const maintained = quickMaintain(created.data, 'ex_2', TODAY, stableFactory());
    if (maintained.status !== 'saved') throw new Error('maintain failed');
    expect(maintained.data.exercises.map((ex) => ex.id)).toEqual(['ex_1', 'ex_2', 'ex_3', created.exercise.id]);
  });

  it('删除整个动作连同日志；countLogs 正确统计', () => {
    const data = makeData([
      makeExercise(kgSeries(['2026-12-10', '2026-12-12']), { id: 'ex_a' }),
      makeExercise(kgSeries(['2026-12-11']), { id: 'ex_b' }),
    ]);
    expect(countLogs(data)).toBe(3);
    const deleted = deleteExercise(data, 'ex_a');
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.data.exercises.map((ex) => ex.id)).toEqual(['ex_b']);
    expect(countLogs(deleted.data)).toBe(1);
    expect(deleteExercise(data, 'missing').ok).toBe(false);
  });

  it('阶段与动作数据的不可变性：推导不修改原始 logs 数组顺序与内容', () => {
    const logs = kgSeries(['2026-12-16', '2026-12-10', '2026-12-13']);
    const snapshot = JSON.stringify(logs);
    derive(logs);
    expect(JSON.stringify(logs)).toBe(snapshot);
  });
});

export type { AppData, Exercise };

it('拒绝分项合法但合计超出安全整数范围的重量', () => {
  expect(buildLogFields('dumbbell', 'kg', { sideWeight: '5000000000000' }).ok).toBe(false);
});

describe('多组逐条记录、主力工作重量与体感状态推导', () => {
  it('10kg 轻松 → 15kg 吃力 → 12.5kg 合适 ×2：主力锁定 12.5 kg，摸高试探 15 kg，共 4 组有效 3 组', () => {
    const start = makeData([makeExercise([], { id: 'ex_press', name: '哑铃推举', bodyPart: '肩' })]);
    const r1 = appendSetsToDay(
      start,
      { exerciseId: 'ex_press', date: TODAY, calcType: 'dumbbell', unit: 'kg', values: { sideWeight: '5' }, feeling: 'easy', today: TODAY },
      stableFactory(),
    );
    expect(r1.status).toBe('saved');
    if (r1.status !== 'saved') return;
    expect(r1.feedbackMessage).toContain('有余力');

    const r2 = appendSetsToDay(
      r1.data,
      { exerciseId: 'ex_press', date: TODAY, calcType: 'dumbbell', unit: 'kg', values: { sideWeight: '7.5' }, feeling: 'hard', today: TODAY },
      stableFactory(),
    );
    expect(r2.status).toBe('saved');
    if (r2.status !== 'saved') return;
    expect(r2.feedbackMessage).toContain('减重');

    const r3 = appendSetsToDay(
      r2.data,
      { exerciseId: 'ex_press', date: TODAY, calcType: 'dumbbell', unit: 'kg', values: { sideWeight: '6.25' }, feeling: 'good', count: 2, reps: 10, today: TODAY },
      stableFactory(),
    );
    expect(r3.status).toBe('saved');
    if (r3.status !== 'saved') return;

    const ex = r3.data.exercises[0];
    expect(ex.logs).toHaveLength(1);
    expect(ex.logs[0].totalWeight).toBe(12.5);
    expect(ex.logs[0].entries).toHaveLength(4);
    expect(ex.logs[0].entries?.[2].reps).toBe(10);
    expect(ex.logs[0].entries?.[3].reps).toBe(10);

    const summary = deriveDaySummary(ex.logs[0]);
    expect(summary.isLegacy).toBe(false);
    expect(summary.totalSets).toBe(4);
    expect(summary.effectiveSets).toBe(3);
    expect(summary.representative).toMatchObject({ totalWeight: 12.5, unit: 'kg', feeling: 'good' });
    expect(summary.peakHardAttempt).toMatchObject({ totalWeight: 15, unit: 'kg' });

    // 后程同重量吃力 → 智能提示后程力竭属正常刺激
    const r4 = appendSetsToDay(
      r3.data,
      { exerciseId: 'ex_press', date: TODAY, calcType: 'dumbbell', unit: 'kg', values: { sideWeight: '6.25' }, feeling: 'hard', today: TODAY },
      stableFactory(),
    );
    expect(r4.status).toBe('saved');
    if (r4.status !== 'saved') return;
    expect(r4.feedbackMessage).toContain('后程力竭');

    // 批量撤销刚加的 1 组 / 多组
    const undone = deleteSetEntries(r4.data, 'ex_press', r4.log.id, r4.addedEntryIds);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.data.exercises[0].logs[0].entries).toHaveLength(4);

    // 编辑单组：把第 3 组改为 15kg 吃力 → 重新同步主力
    const edited = updateSetEntry(r3.data, {
      exerciseId: 'ex_press',
      logId: r3.log.id,
      entryId: r3.log.entries![2].id,
      calcType: 'dumbbell',
      unit: 'kg',
      values: { sideWeight: '7.5' },
      feeling: 'hard',
      reps: 6,
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.log.entries?.[2]).toMatchObject({ totalWeight: 15, feeling: 'hard', reps: 6 });
    expect(deriveDayRepresentative(edited.log.entries!).totalWeight).toBe(12.5);
  });

  it('旧版今日无 entries 日志追加新组时无损保留原记录为第 1 组', () => {
    const data = makeData([makeExercise([makeLog(TODAY, 45, 'kg', 'machine', { id: 'log_legacy' })], { id: 'ex_a' })]);
    const appended = appendSetsToDay(
      data,
      { exerciseId: 'ex_a', date: TODAY, calcType: 'machine', unit: 'kg', values: { weight: '45' }, feeling: 'good', today: TODAY },
      stableFactory(),
    );
    expect(appended.status).toBe('saved');
    if (appended.status !== 'saved') return;
    expect(appended.log.id).toBe('log_legacy');
    expect(appended.log.entries).toHaveLength(2);
    expect(appended.log.entries?.[0].feeling).toBeUndefined();
    expect(appended.log.entries?.[0].totalWeight).toBe(45);
    expect(appended.log.entries?.[1].feeling).toBe('good');
  });

  it('连续 2 次主力轻松触发加重提示；连续吃力抑制加重提示并标记 overload', () => {
    const easyEx = makeExercise(
      [
        {
          id: 'l1',
          date: '2026-12-13',
          calcType: 'machine',
          unit: 'kg',
          totalWeight: 40,
          entries: [{ id: 'e1', calcType: 'machine', unit: 'kg', totalWeight: 40, feeling: 'easy' }],
        },
        {
          id: 'l2',
          date: TODAY,
          calcType: 'machine',
          unit: 'kg',
          totalWeight: 40,
          entries: [{ id: 'e2', calcType: 'machine', unit: 'kg', totalWeight: 40, feeling: 'easy' }],
        },
      ],
      { id: 'ex_easy' },
    );
    const dEasy = deriveExercise(easyEx, TODAY, settings);
    expect(dEasy.showHint).toBe(true);
    expect(dEasy.hintReason).toBe('consecutive-easy');
    expect(dEasy.statusKind).toBe('increase');

    const hardEx = makeExercise(
      ['2026-12-07', '2026-12-10', '2026-12-13', TODAY].map((date, idx) => ({
        id: `lh_${idx}`,
        date,
        calcType: 'machine' as const,
        unit: 'kg',
        totalWeight: 50,
        entries: [{ id: `eh_${idx}`, calcType: 'machine' as const, unit: 'kg', totalWeight: 50, feeling: 'hard' as const }],
      })),
      { id: 'ex_hard' },
    );
    const dHard = deriveExercise(hardEx, TODAY, settings);
    expect(dHard.showHint).toBe(false);
    expect(dHard.statusKind).toBe('overload');
  });
});

describe('返工回归：同日不同器械主力与旧版未拆组日志追加还原', () => {
  const eqSet = (calcType: CalcType, totalWeight: number, extra: Partial<SetEntry> = {}): SetEntry => ({
    id: `${calcType}_${totalWeight}_${Math.random().toString(36).slice(2, 7)}`,
    calcType,
    unit: 'kg',
    totalWeight,
    feeling: 'good',
    ...extra,
  });

  it('固定器械 50kg×3 与杠铃/哑铃 40kg×2 分开计数，调换录入顺序不影响主力', () => {
    const machine = [eqSet('machine', 50, { reps: 7 }), eqSet('machine', 50, { reps: 7 }), eqSet('machine', 50, { reps: 7 })];
    const barbell = [eqSet('barbell', 40, { reps: 6, baseWeight: 20, sideWeight: 10 }), eqSet('barbell', 40, { reps: 6, baseWeight: 20, sideWeight: 10 })];
    const dumbbell = [eqSet('dumbbell', 40, { reps: 9, sideWeight: 20 }), eqSet('dumbbell', 40, { reps: 9, sideWeight: 20 })];
    const orders = [
      [...machine, ...barbell, ...dumbbell],
      [...machine, ...dumbbell, ...barbell],
      [...barbell, ...machine, ...dumbbell],
      [...barbell, ...dumbbell, ...machine],
      [...dumbbell, ...machine, ...barbell],
      [...dumbbell, ...barbell, ...machine],
    ];
    for (const entries of orders) {
      const rep = deriveDayRepresentative(entries);
      expect(rep).toMatchObject({ calcType: 'machine', unit: 'kg', totalWeight: 50, feeling: 'good' });
      const log = syncLogRepresentative(makeLog(TODAY, 40, 'kg', 'dumbbell', { entries }));
      expect(log).toMatchObject({ calcType: 'machine', totalWeight: 50 });
    }
  });

  it('旧版日志追加后快捷撤销或手动删光补记组均还原原未拆组日志，且保留随后其他编辑', () => {
    const legacy = makeLog('2026-12-15', 60, 'kg', 'machine', { id: 'log_legacy' });
    const base = makeData([
      makeExercise(
        [
          {
            ...makeLog('2026-11-17', 45, 'kg', 'machine', { id: 'log_early' }),
            entries: [{ id: 's_early', calcType: 'machine', unit: 'kg', totalWeight: 45, reps: 8, feeling: 'good' }],
          },
          legacy,
        ],
        { id: 'ex_a' },
      ),
    ]);

    const appended = appendSetsToDay(
      base,
      { exerciseId: 'ex_a', date: '2026-12-15', calcType: 'machine', unit: 'kg', values: { weight: '60' }, feeling: 'good', today: TODAY },
      stableFactory(),
    );
    expect(appended.status).toBe('saved');
    if (appended.status !== 'saved') return;
    expect(appended.log.entries).toHaveLength(2);
    expect(appended.log.entries?.[0].legacyOrigin).toBe(true);
    expect(appended.log.entries?.[1].legacyOrigin).toBeUndefined();

    // 追加第二批，再先撤销第二批：第一批与占位组都保留
    const second = appendSetsToDay(
      appended.data,
      { exerciseId: 'ex_a', date: '2026-12-15', calcType: 'machine', unit: 'kg', values: { weight: '60' }, today: TODAY },
      stableFactory(),
    );
    if (second.status !== 'saved') throw new Error('append failed');
    const undoSecond = deleteSetEntries(second.data, 'ex_a', second.log.id, second.addedEntryIds);
    expect(undoSecond.ok).toBe(true);
    if (!undoSecond.ok) return;
    expect(undoSecond.data.exercises[0].logs[1].entries).toHaveLength(2);

    // 随后修改另一天日志，再快捷撤销第一次追加：不覆盖随后其他日期的编辑，且还原原始未拆组日志
    const otherDayEdited = updateSetEntry(undoSecond.data, {
      exerciseId: 'ex_a',
      logId: 'log_early',
      entryId: 's_early',
      calcType: 'machine',
      unit: 'kg',
      values: { weight: '45' },
      feeling: 'good',
      reps: 9,
    });
    if (!otherDayEdited.ok) throw new Error('edit failed');
    const undone = deleteSetEntries(otherDayEdited.data, 'ex_a', appended.log.id, appended.addedEntryIds);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    const restored = undone.data.exercises[0].logs.find((l) => l.id === 'log_legacy')!;
    expect(restored).toEqual(legacy);
    expect(restored).not.toHaveProperty('entries');
    expect(undone.data.exercises[0].logs.find((l) => l.id === 'log_early')!.entries?.[0].reps).toBe(9);

    // 手动逐组删除补记组：真实组未删光时保留剩余真实组；删光后还原未拆组旧日志
    const reAppended = appendSetsToDay(
      base,
      { exerciseId: 'ex_a', date: '2026-12-15', calcType: 'machine', unit: 'kg', values: { weight: '60' }, count: 2, today: TODAY },
      stableFactory(),
    );
    if (reAppended.status !== 'saved') throw new Error('append failed');
    const [idA, idB] = reAppended.addedEntryIds;
    const delOne = deleteSetEntries(reAppended.data, 'ex_a', reAppended.log.id, [idA]);
    if (!delOne.ok) throw new Error('delOne failed');
    expect(delOne.data.exercises[0].logs[1].entries).toHaveLength(2);
    const delLastReal = deleteSetEntries(delOne.data, 'ex_a', reAppended.log.id, [idB]);
    if (!delLastReal.ok) throw new Error('delLastReal failed');
    expect(delLastReal.removedLog).toBe(false);
    expect(delLastReal.data.exercises[0].logs.find((l) => l.id === 'log_legacy')).toEqual(legacy);

    // 手动删掉占位组本身后，真实补录组作为正式组保留（无次数无体感也保留）
    const delLegacyPlaceholder = deleteSetEntries(reAppended.data, 'ex_a', reAppended.log.id, [reAppended.log.entries![0].id]);
    if (!delLegacyPlaceholder.ok) throw new Error('delLegacyPlaceholder failed');
    const keptEntries = delLegacyPlaceholder.data.exercises[0].logs[1].entries!;
    expect(keptEntries).toHaveLength(2);
    expect(keptEntries.every((e) => !e.legacyOrigin)).toBe(true);
  });
});
