import { describe, expect, it } from 'vitest';
import type { AppData } from '../../types';
import { makeData, makeExercise, makeLog } from '../../test/fixtures';
import {
  activityFactorForWeeklySessions,
  cleanUserProfile,
  deriveMetabolism,
  deriveTrainingActivity,
  katchMcArdleBmr,
  mifflinStJeorBmr,
  validateUserProfile,
} from '../metabolism';
import { buildExportBackup, normalizeBackupObject, parseBackupText } from '../storage';
import { updateSettings } from '../workout';

const TODAY = '2026-12-16';

describe('基础代谢预测公式', () => {
  it('Mifflin–St Jeor 男性与女性常数正确', () => {
    // 男：700 + 1093.75 - 125 + 5 = 1673.75
    expect(mifflinStJeorBmr({ gender: 'male', heightCm: 175, weightKg: 70, age: 25 })).toBeCloseTo(1673.75, 2);
    // 女：550 + 1031.25 - 125 - 161 = 1295.25
    expect(mifflinStJeorBmr({ gender: 'female', heightCm: 165, weightKg: 55, age: 25 })).toBeCloseTo(1295.25, 2);
  });

  it('Katch–McArdle 按瘦体重计算', () => {
    // 70kg、体脂 15% → 瘦体重 59.5kg → 370 + 21.6*59.5 = 1655.2
    expect(katchMcArdleBmr(70, 15)).toBeCloseTo(1655.2, 2);
  });
});

describe('身体资料校验与清洗', () => {
  it('空资料清洗为 undefined，部分资料保留有效字段', () => {
    expect(cleanUserProfile({})).toBeUndefined();
    expect(cleanUserProfile({ gender: undefined, heightCm: undefined })).toBeUndefined();
    expect(cleanUserProfile({ weightKg: 68.5, bodyFatPercent: 18 })).toEqual({
      weightKg: 68.5,
      bodyFatPercent: 18,
    });
  });

  it('越界、非整数年龄、非法性别被拒绝', () => {
    expect(validateUserProfile({ heightCm: 90 }).ok).toBe(false);
    expect(validateUserProfile({ age: 25.5 }).ok).toBe(false);
    expect(validateUserProfile({ gender: 'other' }).ok).toBe(false);
    expect(validateUserProfile({ bodyFatPercent: 2 }).ok).toBe(false);
    expect(validateUserProfile({ gender: 'male', heightCm: 180, weightKg: 75, age: 30 }).ok).toBe(true);
  });
});

describe('力量训练活动系数与近 28 天窗口', () => {
  it('活动系数分档符合标准 PAL 桶', () => {
    expect(activityFactorForWeeklySessions(0).factor).toBe(1.2);
    expect(activityFactorForWeeklySessions(0.75).factor).toBe(1.2);
    expect(activityFactorForWeeklySessions(1).factor).toBe(1.375);
    expect(activityFactorForWeeklySessions(2.5).factor).toBe(1.375);
    expect(activityFactorForWeeklySessions(3).factor).toBe(1.55);
    expect(activityFactorForWeeklySessions(4.5).factor).toBe(1.55);
    expect(activityFactorForWeeklySessions(5).factor).toBe(1.725);
    expect(activityFactorForWeeklySessions(7).factor).toBe(1.9);
  });

  it('跨动作同日去重、只统计 today-27 至 today 闭区间、排除未来日期', () => {
    const exA = makeExercise(
      [
        makeLog('2026-11-18', 45), // today - 28，窗口外
        makeLog('2026-11-19', 45), // today - 27，窗口首日
        makeLog('2026-12-15', 45),
        makeLog(TODAY, 45),
        makeLog('2026-12-20', 45), // 未来日期不计
      ],
      { id: 'a' },
    );
    const exB = makeExercise(
      [
        makeLog('2026-11-19', 45), // 与 exA 同日，去重
        makeLog('2026-12-15', 45), // 同日去重
      ],
      { id: 'b', name: '深蹲' },
    );
    const activity = deriveTrainingActivity([exA, exB], TODAY);
    expect(activity.trainingDays28).toBe(3);
    expect(activity.weeklyTrainingDays).toBe(0.8);
    expect(activity.legacyLogs28).toBe(5); // 旧版无 entries 的窗口内日志 3+2 条（窗口外不计）
  });
});

describe('deriveMetabolism 多维计算', () => {
  it('缺资料时 ready=false 并列出缺失项，不伪造 BMR', () => {
    const base = makeData([]);
    const data: AppData = {
      ...base,
      settings: { ...base.settings, profile: { gender: 'male', heightCm: 175 } },
    };
    const m = deriveMetabolism(data, TODAY);
    expect(m.ready).toBe(false);
    expect(m.bmr).toBeNull();
    expect(m.tdee).toBeNull();
    expect(m.missingLabels).toEqual(['体重', '年龄']);
  });

  it('四项齐全走 Mifflin，训练天数进入 TDEE 而不改写 BMR 本身', () => {
    const ex = makeExercise(['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-08'].map((d) => makeLog(d, 45)));
    const base = makeData([ex]);
    const data: AppData = {
      ...base,
      settings: {
        ...base.settings,
        profile: { gender: 'male', heightCm: 175, weightKg: 70, age: 25 },
      },
    };
    const m = deriveMetabolism(data, TODAY);
    expect(m.ready).toBe(true);
    expect(m.formula).toBe('mifflin-st-jeor');
    expect(m.bmr).toBe(1674);
    // 4 天 / 4 周 = 1 次/周 → 活动系数 1.375
    expect(m.activity.factor).toBe(1.375);
    expect(m.tdee).toBe(Math.round(1674 * 1.375));
    expect(m.uncertaintyRange).toEqual({ min: Math.round(1674 * 0.9), max: Math.round(1674 * 1.1) });
  });

  it('填写体脂率后优先用瘦体重公式并给出 Mifflin 对照与参考值差值', () => {
    const base = makeData([]);
    const data: AppData = {
      ...base,
      settings: {
        ...base.settings,
        profile: {
          gender: 'male', heightCm: 175, weightKg: 70, age: 25,
          bodyFatPercent: 15, referenceBmr: 1700,
        },
      },
    };
    const m = deriveMetabolism(data, TODAY);
    expect(m.formula).toBe('katch-mcardle');
    expect(m.bmr).toBe(1655);
    expect(m.leanMassKg).toBe(59.5);
    expect(m.mifflinBmr).toBe(1674);
    expect(m.referenceBmr).toBe(1700);
    expect(m.referenceDelta).toBe(45);
  });
});

describe('settings.profile 持久化、导入导出向后兼容', () => {
  it('updateSettings 保存身体资料，清空后不留空 profile 键', () => {
    const base = makeData([]);
    const withProfile = updateSettings(base, {
      ...base.settings,
      profile: { gender: 'female', heightCm: 162, weightKg: 52, age: 28 },
    });
    expect(withProfile.settings.profile).toEqual({
      gender: 'female', heightCm: 162, weightKg: 52, age: 28,
    });
    // 只传阈值、不传 profile 时清空资料（调用方传入完整设置对象）
    const cleared = updateSettings(withProfile, {
      maintainAlertThreshold: 5,
      inactivityThresholdDays: 40,
    });
    expect(cleared.settings).toEqual({ maintainAlertThreshold: 5, inactivityThresholdDays: 40 });
    expect('profile' in cleared.settings).toBe(false);
  });

  it('导出 → 导入往返保留身体资料；旧版 v1 无 profile 仍可正常读取', () => {
    const base = makeData([]);
    const withProfile = updateSettings(base, {
      ...base.settings,
      profile: { gender: 'male', heightCm: 178, weightKg: 76, age: 31, bodyFatPercent: 17 },
    });
    const exported = buildExportBackup(withProfile, 'dark');
    expect(exported.settings.profile).toEqual(withProfile.settings.profile);

    const restored = normalizeBackupObject(JSON.parse(JSON.stringify(exported)), { today: TODAY });
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.data.settings.profile).toEqual(withProfile.settings.profile);
      expect(restored.theme).toBe('dark');
    }

    const legacy = normalizeBackupObject(
      { version: 1, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 }, bodyParts: ['胸'], exercises: [] },
      { today: TODAY },
    );
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect('profile' in legacy.data.settings).toBe(false);
    }
  });

  it('导入时 profile 字段非法则整份拒绝并给出可定位路径', () => {
    const text = JSON.stringify({
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, profile: { heightCm: 50 } },
      bodyParts: [],
      exercises: [],
    });
    const result = parseBackupText(text, { today: TODAY });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path === 'settings.profile.heightCm')).toBe(true);
    }
  });
});

