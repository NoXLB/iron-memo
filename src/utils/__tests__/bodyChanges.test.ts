import { describe, expect, it } from 'vitest';
import type { BodyRecord, CalcType, Exercise, SetEntry, WorkoutLog } from '../../types';
import { makeExercise, makeLog } from '../../test/fixtures';
import {
  compareExerciseAction,
  deriveBodyChanges,
  deriveBodyTimeline,
  describeMetric,
  formatShortDate,
} from '../bodyChanges';
import { addCalendarDays } from '../date';
import {
  deleteBodyRecord,
  saveBodyRecord,
  setBodyGoal,
} from '../bodyRecords';
import { trainingReview } from '../review';

const TODAY = '2026-12-29';

function makeSet(
  date: string,
  index: number,
  totalWeight: number,
  reps?: number,
  extra: Partial<SetEntry> = {},
): SetEntry {
  const calcType: CalcType = extra.calcType ?? 'barbell';
  const unit = extra.unit ?? 'kg';
  const entry: SetEntry = {
    id: extra.id ?? `${date}_set_${index}`,
    calcType,
    unit,
    totalWeight,
    ...(calcType === 'barbell' ? { baseWeight: extra.baseWeight ?? 20, sideWeight: extra.sideWeight ?? (totalWeight - 20) / 2 } : {}),
    ...(calcType === 'dumbbell' ? { sideWeight: extra.sideWeight ?? totalWeight / 2 } : {}),
    ...(reps !== undefined ? { reps } : {}),
    ...extra,
  };
  return entry;
}

function dayWorkout(
  date: string,
  weight: number,
  reps: Array<number | undefined>,
  extra: Partial<WorkoutLog> & { entryExtra?: Partial<SetEntry> } = {},
): WorkoutLog {
  const { entryExtra, ...logExtra } = extra;
  const entries = reps.map((r, i) => makeSet(date, i, weight, r, entryExtra));
  const calcType = entryExtra?.calcType ?? 'barbell';
  const unit = entryExtra?.unit ?? 'kg';
  return makeLog(date, weight, unit, calcType, { entries, ...logExtra });
}

function exerciseWithDays(
  name: string,
  dates: string[],
  reps: Array<Array<number | undefined>>,
  weights: number[],
  id = name,
  unit = 'kg',
  calcType: CalcType = 'barbell',
): Exercise {
  return makeExercise(
    dates.map((date, i) =>
      dayWorkout(date, weights[i] ?? weights[0], reps[i], { id: `log_${id}_${i}`, entryExtra: { unit, calcType } }),
    ),
    { id, name, defaultCalcType: calcType, defaultUnit: unit },
  );
}

const FOUR_DATES = ['2026-12-04', '2026-12-08', '2026-12-20', '2026-12-24'];

describe('观察窗口与本地日历边界', () => {
  it('近 28 天与近 90 天首尾段均含起止日、各 14 天；90 天中间 62 天', () => {
    const t28 = deriveBodyTimeline(TODAY, 28);
    expect(t28).toMatchObject({
      windowStart: '2026-12-02',
      windowEnd: '2026-12-29',
      firstStart: '2026-12-02',
      firstEnd: '2026-12-15',
      lastStart: '2026-12-16',
      lastEnd: '2026-12-29',
    });
    const t90 = deriveBodyTimeline(TODAY, 90);
    expect(t90).toMatchObject({
      windowStart: '2026-10-01',
      firstStart: '2026-10-01',
      firstEnd: '2026-10-14',
      lastStart: '2026-12-16',
      lastEnd: '2026-12-29',
      middleStart: '2026-10-15',
      middleEnd: '2026-12-15',
    });
  });

  it('跨年日期格式化带年份；同年不冗余加年', () => {
    expect(formatShortDate('2026-12-20', '2027-01-05')).toBe('2026/12/20');
    expect(formatShortDate('2026-12-20', TODAY)).toBe('12/20');
    const report = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-12', weightKg: 76 },
        { date: '2026-12-14', weightKg: 76 },
        { date: '2026-12-19', weightKg: 76 },
        { date: '2026-01-01', weightKg: 80 },
      ],
      today: '2027-01-05',
      period: 28,
    });
    // 2027-01-05 的近 28 天从 2026-12-09 开始：跨年窗口正常纳入旧年日期
    expect(report.weight.all.map((r) => r.date)).toEqual(['2026-12-12', '2026-12-14', '2026-12-19']);
  });
});

describe('体重与腰围中位数、门槛、文案边界', () => {
  it('两段中位数先四舍五入到 0.1 再相减，内部用十分之一整数', () => {
    const records: BodyRecord[] = [
      { date: '2026-12-02', waistCm: 84.4 },
      { date: '2026-12-12', waistCm: 84.0 },
      { date: '2026-12-16', waistCm: 82.8 },
      { date: '2026-12-29', waistCm: 82.4 },
    ];
    const r = deriveBodyChanges({ exercises: [], bodyRecords: records, today: TODAY });
    expect(r.waist.medianFirstTenths).toBe(842);
    expect(r.waist.medianLastTenths).toBe(826);
    expect(r.waist.first.median).toBe(84.2);
    expect(r.waist.last.median).toBe(82.6);
    expect(r.waist.diffTenths).toBe(-16);
    expect(r.waist.delta).toBeCloseTo(-1.6, 10);
    expect(r.waist.medianLastTenths! - r.waist.medianFirstTenths!).toBe(r.waist.diffTenths);
    expect(describeMetric(r.waist)).toBe('腰围减少了 1.6 cm');
  });

  it('偶数样本中位数四舍五入到一位小数', () => {
    const r = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-02', waistCm: 84.1 },
        { date: '2026-12-09', waistCm: 84.2 },
        { date: '2026-12-16', waistCm: 83.1 },
        { date: '2026-12-24', waistCm: 83.2 },
      ],
      today: TODAY,
    });
    // (84.1 + 84.2)/2 = 84.15 -> 84.2；(83.1+83.2)/2 = 83.15 -> 83.2
    expect(r.waist.medianFirstTenths).toBe(842);
    expect(r.waist.medianLastTenths).toBe(832);
    expect(r.waist.diffTenths).toBe(-10);
  });

  it('严格小于文案边界：80.0→80.4 kg 写增加 0.4，87.0→86.0 cm 写减少 1.0；小差值仍展示实际 diff', () => {
    const weightBoundary = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-02', weightKg: 80 },
        { date: '2026-12-06', weightKg: 80 },
        { date: '2026-12-09', weightKg: 80 },
        { date: '2026-12-16', weightKg: 80.4 },
        { date: '2026-12-22', weightKg: 80.4 },
        { date: '2026-12-29', weightKg: 80.4 },
      ],
      today: TODAY,
    });
    expect(weightBoundary.weight.diffTenths).toBe(4);
    expect(weightBoundary.weight.isSmall).toBe(false);
    expect(weightBoundary.weight.direction).toBe('increase');
    expect(describeMetric(weightBoundary.weight)).toBe('体重增加了 0.4 kg');

    const waistBoundary = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-02', waistCm: 87 },
        { date: '2026-12-08', waistCm: 87 },
        { date: '2026-12-16', waistCm: 86 },
        { date: '2026-12-22', waistCm: 86 },
      ],
      today: TODAY,
    });
    expect(waistBoundary.waist.diffTenths).toBe(-10);
    expect(waistBoundary.waist.isSmall).toBe(false);
    expect(describeMetric(waistBoundary.waist)).toBe('腰围减少了 1.0 cm');

    // 小变化（0.3 < 80 的 0.5%=0.4）文案写变化较小，但 diffTenths 仍为实际 +0.3
    const small = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-02', weightKg: 80 },
        { date: '2026-12-06', weightKg: 80 },
        { date: '2026-12-09', weightKg: 80 },
        { date: '2026-12-16', weightKg: 80.3 },
        { date: '2026-12-22', weightKg: 80.3 },
        { date: '2026-12-29', weightKg: 80.3 },
      ],
      today: TODAY,
    });
    expect(small.weight.diffTenths).toBe(3);
    expect(small.weight.isSmall).toBe(true);
    expect(describeMetric(small.weight)).toBe('体重变化较小');
  });

  it('每段体重 3 天但跨度分别为 7 天和 6 天：末段不足只显示原始值，跨度到 7 天才出现差值', () => {
    const base: BodyRecord[] = [
      { date: '2026-12-02', weightKg: 75 },
      { date: '2026-12-06', weightKg: 75.2 },
      { date: '2026-12-09', weightKg: 75.1 },
      { date: '2026-12-22', weightKg: 74.2 },
      { date: '2026-12-24', weightKg: 74.4 },
      { date: '2026-12-28', weightKg: 74.3 }, // 12-22 至 12-28 跨度 6 天
    ];
    const r1 = deriveBodyChanges({ exercises: [], bodyRecords: base, today: TODAY });
    expect(r1.weight.first.ready).toBe(true);
    expect(r1.weight.first.medianTenths).toBe(751);
    expect(r1.weight.last.ready).toBe(false);
    expect(r1.weight.last.count).toBe(3);
    expect(r1.weight.last.spanDays).toBe(6);
    expect(r1.weight.diffTenths).toBeNull();
    expect(r1.weight.last.missingReason).toContain('跨度 6 天');

    const r2 = deriveBodyChanges({
      exercises: [],
      bodyRecords: [...base.slice(0, 5), { date: '2026-12-29', weightKg: 74.3 }],
      today: TODAY,
    });
    expect(r2.weight.last.spanDays).toBe(7);
    expect(r2.weight.last.ready).toBe(true);
    expect(r2.weight.diffTenths).not.toBeNull();
  });

  it('只填两次腰围分属两个比较段：两个读数可见，不显示阶段差值', () => {
    const r = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-05', waistCm: 84 },
        { date: '2026-12-24', waistCm: 82.5 },
      ],
      today: TODAY,
    });
    expect(r.waist.all).toHaveLength(2);
    expect(r.waist.first.count).toBe(1);
    expect(r.waist.last.count).toBe(1);
    expect(r.waist.diffTenths).toBeNull();
    expect(r.waist.latest).toMatchObject({ date: '2026-12-24', tenths: 825 });
  });

  it('90 天中间孤立高值保留在图上序列，但不进入首尾差值', () => {
    const records: BodyRecord[] = [
      { date: '2026-10-02', waistCm: 85 },
      { date: '2026-10-10', waistCm: 85 },
      { date: '2026-11-15', waistCm: 110 }, // 中段孤立高值
      { date: '2026-12-18', waistCm: 82 },
      { date: '2026-12-26', waistCm: 82 },
    ];
    const r90 = deriveBodyChanges({ exercises: [], bodyRecords: records, today: TODAY, period: 90 });
    expect(r90.waist.all.map((p) => p.segment)).toContain('middle');
    expect(r90.waist.all.find((p) => p.date === '2026-11-15')).toMatchObject({ tenths: 1100, segment: 'middle' });
    expect(r90.waist.medianFirstTenths).toBe(850);
    expect(r90.waist.medianLastTenths).toBe(820);
    expect(r90.waist.diffTenths).toBe(-30);
  });
});

describe('动作表现比较规则', () => {
  it('提升、较低、持平（无序多重集）、交错及严格互斥规则', () => {
    const cases: Array<{ name: string; reps: number[][]; weights: number[]; expected: string }> = [
      { name: '卧推提升', reps: [[8, 8], [8, 8], [10, 10], [10, 10]], weights: [60, 60, 60, 60], expected: 'up' },
      { name: '深蹲较低', reps: [[8, 8], [8, 8], [8, 8], [8, 8]], weights: [80, 80, 75, 75], expected: 'down' },
      { name: '多重集持平', reps: [[9], [10], [10], [9]], weights: [45, 45, 45, 45], expected: 'same' },
      { name: '8、8→8、11 交错', reps: [[8], [8], [8], [11]], weights: [60, 60, 60, 60], expected: 'mixed' },
      { name: '8、9→9、10 偏保守交错', reps: [[8], [9], [9], [10]], weights: [60, 60, 60, 60], expected: 'mixed' },
      { name: '加重但次数下降为交错', reps: [[8], [8], [9], [7]], weights: [60, 60, 60, 65], expected: 'mixed' },
    ];
    const exercises = cases.map((c) => exerciseWithDays(c.name, FOUR_DATES, c.reps, c.weights, c.name));
    const r = deriveBodyChanges({ exercises, today: TODAY });
    for (const c of cases) {
      const item = r.items.find((i) => i.name === c.name)!;
      expect(item.status).toBe(c.expected);
    }
    expect(r.items).toHaveLength(6);
    expect(r.n).toBe(r.up + r.down + r.same + r.mixed);
  });

  it('8、8→8、11 在周期内为交错，单次新高仍被现有训练复盘识别', () => {
    const prior = dayWorkout('2026-11-10', 60, [8], { id: 'log_prior' });
    const bench = exerciseWithDays(
      '卧推',
      FOUR_DATES,
      [[8], [8], [8], [11]],
      [60, 60, 60, 60],
      'bench',
    );
    bench.logs.unshift(prior);
    const r = deriveBodyChanges({ exercises: [bench], today: TODAY });
    expect(r.items[0].status).toBe('mixed');
    const review = trainingReview([bench])!;
    const recs = review.breakthroughs.flatMap((b) => b.records);
    expect(recs.some((rec) => rec.kind === 'reps' && rec.after.day.best === 11)).toBe(true);
  });

  it('各段取最后两个不同训练日：同天多组算一天，不跨段凑数', () => {
    // 首段 3 个训练日（12-03、12-10、12-14），末段只有 1 天但练了 3 组 -> 末段仍算 1 天
    const ex = exerciseWithDays(
      '卧推',
      ['2026-12-03', '2026-12-10', '2026-12-14', '2026-12-24'],
      [[1], [8], [9], [20, 19, 18]],
      [60, 60, 60, 60],
    );
    const r = deriveBodyChanges({ exercises: [ex], today: TODAY });
    const item = r.items[0];
    expect(item.first.map((d) => d.date)).toEqual(['2026-12-10', '2026-12-14']);
    expect(item.last).toHaveLength(1);
    expect(item.status).toBe('skip');
    expect(item.why).toContain('末段 1/2 天');
  });

  it('排除 legacyOrigin 占位组选主力；只在主力重量检查次数填齐，其他重量缺次数不影响', () => {
    // 每天主力重量 60 kg（good 组），另配更重的 legacyOrigin 100 kg 占位组
    const logs = FOUR_DATES.map((date, i) => {
      const reps = i < 2 ? [8, 8] : [10, 10];
      const entries: SetEntry[] = [
        makeSet(date, 90, 100, 20, { legacyOrigin: true, feeling: 'good' }),
        ...reps.map((rep, j) => makeSet(date, j, 60, rep, { feeling: 'good' })),
        // 其他重量（50 kg）未填次数的真实组不应拖累该日
        makeSet(date, 80, 50, undefined, { feeling: 'easy' }),
      ];
      return makeLog(date, 60, 'kg', 'barbell', { id: `log_mixed_${i}`, baseWeight: 20, sideWeight: 20, entries });
    });
    const ex = makeExercise(logs, { id: 'ex_mix', name: '混合组卧推' });
    const r = deriveBodyChanges({ exercises: [ex], today: TODAY });
    expect(r.items[0].status).toBe('up');
    expect(r.items[0].samples[0].weight).toBe(60);
    expect(r.items[0].samples[0].realEntries).toHaveLength(3); // 2 组 60kg + 1 组 50kg，不含占位组

    // 若主力重量（60 kg）有真实组未填次数，即使 50 kg 组填了次数也不算
    const incompleteLogs = FOUR_DATES.map((date, i) => {
      const mainReps = i < 2 ? [8, 8] : [10, undefined];
      const entries: SetEntry[] = [
        makeSet(date, 0, 60, mainReps[0], { feeling: 'good' }),
        makeSet(date, 1, 60, mainReps[1], { feeling: 'good' }),
        makeSet(date, 2, 50, 15, { feeling: 'easy' }),
      ];
      return makeLog(date, 60, 'kg', 'barbell', { id: `log_inc_${i}`, baseWeight: 20, sideWeight: 20, entries });
    });
    const r2 = deriveBodyChanges({
      exercises: [makeExercise(incompleteLogs, { id: 'ex_inc', name: '次数不全' })],
      today: TODAY,
    });
    expect(r2.items[0].status).toBe('skip');
    expect(r2.items[0].why).toContain('主力重量下次数未填齐');
    expect(r2.down).toBe(0);
  });

  it('换单位、换计重方式、非 kg/lb 单位、旧未拆组/仅占位组、只在末段练过均给具体原因且不记较低', () => {
    const exUnit = exerciseWithDays('换单位', FOUR_DATES, [[8], [8], [8], [8]], [60, 60, 60, 60]);
    exUnit.logs[2].unit = 'lb';
    exUnit.logs[2].entries = exUnit.logs[2].entries?.map((e) => ({ ...e, unit: 'lb' }));

    const exType = exerciseWithDays('换计重', FOUR_DATES, [[8], [8], [8], [8]], [50, 50, 50, 50]);
    exType.logs[3].calcType = 'machine';
    exType.logs[3].entries = exType.logs[3].entries?.map((e) => ({
      ...e,
      calcType: 'machine',
      baseWeight: undefined,
      sideWeight: undefined,
    }));

    const exPlate = exerciseWithDays('用片器械', FOUR_DATES, [[8], [8], [8], [8]], [5, 5, 5, 5], 'plate', '片', 'machine');

    const exLegacy = makeExercise(
      [
        makeLog('2026-12-05', 50, 'kg', 'machine', { id: 'leg1' }),
        dayWorkout('2026-12-08', 50, [10], { id: 'real1' }),
        dayWorkout('2026-12-20', 50, [10], { id: 'real2' }),
        dayWorkout('2026-12-24', 50, [11], { id: 'real3' }),
      ],
      { id: 'ex_leg', name: '旧未拆组动作' },
    );

    const exPlaceholderOnly = makeExercise(
      [
        ...FOUR_DATES.map((date, i) =>
          makeLog(date, 50, 'kg', 'barbell', {
            id: `ph_${i}`,
            baseWeight: 20,
            sideWeight: 15,
            entries: [makeSet(date, 0, 50, 10, { legacyOrigin: true })],
          }),
        ),
      ],
      { id: 'ex_ph', name: '仅占位组' },
    );

    const exOnlyLast = exerciseWithDays(
      '坐姿划船',
      ['2026-12-20', '2026-12-25'],
      [[10], [11]],
      [50, 50],
      'row',
      'kg',
      'machine',
    );

    const r = deriveBodyChanges({
      exercises: [exUnit, exType, exPlate, exLegacy, exPlaceholderOnly, exOnlyLast],
      today: TODAY,
    });
    expect(r.items).toHaveLength(6);
    for (const item of r.items) {
      expect(item.status).toBe('skip');
      expect(item.why.length).toBeGreaterThan(5);
    }
    expect(r.items.find((i) => i.name === '换单位')!.why).toContain('单位');
    expect(r.items.find((i) => i.name === '换计重')!.why).toContain('计重方式或单位不一致');
    expect(r.items.find((i) => i.name === '用片器械')!.why).toContain('只比较 kg 或 lb');
    expect(r.items.find((i) => i.name === '旧未拆组动作')!.why).toContain('旧版未拆组');
    expect(r.items.find((i) => i.name === '仅占位组')!.why).toContain('占位组');
    expect(r.items.find((i) => i.name === '坐姿划船')!.why).toContain('只在末段练过');
    expect(r.items.find((i) => i.name === '旧未拆组动作')!.first[0].weightMilli).toBeNull();
    expect(r.down).toBe(0);
    expect(r.n).toBe(0);
  });

  it('90 天只在中间段练过的动作是候选但未比较，不进分母', () => {
    const ex = exerciseWithDays('中段划船', ['2026-11-01', '2026-11-08'], [[10], [11]], [50, 50], 'mid');
    const r28 = deriveBodyChanges({ exercises: [ex], today: TODAY, period: 28 });
    expect(r28.items).toHaveLength(0); // 不在 28 天观察期内练过
    const r90 = deriveBodyChanges({ exercises: [ex], today: TODAY, period: 90 });
    expect(r90.items).toHaveLength(1); // 在 90 天观察期内 -> 候选
    expect(r90.items[0].status).toBe('skip');
    expect(r90.n).toBe(0);
  });

  it('动作改名不改变 ID 比较，动作 ID 去重', () => {
    const ex1 = exerciseWithDays('卧推新名', FOUR_DATES, [[8], [8], [10], [10]], [60, 60, 60, 60], 'same_id');
    const ex2 = { ...ex1, name: '改名副本' };
    const r = deriveBodyChanges({ exercises: [ex1, ex2], today: TODAY });
    expect(r.items).toHaveLength(1);
    expect(r.items[0].exerciseId).toBe('same_id');
  });
});

function buildRichScenario() {
  const exercises = [
    exerciseWithDays('卧推', FOUR_DATES, [[8, 8], [8, 8], [10, 10], [10, 10]], [60, 60, 60, 60], 'ex_bench'),
    exerciseWithDays('深蹲', FOUR_DATES, [[8], [8], [8], [8]], [80, 80, 85, 85], 'ex_squat'),
    exerciseWithDays(
      '高位下拉',
      ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24'],
      [[9], [10], [11], [12]],
      [45, 45, 45, 45],
      'ex_pull',
      'kg',
      'machine',
    ),
    exerciseWithDays('哑铃推肩', FOUR_DATES, [[9], [9], [9], [9]], [30, 30, 30, 30], 'ex_shoulder', 'kg', 'dumbbell'),
    exerciseWithDays('坐姿划船', ['2026-12-17', '2026-12-24'], [[10], [11]], [50, 50], 'ex_row', 'kg', 'machine'),
    exerciseWithDays('杠铃弯举', FOUR_DATES, [[10], [10], [undefined], [12]], [25, 25, 25, 25], 'ex_curl'),
  ];
  const bodyRecords: BodyRecord[] = [
    { date: '2026-12-02', weightKg: 75.2, waistCm: 84.4 },
    { date: '2026-12-06', weightKg: 75.2 },
    { date: '2026-12-10', weightKg: 75.2, waistCm: 84.0 },
    { date: '2026-12-16', weightKg: 75.3, waistCm: 82.8 },
    { date: '2026-12-23', weightKg: 75.3 },
    { date: '2026-12-27', weightKg: 75.3, waistCm: 82.4 },
  ];
  return { exercises, bodyRecords };
}

describe('摘要、证据链、关注点与独立结论', () => {
  it('默认「腰围下降」场景：腰围 -1.6、体重 +0.1 变化较小、3/4 提升，证据为卧推 60kg×10 做到两次', () => {
    const { exercises, bodyRecords } = buildRichScenario();
    const r = deriveBodyChanges({ exercises, bodyRecords, today: TODAY });
    expect(r.weight.medianFirstTenths).toBe(752);
    expect(r.weight.medianLastTenths).toBe(753);
    expect(r.weight.diffTenths).toBe(1);
    expect(r.waist.diffTenths).toBe(-16);
    expect(r.up).toBe(3);
    expect(r.same).toBe(1);
    expect(r.down).toBe(0);
    expect(r.skip).toBe(2);
    expect(r.n).toBe(4);
    expect(r.summary.title).toBe('腰围减少了 1.6 cm，体重变化较小');
    expect(r.summary.sub).toContain('4 个可比动作中，3 个提升，1 个持平');
    expect(r.summary.evidence).toMatchObject({
      kind: 'exercise',
      exerciseId: 'ex_bench',
      label: '卧推 60 kg × 10 次，末段已做到两次',
    });
  });

  it('两项测量下降但有动作较低时，保留较低核对入口与摘要提示；切到减脂也保留较低项', () => {
    const { exercises, bodyRecords } = buildRichScenario();
    // 深蹲改为降低（80→75）
    const squat = exercises[1];
    squat.logs[2].entries = squat.logs[2].entries?.map((e) => ({
      ...e,
      totalWeight: 75,
      baseWeight: 20,
      sideWeight: 27.5,
    }));
    squat.logs[3].entries = squat.logs[3].entries?.map((e) => ({
      ...e,
      totalWeight: 75,
      baseWeight: 20,
      sideWeight: 27.5,
    }));
    const balanced = deriveBodyChanges({ exercises, bodyRecords, today: TODAY });
    expect(balanced.down).toBe(1);
    expect(balanced.summary.evidence).toMatchObject({ kind: 'exercise', exerciseId: 'ex_squat' });

    const fatLoss = deriveBodyChanges({ exercises, bodyRecords, today: TODAY, goal: 'fatLoss' });
    expect(fatLoss.summary.title).toBe('腰围减少了 1.6 cm');
    expect(fatLoss.summary.sub).toContain('较低');
    expect(fatLoss.summary.evidence).toMatchObject({ kind: 'exercise', exerciseId: 'ex_squat' });
  });

  it('目标从减脂切到增肌只改变展示顺序与摘要，不改变事实标签、日期与分母', () => {
    const { exercises, bodyRecords } = buildRichScenario();
    const fatLoss = deriveBodyChanges({ exercises, bodyRecords, today: TODAY, goal: 'fatLoss', period: 28 });
    const muscle = deriveBodyChanges({ exercises, bodyRecords, today: TODAY, goal: 'muscleGain', period: 28 });
    expect(fatLoss.items).toEqual(muscle.items);
    expect(fatLoss.weight).toEqual(muscle.weight);
    expect(fatLoss.waist).toEqual(muscle.waist);
    expect(fatLoss.timeline).toEqual(muscle.timeline);
    expect(fatLoss.n).toBe(muscle.n);
    expect(fatLoss.metricOrder).not.toEqual(muscle.metricOrder);
    expect(fatLoss.summary.title).not.toBe(muscle.summary.title);
    // 提升动作在增肌展示顺序中置顶，但事实 items 顺序未变
    expect(muscle.orderedItems[0].status).toBe('up');
  });

  it('第一笔记录有回报：例「12/29 · 74.3 kg」，告诉下次怎么记，不出现 0 变化或空评分', () => {
    const r = deriveBodyChanges({
      exercises: [],
      bodyRecords: [{ date: TODAY, weightKg: 74.3 }],
      today: TODAY,
    });
    expect(r.summary.title).toBe('12/29 · 74.3 kg');
    expect(r.summary.sub).toContain('下次在相近时间再记');
    expect(r.summary.sub).not.toContain('0 天');
    expect(r.summary.title + r.summary.sub).not.toContain('0.0');
    expect(r.summary.evidence).toMatchObject({ kind: 'metric', metric: 'weight' });
  });

  it('只有一项达标：这一项单独比较，另一项保留最近读数和日期并解释缺哪段', () => {
    const r = deriveBodyChanges({
      exercises: [],
      bodyRecords: [
        { date: '2026-12-02', waistCm: 85 },
        { date: '2026-12-09', waistCm: 85 },
        { date: '2026-12-16', waistCm: 83 },
        { date: '2026-12-24', waistCm: 83 },
        { date: '2026-12-27', weightKg: 72.5 }, // 体重只有 1 次近期读数
      ],
      today: TODAY,
    });
    expect(r.waist.qualified).toBe(true);
    expect(r.weight.qualified).toBe(false);
    expect(r.weight.latest).toMatchObject({ date: '2026-12-27', value: 72.5 });
    expect(r.summary.title).toBe(describeMetric(r.waist));
    expect(r.summary.sub).toContain('体重暂缺可比数据');
    expect(r.summary.sub).toContain('首段');
  });

  it('只有训练历史可直接比较动作、身体可留空；没有近期数据不拿旧资料冒充近期测量并保留历史入口', () => {
    const { exercises } = buildRichScenario();
    const onlyTraining = deriveBodyChanges({ exercises, bodyRecords: [], today: TODAY });
    expect(onlyTraining.hasRecentBody).toBe(false);
    expect(onlyTraining.n).toBe(4);
    expect(onlyTraining.summary.sub).toContain('留空');
    expect(onlyTraining.summary.evidence?.kind).toBe('exercise');

    const oldOnly = deriveBodyChanges({
      exercises: [],
      bodyRecords: [{ date: '2026-10-10', weightKg: 78, waistCm: 88 }],
      today: TODAY,
      period: 28,
    });
    expect(oldOnly.hasRecentBody).toBe(false);
    expect(oldOnly.weight.latest).toBeNull(); // 旧资料不当作近期读数
    expect(oldOnly.allBodyRecordCount).toBe(1);
    expect(oldOnly.summary.sub).toContain('历史');
    expect(oldOnly.summary.evidence).toMatchObject({ kind: 'history' });
  });

  it('保持状态在数据不足时不报持平；90 天摘要不用持续/每周都在表述', () => {
    const insufficient = deriveBodyChanges({
      exercises: [],
      bodyRecords: [{ date: TODAY, waistCm: 80 }],
      today: TODAY,
      goal: 'maintain',
      period: 90,
    });
    expect(insufficient.summary.title + insufficient.summary.sub).not.toContain('持平');
    const r90 = deriveBodyChanges({
      exercises: buildRichScenario().exercises,
      bodyRecords: buildRichScenario().bodyRecords,
      today: TODAY,
      period: 90,
    });
    expect(r90.summary.title + r90.summary.sub).not.toMatch(/持续|每周都在/);
  });

  it('跨午夜重算与删除末段记录后，失去依据的结论立即撤回', () => {
    const records: BodyRecord[] = [
      { date: '2026-12-02', waistCm: 85 },
      { date: '2026-12-07', waistCm: 85 },
      { date: '2026-12-20', waistCm: 83 },
      { date: '2026-12-26', waistCm: 83 },
    ];
    const before = deriveBodyChanges({ exercises: [], bodyRecords: records, today: TODAY });
    expect(before.waist.qualified).toBe(true);

    // 跨午夜到 12-30：首段起点从 12-02 推到 12-03，12-02 掉出窗口 -> 首段只剩 12-07 一天，结论撤回
    const nextDay = deriveBodyChanges({
      exercises: [],
      bodyRecords: records,
      today: addCalendarDays(TODAY, 1),
    });
    expect(nextDay.waist.first.count).toBe(1);
    expect(nextDay.waist.qualified).toBe(false);
    expect(nextDay.waist.diffTenths).toBeNull();

    // 删除末段一条记录后末段只剩 1 天 -> 结论撤回
    const seedWithLast = [
      { date: '2026-12-02', waistCm: 85 },
      { date: '2026-12-07', waistCm: 85 },
      { date: '2026-12-18', waistCm: 83 },
      { date: '2026-12-26', waistCm: 83 },
    ];
    const beforeDelete = deriveBodyChanges({ exercises: [], bodyRecords: seedWithLast, today: TODAY });
    expect(beforeDelete.waist.qualified).toBe(true);
    const base = {
      version: 2 as const,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸'],
      exercises: [],
      bodyRecords: seedWithLast,
    };
    const removed = deleteBodyRecord(base, '2026-12-26');
    if (!removed.ok) throw new Error('delete failed');
    const recomputed = deriveBodyChanges({
      exercises: [],
      bodyRecords: removed.data.bodyRecords,
      today: TODAY,
    });
    expect(recomputed.waist.diffTenths).toBeNull();
    expect(recomputed.summary.evidence).toMatchObject({ kind: 'metric', metric: 'waist' });
  });

  it('编辑身体记录与修改/删除不触碰训练日志、提醒设置或代谢资料体重', () => {
    const ex = exerciseWithDays('卧推', FOUR_DATES, [[8], [8], [10], [10]], [60, 60, 60, 60]);
    const initial = {
      version: 1 as const,
      settings: {
        maintainAlertThreshold: 5,
        inactivityThresholdDays: 45,
        profile: { weightKg: 70, gender: 'male' as const },
        bodyGoal: 'fatLoss' as const,
      },
      bodyParts: ['胸'],
      exercises: [ex],
      bodyRecords: [{ date: TODAY, weightKg: 74.3 }],
    };
    const addedWaist = saveBodyRecord(
      initial,
      { date: TODAY, weightKg: 74.3, waistCm: 80.2, mode: 'edit', originalDate: TODAY },
      TODAY,
    );
    expect(addedWaist.ok).toBe(true);
    if (!addedWaist.ok) throw new Error('save failed');
    expect(addedWaist.data.settings.profile).toEqual({ weightKg: 70, gender: 'male' });
    expect(addedWaist.data.settings.maintainAlertThreshold).toBe(5);
    expect(addedWaist.data.settings.bodyGoal).toBe('fatLoss');
    expect(addedWaist.data.exercises).toEqual(initial.exercises);

    // 清空腰围保存（走修改而非删除）后体重保留
    const clearWaist = saveBodyRecord(
      addedWaist.data,
      { date: TODAY, weightKg: 74.3, waistCm: undefined, mode: 'edit', originalDate: TODAY },
      TODAY,
    );
    expect(clearWaist.ok).toBe(true);
    if (!clearWaist.ok) throw new Error('clear failed');
    expect(clearWaist.data.bodyRecords).toEqual([{ date: TODAY, weightKg: 74.3 }]);

    // 补记撞已有日期拒绝覆盖
    const dup = saveBodyRecord(
      clearWaist.data,
      { date: TODAY, weightKg: 60, mode: 'create' },
      TODAY,
    );
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe('duplicate-date');

    // 删除身体记录后资料体重 70 仍在
    const deleted = deleteBodyRecord(clearWaist.data, TODAY);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.data.bodyRecords).toBeUndefined();
      expect(deleted.data.settings.profile?.weightKg).toBe(70);
      expect(deleted.data.version).toBe(2); // 仍是非默认 bodyGoal fatLoss，继续 v2 保护
      const balanced = setBodyGoal(deleted.data, 'balanced');
      expect(balanced.ok && balanced.data.version).toBe(1);
    }
  });

  it('compareExerciseAction 纯函数可独立调用', () => {
    const ex = exerciseWithDays('卧推', FOUR_DATES, [[8], [8], [10], [10]], [60, 60, 60, 60]);
    const item = compareExerciseAction(ex, ex.logs, deriveBodyTimeline(TODAY, 28));
    expect(item.status).toBe('up');
    expect(item.first.map((d) => d.date)).toEqual(['2026-12-04', '2026-12-08']);
    expect(item.last.map((d) => d.date)).toEqual(['2026-12-20', '2026-12-24']);
  });
});
