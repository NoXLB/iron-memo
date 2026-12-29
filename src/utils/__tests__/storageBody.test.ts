import { describe, expect, it } from 'vitest';
import type { AppData, BodyRecord } from '../../types';
import {
  ACTIVE_PART_KEY,
  DATA_KEY,
  THEME_KEY,
  applyImport,
  buildExportBackup,
  countBackup,
  loadData,
  normalizeBackupObject,
  parseBackupText,
  prepareImport,
  serializeExport,
  toStoredData,
  type NormalizedBackup,
  type StorageLike,
} from '../storage';
import {
  canonicalizeAppData,
  getBodyRecords,
  saveBodyRecord,
  setBodyGoal,
} from '../bodyRecords';
import { canonicalContentText } from '../cloudBackup';
import { createInitialData } from '../workout';
import { TODAY, makeData, makeExercise, makeLog } from '../../test/fixtures';

class MemoryStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class FailOnceStorage extends MemoryStorage {
  failKey: string | null;
  constructor(seed: Record<string, string>, failKey: string | null) {
    super();
    for (const [k, v] of Object.entries(seed)) this.map.set(k, v);
    this.failKey = failKey;
  }
  override setItem(key: string, value: string): void {
    if (this.failKey === key) {
      this.failKey = null;
      throw new Error('QuotaExceededError (simulated)');
    }
    super.setItem(key, value);
  }
}

function baseV1Raw() {
  return {
    version: 1,
    exportedAt: '2026-12-16T10:00:00.000Z',
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
    bodyParts: ['胸', '肩', '背', '腹'],
    exercises: [
      {
        id: 'ex_1',
        name: '卧推',
        bodyPart: '胸',
        defaultCalcType: 'barbell',
        defaultUnit: 'kg',
        createdAt: '2026-12-01',
        logs: [
          { id: 'log_1', date: '2026-12-10', calcType: 'barbell', unit: 'kg', baseWeight: 20, sideWeight: 10, totalWeight: 40 },
        ],
      },
    ],
  };
}

function buildBodyData(records: BodyRecord[], goal?: Parameters<typeof setBodyGoal>[1]): AppData {
  let data: AppData = makeData([makeExercise([makeLog('2026-12-10', 40)], { id: 'ex_a' })], {
    settings: {
      maintainAlertThreshold: 5,
      inactivityThresholdDays: 40,
      profile: { weightKg: 70, heightCm: 175 },
    },
  });
  for (const r of records) {
    const res = saveBodyRecord(data, { ...r, mode: 'create' }, TODAY);
    if (!res.ok) throw new Error(`seed save failed: ${res.error}`);
    data = res.data;
  }
  if (goal) {
    const g = setBodyGoal(data, goal);
    if (!g.ok) throw new Error(g.error);
    data = g.data;
  }
  return data;
}

describe('身体记录与 v1/v2 版本策略', () => {
  it('从旧版 v1 导入且资料里有体重但无日期：保留 profile，bodyRecords 解析为 []，导出不带多余字段', () => {
    const raw = baseV1Raw();
    raw.settings = { ...raw.settings, profile: { weightKg: 70 } } as typeof raw.settings;
    const parsed = parseBackupText(JSON.stringify(raw), { today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.bodyRecords).toEqual([]);
    expect(parsed.data.settings.profile).toEqual({ weightKg: 70 });
    expect(parsed.data.version).toBe(1);

    const storedData = toStoredData({
      settings: parsed.data.settings,
      bodyParts: parsed.data.bodyParts,
      exercises: parsed.data.exercises,
      bodyRecords: parsed.data.bodyRecords,
    });
    const exported = buildExportBackup(storedData, 'light');
    expect(exported.version).toBe(1);
    expect('bodyRecords' in exported).toBe(false);
    expect(exported.settings.profile).toEqual({ weightKg: 70 });
  });

  it('含身体记录或非默认关注点导出 v2；往返与跨设备 applyImport 完整恢复且规范排序', () => {
    const source = buildBodyData(
      [
        { date: '2026-12-10', waistCm: 82.5 },
        { date: '2026-12-01', weightKg: 74.2, waistCm: 83.1 },
      ],
      'recomp',
    );
    expect(source.version).toBe(2);
    expect(source.bodyRecords?.map((r) => r.date)).toEqual(['2026-12-01', '2026-12-10']);
    expect(source.settings.profile?.weightKg).toBe(70);

    const exported = buildExportBackup(source, 'dark', new Date('2026-12-16T10:00:00.000Z'));
    expect(exported.version).toBe(2);
    expect(exported.settings.bodyGoal).toBe('recomp');
    expect(exported.bodyRecords).toHaveLength(2);

    const text = serializeExport(source, 'dark', new Date('2026-12-16T10:00:00.000Z'));
    const localOther = buildBodyData([{ date: '2026-12-05', weightKg: 99 }]);
    const prepared = prepareImport(text, localOther, { today: TODAY, fileName: 'body-v2.json' });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.bodyRecords.local.count).toBe(1);
    expect(prepared.preview.bodyRecords.incoming.count).toBe(2);
    expect(prepared.preview.bodyRecords.local.startDate).toBe('2026-12-05');
    expect(prepared.preview.bodyRecords.incoming.startDate).toBe('2026-12-01');
    expect(prepared.preview.bodyRecords.incoming.endDate).toBe('2026-12-10');
    expect(prepared.preview.backup.version).toBe(2);

    const memory = new MemoryStorage();
    memory.setItem(DATA_KEY, JSON.stringify(localOther));
    memory.setItem(ACTIVE_PART_KEY, '腿');
    memory.setItem(THEME_KEY, 'light');
    const applied = applyImport(memory, prepared.preview.backup, {
      currentTheme: 'light',
      currentActivePart: '腿',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.activePart).toBe('总览'); // 腿不在备份部位中则回全部（总览）
    expect(applied.theme).toBe('dark');
    expect(applied.data.version).toBe(2);
    expect(applied.data.bodyRecords).toEqual(source.bodyRecords);
    expect(applied.data.settings.bodyGoal).toBe('recomp');

    const reloaded = loadData(memory, { today: TODAY });
    expect(reloaded.corrupted).toBe(false);
    expect(reloaded.data.bodyRecords).toEqual(source.bodyRecords);
    expect(reloaded.data.exercises).toEqual(source.exercises);

    // 切回综合观察后仍有 2 条身体记录 -> 仍为 v2；身体记录清空且无其他 v2 字段后回到 v1
    const afterGoal = setBodyGoal(applied.data, 'balanced');
    expect(afterGoal.ok && afterGoal.data.version).toBe(2);
    if (!afterGoal.ok) return;
    const noRecords = canonicalizeAppData({ ...afterGoal.data, bodyRecords: [] });
    expect(noRecords.version).toBe(1);
    expect('bodyRecords' in noRecords).toBe(false);
  });

  it('仅非默认关注点也使用 v2；切回默认后降为 v1', () => {
    const onlyGoal = buildBodyData([], 'strength');
    expect(onlyGoal.version).toBe(2);
    expect('bodyRecords' in onlyGoal).toBe(false);
    const clearedGoal = setBodyGoal(onlyGoal, 'balanced');
    expect(clearedGoal.ok && clearedGoal.data.version).toBe(1);
  });

  it('version: 1 夹带非空 bodyRecords 或非默认 bodyGoal 直接拒绝，避免旧客户端误读覆盖', () => {
    const withBodyV1 = {
      ...baseV1Raw(),
      bodyRecords: [{ date: '2026-12-10', weightKg: 75 }],
    };
    const r1 = parseBackupText(JSON.stringify(withBodyV1), { today: TODAY });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.some((e) => e.path === 'version' && e.message.includes('bodyRecords'))).toBe(true);

    const withGoalV1 = {
      ...baseV1Raw(),
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'fatLoss' },
    };
    const r2 = parseBackupText(JSON.stringify(withGoalV1), { today: TODAY });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.some((e) => e.path === 'version')).toBe(true);

    // v1 显式带空 bodyRecords 与 balanced 不携带额外信息，规范化后可无损读作 v1
    const harmlessV1 = {
      ...baseV1Raw(),
      bodyRecords: [],
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'balanced' },
    };
    const r3 = parseBackupText(JSON.stringify(harmlessV1), { today: TODAY });
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.data.version).toBe(1);
      expect(r3.data.settings.bodyGoal).toBeUndefined();
      expect(r3.data.bodyRecords).toEqual([]);
    }

    // v2 声明但内容全空也安全可读
    const emptyV2 = { ...baseV1Raw(), version: 2, bodyRecords: [] };
    const r4 = parseBackupText(JSON.stringify(emptyV2), { today: TODAY });
    expect(r4.ok).toBe(true);
  });

  it('模拟 v1-only 旧客户端：遇到 v2 文件明确拒绝（不解析丢弃字段），纯 v1 仍可正常往返', () => {
    const oldClientLoad = (text: string) => {
      const raw = JSON.parse(text) as Record<string, unknown>;
      if (raw.version !== 1) throw new Error(`旧客户端不支持版本 ${String(raw.version)}`);
      return normalizeBackupObject(raw, { today: TODAY });
    };

    const pureV1 = serializeExport(createInitialData(), 'light');
    const oldOk = oldClientLoad(pureV1);
    expect(oldOk.ok).toBe(true);

    const v2Text = serializeExport(buildBodyData([{ date: TODAY, weightKg: 76.5 }]), 'light');
    expect(() => oldClientLoad(v2Text)).toThrow(/版本 2/);
  });

  it('精确报错：重复日期、非法值、超一位小数、空记录、无效/未来日期、非法关注点', () => {
    const dup = parseBackupText(
      JSON.stringify({
        ...baseV1Raw(),
        version: 2,
        bodyRecords: [
          { date: '2026-12-10', weightKg: 75 },
          { date: '2026-12-10', waistCm: 80 },
        ],
      }),
      { today: TODAY },
    );
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.errors.some((e) => e.path === 'bodyRecords[1].date' && e.message.includes('2026-12-10'))).toBe(true);
    }

    const badValues: Array<[unknown, string]> = [
      [{ date: '2026-12-10', weightKg: 29 }, 'weightKg'],
      [{ date: '2026-12-10', weightKg: 251 }, 'weightKg'],
      [{ date: '2026-12-10', weightKg: 74.35 }, 'weightKg'],
      [{ date: '2026-12-10', weightKg: '75' }, 'weightKg'],
      [{ date: '2026-12-10', weightKg: null }, 'weightKg'],
      [{ date: '2026-12-10', waistCm: 28 }, 'waistCm'],
      [{ date: '2026-12-10', waistCm: 80.05 }, 'waistCm'],
      [{ date: '2026-12-10' }, 'bodyRecords[0]'],
      [{ date: '2026-02-30', weightKg: 75 }, 'date'],
      [{ date: '2026-12-17', weightKg: 75 }, 'date'], // 未来日期导入拒绝
      ['not-object', '$'], // 非对象在第 N 条记录报错
    ];
    for (const [record, pathPart] of badValues) {
      const res = parseBackupText(
        JSON.stringify({ ...baseV1Raw(), version: 2, bodyRecords: [record] }),
        { today: TODAY },
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errors.some((e) => e.path.includes(pathPart) || e.path.startsWith('bodyRecords[0]'))).toBe(true);
      }
    }

    // 本地读取未来日期（跨时区/时钟回拨）不判损坏，原样保留；分析函数忽略未来日期
    const futureLocalStrict = {
      ...baseV1Raw(),
      version: 2,
      bodyRecords: [{ date: '2026-12-18', weightKg: 75 }],
    };
    const storage = new MemoryStorage();
    storage.setItem(DATA_KEY, JSON.stringify(futureLocalStrict));
    const loaded = loadData(storage, { today: TODAY });
    expect(loaded.corrupted).toBe(false);
    expect(loaded.data.bodyRecords?.[0].date).toBe('2026-12-18');

    const badGoal = parseBackupText(
      JSON.stringify({
        ...baseV1Raw(),
        version: 2,
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'superman' },
      }),
      { today: TODAY },
    );
    expect(badGoal.ok).toBe(false);
    if (!badGoal.ok) expect(badGoal.errors.some((e) => e.path === 'settings.bodyGoal')).toBe(true);
  });
});

describe('导入预览、计数、快照回滚与云同步哈希覆盖身体记录', () => {
  it('预览列出身体记录条数、日期范围与覆盖后移除的本地条数；非空训练备份也会警告移除身体记录', () => {
    const local = buildBodyData([
      { date: '2026-11-01', weightKg: 76 },
      { date: '2026-11-25', weightKg: 75 },
      { date: '2026-12-15', weightKg: 74 },
    ]);
    const localRawBefore = JSON.stringify(local);

    // 情况 1：旧备份完全不含 bodyRecords 字段（即使它有训练日志，也会移除全部本地身体记录）
    const oldBackupWithLogs = baseV1Raw();
    const p1 = prepareImport(JSON.stringify(oldBackupWithLogs), local, { today: TODAY });
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    expect(p1.preview.willClearLocal).toBe(false); // 训练日志不为空
    expect(p1.preview.willRemoveLocalBodyRecords).toBe(true);
    expect(p1.preview.bodyRecords.local).toEqual({ count: 3, startDate: '2026-11-01', endDate: '2026-12-15' });

    expect(p1.preview.bodyRecords.incoming.count).toBe(0);
    expect(p1.preview.bodyRecords.removedLocalCount).toBe(3);
    expect(p1.preview.bodyRecords.overwrittenLocalCount).toBe(0);
    expect(p1.preview.bodyRecords.incomingHasField).toBe(false);
    expect(p1.preview.warnings.join('\n')).toMatch(/身体记录.*移除.*3 天/);
    expect(JSON.stringify(local)).toBe(localRawBefore); // 预览不修改内存与存储

    // 情况 2：v2 部分日期重叠
    const incoming = buildBodyData([
      { date: '2026-12-15', weightKg: 73.8 },
      { date: '2026-12-16', weightKg: 73.5 },
    ]);
    const p2 = prepareImport(serializeExport(incoming, 'light'), local, { today: TODAY });
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.preview.bodyRecords.removedLocalCount).toBe(2); // 11-01、11-25
    expect(p2.preview.bodyRecords.overwrittenLocalCount).toBe(1); // 12-15
    expect(p2.preview.bodyRecords.addedCount).toBe(1); // 12-16
    expect(p2.preview.warnings.join('\n')).toContain('移除本地 2 天');
    expect(countBackup(local)).toEqual({ exerciseCount: 1, logCount: 1, bodyPartCount: 4 });
  });

  it('导入写入失败时训练与身体记录一起回滚（模拟主题键在数据键之后失败）', () => {
    const local = buildBodyData([{ date: '2026-12-01', weightKg: 71, waistCm: 85 }], 'fatLoss');
    const seed = {
      [DATA_KEY]: JSON.stringify(local),
      [THEME_KEY]: 'dark',
      [ACTIVE_PART_KEY]: '背',
    };
    const incoming = buildBodyData([{ date: '2026-12-12', weightKg: 80 }]); // 不同身体记录
    const parsed = prepareImport(serializeExport(incoming, 'light'), local, { today: TODAY });
    if (!parsed.ok) throw new Error('prepare failed');

    // 主题键失败 -> 数据键已写入新数据后触发回滚
    const flakyTheme = new FailOnceStorage(seed, THEME_KEY);
    const out1 = applyImport(flakyTheme, parsed.preview.backup, {
      currentTheme: 'dark',
      currentActivePart: '背',
    });
    expect(out1.ok).toBe(false);
    if (out1.ok) return;
    expect(out1.rolledBack).toBe(true);
    expect(flakyTheme.getItem(DATA_KEY)).toBe(seed[DATA_KEY]);
    expect(flakyTheme.getItem(THEME_KEY)).toBe('dark');
    expect(flakyTheme.getItem(ACTIVE_PART_KEY)).toBe('背');
    const reloaded = loadData(flakyTheme, { today: TODAY });
    expect(reloaded.data.bodyRecords).toEqual(local.bodyRecords);
    expect(reloaded.data.exercises).toEqual(local.exercises);

    // 数据键首次写入即失败 -> 原字符串完全未动
    const failData = new FailOnceStorage(seed, DATA_KEY);
    const out2 = applyImport(failData, parsed.preview.backup, {
      currentTheme: 'dark',
      currentActivePart: '背',
    });
    expect(out2.ok).toBe(false);
    expect(failData.getItem(DATA_KEY)).toBe(seed[DATA_KEY]);
  });

  it('云备份 canonicalContentText / serializeCompact 覆盖身体记录与关注点，exportedAt 不参与变更', () => {
    const a = buildBodyData([{ date: '2026-12-10', weightKg: 75.2 }], 'fatLoss');
    const b = JSON.parse(JSON.stringify(a)) as AppData;
    // 仅日期顺序打乱不影响规范化文本
    const b2 = buildBodyData(
      [{ date: '2026-12-09', waistCm: 80 }, { date: '2026-12-10', weightKg: 75.2 }],
      'fatLoss',
    );
    const b3 = canonicalizeAppData({ ...b2, bodyRecords: [...(b2.bodyRecords ?? [])].reverse() });
    expect(canonicalContentText(b2, 'light')).toBe(canonicalContentText(b3, 'light'));

    // 改身体数值或改关注点都会改变内容哈希输入
    const changedWeight = canonicalizeAppData({
      ...b,
      bodyRecords: [{ date: '2026-12-10', weightKg: 75.3 }],
    });
    expect(canonicalContentText(changedWeight, 'light')).not.toBe(canonicalContentText(b, 'light'));
    const changedGoal = setBodyGoal(a, 'muscleGain');
    expect(changedGoal.ok && canonicalContentText(changedGoal.data, 'light')).not.toBe(
      canonicalContentText(a, 'light'),
    );

    // NormalizedBackup 类型与 toStoredData 对 v2 的写入版本一致
    const nb: NormalizedBackup = {
      version: 2,
      settings: a.settings,
      bodyParts: a.bodyParts,
      exercises: a.exercises,
      bodyRecords: getBodyRecords(a).slice(),
    };
    expect(toStoredData(nb).version).toBe(2);
  });
});
