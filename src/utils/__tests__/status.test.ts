import { describe, expect, it } from 'vitest';
import { deriveTrainingOverview, weekStartOf } from '../status';
import { deriveExercise, DEFAULT_SETTINGS } from '../workout';
import { makeData, makeExercise, makeLog, TODAY } from '../../test/fixtures';
import type { DerivedExercise } from '../../types';

describe('训练状态总览 deriveTrainingOverview', () => {
  it('weekStartOf 正确计算自然周周一（2026-12-16 为周三）', () => {
    expect(weekStartOf('2026-12-16')).toBe('2026-12-14');
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
    expect(weekStartOf('2026-12-20')).toBe('2026-12-14'); // 周日归属同一周
    expect(weekStartOf('2026-12-21')).toBe('2026-12-21'); // 下周一
  });

  it('统计本周出勤去重天数、有效组数（剔除轻松）、旧记录诚实计数、部位排序与动作预警', () => {
    const data = makeData([
      // 胸：近 2 次主力均为轻松 → 可尝试加重
      makeExercise(
        [
          {
            id: 'l1',
            date: '2026-12-14',
            calcType: 'machine',
            unit: 'kg',
            totalWeight: 50,
            entries: [
              { id: 'e1', calcType: 'machine', unit: 'kg', totalWeight: 50, feeling: 'easy' },
              { id: 'e2', calcType: 'machine', unit: 'kg', totalWeight: 50, feeling: 'easy' },
            ],
          },
          {
            id: 'l2',
            date: TODAY,
            calcType: 'machine',
            unit: 'kg',
            totalWeight: 50,
            entries: [
              { id: 'e3', calcType: 'machine', unit: 'kg', totalWeight: 50, feeling: 'easy' },
              { id: 'e5', calcType: 'machine', unit: 'kg', totalWeight: 50, feeling: 'easy' },
            ],
          },
        ],
        { id: 'ex_chest', name: '卧推', bodyPart: '胸' },
      ),
      // 肩：12-15 合适 ×1，今日吃力 ×2 → 注意负荷
      makeExercise(
        [
          {
            id: 'l3_prev',
            date: '2026-12-15',
            calcType: 'machine',
            unit: 'kg',
            totalWeight: 15,
            entries: [{ id: 'e4', calcType: 'machine', unit: 'kg', totalWeight: 15, feeling: 'good' }],
          },
          {
            id: 'l3',
            date: TODAY,
            calcType: 'machine',
            unit: 'kg',
            totalWeight: 15,
            entries: [
              { id: 'e6', calcType: 'machine', unit: 'kg', totalWeight: 15, feeling: 'hard' },
              { id: 'e7', calcType: 'machine', unit: 'kg', totalWeight: 15, feeling: 'hard' },
            ],
          },
        ],
        { id: 'ex_shoulder', name: '推举', bodyPart: '肩' },
      ),
      // 背：旧版无 entries，停练 35 天后 12-15 回归 → 回归适应
      makeExercise(
        [
          makeLog('2026-11-10', 45, 'kg', 'machine', { id: 'l4' }),
          makeLog('2026-12-15', 45, 'kg', 'machine', { id: 'l5' }),
        ],
        { id: 'ex_back', name: '下拉', bodyPart: '背' },
      ),
      // 腹：较久未练（9 天前）
      makeExercise([makeLog('2026-12-07', 20, 'kg', 'machine', { id: 'l6' })], {
        id: 'ex_abs',
        name: '卷腹',
        bodyPart: '腹',
      }),
    ]);

    const derivedMap: Record<string, DerivedExercise> = {};
    for (const ex of data.exercises) {
      derivedMap[ex.id] = deriveExercise(ex, TODAY, DEFAULT_SETTINGS);
    }
    const overview = deriveTrainingOverview(data, derivedMap, TODAY);

    // 周一 12-14、周二 12-15、周三 12-16 均练过 → 3 天
    expect(overview.thisWeekTrainingDays).toBe(3);
    expect(overview.thisWeekDays).toHaveLength(7);
    expect(overview.thisWeekTotalSets).toBe(7);
    expect(overview.thisWeekEasySets).toBe(4);
    expect(overview.thisWeekGoodSets).toBe(1);
    expect(overview.thisWeekHardSets).toBe(2);
    expect(overview.thisWeekEffectiveSets).toBe(3);
    expect(overview.thisWeekLegacyLogs).toBe(1); // 背 12-15 旧记录
    expect(overview.hardRatio).toBe(67);
    expect(overview.todayTrained).toHaveLength(2);

    // 部位排序：腹(9天前) > 背(1天前) > 胸(0天前) / 肩(0天前)
    expect(overview.bodyPartStatuses[0]).toMatchObject({
      bodyPart: '腹',
      daysSinceLast: 9,
      recoveryKind: 'overdue',
    });
    expect(overview.bodyPartStatuses[1]).toMatchObject({
      bodyPart: '背',
      daysSinceLast: 1,
      recoveryKind: 'recovering',
      thisWeekLegacyLogs: 1,
    });

    // 动作预警
    expect(overview.alerts.map((a) => [a.exercise.id, a.kind])).toEqual([
      ['ex_chest', 'increase'],
      ['ex_shoulder', 'overload'],
      ['ex_back', 'returning'],
    ]);
  });

  it('空部位排最后，无记录时整体负荷为 empty', () => {
    const data = makeData([]);
    const overview = deriveTrainingOverview(data, {}, TODAY);
    expect(overview.thisWeekTrainingDays).toBe(0);
    expect(overview.overallLoadKind).toBe('empty');
    expect(overview.bodyPartStatuses.every((p) => p.exerciseCount === 0)).toBe(true);
    expect(overview.alerts).toEqual([]);
  });
});
