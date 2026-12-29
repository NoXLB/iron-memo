import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { DATA_KEY } from '../utils/storage';
import type { AppData } from '../types';
import { makeData, makeExercise, makeLog } from '../test/fixtures';

function seedWithExercise(): void {
  const ex = makeExercise([
    makeLog('2026-12-10', 45),
    makeLog('2026-12-12', 45),
    makeLog('2026-12-15', 45),
    makeLog('2026-12-16', 45),
  ]);
  window.localStorage.setItem(DATA_KEY, JSON.stringify(makeData([ex])));
}

function stored(): AppData {
  return JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
}

async function openSettingsSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '设置与备份' }));
  const sheet = await screen.findByTestId('bottom-sheet');
  return within(sheet);
}

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

describe('身体资料与代谢移至设置 + 总览替换为身体变化卡', () => {
  it('总览不再放代谢卡而展示身体变化卡；设置内填齐四项后显示 BMR 与训练 TDEE 并持久化', async () => {
    seedWithExercise();
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-metabolism')).not.toBeInTheDocument();

    let s = await openSettingsSheet(user);
    expect(within(s.getByTestId('profile-section')).getByTestId('metabolism-empty')).toBeInTheDocument();
    await user.selectOptions(s.getByLabelText('性别'), 'male');
    await user.type(s.getByLabelText('身高（cm）'), '175');
    await user.type(s.getByLabelText('体重（kg）'), '70');
    await user.type(s.getByLabelText('年龄（周岁）'), '25');
    await user.click(s.getByTestId('save-settings'));

    expect(await screen.findByTestId('toast')).toHaveTextContent('设置已保存');
    expect(stored().settings.profile).toEqual({
      gender: 'male', heightCm: 175, weightKg: 70, age: 25,
    });
    // 资料体重不自动写入身体记录
    expect(stored().bodyRecords ?? []).toEqual([]);

    await waitFor(() => expect(s.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,674'));
    // 近 28 天 4 个训练日 → 周均 1 天 → 系数 1.375，TDEE = round(1674 * 1.375) = 2302
    expect(s.getByTestId('metabolism-tdee-value')).toHaveTextContent('2,302');
    expect(s.getByTestId('profile-section')).toHaveTextContent('Mifflin–St Jeor');

    await closeSheet(user);
    expect(screen.queryByTestId('overview-metabolism')).not.toBeInTheDocument();
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();

    // 再次打开设置时回显已保存资料
    s = await openSettingsSheet(user);
    expect(s.getByLabelText('身高（cm）')).toHaveValue(175);
  });

  it('非法身体数据不写入；填体脂率后切换瘦体重公式并显示参考值对照', async () => {
    seedWithExercise();
    const user = userEvent.setup();
    render(<App />);

    const s = await openSettingsSheet(user);
    await user.selectOptions(s.getByLabelText('性别'), 'female');
    await user.type(s.getByLabelText('身高（cm）'), '50');
    await user.type(s.getByLabelText('体重（kg）'), '55');
    await user.type(s.getByLabelText('年龄（周岁）'), '25');
    await user.click(s.getByTestId('save-settings'));

    expect(await s.findByRole('alert')).toHaveTextContent('身高（cm）需在 100–230 之间');
    expect(stored().settings.profile).toBeUndefined();

    // 修正身高并填写体脂率 20% + 参考代谢 1400
    await user.clear(s.getByLabelText('身高（cm）'));
    await user.type(s.getByLabelText('身高（cm）'), '165');
    await user.type(s.getByLabelText('体脂率（%）'), '20');
    await user.type(s.getByLabelText('参考代谢（kcal/天）'), '1400');
    await user.click(s.getByTestId('save-settings'));
    await waitFor(() => expect(stored().settings.profile?.bodyFatPercent).toBe(20));
    // 瘦体重 = 55 * 0.8 = 44kg → 370 + 21.6*44 = 1320.4 → 1320
    await waitFor(() => expect(s.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,320'));
    expect(s.getByTestId('metabolism-details')).toHaveTextContent('Mifflin–St Jeor 对照');
    expect(s.getByTestId('metabolism-details')).toHaveTextContent('1,400 kcal/天');

    // 清空所有资料保存后回到未填写态
    await user.clear(s.getByLabelText('身高（cm）'));
    await user.clear(s.getByLabelText('体重（kg）'));
    await user.clear(s.getByLabelText('年龄（周岁）'));
    await user.clear(s.getByLabelText('体脂率（%）'));
    await user.clear(s.getByLabelText('参考代谢（kcal/天）'));
    await user.selectOptions(s.getByLabelText('性别'), '');
    await user.click(s.getByTestId('save-settings'));
    await waitFor(() => expect(stored().settings.profile).toBeUndefined());
    await waitFor(() =>
      expect(within(s.getByTestId('profile-section')).getByTestId('metabolism-empty')).toBeInTheDocument(),
    );
  });

  it('训练日志增加时 TDEE 随近 28 天频次自动重算，BMR 保持不变（设置内查看）', async () => {
    const ex = makeExercise([makeLog('2026-12-01', 45)]);
    const initial = makeData([ex], {
      settings: {
        maintainAlertThreshold: 4,
        inactivityThresholdDays: 30,
        profile: { gender: 'male', heightCm: 175, weightKg: 70, age: 25 },
      },
    });
    window.localStorage.setItem(DATA_KEY, JSON.stringify(initial));
    const user = userEvent.setup();
    render(<App />);

    // 总览只显示身体变化，不直接展示代谢卡
    expect(screen.queryByTestId('metabolism-bmr-value')).not.toBeInTheDocument();
    const s = await openSettingsSheet(user);
    expect(s.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,674');
    // 仅 1 天训练 → 周均 0.3 → 活动系数 1.2 → TDEE = round(1674*1.2) = 2009
    expect(s.getByTestId('metabolism-tdee-value')).toHaveTextContent('2,009');
  });
});
