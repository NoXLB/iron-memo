import { describe, expect, it, vi } from 'vitest';
import type { AppData, ExportBackup, Exercise, WorkoutLog } from '../../types';
import {
  ACTIVE_PART_KEY,
  DATA_KEY,
  STORAGE_KEYS,
  THEME_KEY,
  applyImport,
  backupFileName,
  buildExportBackup,
  buildSnapshotFallback,
  captureSnapshot,
  loadActivePartRaw,
  loadData,
  loadTheme,
  parseBackupText,
  prepareImport,
  resolveInitialTheme,
  saveActivePart,
  saveTheme,
  serializeExport,
  type NormalizedBackup,
  type StorageLike,
} from '../storage';
import {
  DEFAULT_SETTINGS,
  createInitialData,
  deriveExercise,
  quickMaintain,
  updateSettings,
} from '../workout';
import { TODAY, kgSeries, makeData, makeExercise, makeLog } from '../../test/fixtures';

/** PRD §6.2 原样示例（仅 maintainAlertThreshold: 3，无 inactivityThresholdDays、无 theme） */
const PRD_EXAMPLE = {
  version: 1,
  exportedAt: '2026-12-16T17:30:00.000Z',
  settings: {
    maintainAlertThreshold: 3,
  },
  bodyParts: ['胸', '肩', '背', '腹'],
  exercises: [
    {
      id: 'ex_bench_press',
      name: '卧推',
      bodyPart: '胸',
      defaultCalcType: 'barbell',
      defaultUnit: 'kg',
      createdAt: '2026-12-10',
      logs: [
        {
          id: 'log_1702166400000',
          date: '2026-12-10',
          calcType: 'barbell',
          baseWeight: 20,
          sideWeight: 12.5,
          totalWeight: 45,
          unit: 'kg',
        },
        {
          id: 'log_1702684800000',
          date: '2026-12-16',
          calcType: 'barbell',
          baseWeight: 20,
          sideWeight: 12.5,
          totalWeight: 45,
          unit: 'kg',
        },
      ],
    },
  ],
};

class MemoryStorage implements StorageLike {
  map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/** 写入时按指定 key 抛错（仅首次抛错，之后可成功，便于验证回滚成功路径） */
class FlakyStorage extends MemoryStorage {
  failKeys: Set<string>;
  constructor(failKeys: string[]) {
    super();
    this.failKeys = new Set(failKeys);
  }
  override setItem(key: string, value: string): void {
    if (this.failKeys.has(key)) {
      this.failKeys.delete(key);
      throw new Error('QuotaExceededError (simulated)');
    }
    super.setItem(key, value);
  }
}

/** 直接写入底层 map，绕过失败注入，用于准备初始状态 */
function seed(storage: MemoryStorage, entries: Record<string, string>): void {
  for (const [key, value] of Object.entries(entries)) storage.map.set(key, value);
}

class BrokenRollbackStorage extends MemoryStorage {
  failingKeys: Set<string>;
  constructor(failingKeys: string[]) {
    super();
    this.failingKeys = new Set(failingKeys);
  }
  override setItem(key: string, value: string): void {
    if (this.failingKeys.has(key)) throw new Error('disk unavailable (simulated)');
    super.setItem(key, value);
  }
}

function validBackup(overrides: Partial<NormalizedBackup> = {}): NormalizedBackup {
  return {
    version: 1,
    exportedAt: '2026-12-16T10:00:00.000Z',
    settings: { maintainAlertThreshold: 5, inactivityThresholdDays: 45 },
    theme: 'dark',
    bodyParts: ['胸', '肩', '背', '腹'],
    exercises: [
      {
        id: 'ex_b',
        name: '深蹲',
        bodyPart: '胸',
        defaultCalcType: 'barbell',
        defaultUnit: 'kg',
        createdAt: '2026-12-01',
        logs: [
          { id: 'log_1', date: '2026-12-01', calcType: 'barbell', baseWeight: 20, sideWeight: 10, totalWeight: 40, unit: 'kg' },
          { id: 'log_2', date: '2026-12-16', calcType: 'barbell', baseWeight: 20, sideWeight: 10, totalWeight: 40, unit: 'kg' },
        ],
      },
    ],
    ...overrides,
  };
}

function localSample(): AppData {
  return makeData([makeExercise(kgSeries(['2026-12-10', '2026-12-12', '2026-12-16']), { id: 'ex_local', name: '本地动作', bodyPart: '背' })]);
}

function errorMessages(text: string): string[] {
  const result = parseBackupText(text, { today: TODAY });
  return result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`);
}

describe('本地存储：三个本地键、首次数据与主题', () => {
  it('沿用三个本地键，首次无数据返回默认空数据且不写存储', () => {
    expect(STORAGE_KEYS).toEqual(['fitness_tracker_data_v1', 'fitness_tracker_theme', 'fitness_tracker_active_part']);
    const storage = new MemoryStorage();
    const loaded = loadData(storage, { today: TODAY });
    expect(loaded.corrupted).toBe(false);
    expect(loaded.error).toBeUndefined();
    expect(loaded.data).toEqual(createInitialData());
    expect(loaded.data.exercises).toEqual([]);
    expect(loaded.data.bodyParts).toEqual(['胸', '肩', '背', '腹']);
    expect(loaded.data.settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30 });
    expect(storage.map.size).toBe(0);
  });

  it('loadData 保留合法旧值（阈值 3），缺省搁置天数补 30，不重置用户设置', () => {
    const storage = new MemoryStorage();
    storage.setItem(DATA_KEY, JSON.stringify(PRD_EXAMPLE));
    const loaded = loadData(storage, { today: TODAY });
    expect(loaded.corrupted).toBe(false);
    expect(loaded.data.settings).toEqual({ maintainAlertThreshold: 3, inactivityThresholdDays: 30 });
    expect(loaded.data.exercises[0].logs).toHaveLength(2);
    // 再次读取仍保留
    const again = loadData(storage, { today: TODAY });
    expect(again.data.settings.maintainAlertThreshold).toBe(3);
  });

  it('loadData 对存在但非法的阈值报错（含路径），不用默认值掩盖，也不覆盖原存储，并带回原始 rawText', () => {
    const storage = new MemoryStorage();
    const corrupt = { ...PRD_EXAMPLE, settings: { maintainAlertThreshold: 1 } };
    const raw = JSON.stringify(corrupt);
    storage.setItem(DATA_KEY, raw);
    const loaded = loadData(storage, { today: TODAY });
    expect(loaded.corrupted).toBe(true);
    expect(loaded.error).toContain('maintainAlertThreshold');
    expect(loaded.rawText).toBe(raw);
    expect(storage.getItem(DATA_KEY)).toBe(raw);
  });

  it('loadData 读取异常（getItem 抛错）时返回 corrupted=true 且不产生可导出的假 rawText', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const loaded = loadData(broken, { today: TODAY });
    expect(loaded.corrupted).toBe(true);
    expect(loaded.rawText).toBeNull();
    expect(loaded.data.exercises).toEqual([]);
  });

  it('损坏 JSON 返回错误与 rawText 且不覆盖原始字符串', () => {
    const storage = new MemoryStorage();
    storage.setItem(DATA_KEY, '{broken json');
    const loaded = loadData(storage, { today: TODAY });
    expect(loaded.corrupted).toBe(true);
    expect(loaded.error).toBeTruthy();
    expect(loaded.rawText).toBe('{broken json');
    expect(storage.getItem(DATA_KEY)).toBe('{broken json');
  });

  it('高风险回归：本地数据含“未来日期”（时钟回拨/跨时区）时启动不否定整份数据，原样保留并展示', () => {
    // 本地数据：11/6、11/9、11/12、11/15 四次 45 kg，记录的最后日期晚于当前系统“今天” 2026-11-10
    const futureLocal = {
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [
        {
          id: 'ex_clock',
          name: '卧推',
          bodyPart: '胸',
          defaultCalcType: 'machine',
          defaultUnit: 'kg',
          createdAt: '2026-11-01',
          logs: ['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15'].map((date, i) => ({
            id: `log_clock_${i}`,
            date,
            calcType: 'machine',
            totalWeight: 45,
            unit: 'kg',
          })),
        },
      ],
    };
    const storage = new MemoryStorage();
    const raw = JSON.stringify(futureLocal);
    storage.setItem(DATA_KEY, raw);
    // 系统时钟回拨到 2026-11-10：本地已有两条日期晚于“今天”的记录
    const loaded = loadData(storage, { today: '2026-11-10' });
    expect(loaded.corrupted).toBe(false);
    expect(loaded.error).toBeUndefined();
    expect(loaded.data.exercises).toHaveLength(1);
    expect(loaded.data.exercises[0].logs.map((l) => l.date)).toEqual(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']);
    expect(loaded.data.settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30 });
    expect(storage.getItem(DATA_KEY)).toBe(raw);
    // 读取后相关日期被保留：用真实今天 2026-12-16 重新推导仍为 4 次、31 天前、隐藏提示
    const derived = deriveExercise(loaded.data.exercises[0], TODAY, loaded.data.settings);
    expect(derived.currentStage?.count).toBe(4);
    expect(derived.daysSinceLast).toBe(31);
    expect(derived.showHint).toBe(false);
    // 但备份导入仍严格拒绝未来日期（同一份含未来日期的文件按今天 2026-11-10 导入）→ 拒绝整份
    const imported = parseBackupText(raw, { today: '2026-11-10' });
    expect(imported.ok).toBe(false);
    if (!imported.ok) {
      expect(imported.errors.some((e) => /晚于今天.*未来日期不允许导入/.test(e.message))).toBe(true);
    }
  });

  it('首次主题跟随系统；手动选择后优先本地偏好', () => {
    expect(resolveInitialTheme(null, false)).toBe('light');
    expect(resolveInitialTheme(null, true)).toBe('dark');
    expect(resolveInitialTheme('light', true)).toBe('light');
    expect(resolveInitialTheme('dark', false)).toBe('dark');
    expect(resolveInitialTheme('garbage', true)).toBe('dark');

    const storage = new MemoryStorage();
    expect(loadTheme(storage, true)).toBe('dark');
    expect(saveTheme(storage, 'light')).toBe(true);
    expect(storage.getItem(THEME_KEY)).toBe('light');
    expect(loadTheme(storage, true)).toBe('light');
    expect(saveTheme(storage, 'dark')).toBe(true);
    expect(loadTheme(storage, false)).toBe('dark');
  });

  it('筛选值存取与安全回退', () => {
    const storage = new MemoryStorage();
    expect(loadActivePartRaw(storage)).toBe('总览');
    expect(saveActivePart(storage, '背')).toBe(true);
    expect(storage.getItem(ACTIVE_PART_KEY)).toBe('背');
    expect(loadActivePartRaw(storage)).toBe('背');
  });
});

describe('导出：三个键、version 1、写入当前主题与文件名', () => {
  it('T03 往返（纯数据层）：三类计重总重与分项一致，单位不变', () => {
    const exercises: Exercise[] = [
      makeExercise([makeLog('2026-12-16', 3, '片', 'machine', { id: 'log_m' })], {
        id: 'ex_m',
        name: '器械',
        defaultCalcType: 'machine',
        defaultUnit: '片',
      }),
      makeExercise(
        [{ id: 'log_b', date: '2026-12-16', calcType: 'barbell', baseWeight: 0, sideWeight: 15, totalWeight: 30, unit: 'kg' }],
        { id: 'ex_b', name: '杠铃', defaultCalcType: 'barbell', defaultUnit: 'kg' },
      ),
      makeExercise(
        [{ id: 'log_d', date: '2026-12-16', calcType: 'dumbbell', sideWeight: 7.5, totalWeight: 15, unit: 'kg' }],
        { id: 'ex_d', name: '哑铃', defaultCalcType: 'dumbbell', defaultUnit: 'kg' },
      ),
    ];
    const data = makeData(exercises);
    const exported = buildExportBackup(data, 'dark', new Date('2026-12-16T10:00:00.000Z'));
    expect(exported.version).toBe(1);
    expect(exported.exportedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(exported.settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'dark' });

    const parsed = parseBackupText(JSON.stringify(exported), { today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const [m, b, d] = parsed.data.exercises.map((ex) => ex.logs[0]);
    expect(m).toMatchObject({ calcType: 'machine', unit: '片', totalWeight: 3 });
    expect(m).not.toHaveProperty('baseWeight');
    expect(m).not.toHaveProperty('sideWeight');
    expect(b).toMatchObject({ calcType: 'barbell', unit: 'kg', baseWeight: 0, sideWeight: 15, totalWeight: 30 });
    expect(d).toMatchObject({ calcType: 'dumbbell', unit: 'kg', sideWeight: 7.5, totalWeight: 15 });
    expect(d).not.toHaveProperty('baseWeight');
  });

  it('导出 JSON 不包含阶段/次数/搁置/提示等派生字段，且不修改原数据', () => {
    const data = localSample();
    const snapshot = JSON.stringify(data);
    const exported = buildExportBackup(data, 'light', new Date('2026-12-16T10:00:00.000Z'));
    expect(Object.keys(exported).sort()).toEqual(['bodyParts', 'exercises', 'exportedAt', 'settings', 'version']);
    expect(Object.keys(exported.settings).sort()).toEqual(['inactivityThresholdDays', 'maintainAlertThreshold', 'theme']);
    const raw = JSON.stringify(exported);
    for (const forbidden of ['"stages"', '"currentStage"', '"showHint"', '"daysSinceLast"', '"maintainCount"', 'fitness_tracker_active_part']) {
      expect(raw).not.toContain(forbidden);
    }
    expect(JSON.stringify(data)).toBe(snapshot);
    const text = serializeExport(data, 'light', new Date('2026-12-16T10:00:00.000Z'));
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(exported);
  });

  it('备份文件名 fitness-log-YYYYMMDD.json 按本地日期', () => {
    expect(backupFileName(new Date(2026, 11, 16, 23, 59, 0))).toBe('fitness-log-20261216.json');
    expect(backupFileName(new Date(2027, 0, 5, 0, 1, 0))).toBe('fitness-log-20270105.json');
  });
});

describe('旧版 v1 兼容与全量校验（T02 / T13 的校验部分）', () => {
  it('PRD §6.2 原样示例：缺省搁置天数补 30，已有 3 次原样保留，theme 缺省为 undefined', () => {
    const result = parseBackupText(JSON.stringify(PRD_EXAMPLE), { today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.settings).toEqual({ maintainAlertThreshold: 3, inactivityThresholdDays: 30 });
    expect(result.theme).toBeUndefined();
    expect(result.data.bodyParts).toEqual(['胸', '肩', '背', '腹']);
    const ex = result.data.exercises[0];
    expect(ex).toMatchObject({ id: 'ex_bench_press', name: '卧推', bodyPart: '胸', defaultCalcType: 'barbell', defaultUnit: 'kg' });
    const d = deriveExercise(ex, TODAY, result.data.settings);
    expect(d.stages).toHaveLength(1);
    expect(d.currentStage).toMatchObject({ totalWeight: 45, count: 2, startDate: '2026-12-10', endDate: '2026-12-16', spanDays: 6 });
    expect(d.trainedToday).toBe(true);
    expect(d.showHint).toBe(false); // 次数 2 < 阈值 3 → 隐藏
    // 确认沿用 3 而不是 4：3 次时阈值 3 应显示提示，阈值 4 不应显示
    expect(d.currentStage!.count >= result.data.settings.maintainAlertThreshold).toBe(false);
    const threeLogs = [...ex.logs, { ...ex.logs[1], id: 'log_3', date: '2026-12-15' }];
    const d3 = deriveExercise({ ...ex, logs: threeLogs }, TODAY, result.data.settings);
    expect(d3.currentStage?.count).toBe(3);
    expect(d3.showHint).toBe(true); // 若错误地用默认 4 则会是 false
  });

  it('缺省 settings 时补全 4 / 30；空动作/缺省 createdAt 等可兼容', () => {
    const legacy = {
      version: 1,
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [
        {
          id: 'ex_empty',
          name: '空动作',
          bodyPart: '背',
          defaultCalcType: 'machine',
          defaultUnit: '片',
          createdAt: '2026-12-01',
          logs: [],
        },
      ],
    };
    const result = parseBackupText(JSON.stringify(legacy), { today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.theme).toBeUndefined();
    expect(result.data.exercises[0].logs).toEqual([]);
    expect(result.data.exercises[0]).toMatchObject({ defaultCalcType: 'machine', defaultUnit: '片' });
  });

  it('存在但非法的阈值直接报错拒绝（不用默认值掩盖）', () => {
    const cases: Array<[unknown, RegExp]> = [
      [{ maintainAlertThreshold: 1 }, /maintainAlertThreshold/],
      [{ maintainAlertThreshold: 2.5 }, /maintainAlertThreshold/],
      [{ maintainAlertThreshold: '4' }, /maintainAlertThreshold/],
      [{ maintainAlertThreshold: null }, /maintainAlertThreshold/],
      [{ inactivityThresholdDays: 0 }, /inactivityThresholdDays/],
      [{ inactivityThresholdDays: -5 }, /inactivityThresholdDays/],
      [{ inactivityThresholdDays: 1.5 }, /inactivityThresholdDays/],
      [{ inactivityThresholdDays: '30' }, /inactivityThresholdDays/],
      [{ theme: 'blue' }, /settings\.theme/],
    ];
    for (const [settings, pattern] of cases) {
      const result = parseBackupText(JSON.stringify({ ...PRD_EXAMPLE, settings }), { today: TODAY });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.map((e) => `${e.path} ${e.message}`).join('\n')).toMatch(pattern);
      }
    }
  });

  it('拒绝不支持的版本与非对象/坏 JSON', () => {
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, version: 99 })).join()).toMatch(/version.*不支持/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, version: undefined })).join()).toMatch(/version/);
    expect(errorMessages('[]').join()).toMatch(/对象/);
    expect(errorMessages('null').join()).toMatch(/对象/);
    expect(errorMessages('{not json').join()).toMatch(/JSON 解析失败/);
    expect(errorMessages('').join()).toMatch(/JSON 解析失败/);
  });

  it('T13: 无效日期（含 2026-02-30、格式错误、未来日期）可定位原因并拒绝整份', () => {
    const invalid = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    invalid.exercises[0].logs[0].date = '2026-02-30';
    const msgs = errorMessages(JSON.stringify(invalid));
    expect(msgs.join('\n')).toMatch(/卧推.*log_1702166400000.*日期.*无效/);

    const future = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    future.exercises[0].logs[1].date = '2026-12-17';
    const msgsFuture = errorMessages(JSON.stringify(future));
    expect(msgsFuture.join('\n')).toMatch(/卧推.*2026-12-17.*晚于今天.*未来/);

    const badFormat = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    badFormat.exercises[0].logs[0].date = '2026/12/10';
    expect(errorMessages(JSON.stringify(badFormat)).join('\n')).toMatch(/日期.*无效/);
  });

  it('T13: 重复 ID（动作 ID、动作内日志 ID）可定位并拒绝', () => {
    const dupAction = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    dupAction.exercises.push(structuredClone(dupAction.exercises[0]));
    const m1 = errorMessages(JSON.stringify(dupAction));
    expect(m1.join('\n')).toMatch(/exercises\[1\]\.id.*动作 ID「ex_bench_press」重复/);

    const dupLog = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    dupLog.exercises[0].logs[1].id = dupLog.exercises[0].logs[0].id;
    const m2 = errorMessages(JSON.stringify(dupLog));
    expect(m2.join('\n')).toMatch(/卧推.*日志 ID「log_1702166400000」重复/);
  });

  it('T13: 同动作同日多条记录 → 列出冲突动作和日期，整份不写入', () => {
    const dupDay = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    dupDay.exercises[0].logs[1].date = '2026-12-10';
    const msgs = errorMessages(JSON.stringify(dupDay));
    expect(msgs.join('\n')).toMatch(/卧推.*同动作同日冲突.*2026-12-10/);

    const storage = new MemoryStorage();
    storage.setItem(DATA_KEY, JSON.stringify(localSample()));
    const before = storage.getItem(DATA_KEY);
    const prepared = prepareImport(JSON.stringify(dupDay), localSample(), { today: TODAY });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) {
      expect(prepared.errors.some((e) => /同动作同日冲突/.test(e.message) && /卧推/.test(e.message) && /2026-12-10/.test(e.message))).toBe(true);
    }
    expect(storage.getItem(DATA_KEY)).toBe(before);
  });

  it('T13: 错误总重（与公式不一致、<=0、超过三位小数、缺分项、非法单位）拒绝并指出动作及日志', () => {
    const wrongTotal = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    wrongTotal.exercises[0].logs[0].totalWeight = 46;
    const m1 = errorMessages(JSON.stringify(wrongTotal)).join('\n');
    expect(m1).toMatch(/卧推/);
    expect(m1).toMatch(/log_1702166400000/);
    expect(m1).toMatch(/与公式不一致/);

    const zero = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    zero.exercises[0].logs[0].baseWeight = 0;
    zero.exercises[0].logs[0].sideWeight = 0;
    zero.exercises[0].logs[0].totalWeight = 0;
    expect(errorMessages(JSON.stringify(zero)).join('\n')).toMatch(/总重必须大于 0/);

    const tooPrecise = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    tooPrecise.exercises[0].logs[0].sideWeight = 12.5005;
    tooPrecise.exercises[0].logs[0].totalWeight = 45.001;
    expect(errorMessages(JSON.stringify(tooPrecise)).join('\n')).toMatch(/最多保留三位小数/);

    const missing = structuredClone(PRD_EXAMPLE) as unknown as { exercises: Array<{ logs: Array<Record<string, unknown>> }> };
    delete missing.exercises[0].logs[0].sideWeight;
    expect(errorMessages(JSON.stringify(missing)).join('\n')).toMatch(/单边重量必须是数字/);

    const badUnit = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    badUnit.exercises[0].logs[0].unit = '片';
    expect(errorMessages(JSON.stringify(badUnit)).join('\n')).toMatch(/不支持单位「片」/);
  });

  it('清理各计重类型的无关分项字段；统一 kg/lb 小写、自定义单位去空白保留原文', () => {
    const dirty = {
      version: 1,
      bodyParts: ['胸', '肩', '背', '腹'],
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      exercises: [
        {
          id: 'ex_m',
          name: '器械',
          bodyPart: '胸',
          defaultCalcType: 'machine',
          defaultUnit: ' KG ',
          createdAt: '2026-12-10',
          logs: [
            {
              id: 'log_m',
              date: '2026-12-10',
              calcType: 'machine',
              baseWeight: 20,
              sideWeight: 12.5,
              totalWeight: 45,
              unit: ' KG ',
            },
          ],
        },
        {
          id: 'ex_b',
          name: '杠铃',
          bodyPart: '肩',
          defaultCalcType: 'barbell',
          defaultUnit: 'lb',
          createdAt: '2026-12-10',
          logs: [
            { id: 'log_b', date: '2026-12-10', calcType: 'barbell', baseWeight: 20, sideWeight: 5, totalWeight: 30, unit: 'LB' },
          ],
        },
        {
          id: 'ex_d',
          name: '哑铃',
          bodyPart: '背',
          defaultCalcType: 'dumbbell',
          defaultUnit: 'kg',
          createdAt: '2026-12-10',
          logs: [
            { id: 'log_d', date: '2026-12-10', calcType: 'dumbbell', baseWeight: 99, sideWeight: 7.5, totalWeight: 15, unit: 'Kg' },
          ],
        },
        {
          id: 'ex_custom',
          name: '自定义',
          bodyPart: '腹',
          defaultCalcType: 'machine',
          defaultUnit: ' 片 ',
          createdAt: '2026-12-10',
          logs: [
            { id: 'log_c', date: '2026-12-10', calcType: 'machine', totalWeight: 3, unit: ' 片 ' },
          ],
        },
      ],
    };
    const result = parseBackupText(JSON.stringify(dirty), { today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [m, b, d, c] = result.data.exercises.map((ex) => ex.logs[0]);
    expect(m.unit).toBe('kg');
    expect(m).not.toHaveProperty('baseWeight');
    expect(m).not.toHaveProperty('sideWeight');
    expect(b.unit).toBe('lb');
    expect(b).toMatchObject({ baseWeight: 20, sideWeight: 5 });
    expect(d.unit).toBe('kg');
    expect(d).not.toHaveProperty('baseWeight');
    expect(d).toMatchObject({ sideWeight: 7.5, totalWeight: 15 });
    expect(c.unit).toBe('片');
    expect(c).not.toHaveProperty('baseWeight');
    expect(c).not.toHaveProperty('sideWeight');
  });

  it('校验部位引用、名称、重复部位、settings 类型与缺失数组', () => {
    const badPart = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    badPart.exercises[0].bodyPart = '腿';
    expect(errorMessages(JSON.stringify(badPart)).join('\n')).toMatch(/卧推.*所属部位「腿」不在 bodyParts 中/);

    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, bodyParts: ['胸', '胸', '背', '腹'] })).join('\n')).toMatch(/部位名称重复/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, bodyParts: ['胸', '全部', '背', '腹'] })).join('\n')).toMatch(/保留名称/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, bodyParts: ['胸', '总览', '背', '腹'] })).join('\n')).toMatch(/保留名称/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, bodyParts: ['胸', ' ', '背', '腹'] })).join('\n')).toMatch(/部位名称无效/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, bodyParts: '胸' })).join('\n')).toMatch(/bodyParts 必须是字符串数组/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, exercises: {} })).join('\n')).toMatch(/exercises 必须是数组/);
    expect(errorMessages(JSON.stringify({ ...PRD_EXAMPLE, settings: [] })).join('\n')).toMatch(/settings 必须是对象/);

    const emptyName = structuredClone(PRD_EXAMPLE) as typeof PRD_EXAMPLE;
    emptyName.exercises[0].name = '   ';
    expect(errorMessages(JSON.stringify(emptyName)).join('\n')).toMatch(/动作名称不能为空/);

    const noLogs = structuredClone(PRD_EXAMPLE) as unknown as { exercises: Array<Record<string, unknown>> };
    delete noLogs.exercises[0].logs;
    expect(errorMessages(JSON.stringify(noLogs)).join('\n')).toMatch(/logs 必须是数组/);
  });

  it('导入不以 exportedAt 参与训练日期判断；未来日期按“今天”参数判断', () => {
    const backup = { ...PRD_EXAMPLE, exportedAt: '2030-01-01T00:00:00.000Z' };
    expect(parseBackupText(JSON.stringify(backup), { today: TODAY }).ok).toBe(true);
    const result = parseBackupText(JSON.stringify(PRD_EXAMPLE), { today: '2026-12-15' });
    expect(result.ok).toBe(false);
  });
});

describe('导入预览、快照、写入与失败回滚（T13 / T14）', () => {
  it('prepareImport 不写存储，分别给出本地与待导入的动作/日志数；空备份给出清空警告', () => {
    const storage = new MemoryStorage();
    const local = localSample();
    storage.setItem(DATA_KEY, JSON.stringify(local));
    const before = storage.getItem(DATA_KEY);

    const incoming = validBackup();
    const prepared = prepareImport(JSON.stringify(incoming), local, { today: TODAY, fileName: 'backup.json' });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.local).toEqual({ exerciseCount: 1, logCount: 3, bodyPartCount: 4 });
    expect(prepared.preview.incoming).toMatchObject({ exerciseCount: 1, logCount: 2, bodyPartCount: 4 });
    expect(prepared.preview.warnings.join('\n')).toMatch(/覆盖.*不会合并/);
    expect(prepared.preview.willClearLocal).toBe(false);
    expect(storage.getItem(DATA_KEY)).toBe(before);

    const emptyBackup = { version: 1, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 }, bodyParts: ['胸', '肩', '背', '腹'], exercises: [] };
    const emptyPreview = prepareImport(JSON.stringify(emptyBackup), local, { today: TODAY });
    expect(emptyPreview.ok).toBe(true);
    if (!emptyPreview.ok) return;
    expect(emptyPreview.preview.isEmpty).toBe(true);
    expect(emptyPreview.preview.willClearLocal).toBe(true);
    expect(emptyPreview.preview.warnings.join('\n')).toMatch(/空备份警告.*清空.*1 个动作.*3 条记录/);
    expect(emptyPreview.preview.incoming.exerciseCount).toBe(0);
    expect(emptyPreview.preview.incoming.logCount).toBe(0);
    // 准备阶段未写入
    expect(storage.getItem(DATA_KEY)).toBe(before);
  });

  it('T14: 深色、阈值 5 次和 45 天导出后在另一设备恢复；该设备当前部位不在备份中 → 主题/阈值保留，筛选回到全部，按恢复当日重算提示', () => {
    const sourceData = makeData(
      [
        makeExercise(
          kgSeries(['2026-11-20', '2026-11-22', '2026-11-25', '2026-11-28', '2026-12-01']),
          { id: 'ex_src', name: '肩推', bodyPart: '肩' },
        ),
      ],
      { settings: { maintainAlertThreshold: 5, inactivityThresholdDays: 45 } },
    );
    const exportedText = serializeExport(sourceData, 'dark', new Date('2026-12-10T10:00:00.000Z'));

    // 另一设备：本地有数据、浅色、当前筛选“腿”（不在备份部位中）
    const otherStorage = new MemoryStorage();
    otherStorage.setItem(DATA_KEY, JSON.stringify(localSample()));
    otherStorage.setItem(THEME_KEY, 'light');
    otherStorage.setItem(ACTIVE_PART_KEY, '腿');
    otherStorage.setItem('unrelated_key', 'keep-me');

    const prepared = prepareImport(exportedText, localSample(), { today: TODAY, fileName: 'fitness-log-20261210.json' });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.incoming.settings).toEqual({ maintainAlertThreshold: 5, inactivityThresholdDays: 45 });
    expect(prepared.preview.incoming.theme).toBe('dark');

    const applied = applyImport(otherStorage, prepared.preview.backup, {
      currentTheme: 'light',
      currentActivePart: '腿',
      now: new Date(2026, 11, 16, 9, 30, 0),
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.theme).toBe('dark');
    expect(applied.activePart).toBe('总览');
    expect(otherStorage.getItem(THEME_KEY)).toBe('dark');
    expect(otherStorage.getItem(ACTIVE_PART_KEY)).toBe('总览');
    expect(otherStorage.getItem('unrelated_key')).toBe('keep-me');
    const stored = JSON.parse(otherStorage.getItem(DATA_KEY) as string) as AppData;
    expect(stored.version).toBe(1);
    expect(stored.settings).toEqual({ maintainAlertThreshold: 5, inactivityThresholdDays: 45 });
    expect(stored.exercises[0].logs).toHaveLength(5);

    // 按恢复当日 2026-12-16 重算：最近 12/01 → 15 天前，5 次达到阈值 5 且 15 <= 45 → 显示提示
    const derived = deriveExercise(stored.exercises[0], TODAY, stored.settings);
    expect(derived.currentStage?.count).toBe(5);
    expect(derived.daysSinceLast).toBe(15);
    expect(derived.showHint).toBe(true);
    // 同备份若在 2027-01-16 恢复（31 天后，46 天前）→ 隐藏；阈值 45 保留
    const later = deriveExercise(stored.exercises[0], '2027-01-16', stored.settings);
    expect(later.daysSinceLast).toBe(46);
    expect(later.showHint).toBe(false);
    expect(later.currentStage?.count).toBe(5);
  });

  it('导入有主题时恢复主题；缺失 theme 时保留当前主题；原筛选仍有效时保留', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, 'light');
    storage.setItem(ACTIVE_PART_KEY, '背');
    const backup = validBackup({ theme: undefined, bodyParts: ['胸', '肩', '背', '腹'] });
    const applied = applyImport(storage, backup, {
      currentTheme: 'dark',
      currentActivePart: '背',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.theme).toBe('dark');
    expect(storage.getItem(THEME_KEY)).toBe('light'); // 未写主题键
    expect(applied.activePart).toBe('背');
    expect(storage.getItem(ACTIVE_PART_KEY)).toBe('背');
  });

  it.each([DATA_KEY, THEME_KEY, ACTIVE_PART_KEY])('快照读取 %s 失败时禁止任何写入或删除', (key) => {
    const storage = {
      getItem(k: string) {
        if (k === key) throw new Error('read failed');
        return 'original';
      },
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const result = applyImport(storage, validBackup(), { currentTheme: 'light', currentActivePart: '背' });
    expect(result).toMatchObject({ ok: false, snapshot: null, error: expect.stringContaining('未写入') });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('取消导入（不调用 applyImport）不写入任何存储', () => {
    const storage = new MemoryStorage();
    const local = localSample();
    storage.setItem(DATA_KEY, JSON.stringify(local));
    storage.setItem(THEME_KEY, 'light');
    const before = new Map(storage.map);
    const prepared = prepareImport(JSON.stringify(validBackup()), local, { today: TODAY });
    expect(prepared.ok).toBe(true);
    // 用户取消：不调用 applyImport；模拟仅预览
    expect(new Map(storage.map)).toEqual(before);
  });

  it('T13: 模拟写入失败（数据键失败）→ 报失败、不报成功、回滚三个键并保留旧快照导出兜底', () => {
    const storage = new FlakyStorage([DATA_KEY]);
    const local = localSample();
    const localRaw = JSON.stringify(local);
    seed(storage, { [DATA_KEY]: localRaw, [THEME_KEY]: 'light', [ACTIVE_PART_KEY]: '背' });
    const snapshotBefore = captureSnapshot(storage);
    let snapshotSeen: ReturnType<typeof captureSnapshot> | null = null;

    const result = applyImport(storage, validBackup(), {
      currentTheme: 'light',
      currentActivePart: '背',
      now: new Date(2026, 11, 16, 9, 30, 0),
      onSnapshot: (snap) => {
        snapshotSeen = snap;
      },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/写入 fitness_tracker_data_v1 失败/);
    expect(result.error).toMatch(/已回滚/);
    expect(result.rolledBack).toBe(true);
    expect(snapshotSeen).toEqual(snapshotBefore);
    expect(result.snapshot).toEqual(snapshotBefore);
    // 回滚后存储保持原值
    expect(storage.getItem(DATA_KEY)).toBe(localRaw);
    expect(storage.getItem(THEME_KEY)).toBe('light');
    expect(storage.getItem(ACTIVE_PART_KEY)).toBe('背');

    // 旧快照可导出并包含三个键的原始内容
    const fallback = result.fallback!;
    expect(fallback.fileName).toMatch(/^fitness-log-snapshot-20261216-\d{6}\.json$/);
    const parsed = JSON.parse(fallback.content);
    expect(parsed.kind).toBe('iron-memo-local-snapshot');
    expect(parsed.localStorage[DATA_KEY]).toBe(localRaw);
    expect(parsed.localStorage[THEME_KEY]).toBe('light');
    expect(parsed.localStorage[ACTIVE_PART_KEY]).toBe('背');
  });

  it('数据键写入成功但主题键失败 → 回滚数据键并保持全部旧值', () => {
    const storage = new FlakyStorage([THEME_KEY]);
    const local = localSample();
    const localRaw = JSON.stringify(local);
    seed(storage, { [DATA_KEY]: localRaw, [THEME_KEY]: 'light', [ACTIVE_PART_KEY]: '背' });
    const result = applyImport(storage, validBackup(), {
      currentTheme: 'light',
      currentActivePart: '背',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/写入 fitness_tracker_theme 失败/);
    expect(result.rolledBack).toBe(true);
    expect(storage.getItem(DATA_KEY)).toBe(localRaw);
    expect(storage.getItem(THEME_KEY)).toBe('light');
    expect(storage.getItem(ACTIVE_PART_KEY)).toBe('背');
    expect(result.fallback!.content).toContain(localRaw.replace(/"/g, '\\"').slice(0, 30));
  });

  it('筛选键写入失败 → 回滚数据键与主题键', () => {
    const storage = new FlakyStorage([ACTIVE_PART_KEY]);
    const localRaw = JSON.stringify(localSample());
    seed(storage, { [DATA_KEY]: localRaw, [THEME_KEY]: 'light', [ACTIVE_PART_KEY]: '腿' });
    const result = applyImport(storage, validBackup(), {
      currentTheme: 'light',
      currentActivePart: '腿',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/写入 fitness_tracker_active_part 失败/);
    expect(result.rolledBack).toBe(true);
    expect(storage.getItem(DATA_KEY)).toBe(localRaw);
    expect(storage.getItem(THEME_KEY)).toBe('light');
    expect(storage.getItem(ACTIVE_PART_KEY)).toBe('腿');
  });

  it('回滚也失败时明确提示恢复异常，且旧快照仍可导出', () => {
    const storage = new BrokenRollbackStorage([THEME_KEY]);
    const localRaw = JSON.stringify(localSample());
    seed(storage, { [DATA_KEY]: localRaw, [THEME_KEY]: 'light', [ACTIVE_PART_KEY]: '背' });
    const before = captureSnapshot(storage);
    const result = applyImport(storage, validBackup(), {
      currentTheme: 'light',
      currentActivePart: '背',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rolledBack).toBe(false);
    expect(result.error).toMatch(/回滚未完全成功，恢复异常/);
    expect(result.rollbackErrors.length).toBeGreaterThan(0);
    // 兜底快照是写入前捕获的原始快照
    const parsed = JSON.parse(result.fallback!.content);
    expect(parsed.localStorage[DATA_KEY]).toBe(before.data);
    expect(parsed.localStorage[THEME_KEY]).toBe('light');
    expect(parsed.localStorage[ACTIVE_PART_KEY]).toBe('背');
  });

  it('captureSnapshot / buildSnapshotFallback 在三个键都为空（首次导入）时也能安全生成', () => {
    const storage = new MemoryStorage();
    const snap = captureSnapshot(storage, new Date('2026-12-16T10:00:00.000Z'));
    expect(snap).toMatchObject({ data: null, theme: null, activePart: null, capturedAt: '2026-12-16T10:00:00.000Z' });
    const fallback = buildSnapshotFallback(snap, new Date('2026-12-16T10:00:00.000Z'));
    expect(JSON.parse(fallback.content).localStorage).toEqual({
      fitness_tracker_data_v1: null,
      fitness_tracker_theme: null,
      fitness_tracker_active_part: null,
    });
  });

  it('导入成功后阶段、绿点、提示与筛选按本地今天重新推导（与导出时间无关）', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_KEY, 'light');
    const backup = validBackup();
    const applied = applyImport(storage, backup, {
      currentTheme: 'light',
      currentActivePart: '全部',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const ex = applied.data.exercises[0];
    const derived = deriveExercise(ex, TODAY, applied.data.settings);
    // 12/01、12/16 两次，阈值 5 → 无提示；今天已练
    expect(derived.currentStage).toMatchObject({ count: 2, totalWeight: 40, startDate: '2026-12-01', spanDays: 15 });
    expect(derived.trainedToday).toBe(true);
    expect(derived.showHint).toBe(false);
    // 今天再次维持后 count 3，仍 < 5
    const m = quickMaintain(applied.data, ex.id, TODAY);
    expect(m.status).toBe('already-recorded');
  });

  it('导出 → 导入往返保留自定义阈值与主题，且导入后不产生派生字段', () => {
    const source = makeData([makeExercise(kgSeries(['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16']), { id: 'ex_a' })], {
      settings: { maintainAlertThreshold: 6, inactivityThresholdDays: 60 },
    });
    const text = serializeExport(source, 'dark', new Date('2026-12-16T10:00:00.000Z'));
    const storage = new MemoryStorage();
    const prepared = prepareImport(text, createInitialData(), { today: TODAY });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const applied = applyImport(storage, prepared.preview.backup, {
      currentTheme: 'light',
      currentActivePart: '全部',
      now: new Date('2026-12-16T10:00:00.000Z'),
    });
    if (!applied.ok) throw new Error('apply failed');
    expect(applied.data).toEqual(source);
    expect(applied.theme).toBe('dark');
    expect(storage.getItem(THEME_KEY)).toBe('dark');
    expect(applied.data.settings).toEqual({ maintainAlertThreshold: 6, inactivityThresholdDays: 60 });
    expect(Object.keys(JSON.parse(storage.getItem(DATA_KEY) as string))).toEqual(['version', 'settings', 'bodyParts', 'exercises']);
  });

  it('保存设置后刷新保留（通过 updateSettings + loadData 往返）', () => {
    const storage = new MemoryStorage();
    const initial = createInitialData();
    storage.setItem(DATA_KEY, JSON.stringify(updateSettings(initial, { maintainAlertThreshold: 5, inactivityThresholdDays: 45 })));
    const reloaded = loadData(storage, { today: TODAY });
    expect(reloaded.corrupted).toBe(false);
    expect(reloaded.data.settings).toEqual({ maintainAlertThreshold: 5, inactivityThresholdDays: 45 });
  });

  it('旧存储 active_part 为「全部」时自动映射为「总览」', () => {
    const storage = new MemoryStorage();
    storage.setItem(ACTIVE_PART_KEY, '全部');
    expect(loadActivePartRaw(storage)).toBe('总览');
  });

  it('带 entries[] 逐组明细的 V1 备份完整往返且旧日志不被附加多余字段', () => {
    const data = makeData([
      makeExercise(
        [
          makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_old' }),
          {
            id: 'log_new',
            date: TODAY,
            calcType: 'dumbbell',
            sideWeight: 6.25,
            totalWeight: 12.5,
            unit: 'kg',
            entries: [
              { id: 'set_1', calcType: 'dumbbell', sideWeight: 5, totalWeight: 10, unit: 'kg', feeling: 'easy' },
              { id: 'set_2', calcType: 'dumbbell', sideWeight: 7.5, totalWeight: 15, unit: 'kg', feeling: 'hard' },
              { id: 'set_3', calcType: 'dumbbell', sideWeight: 6.25, totalWeight: 12.5, unit: 'kg', feeling: 'good', reps: 10 },
            ],
          },
        ],
        { id: 'ex_mix', name: '哑铃推举', bodyPart: '肩' },
      ),
    ]);
    const text = serializeExport(data, 'dark', new Date('2026-12-16T10:00:00.000Z'));
    const parsed = parseBackupText(text, { today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.version).toBe(1);
    const logs = parsed.data.exercises[0].logs;
    expect('entries' in logs[0]).toBe(false);
    expect(logs[1].totalWeight).toBe(12.5);
    expect(logs[1].entries).toHaveLength(3);
    expect(logs[1].entries?.[2]).toMatchObject({ feeling: 'good', reps: 10 });
  });

  it('拒绝非法 entries[]（空数组、重复 ID、非法 feeling、非法 reps、公式错误）', () => {
    const makeWithEntries = (entries: unknown) => {
      const copy = structuredClone(PRD_EXAMPLE) as Record<string, unknown>;
      const ex = (copy.exercises as Array<Record<string, unknown>>)[0];
      const log = (ex.logs as Array<Record<string, unknown>>)[0];
      log.entries = entries;
      return JSON.stringify(copy);
    };
    expect(errorMessages(makeWithEntries([])).join('\n')).toMatch(/entries 必须是非空数组/);
    expect(
      errorMessages(
        makeWithEntries([
          { id: 's1', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg' },
          { id: 's1', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg' },
        ]),
      ).join('\n'),
    ).toMatch(/重复/);
    expect(
      errorMessages(
        makeWithEntries([
          { id: 's1', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg', feeling: 'bad' },
        ]),
      ).join('\n'),
    ).toMatch(/体感/);
    expect(
      errorMessages(
        makeWithEntries([
          { id: 's1', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg', reps: 0 },
        ]),
      ).join('\n'),
    ).toMatch(/次数/);
    expect(
      errorMessages(
        makeWithEntries([
          { id: 's1', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 50, unit: 'kg' },
        ]),
      ).join('\n'),
    ).toMatch(/公式不一致/);
  });

  it('不导出本地筛选值：备份对象只有 version/exportedAt/settings/bodyParts/exercises', () => {
    const storage = new MemoryStorage();
    storage.setItem(ACTIVE_PART_KEY, '背');
    const backup = buildExportBackup(localSample(), 'light', new Date('2026-12-16T10:00:00.000Z')) as ExportBackup;
    expect(backup).not.toHaveProperty('activePart');
    expect(JSON.stringify(backup)).not.toContain('fitness_tracker_active_part');
  });
});

export type { WorkoutLog };
export { vi };
