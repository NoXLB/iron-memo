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

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

describe('总览「当前基础代谢」与身体资料设置', () => {
  it('未填资料时展示引导卡；填齐四项后总览显示基础代谢和训练相关每日总消耗并持久化', async () => {
    seedWithExercise();
    const user = userEvent.setup();
    render(<App />);

    const card = screen.getByTestId('overview-metabolism');
    expect(within(card).getByTestId('metabolism-empty')).toBeInTheDocument();
    expect(within(card).getByText(/还缺：性别、身高、体重、年龄/)).toBeInTheDocument();

    await user.click(within(card).getByTestId('metabolism-fill-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const s = within(sheet);
    await user.selectOptions(s.getByLabelText('性别'), 'male');
    await user.type(s.getByLabelText('身高（cm）'), '175');
    await user.type(s.getByLabelText('体重（kg）'), '70');
    await user.type(s.getByLabelText('年龄（周岁）'), '25');
    await user.click(s.getByTestId('save-settings'));

    expect(await screen.findByTestId('toast')).toHaveTextContent('设置已保存');
    expect(stored().settings.profile).toEqual({
      gender: 'male', heightCm: 175, weightKg: 70, age: 25,
    });

    await closeSheet(user);
    expect(screen.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,674');
    // 近 28 天 4 个训练日 → 周均 1 天 → 系数 1.375，TDEE = round(1674 * 1.375) = 2302
    expect(screen.getByTestId('metabolism-tdee-value')).toHaveTextContent('2,302');
    expect(screen.getByTestId('overview-metabolism')).toHaveTextContent('Mifflin–St Jeor');
  });

  it('非法身体数据不写入；填体脂率后切换瘦体重公式并显示参考值对照', async () => {
    seedWithExercise();
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('metabolism-fill-button'));
    let sheet = await screen.findByTestId('bottom-sheet');
    let s = within(sheet);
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
    await closeSheet(user);

    // 瘦体重 = 55 * 0.8 = 44kg → 370 + 21.6*44 = 1320.4 → 1320
    expect(screen.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,320');
    expect(screen.getByTestId('overview-metabolism')).toHaveTextContent('瘦体重公式');
    expect(screen.getByTestId('metabolism-details')).toHaveTextContent('Mifflin–St Jeor 对照');
    expect(screen.getByTestId('metabolism-details')).toHaveTextContent('你填写的参考值：1,400 kcal/天');

    // 重新打开设置 → 输入框回显已保存资料；清空所有资料保存后回到未填写态
    await user.click(screen.getByTestId('metabolism-edit'));
    sheet = await screen.findByTestId('bottom-sheet');
    s = within(sheet);
    expect(s.getByLabelText('身高（cm）')).toHaveValue(165);
    await user.clear(s.getByLabelText('身高（cm）'));
    await user.clear(s.getByLabelText('体重（kg）'));
    await user.clear(s.getByLabelText('年龄（周岁）'));
    await user.clear(s.getByLabelText('体脂率（%）'));
    await user.clear(s.getByLabelText('参考代谢（kcal/天）'));
    await user.selectOptions(s.getByLabelText('性别'), '');
    await user.click(s.getByTestId('save-settings'));
    await waitFor(() => expect(stored().settings.profile).toBeUndefined());
    await closeSheet(user);

    expect(screen.getByTestId('metabolism-empty')).toBeInTheDocument();
  });

  it('训练日志增加时 TDEE 随近 28 天频次自动重算，BMR 保持不变', async () => {
    const ex = makeExercise([makeLog('2026-12-01', 45)]);
    const initial = makeData([ex], {
      settings: {
        maintainAlertThreshold: 4,
        inactivityThresholdDays: 30,
        profile: { gender: 'male', heightCm: 175, weightKg: 70, age: 25 },
      },
    });
    window.localStorage.setItem(DATA_KEY, JSON.stringify(initial));
    render(<App />);

    expect(screen.getByTestId('metabolism-bmr-value')).toHaveTextContent('1,674');
    // 仅 1 天训练 → 周均 0.3 → 活动系数 1.2 → TDEE = round(1674*1.2) = 2009
    expect(screen.getByTestId('metabolism-tdee-value')).toHaveTextContent('2,009');
  });
});

