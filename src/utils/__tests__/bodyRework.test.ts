import { describe, expect, it, vi } from 'vitest';
import type { AppData, BodyRecord } from '../../types';
import {
  canonicalizeAppData,
  rebaseBodyEdit,
} from '../bodyRecords';
import {
  DATA_KEY,
  applyImport,
  prepareImport,
  toStoredData,
} from '../storage';
import { makeData, makeExercise, makeLog } from '../../test/fixtures';

const TODAY = '2026-12-16';

class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

function baseLocal(records: BodyRecord[], exercises = [makeExercise([makeLog('2026-12-12', 50)], { id: 'ex_local' })]): AppData {
  return canonicalizeAppData({
    ...makeData(exercises),
    bodyRecords: records,
  });
}

describe('并发编辑纯合并：未改字段保留最新值，同字段冲突需重选', () => {
  it('用户只改体重 70→71，他页把腰围 80→82：合并后腰围保留 82', () => {
    const baseline: BodyRecord = { date: TODAY, weightKg: 70, waistCm: 80 };
    const latest: BodyRecord = { date: TODAY, weightKg: 70, waistCm: 82 };
    const res = rebaseBodyEdit({
      baseline,
      latest,
      draft: { weightKg: 71, waistCm: 80 }, // 输入框里可能仍是旧腰围文本
      dirty: { weightKg: true, waistCm: false },
    });
    expect(res.conflicts).toEqual([]);
    expect(res.merged).toEqual({ weightKg: 71, waistCm: 82 });
    expect(res.externallyChangedFields).toEqual(['waistCm']);
  });

  it('双方都改同一字段且值不同：判为冲突并给安全默认 latest；用户选定后若 latest 再变仍须重选', () => {
    const origin: BodyRecord = { date: TODAY, weightKg: 70, waistCm: 80 };
    const latest1: BodyRecord = { date: TODAY, weightKg: 70, waistCm: 82 };
    const first = rebaseBodyEdit({
      baseline: origin,
      latest: latest1,
      draft: { weightKg: 70, waistCm: 83 },
      dirty: { weightKg: false, waistCm: true },
    });
    expect(first.conflicts).toEqual(['waistCm']);
    expect(first.merged.waistCm).toBe(82); // 未解决冲突绝不把草稿盖到他人新值上

    const chosen = rebaseBodyEdit({
      baseline: origin,
      latest: latest1,
      draft: { weightKg: 70, waistCm: 83 },
      dirty: { weightKg: false, waistCm: true },
      resolvedConflicts: { waistCm: 82 },
    });
    expect(chosen.conflicts).toEqual([]);
    expect(chosen.merged.waistCm).toBe(83);

    // 用户选定后外部又把腰围改成 82.5：之前的「保留我的」失效，需重新选择
    const latest2: BodyRecord = { date: TODAY, weightKg: 70, waistCm: 82.5 };
    const movedAgain = rebaseBodyEdit({
      baseline: origin,
      latest: latest2,
      draft: { weightKg: 70, waistCm: 83 },
      dirty: { weightKg: false, waistCm: true },
      resolvedConflicts: { waistCm: 82 },
    });
    expect(movedAgain.conflicts).toEqual(['waistCm']);
  });
});

describe('applyImport 写入前原子快照核对（expectedDataRaw）', () => {
  function backupOf(data: AppData) {
    const prepared = prepareImport(
      JSON.stringify({
        version: 1,
        settings: data.settings,
        bodyParts: data.bodyParts,
        exercises: data.exercises,
      }),
      baseLocal([]),
      { today: TODAY },
    );
    if (!prepared.ok) throw new Error('fixture import failed');
    return prepared.preview.backup;
  }

  it('expectedDataRaw 一致时正常写入；不一致（新增/删除/同日改值且总条数不变）均停止且不写任何键', () => {
    const v1Backup = backupOf(baseLocal([]));
    const initial = baseLocal([]);
    const initialRaw = JSON.stringify(initial);

    // 一致 -> 正常写
    const memOk = new MemStorage();
    memOk.setItem(DATA_KEY, initialRaw);
    const okRes = applyImport(memOk, v1Backup, {
      currentTheme: 'light',
      currentActivePart: '总览',
      expectedDataRaw: initialRaw,
    });
    expect(okRes.ok).toBe(true);

    const scenarios: Array<{ name: string; mutate: (d: AppData) => AppData }> = [
      {
        name: '新增身体记录',
        mutate: (d) => canonicalizeAppData({ ...d, bodyRecords: [...(d.bodyRecords ?? []), { date: TODAY, weightKg: 73 }] }),
      },
      {
        name: '删除身体记录',
        mutate: (d) => canonicalizeAppData({ ...d, bodyRecords: [] }),
      },
      {
        name: '同日改值且总条数不变',
        mutate: (d) =>
          canonicalizeAppData({
            ...d,
            bodyRecords: [{ date: TODAY, weightKg: 74.5, waistCm: 81 }],
          }),
      },
    ];

    for (const sc of scenarios) {
      const startData = sc.name === '删除身体记录'
        ? baseLocal([{ date: TODAY, weightKg: 73 }])
        : sc.name === '同日改值且总条数不变'
          ? baseLocal([{ date: TODAY, weightKg: 73 }])
          : initial;
      const mem = new MemStorage();
      mem.setItem(DATA_KEY, JSON.stringify(startData));
      const previewRaw = JSON.stringify(startData);
      // 预览后另一页写入新内容
      const afterExternal = sc.mutate(startData);
      const afterExternalRaw = JSON.stringify(afterExternal);
      mem.setItem(DATA_KEY, afterExternalRaw);
      const onSnapshot = vi.fn();
      const res = applyImport(mem, v1Backup, {
        currentTheme: 'light',
        currentActivePart: '总览',
        expectedDataRaw: previewRaw,
        onSnapshot,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.staleLocal).toBe(true);
        expect(res.snapshot).toBeNull();
      }
      expect(onSnapshot).not.toHaveBeenCalled();
      expect(mem.getItem(DATA_KEY)).toBe(afterExternalRaw);
    }
  });

  it('备份训练为空但含身体记录时区分训练为空与整份为空，纯身体覆盖仍保留本地训练清空提示', () => {
    const bodyOnlyRaw = JSON.stringify({
      version: 2,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'recomp' },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
      bodyRecords: [{ date: TODAY, waistCm: 89.5 }],
    });
    const p1 = prepareImport(bodyOnlyRaw, baseLocal([], []), { today: TODAY });
    expect(p1.ok).toBe(true);
    if (p1.ok) {
      expect(p1.preview.isTrainingEmpty).toBe(true);
      expect(p1.preview.isWholeBackupEmpty).toBe(false);
      expect(p1.preview.willClearLocal).toBe(false);
      expect(p1.preview.warnings.join('\n')).not.toContain('待导入备份为空');
      expect(p1.preview.warnings.join('\n')).toContain('1 天身体记录');
    }

    // 本地有训练、导入纯身体备份：仍保留清空本地训练提示
    const p2 = prepareImport(bodyOnlyRaw, baseLocal([]), { today: TODAY });
    expect(p2.ok).toBe(true);
    if (p2.ok) {
      expect(p2.preview.willClearLocal).toBe(true);
      expect(p2.preview.warnings.join('\n')).toMatch(/清空本地现有的 1 个动作、1 条记录/);
      const stored = toStoredData(p2.preview.backup);
      expect(stored.bodyRecords).toEqual([{ date: TODAY, waistCm: 89.5 }]);
      expect(stored.exercises).toHaveLength(0);
    }

    // 真正全空备份仍提示待导入备份为空
    const trulyEmpty = prepareImport(
      JSON.stringify({
        version: 1,
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
        bodyParts: ['胸', '肩', '背', '腹'],
        exercises: [],
      }),
      baseLocal([], []),
      { today: TODAY },
    );
    expect(trulyEmpty.ok).toBe(true);
    if (trulyEmpty.ok) {
      expect(trulyEmpty.preview.isWholeBackupEmpty).toBe(true);
      expect(trulyEmpty.preview.warnings.join('\n')).toContain('待导入备份为空');
    }
  });
});
