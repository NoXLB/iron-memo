import { expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExerciseReview, TrainingReview } from '../components/Review';
import { makeExercise, makeLog, TODAY } from '../test/fixtures';
import type { SetEntry } from '../types';
import { heaviest, loadHistories, performance, trainingReview } from '../utils/review';
import { appendSetsToDay, deleteSetEntries, syncLogRepresentative } from '../utils/workout';
import { DATA_KEY, loadData, parseBackupText, serializeExport, type StorageLike } from '../utils/storage';
import { makeData } from '../test/fixtures';

function set(totalWeight: number, reps?: number, extra: Partial<SetEntry> = {}): SetEntry {
  return { id: '', calcType: 'machine', totalWeight, reps, unit: 'kg', ...extra };
}

function day(date: string, ...sets: SetEntry[]) {
  const main = sets[0];
  return makeLog(date, main.totalWeight as number, main.unit as string, main.calcType as 'machine' | 'barbell' | 'dumbbell', {
    entries: sets.map((entry, index) => ({ ...entry, id: date + index })),
  });
}

const prior = '2026-11-18';
const start = '2026-11-19';

it('按主力默认展示，保留组号，等组且次数完整时才对比总数', () => {
  const logs = [
    day(TODAY, set(45, 10), set(50), set(45, 9), set(45, 8)),
    day(prior, set(45, 8), set(45, 8), set(45, 7)),
  ];
  const view = render(<ExerciseReview exercise={makeExercise(logs)} today={TODAY} />);
  expect(screen.getByText(/单组最佳从 8 次到 10 次.*23 次到 27 次/)).toBeVisible();
  expect(screen.getByText(/今天截至目前/)).toBeVisible();
  const select = screen.getByRole('combobox') as HTMLSelectElement;
  fireEvent.change(select, { target: { value: select.options[1].value } });
  fireEvent.click(screen.getByText(TODAY));
  expect(screen.getByText('第 2 组')).toBeVisible();
  expect(screen.getByText(/首次达成.*未填次数/)).toBeVisible();
  view.unmount();
  for (const latest of [day(TODAY, set(45, 10)), day(TODAY, set(45, 10), set(45), set(45, 8))]) {
    expect(performance(loadHistories([logs[1], latest]).main!).compareTotals).toBe(false);
  }
});

it('同日达成只算一天，删除新纪录后恢复原有达成日，旧日志不参与最重单组', () => {
  const logs = [day(prior, set(50, 5)), day(start, set(50, 5), set(50, 5)), makeLog('2026-10-01', 70)];
  const newer = loadHistories([...logs, day(TODAY, set(50, 6))]);
  expect(newer.main!.matches.map(d => d.date)).toEqual([TODAY]);
  const { groups, main } = loadHistories(logs);
  expect(heaviest(groups, main!)?.matches.map(d => d.date)).toEqual([start, prior]);
});

it('最近六天跳过未填次数，今日体感在历史对比前展示', () => {
  const logs = Array.from({ length: 7 }, (_, i) => day('2026-12-0' + (i + 1), set(45, i + 1)));
  logs.push(day(TODAY, set(45, undefined, { feeling: 'easy' })));
  const result = performance(loadHistories(logs).main!);
  expect(result.recent.map(d => d.best)).toEqual([7, 6, 5, 4, 3, 2]);
  render(<ExerciseReview exercise={makeExercise(logs)} today={TODAY} />);
  expect(screen.getByText(/今天截至目前.*轻松 1/)).toBeVisible();
  expect(screen.getByText(/2026-12-06.*2026-12-07/)).toBeVisible();
});

it('以最后训练日定界，对照全部早期成绩，多项突破合并，持平不算，重复不改变首次日期', () => {
  const logs = [
    day('2025-01-01', set(40, 9), set(45, 5), set(50, 2)),
    day(prior, set(40, 8), set(45, 4)),
    day(start, set(40, 9), set(45, 6), set(50, 3)),
    day('2026-12-01', set(45, 7)),
    day(TODAY, set(50, 3), set(55)),
  ];
  const report = trainingReview([makeExercise(logs)])!;
  expect(report).toMatchObject({ start, end: TODAY, previousStart: '2026-10-22', previousEnd: prior });
  expect(report.breakthroughs).toHaveLength(1);
  expect(report.breakthroughs[0].records.map(r => [r.kind, r.after.group.weight, r.after.day.date]))
    .toEqual([['weight', 55, TODAY], ['reps', 45, '2026-12-01'], ['reps', 50, start]]);
  expect(trainingReview([makeExercise([logs[0], logs[2]])])!.breakthroughs).toHaveLength(1);
});

it('器械、单位与自定义计数彼此独立，首次建立基准不算突破', () => {
  const logs = [
    day(prior, set(30, 5), set(2, 5, { unit: '片' })),
    day(TODAY, set(30, 8, { unit: 'lb' }), set(30, 8, { calcType: 'dumbbell', sideWeight: 15 }),
      set(2, 9, { unit: '片' }), set(3, 8, { unit: '片' })),
  ];
  expect(loadHistories(logs).groups).toHaveLength(5);
  expect(trainingReview([makeExercise(logs)])!.breakthroughs).toEqual([]);
});

it('天数按部位去重，包含轻松组，旧日志只影响所在周期与部位的平均值', () => {
  const workout = day(TODAY, set(30, 5, { feeling: 'easy' }), set(30, undefined, { feeling: 'hard' }));
  const report = trainingReview([
    makeExercise([workout, day('2026-10-22', set(25))]),
    makeExercise([day(TODAY, set(25))]),
    makeExercise([makeLog(TODAY, 30)], { bodyPart: '背' }),
  ])!;
  expect(report.comparable).toBe(true);
  expect(report.all.current).toMatchObject({ days: 1, sets: 3, filled: 1, marked: 2, hardPercent: 50, legacy: 1, average: null });
  expect(report.all.previous).toMatchObject({ days: 1, hardPercent: null, average: 1 });
  expect(report.parts.map(p => p.current.average)).toEqual([3, null]);
});

it('空数据不生成报告，旧日志只显示事实', () => {
  const view = render(<TrainingReview exercises={[]} today={TODAY} />);
  expect(screen.getByText(/记录第一组后/)).toBeVisible();
  expect(screen.queryByRole('table')).toBeNull();
  view.rerender(<TrainingReview exercises={[makeExercise([makeLog(prior, 45)])]} today={TODAY} />);
  expect(screen.getByText('未标体感')).toBeVisible();
  expect(screen.queryByText(/吃力|天数没变|动作突破/)).toBeNull();
});

it('同一天混用固定器械、杠铃、哑铃时，复盘默认主力与详情页一致且不混算组数', () => {
  const entries = [
    ...Array.from({ length: 3 }, (_, i) => ({ ...set(50, 7, { feeling: 'good' }), id: 'm' + i })),
    ...Array.from({ length: 2 }, (_, i) => ({ ...set(40, 6, { calcType: 'barbell' as const, baseWeight: 20, sideWeight: 10, feeling: 'good' }), id: 'b' + i })),
    ...Array.from({ length: 2 }, (_, i) => ({ ...set(40, 9, { calcType: 'dumbbell' as const, sideWeight: 20, feeling: 'good' }), id: 'd' + i })),
  ];
  const mixed = syncLogRepresentative(makeLog(TODAY, 40, 'kg', 'dumbbell', { entries }));
  const exercise = makeExercise([mixed], { name: '卧推' });
  const { main, groups } = loadHistories(exercise.logs);
  expect(main).toMatchObject({ calcType: 'machine', weight: 50, unit: 'kg' });
  expect(heaviest(groups, main!)?.weight).toBe(50);
  render(<ExerciseReview exercise={exercise} today={TODAY} />);
  expect(screen.getByText((_c, el) => el?.tagName === 'P' && el.textContent === '卧推 · 最近主力 固定器械 50 kg')).toBeVisible();
  expect((screen.getByRole('combobox') as HTMLSelectElement).selectedOptions[0].textContent).toBe('固定器械 · 50 kg');
});

it('旧日志追加期间不把占位组当真实组，撤销/刷新/备份往返后未拆组、组数、均值与纪录均复原', () => {
  const priorLog = day('2026-11-17', set(45, 8, { feeling: 'good' }));
  const legacy = makeLog('2026-12-15', 60, 'kg', 'machine', { id: 'log_legacy' });
  const base = makeData([makeExercise([priorLog, legacy], { id: 'a', name: '卧推' })]);
  const baselineReport = trainingReview(base.exercises)!;
  const baselineHist = loadHistories(base.exercises[0].logs);

  const appended = appendSetsToDay(base, {
    exerciseId: 'a', date: '2026-12-15', calcType: 'machine', unit: 'kg',
    values: { weight: '60' }, feeling: 'good', today: TODAY,
  });
  if (appended.status !== 'saved') throw new Error('append failed');

  // 追加期间：占位组不计入真实组数和纪录，旧日志仍记为 1 条未拆组
  const during = trainingReview(appended.data.exercises)!;
  expect(during.all.current).toMatchObject({ days: 1, legacy: 1, sets: 1, average: null });
  const duringHist = loadHistories(appended.data.exercises[0].logs);
  expect(duringHist.groups.filter(g => g.weight === 60)).toHaveLength(1);
  expect(duringHist.groups.find(g => g.weight === 60)?.days[0].sets).toHaveLength(1);
  expect(during.breakthroughs).toHaveLength(1);
  expect(during.breakthroughs[0].records[0]).toMatchObject({ kind: 'weight', after: { day: { date: '2026-12-15' } } });

  // 手动删除补记组同样还原为基线
  const manualDeleted = deleteSetEntries(appended.data, 'a', appended.log.id, appended.addedEntryIds);
  if (!manualDeleted.ok) throw new Error('manual delete failed');
  expect(trainingReview(manualDeleted.data.exercises)).toEqual(baselineReport);

  // 刷新（localStorage loadData）往返后标记保留；随后撤销恢复原状
  const memory: Record<string, string> = { [DATA_KEY]: JSON.stringify(appended.data) };
  const storage: StorageLike = {
    getItem: k => memory[k] ?? null,
    setItem: (k, v) => { memory[k] = String(v); },
    removeItem: k => { delete memory[k]; },
  };
  const loaded = loadData(storage, { today: TODAY });
  expect(loaded.corrupted).toBe(false);
  expect(loaded.data.exercises[0].logs[1].entries?.[0].legacyOrigin).toBe(true);

  // 备份导出再导入往返后标记保留
  const parsed = parseBackupText(serializeExport(loaded.data, 'light'), { today: TODAY });
  if (!parsed.ok) throw new Error('parseBackupText failed');
  expect(parsed.data.exercises[0].logs[1].entries?.[0].legacyOrigin).toBe(true);

  const undone = deleteSetEntries(parsed.data, 'a', appended.log.id, appended.addedEntryIds);
  if (!undone.ok) throw new Error('undo failed');
  expect(trainingReview(undone.data.exercises)).toEqual(baselineReport);
  const afterHist = loadHistories(undone.data.exercises[0].logs);
  expect(heaviest(afterHist.groups, afterHist.main!)?.weight).toBe(45);
  expect(afterHist.groups).toHaveLength(baselineHist.groups.length);

  // 正常的无次数、无体感真实组仍计入已记录组数，不当作未拆组
  const realPlain = day('2026-12-14', set(50));
  const plainReport = trainingReview([makeExercise([realPlain])])!;
  expect(plainReport.all.current).toMatchObject({ legacy: 0, sets: 1, average: 1 });
});
