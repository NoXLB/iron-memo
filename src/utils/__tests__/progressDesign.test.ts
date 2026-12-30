import { describe, expect, it } from 'vitest';
import type { AppData, Exercise, SetEntry, Settings, TrainingType, WorkoutLog } from '../../types';
import { buildSetComparison, draftFromComparisonSet, originalOrder } from '../setComparison';
import { findProgress, periodProgress, progressOnDate, recentProgress } from '../progress';
import {
  describeGoalRule,
  evaluateGoalOnDay,
  goalAchievementDates,
  goalHistory,
  pauseGoal,
  resumeGoal,
  saveGoal,
  endGoal,
  validateGoalDraft,
} from '../goals';
import { appendSetsToDay, createExercise, deriveExercise, updateSetEntry, validateSettings } from '../workout';
import { parseBackupText, serializeExport, buildExportBackup } from '../storage';
import { formatDuration, parseDurationInput } from '../trainingTypes';
import { compareExerciseAction, deriveBodyChanges, deriveBodyTimeline } from '../bodyChanges';
import { makeExercise, makeData, makeLog, TODAY } from '../../test/fixtures';
import { loadHistories } from '../review';

const SETTINGS: Settings = { maintainAlertThreshold: 4, inactivityThresholdDays: 30 };

function entry(date: string, weight: number | null, reps?: number, feeling?: SetEntry['feeling'], extra: Partial<SetEntry> = {}): SetEntry {
  const e: SetEntry = { id: `${date}_${Math.random().toString(36).slice(2, 8)}`, reps, feeling, ...extra };
  if (weight !== null) {
    e.calcType = extra.calcType ?? 'machine';
    e.unit = extra.unit ?? 'kg';
    e.totalWeight = weight;
  }
  return e;
}

function logOf(date: string, entries: SetEntry[], extra: Partial<WorkoutLog> = {}): WorkoutLog {
  const rawType = extra.trainingType ?? entries.find((e) => e.trainingType)?.trainingType ?? 'weighted';
  const type: TrainingType = rawType;
  const stamp = (e: SetEntry): SetEntry => ({
    ...e,
    ...(type !== 'weighted' ? { trainingType: type } : {}),
    id: `${e.id || date}_${Math.random().toString(36).slice(2, 7)}`,
  });
  if (type === 'weighted' || type === 'assisted') {
    const main = entries.find((e) => e.totalWeight !== undefined) ?? entries[0];
    const log: WorkoutLog = {
      id: `log_${date}`,
      date,
      calcType: main?.calcType ?? 'machine',
      unit: main?.unit ?? 'kg',
      totalWeight: main?.totalWeight ?? 0,
      entries: entries.map(stamp),
      ...extra,
    };
    if (main?.calcType === 'barbell') {
      log.baseWeight = main.baseWeight ?? 20;
      log.sideWeight = main.sideWeight ?? 0;
    } else if (main?.calcType === 'dumbbell') {
      log.sideWeight = main.sideWeight ?? 0;
    }
    return log;
  }
  return {
    id: `log_${date}`,
    date,
    trainingType: type,
    entries: entries.map(stamp),
    ...extra,
  };
}

function sets(...weightsAndReps: [number | null, number | undefined, SetEntry['feeling']?][]): SetEntry[] {
  return weightsAndReps.map(([w, reps, feeling]) => entry('x', w, reps, feeling));
}

describe('§1 逐组对照', () => {
  it('上次 40 kg 热身 + 三组 60 kg，今天直接做 60 kg：从上次第一个 60 kg 对齐并保留原始顺序', () => {
    const prev = logOf('2026-12-15', sets([40, 10, 'easy'], [60, 10, 'good'], [60, 8, 'good'], [60, 6, 'hard']));
    const todayLog = logOf(TODAY, sets([60, 8, 'good'], [60, 8, 'good']));
    const exercise = makeExercise([prev, todayLog], { name: '卧推' });
    const c = buildSetComparison(exercise, TODAY);
    expect(c.hasPrevious).toBe(true);
    expect(c.lastDate).toBe('2026-12-15');
    expect(c.sameCondition).toBe(true);
    expect(c.conditionLabel).toBe('60 kg');
    expect(c.prevSets.map((s) => s.value)).toEqual([10, 8, 6]);
    expect(c.todaySets.map((s) => s.value)).toEqual([8, 8]);
    expect(c.rows).toHaveLength(3);
    expect(c.rows[0]).toMatchObject({ setNumber: 1, deltaText: '−2 次', deltaTone: 'down' });
    expect(c.rows[1]).toMatchObject({ setNumber: 2, deltaText: '持平', deltaTone: 'same' });
    expect(c.rows[2].today).toBeNull();
    expect(c.rows[2].isNext).toBe(true);
    expect(c.rows[2].prev?.value).toBe(6);
    expect(c.rows[2].prev?.feeling).toBe('hard');
    expect(c.todayOtherSets).toBe(0);
    expect(c.prevOtherSets).toBe(1);
    // 原始顺序保留 4 组（含 40 kg 热身）
    const orig = originalOrder(exercise, '2026-12-15');
    expect(orig.map((o) => o.setNumber)).toEqual([1, 2, 3, 4]);
    expect(orig[0].text).toContain('40 kg');
  });

  it('用上次：只带入对应组配重与已填次数，缺次数留空，体感永不复制', () => {
    const prev = logOf('2026-12-15', sets([60, 10, 'hard'], [60, undefined, 'good'], [60, 6, 'hard']));
    const exercise = makeExercise([prev]);
    // 练前（今天还没有记录）
    const pre = buildSetComparison(exercise, TODAY);
    expect(pre.todaySets).toHaveLength(0);
    expect(pre.rows[0].isNext).toBe(true);
    const draft1 = draftFromComparisonSet(pre.nextReference, 'weighted');
    expect(draft1).toEqual({
      count: 1,
      weight: { calcType: 'machine', unit: 'kg', totalWeight: 60 },
      reps: 10,
    });
    expect('feeling' in (draft1 as object)).toBe(false);
    // 记了 1 组后再用上次 → 对应第 2 组（缺次数）
    const todayLog = logOf(TODAY, sets([60, 8, 'good']));
    const mid = buildSetComparison(makeExercise([prev, todayLog]), TODAY);
    expect(mid.rows[1].isNext).toBe(true);
    const draft2 = draftFromComparisonSet(mid.nextReference, 'weighted');
    expect(draft2?.reps).toBeUndefined();
    expect(draft2?.weight?.totalWeight).toBe(60);
    // 上次 3 组、今天已记 2 组 → 下一组对应上次第 3 组；上次 2 组、今天 2 组 → 无对应参考
    const two = logOf(TODAY, sets([60, 8, 'good'], [60, 8, 'good']));
    const after = buildSetComparison(makeExercise([prev, two]), TODAY);
    expect(after.nextReference?.setNumber).toBe(3);
    expect(after.nextReference?.value).toBe(6);
    const prevTwo = logOf('2026-12-15', sets([60, 10, 'hard'], [60, 8, 'good']));
    const afterTwo = buildSetComparison(makeExercise([prevTwo, two]), TODAY);
    expect(afterTwo.nextReference).toBeNull();
  });

  it('上次没有练相同重量：保留真实数值和条件，不悄悄换成更早的好成绩；另给最近同重日期', () => {
    const early = logOf('2026-12-10', sets([60, 12, 'good'], [60, 12, 'good'], [60, 12, 'good']));
    const prev = logOf('2026-12-15', sets([50, 8, 'good'], [50, 8, 'good']));
    const todayLog = logOf(TODAY, sets([60, 8, 'good']));
    const c = buildSetComparison(makeExercise([early, prev, todayLog]), TODAY);
    expect(c.lastDate).toBe('2026-12-15');
    expect(c.sameCondition).toBe(false);
    expect(c.prevSets.map((s) => s.value)).toEqual([8, 8]);
    expect(c.prevSets[0].weightText).toBe('50 kg');
    expect(c.lastSameConditionDate).toBe('2026-12-10');
    expect(c.rows[0].deltaText).toBe('条件不同');
    expect(c.totalDelta).toBeNull();
    expect(c.note).toContain('没有练 60 kg');
  });

  it('总次数只在组数相同且逐组填齐时比较；10/8/6 → 8/8/8 同为 24 次，单组最佳 10→8，前三组最少 6→8', () => {
    const prev = logOf('2026-12-15', sets([60, 10, 'good'], [60, 8, 'good'], [60, 6, 'hard']));
    const todayLog = logOf(TODAY, sets([60, 8, 'good'], [60, 8, 'good'], [60, 8, 'good']));
    const c = buildSetComparison(makeExercise([prev, todayLog]), TODAY);
    expect(c.totalPrev).toBe(24);
    expect(c.totalToday).toBe(24);
    expect(c.totalDelta).toBe(0);
    expect(c.bestPrev).toBe(10);
    expect(c.bestToday).toBe(8);
    expect(c.first3Prev).toBe(6);
    expect(c.first3Today).toBe(8);
    // 组数不同不比较总量
    const today4 = logOf(TODAY, sets([60, 8], [60, 8], [60, 8], [60, 8]));
    expect(buildSetComparison(makeExercise([prev, today4]), TODAY).totalDelta).toBeNull();
    // 缺次数不比较总量，且位置不前移
    const missing = logOf(TODAY, sets([60, 8], [60, undefined], [60, 8]));
    const cm = buildSetComparison(makeExercise([prev, missing]), TODAY);
    expect(cm.totalDelta).toBeNull();
    expect(cm.rows.map((r) => r.today?.value)).toEqual([8, null, 8]);
    expect(cm.rows[1].deltaText).toBe('未填');
  });

  it('辅助：30 kg×8 → 25 kg×8 显示「相同次数，辅助少 5 kg」；次数不同只列原值与真实条件', () => {
    const prev = logOf('2026-12-15', sets([30, 8, 'good'], [30, 8, 'good']), { trainingType: 'assisted' });
    const entries = sets([25, 8, 'good']).map((e) => ({ ...e, trainingType: 'assisted' as const }));
    const todayLog = logOf(TODAY, entries, { trainingType: 'assisted' });
    const c = buildSetComparison(makeExercise([prev, todayLog], { trainingType: 'assisted' }), TODAY);
    expect(c.sameCondition).toBe(false);
    expect(c.rows[0].deltaText).toBe('相同次数，辅助少 5 kg');
    expect(c.rows[0].deltaTone).toBe('good');
    // 依据/表头分别显示两天真实条件
    expect(c.conditionLabel).toBe('辅助 25 kg');
    expect(c.prevConditionLabel).toBe('辅助 30 kg');
    expect(c.prevSets[0].weightText).toBe('辅助 30 kg');
    expect(c.todaySets[0].weightText).toBe('辅助 25 kg');
    // 改成 6 次 → 次数不同，只列原值，不推断轻松程度
    const entries6 = sets([25, 6, 'good']).map((e) => ({ ...e, trainingType: 'assisted' as const }));
    const c6 = buildSetComparison(makeExercise([prev, logOf(TODAY, entries6, { trainingType: 'assisted' })], { trainingType: 'assisted' }), TODAY);
    expect(c6.rows[0].deltaText).toBe('—');
    expect(c6.rows[0].deltaTone).toBe('none');
  });

  it('自重按组序对照；计时按秒数比较；旧版占位只展示日期和配重', () => {
    const bwPrev = logOf('2026-12-15', sets([null, 15, 'good'], [null, 12, 'good']).map((e) => ({ ...e, trainingType: 'bodyweight' as const })), { trainingType: 'bodyweight' });
    const bwToday = logOf(TODAY, sets([null, 15, 'good'], [null, 13, 'good']).map((e) => ({ ...e, trainingType: 'bodyweight' as const })), { trainingType: 'bodyweight' });
    const bw = buildSetComparison(makeExercise([bwPrev, bwToday], { trainingType: 'bodyweight' }), TODAY);
    expect(bw.conditionLabel).toBe('自重');
    expect(bw.rows[1].deltaText).toBe('+1 次');

    const tPrev = logOf('2026-12-15', [{ id: 't1', trainingType: 'timed', durationSec: 65, feeling: 'good' }, { id: 't2', trainingType: 'timed', durationSec: 59, feeling: 'good' }], { trainingType: 'timed' });
    const tToday = logOf(TODAY, [{ id: 't3', trainingType: 'timed', durationSec: 65, feeling: 'good' }, { id: 't4', trainingType: 'timed', durationSec: 60, feeling: 'good' }], { trainingType: 'timed' });
    const timed = buildSetComparison(makeExercise([tPrev, tToday], { trainingType: 'timed' }), TODAY);
    expect(timed.rows[0].deltaText).toBe('持平');
    expect(timed.rows[1].deltaText).toBe('+1 秒');

    const legacy = makeLog('2026-12-15', 60, 'kg', 'machine');
    const c = buildSetComparison(makeExercise([legacy, logOf(TODAY, sets([60, 8]))]), TODAY);
    expect(c.prevLegacy).toBe(true);
    expect(c.prevSets).toHaveLength(0);
    expect(c.note).toContain('旧版重量记录');
  });
});

describe('§2 发现没有刷新单组纪录的进步', () => {
  it('三组都做到了：首日只建基准；超过此前所有可比日才记新高', () => {
    const d1 = logOf('2026-12-01', sets([60, 6], [60, 6], [60, 6, 'good']));
    const ex1 = makeExercise([d1]);
    expect(findProgress(ex1, SETTINGS).filter((a) => a.isRecord)).toHaveLength(0);
    expect(findProgress(ex1, SETTINGS)[0].kind).toBe('first3-first');

    const d2 = logOf('2026-12-08', sets([60, 8], [60, 8], [60, 8, 'good']));
    const d3 = logOf('2026-12-12', sets([60, 8], [60, 8], [60, 7]));
    const items = findProgress(makeExercise([d1, d2, d3]), SETTINGS).filter((a) => a.kind === 'first3-high');
    expect(items).toHaveLength(1);
    expect(items[0].date).toBe('2026-12-08');
    expect(items[0].todayValue).toBe(8);
    expect(items[0].previousValue).toBe(6);
    expect(items[0].detail).toContain('此前最好为 6 次（2026-12-01）');
  });

  it('后几组多做了：10,8,6 → 10,8,8；上次缺次数时不跳过（直接不判断）', () => {
    const d1 = logOf('2026-12-01', sets([60, 10], [60, 8], [60, 6]));
    const d2 = logOf('2026-12-08', sets([60, 10], [60, 8], [60, 8]));
    const item = findProgress(makeExercise([d1, d2]), SETTINGS).find((a) => a.kind === 'later-sets');
    expect(item).toBeDefined();
    expect(item?.date).toBe('2026-12-08');
    expect(item?.detail).toContain('前 2 组相同');
    expect(item?.detail).toContain('第 3 组多做了 2 次');
    expect(item?.setNumbers).toEqual([1, 2, 3]);

    const dMissing = logOf('2026-12-08', sets([60, 10], [60, undefined], [60, 8]));
    const d3 = logOf('2026-12-15', sets([60, 10], [60, 9], [60, 9]));
    const afterMissing = findProgress(makeExercise([d1, dMissing, d3]), SETTINGS).filter((a) => a.kind === 'later-sets');
    // 紧邻的上一个有记录日 dMissing 缺次数 → 不跳过它去和 d1 比较
    expect(afterMissing).toHaveLength(0);
  });

  it('曾经的尝试成为主力：只做 1 组、吃力且高于当天主力，之后连续 3 个训练日以它为主力且每天至少 2 组；仅提示一次', () => {
    const attempt = logOf('2026-11-11', sets([45, 8, 'good'], [45, 8, 'good'], [45, 8, 'good'], [50, 5, 'hard']));
    const d1 = logOf('2026-12-10', sets([50, 8, 'good'], [50, 8, 'good']));
    const d2 = logOf('2026-12-12', sets([50, 8, 'good'], [50, 8, 'good']));
    const d3 = logOf('2026-12-14', sets([50, 8, 'good'], [50, 8, 'good']));
    const items = findProgress(makeExercise([attempt, d1, d2, d3]), SETTINGS).filter((a) => a.kind === 'attempt-main');
    expect(items).toHaveLength(1);
    expect(items[0].date).toBe('2026-12-14');
    expect(items[0].headline).toBe('50 kg 已成为主力');
    expect(items[0].detail).toContain('2026-11-11');
    expect(items[0].detail).toContain('2026-12-10、2026-12-12、2026-12-14');
    // 删除中间一天的关键组（只剩 1 组 50 kg）→ 证据不足，撤回结论
    const broken = logOf('2026-12-12', sets([50, 8, 'good']));
    expect(findProgress(makeExercise([attempt, d1, broken, d3]), SETTINGS).filter((a) => a.kind === 'attempt-main')).toHaveLength(0);
    // 尝试当天不是只做 1 组（2 组 50 kg）→ 不成立
    const twoAttempts = logOf('2026-11-11', sets([45, 8, 'good'], [50, 5, 'hard'], [50, 5, 'hard']));
    expect(findProgress(makeExercise([twoAttempts, d1, d2, d3]), SETTINGS).filter((a) => a.kind === 'attempt-main')).toHaveLength(0);
  });

  it('同样的组次，体感更轻松：组数次数一致、体感填全、没有一组更吃力且至少一组变轻松', () => {
    const d1 = logOf('2026-12-01', sets([60, 8, 'good'], [60, 8, 'good'], [60, 8, 'hard']));
    const d2 = logOf('2026-12-08', sets([60, 8, 'good'], [60, 8, 'good'], [60, 8, 'good']));
    const item = findProgress(makeExercise([d1, d2]), SETTINGS).find((a) => a.kind === 'easier-feeling');
    expect(item).toBeDefined();
    expect(item?.detail).toContain('没有一组更吃力');
    expect(item?.detail).toContain('不是体能测量');
    // 有一组更吃力 → 不成立
    const d2Harder = logOf('2026-12-08', sets([60, 8, 'hard'], [60, 8, 'good'], [60, 8, 'good']));
    expect(findProgress(makeExercise([d1, d2Harder]), SETTINGS).filter((a) => a.kind === 'easier-feeling')).toHaveLength(0);
    // 缺体感 → 不成立
    const d2Missing = logOf('2026-12-08', sets([60, 8], [60, 8, 'good'], [60, 8, 'good']));
    expect(findProgress(makeExercise([d1, d2Missing]), SETTINGS).filter((a) => a.kind === 'easier-feeling')).toHaveLength(0);
  });

  it('回到以前的成绩：间隔超过搁置天数后首次再次达到中断前的最佳；高于旧纪录只报新高', () => {
    const old = logOf('2026-10-01', sets([60, 8], [60, 8], [60, 8, 'good']));
    const beforeGap = logOf('2026-11-01', sets([60, 6], [60, 6], [60, 6, 'good']));
    const back = logOf('2026-12-07', sets([60, 8], [60, 8], [60, 8, 'good']));
    const items = findProgress(makeExercise([old, beforeGap, back]), SETTINGS);
    const backItem = items.find((a) => a.kind === 'back-to-form');
    expect(backItem).toBeDefined();
    expect(backItem?.detail).toContain('间隔 36 天');
    // 高于旧纪录：只报新高，不报回到旧成绩
    const higher = logOf('2026-12-07', sets([60, 9], [60, 9], [60, 9, 'good']));
    const higherItems = findProgress(makeExercise([old, beforeGap, higher]), SETTINGS);
    expect(higherItems.some((a) => a.kind === 'back-to-form')).toBe(false);
    expect(higherItems.some((a) => a.kind === 'first3-high' && a.date === '2026-12-07')).toBe(true);
    // 全程没有超过 30 天的间隔 → 不成立
    const oldNoGap = logOf('2026-10-25', sets([60, 8], [60, 8], [60, 8, 'good']));
    const shortGap = logOf('2026-11-21', sets([60, 8], [60, 8], [60, 8, 'good']));
    expect(findProgress(makeExercise([oldNoGap, beforeGap, shortGap]), SETTINGS).some((a) => a.kind === 'back-to-form')).toBe(false);

    // 回归当天低于旧成绩、几天后首次追平：保留到实际追平那天（不是回归当天，也不漏报）
    const nov1 = logOf('2026-11-01', sets([60, 8], [60, 8], [60, 8, 'good']));
    const dec13 = logOf('2026-12-13', sets([60, 6], [60, 6], [60, 6, 'good']));
    const dec16 = logOf('2026-12-16', sets([60, 8], [60, 8], [60, 8, 'good']));
    const caught = findProgress(makeExercise([nov1, dec13, dec16]), SETTINGS).filter((a) => a.kind === 'back-to-form');
    expect(caught).toHaveLength(1);
    expect(caught[0].date).toBe('2026-12-16');
    expect(caught[0].previousValue).toBe(8);
    expect(caught[0].detail).toContain('间隔 42 天后首次回到以前的成绩');
  });

  it('以达成日期落入周期；历史基准可早于本期；优先级：成为主力 > 整组新高 > 回到旧成绩 > 后几组 > 体感', () => {
    const old = logOf('2026-11-01', sets([60, 6], [60, 6], [60, 6, 'good']));
    const todayLog = logOf(TODAY, sets([60, 8], [60, 8], [60, 8, 'good']));
    const ex = makeExercise([old, todayLog]);
    const period = periodProgress([ex], '2026-12-01', TODAY, SETTINGS);
    expect(period).toHaveLength(1);
    expect(period[0].items.every((a) => a.date >= '2026-12-01')).toBe(true);
    expect(period[0].items.some((a) => a.kind === 'first3-high')).toBe(true);
    const onToday = progressOnDate(ex, TODAY, SETTINGS).filter((a) => a.isRecord);
    expect(onToday[0].kind).toBe('first3-high');
    expect(recentProgress(ex, SETTINGS)[0].date).toBe(TODAY);
  });
});

describe('§3 个人训练目标', () => {
  function goalFor(overrides: Partial<Parameters<typeof saveGoal>[1]> = {}) {
    return {
      trainingType: 'weighted' as TrainingType,
      calcType: 'machine' as const,
      unit: 'kg',
      weight: 60,
      setCount: 3,
      minValue: 8,
      maxValue: 12,
      ...overrides,
    };
  }
  function withGoal(logs: WorkoutLog[], input: Parameters<typeof saveGoal>[1] = goalFor()) {
    const exercise = makeExercise(logs, input.trainingType !== 'weighted' ? { trainingType: input.trainingType } : undefined);
    const saved = saveGoal(exercise, input, TODAY);
    if (!saved.ok) throw new Error('goal failed');
    return { exercise: saved.exercise, goal: saved.goal };
  }
  function evalToday(entries: SetEntry[], input: Parameters<typeof saveGoal>[1] = goalFor()) {
    const { exercise, goal } = withGoal([logOf(TODAY, entries)], input);
    return evaluateGoalOnDay(goal, TODAY, exercise.logs[0]);
  }

  it('目标规则复述：60 kg，3 组，每组至少 8 次，进阶到 12 次', () => {
    expect(describeGoalRule(goalFor())).toBe('60 kg，3 组，每组至少 8 次，进阶到 12 次');
    expect(describeGoalRule(goalFor({ maxValue: undefined }))).toBe('60 kg，3 组，每组至少 8 次');
    expect(describeGoalRule(goalFor({ trainingType: 'bodyweight', weight: undefined, calcType: undefined, unit: undefined }))).toBe('自重，3 组，每组至少 8 次，进阶到 12 次');
    expect(describeGoalRule(goalFor({ trainingType: 'timed', weight: undefined, calcType: undefined, unit: undefined, minValue: 60, maxValue: 75 }))).toBe('每组时长，3 组，每组至少 1 分钟，进阶到 1 分 15 秒');
  });

  it('任意 N 组各自达线即完成：8、未填、8 → 2/3 且不能宣判未达标；8、8、7 → 2/3 不显示失败', () => {
    const p1 = evalToday(sets([40, 10, 'good'], [60, 8, 'good'], [60, 8, 'good']));
    expect(p1.achievedCount).toBe(2);
    expect(p1.matchedSetNumbers).toEqual([2, 3]);
    expect(p1.otherSetCount).toBe(1);
    expect(p1.done).toBe(false);

    const p2 = evalToday(sets([60, 8, 'good'], [60, undefined, 'good'], [60, 8, 'good']));
    expect(p2.achievedCount).toBe(2);
    expect(p2.missingCount).toBe(1);
    expect(p2.done).toBe(false);
    expect(p2.conditionSetCount).toBe(3);

    const p3 = evalToday(sets([60, 8, 'easy'], [60, 8, 'good'], [60, 7, 'hard']));
    expect(p3.achievedCount).toBe(2);
    expect(p3.done).toBe(false);
  });

  it('任意 N 个真实组：7、8、8、8 → 计入第 2、3、4 组；轻松组也计入；12、10、9 → 1/3 达到 12；12、12、13 → 已达上限', () => {
    const p1 = evalToday(sets([60, 7, 'hard'], [60, 8, 'good'], [60, 8, 'good'], [60, 8, 'easy']));
    expect(p1.done).toBe(true);
    expect(p1.matchedSetNumbers).toEqual([2, 3, 4]);
    expect(p1.upperSetNumbers).toEqual([]);
    // 前三组最低仍为 7 次，不产生「三组均达 8 次」的前三组纪录
    const ex = makeExercise([logOf(TODAY, sets([60, 7, 'hard'], [60, 8, 'good'], [60, 8, 'good'], [60, 8, 'easy']))]);
    expect(findProgress(ex, SETTINGS).some((a) => (a.kind === 'first3-high' || a.kind === 'first3-first') && a.todayValue >= 8)).toBe(false);

    const p2 = evalToday(sets([60, 12, 'good'], [60, 10, 'good'], [60, 9, 'good']));
    expect(p2.done).toBe(true);
    expect(p2.upperDone).toBe(false);
    expect(p2.upperSetNumbers).toEqual([1]);

    const p3 = evalToday(sets([60, 12, 'good'], [60, 12, 'good'], [60, 13, 'hard']));
    expect(p3.done).toBe(true);
    expect(p3.upperDone).toBe(true);
    expect(p3.lastSetHard).toBe(true);

    const p4 = evalToday(sets([62.5, 8, 'good'], [62.5, 8, 'good']));
    expect(p4.conditionMismatch).toBe(true);
    expect(p4.achievedCount).toBe(0);
    expect(p4.otherSetCount).toBe(2);
  });

  it('目标从今天生效；修改目标时旧目标在昨天结束（以前训练日保留原目标），暂停/恢复/结束', () => {
    const yesterdayLog = logOf('2026-12-15', sets([60, 8], [60, 8], [60, 8, 'good']));
    const ex = makeExercise([yesterdayLog]);
    const first = saveGoal(ex, goalFor({ minValue: 8, maxValue: undefined }), TODAY);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // 今天建立的目标当天修改 → 直接替换，不留下空目标
    const replacedSameDay = saveGoal(first.exercise, goalFor({ minValue: 9, maxValue: undefined }), TODAY);
    expect(replacedSameDay.ok && replacedSameDay.exercise.goals?.length).toBe(1);

    // 昨天建立、今天修改：旧目标 endDate = 昨天
    const oldGoal = saveGoal(ex, goalFor({ minValue: 8, maxValue: undefined }), '2026-12-15');
    expect(oldGoal.ok).toBe(true);
    if (!oldGoal.ok) return;
    const modified = saveGoal({ ...oldGoal.exercise, logs: [yesterdayLog, logOf(TODAY, sets([60, 9]))] }, goalFor({ minValue: 9, maxValue: undefined }), TODAY);
    expect(modified.ok).toBe(true);
    if (!modified.ok) return;
    const goals = modified.exercise.goals ?? [];
    expect(goals).toHaveLength(2);
    expect(goals[0]).toMatchObject({ status: 'ended', startDate: '2026-12-15', endDate: '2026-12-15', minValue: 8 });
    expect(goals[1]).toMatchObject({ status: 'active', startDate: TODAY, minValue: 9 });
    // 昨天的训练日仍按旧目标（8 次）评估达成
    expect(goalAchievementDates(modified.exercise, goals[0])).toEqual(['2026-12-15']);

    // 暂停 → 不催促、不产生未完成天数；恢复；结束
    const paused = pauseGoal(modified.exercise, goals[1].id, TODAY);
    expect(paused?.goals?.[1].status).toBe('paused');
    const resumed = resumeGoal(paused as Exercise, goals[1].id, '2026-12-18');
    expect(resumed?.goals?.[1].status).toBe('active');
    const ended = endGoal(resumed as Exercise, goals[1].id, '2026-12-20');
    expect(ended?.goals?.[1]).toMatchObject({ status: 'ended', endDate: '2026-12-19' });
  });

  it('目标详情：达成日期按不同训练日计；计时目标按秒、自重不填重量', () => {
    const ex = makeExercise([
      logOf('2026-12-10', sets([60, 8], [60, 8], [60, 8, 'good'])),
      logOf('2026-12-12', sets([60, 8], [60, 8], [60, 8, 'good'])),
      logOf(TODAY, sets([60, 8], [60, 8], [60, 8, 'good'], [60, 8, 'good'])),
    ]);
    const saved = saveGoal(ex, goalFor(), '2026-12-10');
    if (!saved.ok) throw new Error('goal');
    expect(goalAchievementDates(saved.exercise, saved.goal)).toEqual(['2026-12-10', '2026-12-12', TODAY]);
    const history = goalHistory(saved.exercise, saved.goal);
    expect(history).toHaveLength(3);

    const timedGoal = saveGoal(makeExercise([], { trainingType: 'timed' }), {
      trainingType: 'timed',
      setCount: 3,
      minValue: 60,
      maxValue: 75,
    }, TODAY);
    expect(timedGoal.ok).toBe(true);
    if (timedGoal.ok) {
      const progress = evaluateGoalOnDay(timedGoal.goal, TODAY, logOf(TODAY, [
        { id: 't1', trainingType: 'timed', durationSec: 65, feeling: 'good' },
        { id: 't2', trainingType: 'timed', durationSec: 60, feeling: 'good' },
        { id: 't3', trainingType: 'timed', durationSec: 55, feeling: 'hard' },
      ], { trainingType: 'timed' }));
      expect(progress.achievedCount).toBe(2);
      expect(progress.missingCount).toBe(0);
      expect(progress.done).toBe(false);
      // 验证校验：进阶必须高于最低
      expect(validateGoalDraft({ trainingType: 'timed', setCount: 3, minValue: 60, maxValue: 60 }).ok).toBe(false);
    }
  });
});

describe('§3 提醒只说一件事（deriveExercise）', () => {
  const fourDays = ['2026-12-07', '2026-12-10', '2026-12-13', TODAY].map((d) => logOf(d, sets([45, 8, 'good'])));

  it('无目标普通负重：维持提示改为「同重已练 4 天，查看表现」', () => {
    const d = deriveExercise(makeExercise(fourDays), TODAY, SETTINGS);
    expect(d.showHint).toBe(true);
    expect(d.reminderKind).toBe('increase');
    expect(d.reminderText).toBe('同重已练 4 天，查看表现');
  });

  it('有进行中的目标时用目标进度替代通用提示；暂停目标不重新催加重', () => {
    const ex = makeExercise(fourDays);
    const saved = saveGoal(ex, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 45, setCount: 3, minValue: 8, maxValue: 12 }, TODAY);
    if (!saved.ok) throw new Error('goal');
    const withToday = { ...saved.exercise, logs: [...saved.exercise.logs.filter((l) => l.date !== TODAY), logOf(TODAY, sets([45, 8, 'good'], [45, 8, 'good']))] };
    const d = deriveExercise(withToday, TODAY, SETTINGS);
    expect(d.showHint).toBe(false);
    expect(d.reminderKind).toBe('goal');
    expect(d.goalProgress?.achievedCount).toBe(2);
    expect(d.reminderText).toBe('已有 2/3 组达到 8 次');

    const pausedEx = { ...withToday, goals: withToday.goals?.map((g) => ({ ...g, status: 'paused' as const })) };
    const paused = deriveExercise(pausedEx, TODAY, SETTINGS);
    expect(paused.showHint).toBe(false);
    expect(paused.pausedGoal).not.toBeNull();
    expect(paused.reminderKind).toBeNull();
  });

  it('长休回归或已有吃力提示时保留背景说明，达标事实仍可由 goalProgress 查看', () => {
    const ex = makeExercise([logOf('2026-10-01', sets([45, 8, 'good'])), ...fourDays]);
    const saved = saveGoal(ex, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 45, setCount: 3, minValue: 8, maxValue: 12 }, TODAY);
    if (!saved.ok) throw new Error('goal');
    // 最后一天间隔超过 30 天（12-13 → 今日 12-16 不超，改成 11-01 → 12-16 超 30）
    const logs = [logOf('2026-10-01', sets([45, 8, 'good'])), logOf('2026-11-01', sets([45, 8, 'good'])), logOf(TODAY, sets([45, 8, 'good'], [45, 8, 'good'], [45, 8, 'good']))];
    const returningEx = { ...saved.exercise, logs };
    const d = deriveExercise(returningEx, TODAY, SETTINGS);
    expect(d.reminderKind).toBe('returning');
    expect(d.goalProgress?.done).toBe(true);
  });
});

describe('§4 训练类型、记录与备份', () => {
  it('时长格式化与解析：65 秒 = 1 分 5 秒；1:05 = 65 秒；拒绝非法值', () => {
    expect(formatDuration(65)).toBe('1 分 5 秒');
    expect(formatDuration(60)).toBe('1 分钟');
    expect(formatDuration(45)).toBe('45 秒');
    expect(parseDurationInput('1:05')).toEqual({ ok: true, value: 65 });
    expect(parseDurationInput('65')).toEqual({ ok: true, value: 65 });
    expect(parseDurationInput('1:75').ok).toBe(false);
    expect(parseDurationInput('abc').ok).toBe(false);
    expect(parseDurationInput('0').ok).toBe(false);
  });

  it('四类动作独立：自重不写 0 kg，计时只写秒数；辅助写辅助量；快捷记录按类型工作', () => {
    const data = makeData([]);
    const bw = createExercise(data, {
      name: '俯卧撑', bodyPart: '胸', trainingType: 'bodyweight', calcType: 'machine', unit: '次', values: {},
      date: TODAY, today: TODAY, feeling: 'good', reps: 15, setCount: 3,
    }, (p) => `${p}_1`);
    expect(bw.ok).toBe(true);
    if (!bw.ok) return;
    const bwEx = bw.exercise;
    expect(bwEx.trainingType).toBe('bodyweight');
    const bwLog = bwEx.logs[0];
    expect(bwLog.trainingType).toBe('bodyweight');
    expect(bwLog.totalWeight).toBeUndefined();
    expect(bwLog.entries?.every((e) => e.trainingType === 'bodyweight' && e.totalWeight === undefined && e.reps === 15)).toBe(true);
    const bwData: AppData = { ...data, exercises: [bwEx] };
    const add = appendSetsToDay(bwData, {
      exerciseId: bwEx.id, date: TODAY, trainingType: 'bodyweight', calcType: 'machine', unit: '次', values: {},
      today: TODAY, feeling: 'easy', reps: 12, count: 1,
    });
    expect(add.status).toBe('saved');
    if (add.status === 'saved') {
      expect(add.log.totalWeight).toBeUndefined();
      expect(add.log.entries).toHaveLength(4);
    }

    const timed = createExercise(data, {
      name: '平板支撑', bodyPart: '腹', trainingType: 'timed', calcType: 'machine', unit: '秒', values: {},
      date: '2026-12-14', today: TODAY, feeling: 'good', durationSec: 65, setCount: 3,
    }, (p) => `${p}_2`);
    expect(timed.ok).toBe(true);
    if (!timed.ok) return;
    expect(timed.exercise.logs[0].entries?.map((e) => e.durationSec)).toEqual([65, 65, 65]);
    expect(timed.exercise.logs[0].totalWeight).toBeUndefined();
    const tData: AppData = { ...data, exercises: [timed.exercise] };
    const tAdd = appendSetsToDay(tData, {
      exerciseId: timed.exercise.id, date: TODAY, trainingType: 'timed', calcType: 'machine', unit: '秒', values: {},
      today: TODAY, feeling: 'good', durationSec: 70, count: 1,
    });
    expect(tAdd.status).toBe('saved');
    if (tAdd.status === 'saved') expect(tAdd.log.entries?.at(-1)?.durationSec).toBe(70);
    const derivedTimed = deriveExercise({ ...timed.exercise, logs: tAdd.status === 'saved' ? [timed.exercise.logs[0], tAdd.log] : timed.exercise.logs }, TODAY, SETTINGS);
    expect(derivedTimed.typeState.dayCount).toBe(2);
    expect(derivedTimed.typeState.lastBest).toBe(70);

    const assisted = createExercise(data, {
      name: '辅助引体向上', bodyPart: '背', trainingType: 'assisted', calcType: 'machine', unit: 'kg', values: { weight: '30' },
      date: '2026-12-14', today: TODAY, feeling: 'good', reps: 8, setCount: 3,
    }, (p) => `${p}_3`);
    expect(assisted.ok).toBe(true);
    if (!assisted.ok) return;
    expect(assisted.exercise.trainingType).toBe('assisted');
    expect(assisted.exercise.logs[0]).toMatchObject({ trainingType: 'assisted', totalWeight: 30, unit: 'kg' });
    // 编辑单组：更新次数/时长按类型生效
    const targetEntry = timed.exercise.logs[0].entries?.[0];
    const upd = updateSetEntry({ ...data, exercises: [timed.exercise] }, {
      exerciseId: timed.exercise.id, logId: timed.exercise.logs[0].id, entryId: targetEntry?.id ?? '',
      calcType: 'machine', unit: '秒', values: {}, feeling: 'good', durationSec: 75,
    });
    expect(upd.ok).toBe(true);
    if (upd.ok) expect(upd.entry.durationSec).toBe(75);
  });

  it('备份 version 3 往返：训练类型、目标与组间计时设置一起保存并恢复；v1/v2 不允许夹带 v3 字段', () => {
    const base = makeData([]);
    const bw = createExercise(base, {
      name: '俯卧撑', bodyPart: '胸', trainingType: 'bodyweight', calcType: 'machine', unit: '次', values: {},
      date: TODAY, today: TODAY, feeling: 'good', reps: 15, setCount: 3,
    }, (p) => `${p}_1`);
    if (!bw.ok) throw new Error('create');
    const savedGoal = saveGoal(bw.exercise, { trainingType: 'bodyweight', setCount: 3, minValue: 15, maxValue: 20 }, TODAY);
    if (!savedGoal.ok) throw new Error('goal');
    const data: AppData = {
      ...base,
      version: 3,
      settings: { ...base.settings, restTimerEnabled: true },
      exercises: [savedGoal.exercise],
    };
    const text = serializeExport(data, 'dark');
    const parsed = JSON.parse(text);
    expect(parsed.version).toBe(3);
    expect(parsed.settings.restTimerEnabled).toBe(true);
    const round = parseBackupText(text, { today: TODAY });
    expect(round.ok).toBe(true);
    if (!round.ok) return;
    expect(round.data.version).toBe(3);
    expect(round.data.settings.restTimerEnabled).toBe(true);
    expect(round.data.exercises[0].trainingType).toBe('bodyweight');
    expect(round.data.exercises[0].goals).toHaveLength(1);
    expect(round.data.exercises[0].goals?.[0]).toMatchObject({ trainingType: 'bodyweight', setCount: 3, minValue: 15, maxValue: 20 });
    expect(round.data.exercises[0].logs[0].totalWeight).toBeUndefined();
    expect(round.data.exercises[0].logs[0].entries?.[0].reps).toBe(15);

    // v2 携带 v3 字段 → 拒绝
    const v2 = parseBackupText(JSON.stringify({ ...buildExportBackup(data, 'light'), version: 2 }), { today: TODAY });
    expect(v2.ok).toBe(false);
    if (!v2.ok) expect(v2.errors[0].message).toContain('version: 3');
    // 自重记录夹带 0 kg → 拒绝
    const bad = JSON.parse(text);
    bad.exercises[0].logs[0].totalWeight = 0;
    delete bad.exercises[0].logs[0].trainingType;
    bad.exercises[0].logs[0].calcType = 'machine';
    bad.exercises[0].logs[0].unit = 'kg';
    const badRead = parseBackupText(JSON.stringify(bad), { today: TODAY });
    expect(badRead.ok).toBe(false);
  });

  it('旧动作不凭名称猜测：缺省训练类型按普通负重；辅助不支持杠铃哑铃；设置校验 restTimerEnabled', () => {
    const legacy = makeExercise([logOf('2026-12-01', sets([45, 8]))]);
    const d = deriveExercise(legacy, TODAY, SETTINGS);
    expect(d.trainingType).toBe('weighted');
    expect(d.currentStage).not.toBeNull();
    expect(validateSettings({ ...SETTINGS, restTimerEnabled: true }).ok).toBe(true);
    expect(validateSettings({ ...SETTINGS, restTimerEnabled: 'yes' as unknown as boolean }).ok).toBe(false);

    const created = createExercise(makeData([]), {
      name: '辅助卧推', bodyPart: '胸', trainingType: 'assisted', calcType: 'barbell', unit: 'kg', values: { baseWeight: '20', sideWeight: '10' },
      date: TODAY, today: TODAY,
    }, (p) => `${p}_x`);
    expect(created.ok).toBe(false);
  });

  it('身体变化：新训练类型列为暂未比较且不挤入分母；整组或目标成绩独立列在动作证据下', () => {
    const timeline = deriveBodyTimeline(TODAY, 28);
    const bwEx = { ...makeExercise([logOf('2026-12-01', sets([null, 15]).map((e) => ({ ...e, trainingType: 'bodyweight' as const })), { trainingType: 'bodyweight' })], { trainingType: 'bodyweight' as const }) };
    const compare = compareExerciseAction(bwEx, bwEx.logs, timeline, 0);
    expect(compare.status).toBe('skip');
    expect(compare.why).toContain('暂未比较');
    expect(compare.why).toContain('不挤入分母');

    // 普通负重动作 + 整组新高：仍 1 票，extraNotes 独立列出
    const ex = makeExercise([
      logOf('2026-12-01', sets([60, 6], [60, 6], [60, 6, 'good'])),
      logOf('2026-12-02', sets([60, 7], [60, 7], [60, 7, 'good'])),
      logOf('2026-12-13', sets([60, 8], [60, 8], [60, 8, 'good'])),
      logOf('2026-12-15', sets([60, 8], [60, 8], [60, 8, 'good'])),
    ], { id: 'ex_bench', name: '卧推' });
    const bwOnly = makeExercise([logOf('2026-12-10', sets([null, 15]).map((e) => ({ ...e, trainingType: 'bodyweight' as const })), { trainingType: 'bodyweight' })], { id: 'ex_push', name: '俯卧撑', trainingType: 'bodyweight' });
    const report = deriveBodyChanges({ exercises: [ex, bwOnly], today: TODAY, period: 28, settings: SETTINGS });
    expect(report.n).toBe(1);
    expect(report.skip).toBe(1);
    const bench = report.items.find((i) => i.exerciseId === 'ex_bench');
    expect(bench?.extraNotes.some((n) => n.includes('前三组都至少做到了 8 次'))).toBe(true);
  });

  it('旧数据自定义单位（片、分钟等）保留原值与记录天数：只给中性「查看表现」，不出现加重文案', () => {
    // 4 个不同训练日、每天 1 组 4 片（维持 4 天）→ 中性提示
    const days = ['2026-12-01', '2026-12-05', '2026-12-10', '2026-12-14'];
    const custom = makeExercise(days.map((d) => logOf(d, [{ id: `cu_${d}`, calcType: 'machine', totalWeight: 4, unit: '片', reps: 10, feeling: 'good' }])));
    const d4 = deriveExercise(custom, TODAY, { ...SETTINGS, maintainAlertThreshold: 3 });
    expect(d4.trainingType).toBe('weighted');
    expect(d4.showHint).toBe(true);
    expect(d4.reminderText).toBe('同重已练 4 天，查看表现');
    expect(d4.reminderText ?? '').not.toMatch(/加重|增加重量/);

    // 连续轻松：自定义单位不提示「可尝试加重」
    const easyLogs = [
      logOf('2026-12-10', [{ id: 'du_1', calcType: 'machine', totalWeight: 3, unit: '档', reps: 12, feeling: 'easy' }]),
      logOf('2026-12-14', [{ id: 'du_2', calcType: 'machine', totalWeight: 3, unit: '档', reps: 12, feeling: 'easy' }]),
    ];
    const dEasy = deriveExercise(makeExercise(easyLogs), TODAY, { ...SETTINGS, maintainAlertThreshold: 4 });
    expect(dEasy.showHint).toBe(false);
    expect(dEasy.reminderKind).not.toBe('increase');
    expect(dEasy.reminderKind).not.toBe('easy');

    // 标准 kg 单位连续轻松仍保留「连续轻松，可尝试加重」
    const kgEasy = deriveExercise(
      makeExercise([
        logOf('2026-12-10', [{ id: 'ku_1', calcType: 'machine', totalWeight: 40, unit: 'kg', reps: 12, feeling: 'easy' }]),
        logOf('2026-12-14', [{ id: 'ku_2', calcType: 'machine', totalWeight: 40, unit: 'kg', reps: 12, feeling: 'easy' }]),
      ]),
      TODAY,
      SETTINGS,
    );
    expect(kgEasy.showHint).toBe(true);
    expect(kgEasy.hintReason).toBe('consecutive-easy');
    expect(kgEasy.reminderText).toBe('连续轻松，可尝试加重');
  });
});

describe('验收返工回归', () => {
  it('01 目标：单位与计重方式必须匹配；异常组合不落盘，旧异常数据仍可读取且不自动换算', () => {
    const invalidDraft = { trainingType: 'weighted' as const, calcType: 'barbell' as const, unit: '片', weight: 60, setCount: 3, minValue: 8, maxValue: 12 };
    expect(validateGoalDraft(invalidDraft).ok).toBe(false);
    const ex = makeExercise([logOf('2026-12-10', sets([60, 8], [60, 8], [60, 8, 'good']))], { defaultCalcType: 'barbell', defaultUnit: 'kg' });
    const rejected = saveGoal(ex, invalidDraft, TODAY);
    expect(rejected.ok).toBe(false);
    expect(ex.goals).toBeUndefined();

    // 训练类型不匹配（普通负重动作保存计时目标）也被拒绝
    expect(saveGoal(ex, { trainingType: 'timed', setCount: 3, minValue: 60 }, TODAY).ok).toBe(false);
    expect(saveGoal(ex, { trainingType: 'bodyweight', setCount: 3, minValue: 8 }, TODAY).ok).toBe(false);

    // 已写入的异常组合（barbell + 片）：读取/导入不锁死，保留原始值且不换算
    const legacyInvalid: Exercise = {
      ...ex,
      id: 'ex_bad_goal',
      goals: [{ id: 'g_bad', trainingType: 'weighted', calcType: 'barbell', unit: '片', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: TODAY }],
    };
    const raw = serializeExport(makeData([legacyInvalid]), 'light');
    const parsed = parseBackupText(raw, { today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.exercises[0].goals?.[0]).toMatchObject({ calcType: 'barbell', unit: '片', weight: 60, minValue: 8, maxValue: 12 });
    expect(parsed.data.exercises[0].goals?.[0].weight).toBe(60);
    expect(JSON.stringify(parsed.data)).toContain('"unit":"片"');
  });

  it('03 逐组对照随草稿日期与配重更新：补记 12 日只看 10 日；改到 60 kg 对齐上次 60 kg；无更早记录禁用复用', () => {
    const ex = makeExercise([
      logOf('2026-12-10', sets([60, 5, 'good'])),
      logOf('2026-12-15', sets([60, 11, 'good'])),
    ]);
    const backfill = buildSetComparison(ex, '2026-12-12', { calcType: 'machine', unit: 'kg', totalWeight: 60 });
    expect(backfill.lastDate).toBe('2026-12-10');
    expect(backfill.nextReference?.value).toBe(5);
    expect(draftFromComparisonSet(backfill.nextReference, 'weighted')?.reps).toBe(5);

    // 今天只记了 40 kg 热身，草稿改到 60 kg：对齐上次 15 日的 11 次，可复用
    const warmup = makeExercise([
      logOf('2026-12-15', sets([60, 11, 'good'])),
      logOf(TODAY, sets([40, 10, 'easy'])),
    ]);
    const c60 = buildSetComparison(warmup, TODAY, { calcType: 'machine', unit: 'kg', totalWeight: 60 });
    expect(c60.lastDate).toBe('2026-12-15');
    expect(c60.sameCondition).toBe(true);
    expect(c60.rows[0].prev?.value).toBe(11);
    expect(c60.nextReference?.value).toBe(11);
    expect(c60.todaySets).toHaveLength(0);
    expect(c60.todayOtherSets).toBe(1);

    // 没有更早记录：nextReference 为空，复用禁用
    const none = buildSetComparison(makeExercise([logOf('2026-12-15', sets([60, 11, 'good']))]), '2026-12-15');
    expect(none.hasPrevious).toBe(false);
    expect(none.nextReference).toBeNull();
    expect(none.note).toContain('没有更早记录');
  });

  it('06 暂停期间不补算目标进度：16 日暂停、17 日的一组不列入，18 日恢复后继续', () => {
    const ex = makeExercise([
      logOf('2026-12-08', sets([60, 8], [60, 8], [60, 8, 'good'])),
      logOf('2026-12-11', sets([60, 8, 'good'])),
      logOf('2026-12-12', sets([60, 8], [60, 8], [60, 8, 'good'])),
    ]);
    const saved = saveGoal(ex, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8 }, '2026-12-08');
    if (!saved.ok) throw new Error('goal');
    const paused = pauseGoal(saved.exercise, saved.goal.id, '2026-12-10');
    expect(paused?.goals?.[0].status).toBe('paused');
    const resumed = resumeGoal(paused as Exercise, saved.goal.id, '2026-12-12');
    const goal = resumed?.goals?.[0];
    expect(goal?.status).toBe('active');
    expect(goal?.pausedPeriods).toEqual([{ start: '2026-12-10', end: '2026-12-12' }]);
    // 12 月 11 日处于暂停区间（10 日含，12 日不含）→ 不补算
    expect(goalHistory(resumed as Exercise, goal as NonNullable<typeof goal>).map((d) => d.date)).toEqual(['2026-12-08', '2026-12-12']);
    expect(goalAchievementDates(resumed as Exercise, goal as NonNullable<typeof goal>)).toEqual(['2026-12-08', '2026-12-12']);
    expect(goalHistory(resumed as Exercise, goal as NonNullable<typeof goal>).some((d) => d.date === '2026-12-11')).toBe(false);
    // 暂停区间随备份往返
    const round = parseBackupText(serializeExport(makeData([resumed as Exercise]), 'light'), { today: TODAY });
    expect(round.ok).toBe(true);
    if (round.ok) expect(round.data.exercises[0].goals?.[0].pausedPeriods).toEqual([{ start: '2026-12-10', end: '2026-12-12' }]);
  });

  it('07 依据分别显示两天真实条件；普通负重 60 → 55 不把上次写成 55', () => {
    const prev = logOf('2026-12-15', sets([60, 10, 'good'], [60, 8, 'good']));
    const todayLog = logOf(TODAY, sets([55, 10, 'good'], [55, 8, 'good']));
    const c = buildSetComparison(makeExercise([prev, todayLog]), TODAY);
    expect(c.sameCondition).toBe(false);
    expect(c.conditionLabel).toBe('55 kg');
    expect(c.prevConditionLabel).toBe('60 kg');
    expect(c.prevSets.map((s) => s.weightText)).toEqual(['60 kg', '60 kg']);
    expect(c.todaySets.map((s) => s.weightText)).toEqual(['55 kg', '55 kg']);
    expect(c.first3Prev).toBeNull();
  });

  it('08 自定义单位不参与进步识别，快捷保存反馈不提示加重量/减重', () => {
    const logs = [
      logOf('2026-12-01', [{ id: 'm1', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 6, feeling: 'good' }, { id: 'm2', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 6, feeling: 'good' }, { id: 'm3', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 6, feeling: 'good' }]),
      logOf('2026-12-08', [{ id: 'm4', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 8, feeling: 'good' }, { id: 'm5', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 8, feeling: 'good' }, { id: 'm6', calcType: 'machine', totalWeight: 3, unit: '分钟', reps: 8, feeling: 'good' }]),
    ];
    const custom = makeExercise(logs);
    expect(findProgress(custom, SETTINGS)).toHaveLength(0);

    const res = appendSetsToDay(makeData([custom]), {
      exerciseId: custom.id, date: TODAY, calcType: 'machine', unit: '分钟', values: { weight: '3' }, reps: 8, count: 1, feeling: 'easy', today: TODAY,
    });
    expect(res.status).toBe('saved');
    if (res.status === 'saved') {
      expect(res.feedbackMessage).toContain('轻松');
      expect(res.feedbackMessage).not.toMatch(/加点重量|加重量|减重|减少辅助/);
    }
  });

  it('复盘反例 1：热身 40 kg + 三组 60 kg，动作复盘默认项与当天主力 60 kg 一致（仍保留 40 kg 分组可查）', () => {
    const ex = makeExercise([
      logOf('2026-12-15', sets([40, 10, 'easy'], [60, 10, 'good'], [60, 8, 'good'], [60, 6, 'hard'])),
    ]);
    const { main, groups } = loadHistories(ex.logs);
    expect(main?.weight).toBe(60);
    expect(groups.some((g) => g.weight === 40)).toBe(true);
  });

  it('复盘反例 2：前三组依据只标实际参与计算的前三组（7、8、8、8 不把第 4 组算进前三组）', () => {
    const day1 = logOf('2026-12-01', sets([60, 7, 'hard'], [60, 8, 'good'], [60, 8, 'good'], [60, 8, 'good']));
    const day2 = logOf('2026-12-08', sets([60, 8, 'good'], [60, 8, 'good'], [60, 8, 'good'], [60, 9, 'easy']));
    const items = findProgress(makeExercise([day1, day2]), SETTINGS);
    const first = items.find((a) => a.kind === 'first3-first');
    const high = items.find((a) => a.kind === 'first3-high');
    expect(first?.setNumbers).toEqual([1, 2, 3]);
    expect(first?.evidence[0].sets.map((s) => s.setNumber)).toEqual([1, 2, 3]);
    expect(high?.setNumbers).toEqual([1, 2, 3]);
    expect(high?.evidence[0].sets).toHaveLength(3);
  });

  it('复盘反例 3：尝试成为主力要求该重量当天只做 1 组；缺次数写「未填次数」而非 ×1 次', () => {
    const multi = makeExercise([
      logOf('2026-12-01', sets([45, 10, 'good'], [45, 10, 'good'], [45, 10, 'good'], [50, 5, 'hard'], [50, 5, 'good'])),
      logOf('2026-12-05', sets([50, 8, 'good'], [50, 8, 'good'])),
      logOf('2026-12-08', sets([50, 8, 'good'], [50, 8, 'good'])),
      logOf('2026-12-11', sets([50, 8, 'good'], [50, 8, 'good'])),
    ]);
    expect(findProgress(multi, SETTINGS).some((a) => a.kind === 'attempt-main')).toBe(false);

    const missing = makeExercise([
      logOf('2026-12-01', sets([45, 10, 'good'], [45, 10, 'good'], [45, 10, 'good'], [50, undefined, 'hard'])),
      logOf('2026-12-05', sets([50, 8, 'good'], [50, 8, 'good'])),
      logOf('2026-12-08', sets([50, 8, 'good'], [50, 8, 'good'])),
      logOf('2026-12-11', sets([50, 8, 'good'], [50, 8, 'good'])),
    ]);
    const attempt = findProgress(missing, SETTINGS).find((a) => a.kind === 'attempt-main');
    expect(attempt).toBeDefined();
    expect(attempt?.detail).toContain('50 kg × 未填次数');
    expect(attempt?.detail).not.toContain('× 1 次');
  });
});

describe('二次复验回归', () => {
  it('P0 暂停后同日保存并恢复目标：旧目标不保留未闭合暂停区间，备份可往返；跨日暂停保留有效区间', () => {
    const ex = makeExercise([
      logOf('2026-12-10', sets([60, 8], [60, 8], [60, 8, 'good'])),
    ], { id: 'ex_p0', name: '卧推', bodyPart: '胸' });
    const first = saveGoal(ex, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12 }, '2026-12-10');
    if (!first.ok) throw new Error('goal');
    // 12-16 暂停，同日直接保存并恢复（即使把 60 改成 65 也一样）
    const pausedToday = pauseGoal(first.exercise, first.goal.id, TODAY);
    expect(pausedToday?.goals?.[0].pausedPeriods).toEqual([{ start: TODAY }]);
    for (const weight of [60, 65]) {
      const saved = saveGoal(pausedToday as Exercise, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight, setCount: 3, minValue: 8, maxValue: 12 }, TODAY);
      expect(saved.ok).toBe(true);
      if (!saved.ok) continue;
      const oldGoal = saved.exercise.goals?.[0];
      const newGoal = saved.exercise.goals?.[1];
      expect(oldGoal).toMatchObject({ status: 'ended', startDate: '2026-12-10', endDate: '2026-12-15' });
      expect(oldGoal?.pausedPeriods).toBeUndefined();
      expect(newGoal).toMatchObject({ status: 'active', startDate: TODAY, weight });
      const round = parseBackupText(serializeExport(makeData([saved.exercise], { version: 3 }), 'light'), { today: TODAY });
      expect(round.ok).toBe(true);
      if (round.ok) expect(round.data.exercises[0].goals).toHaveLength(2);
    }

    // 跨日暂停（14 日暂停、16 日保存新目标）：旧目标保留有效暂停区间并按 16 日闭合（暂停到 15 日结束）
    const pausedEarlier = pauseGoal(first.exercise, first.goal.id, '2026-12-14');
    const savedLater = saveGoal(pausedEarlier as Exercise, { trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12 }, TODAY);
    expect(savedLater.ok).toBe(true);
    if (savedLater.ok) {
      const oldGoal = savedLater.exercise.goals?.[0];
      expect(oldGoal).toMatchObject({ status: 'ended', endDate: '2026-12-15', pausedPeriods: [{ start: '2026-12-14', end: TODAY }] });
      const round = parseBackupText(serializeExport(makeData([savedLater.exercise], { version: 3 }), 'light'), { today: TODAY });
      expect(round.ok).toBe(true);
    }
  });

  it('P0 已写入的异常暂停区间可恢复：移除已结束目标外的未闭合区间与同日零长度区间，保留训练日志和有效区间', () => {
    const ex = makeExercise([
      logOf('2026-12-10', sets([60, 8], [60, 8], [60, 8, 'good'])),
    ], {
      id: 'ex_legacy_bad_pause', name: '卧推', bodyPart: '胸',
      goals: [
        { id: 'g_bad', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'ended', startDate: '2026-12-01', endDate: '2026-12-15', pausedPeriods: [{ start: TODAY }] },
        { id: 'g_zero', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, status: 'ended', startDate: '2026-12-01', endDate: '2026-12-15', pausedPeriods: [{ start: '2026-12-14', end: '2026-12-14' }] },
        { id: 'g_ok', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, status: 'ended', startDate: '2026-12-01', endDate: '2026-12-15', pausedPeriods: [{ start: '2026-12-14', end: '2026-12-16' }] },
      ],
    });
    const raw = serializeExport(makeData([ex], { version: 3 }), 'light');
    const parsed = parseBackupText(raw, { today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const goals = parsed.data.exercises[0].goals ?? [];
    expect(goals.find((g) => g.id === 'g_bad')?.pausedPeriods).toBeUndefined();
    expect(goals.find((g) => g.id === 'g_zero')?.pausedPeriods).toBeUndefined();
    expect(goals.find((g) => g.id === 'g_ok')?.pausedPeriods).toEqual([{ start: '2026-12-14', end: '2026-12-16' }]);
    expect(parsed.data.exercises[0].logs).toHaveLength(1);
  });

  it('P2 快捷保存反馈：进行中的目标优先给记录确认和目标进度，不再建议加点重量；暂停目标不催加重', () => {
    const ex = makeExercise([
      logOf('2026-12-10', sets([60, 8], [60, 8], [60, 8, 'good'])),
    ], {
      id: 'ex_fb', name: '卧推', bodyPart: '胸',
      goals: [{ id: 'g_fb', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: '2026-12-10' }],
    });
    const first = appendSetsToDay(makeData([ex], { version: 3 }), {
      exerciseId: ex.id, date: TODAY, calcType: 'machine', unit: 'kg', values: { weight: '60' }, reps: 8, count: 1, feeling: 'easy', today: TODAY,
    });
    expect(first.status).toBe('saved');
    if (first.status === 'saved') {
      expect(first.feedbackMessage).toContain('轻松');
      expect(first.feedbackMessage).toContain('已有 1/3 组达到 8 次');
      expect(first.feedbackMessage).not.toContain('加点重量');
      expect(first.feedbackMessage).not.toContain('还能再加');
    }
    if (first.status === 'saved') {
      // 继续做到下限（仍非上限）→ 只显示达标与上限进度，不提示下一阶段
      const more = appendSetsToDay(first.data, {
        exerciseId: ex.id, date: TODAY, calcType: 'machine', unit: 'kg', values: { weight: '60' }, reps: 8, count: 2, feeling: 'good', today: TODAY,
      });
      expect(more.status).toBe('saved');
      if (more.status === 'saved') {
        expect(more.feedbackMessage).toContain('已完成 3 组，每组至少 8 次');
        expect(more.feedbackMessage).toContain('0/3 组达到 12 次');
        expect(more.feedbackMessage).not.toContain('下一阶段');
      }
    }
    // 暂停目标：不重新催加重
    const pausedEx = pauseGoal({ ...ex }, 'g_fb', TODAY) as Exercise;
    const pausedRes = appendSetsToDay(makeData([pausedEx], { version: 3 }), {
      exerciseId: ex.id, date: TODAY, calcType: 'machine', unit: 'kg', values: { weight: '60' }, reps: 8, count: 1, feeling: 'easy', today: TODAY,
    });
    expect(pausedRes.status).toBe('saved');
    if (pausedRes.status === 'saved') {
      expect(pausedRes.feedbackMessage).not.toContain('加点重量');
      expect(pausedRes.feedbackMessage).not.toContain('减少辅助');
    }
  });
});