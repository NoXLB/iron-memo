import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { DATA_KEY, THEME_KEY } from '../utils/storage';
import { addCalendarDays } from '../utils/date';
import { canonicalizeAppData } from '../utils/bodyRecords';
import { getBodyRecords } from '../utils/bodyRecords';
import type { AppData, BodyRecord, Exercise, SetEntry, Theme, WorkoutLog } from '../types';
import { makeData, makeExercise, makeLog } from '../test/fixtures';

const TODAY = '2026-12-16';

function d(offset: number): string {
  return addCalendarDays(TODAY, offset);
}

function seed(data: AppData, theme?: Theme) {
  window.localStorage.setItem(DATA_KEY, JSON.stringify(canonicalizeAppData(data)));
  if (theme) window.localStorage.setItem(THEME_KEY, theme);
}

function stored(): AppData {
  return JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
}

function setOf(date: string, index: number, weight: number, reps?: number): SetEntry {
  return {
    id: `${date}_s_${index}`,
    calcType: 'barbell',
    unit: 'kg',
    totalWeight: weight,
    baseWeight: 20,
    sideWeight: (weight - 20) / 2,
    feeling: 'good',
    ...(reps !== undefined ? { reps } : {}),
  };
}

function workoutAt(offset: number, weight: number, reps: Array<number | undefined>, id: string): WorkoutLog {
  const date = d(offset);
  const entries = reps.map((r, i) => setOf(date, i, weight, r));
  return makeLog(date, weight, 'kg', 'barbell', { id, baseWeight: 20, sideWeight: (weight - 20) / 2, entries });
}

function buildExercises(): Exercise[] {
  const offsets = [-25, -18, -11, -4];
  const bench = makeExercise(
    offsets.map((o, i) => workoutAt(o, 60, i < 2 ? [8, 8] : [10, 10], `bench_${i}`)),
    { id: 'ex_bench', name: '卧推', defaultCalcType: 'barbell' },
  );
  const squat = makeExercise(
    [-24, -17, -10, -3].map((o, i) => workoutAt(o, i < 2 ? 80 : 75, [8, 8], `squat_${i}`)),
    { id: 'ex_squat', name: '深蹲', defaultCalcType: 'barbell' },
  );
  const shoulder = makeExercise(
    [-22, -15, -8, -1].map((o, i) => workoutAt(o, 30, [9, 9], `shoulder_${i}`)),
    { id: 'ex_shoulder', name: '哑铃推肩' },
  );
  return [bench, squat, shoulder];
}

function buildBodyRecords(): BodyRecord[] {
  return [
    { date: d(-27), weightKg: 75.2, waistCm: 84.4 },
    { date: d(-22), weightKg: 75.2 },
    { date: d(-20), waistCm: 84.0 },
    { date: d(-16), weightKg: 75.2 },
    { date: d(-13), weightKg: 75.3, waistCm: 82.8 },
    { date: d(-7), weightKg: 75.3 },
    { date: d(-2), waistCm: 82.4 },
    { date: d(-1), weightKg: 75.3 },
  ];
}

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

function jsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', { value: async () => content });
  }
  return file;
}

describe('身体变化 · 总览入口与第一笔记录', () => {
  it('总览身体变化卡两个热区独立：点记录不跳页直接输入，点卡进详情；资料体重只提示不自动入账', async () => {
    const base = makeData([makeExercise([makeLog(d(-2), 45)])], {
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, profile: { weightKg: 70 } },
    });
    seed(base);
    const user = userEvent.setup();
    render(<App />);

    const card = screen.getByTestId('overview-body-changes');
    expect(screen.queryByTestId('overview-metabolism')).not.toBeInTheDocument();
    expect(within(card).getByTestId('body-card-detail')).toBeInTheDocument();
    expect(within(card).getByTestId('body-card-record')).toHaveTextContent('记录身体数据');
    // 原有训练复盘入口保留
    expect(screen.getByRole('button', { name: /训练复盘/ })).toBeInTheDocument();
    // 资料体重提示可点但不自动建记录
    expect(screen.getByTestId('body-profile-weight-hint')).toHaveTextContent('资料里有 70 kg');
    expect(stored().bodyRecords).toBeUndefined();

    // 点「记录身体数据」直接弹输入，不跳 #/body
    await user.click(screen.getByTestId('body-card-record'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(window.location.hash).not.toBe('#/body');
    expect(within(sheet).getByTestId('body-record-date')).toHaveValue(TODAY);
    await user.type(within(sheet).getByTestId('body-weight-input'), '74.3');
    await user.click(within(sheet).getByTestId('body-record-save'));

    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 74.3 }]);
    expect(stored().version).toBe(2);
    expect(stored().settings.profile?.weightKg).toBe(70);
    expect(screen.queryByTestId('body-profile-weight-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('body-mini-weight')).toHaveTextContent('74.3');
    expect(screen.getByTestId('body-mini-weight')).toHaveTextContent('12/16');
    expect(screen.getByTestId('body-mini-waist')).toHaveTextContent('—');

    // 独立「查看详情」热区进入 #/body
    await user.click(screen.getByTestId('body-card-detail'));
    expect(await screen.findByTestId('body-measurement-panel')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/body');
  });

  it('今天先记体重再补腰围保留原体重；取消删除两项都在，确认删除趋势回退且训练日志不变', async () => {
    const ex = makeExercise([makeLog(d(-3), 50)], { id: 'ex_keep', name: '保持动作' });
    seed(
      makeData([ex], {
        bodyRecords: [{ date: TODAY, weightKg: 74.3 }],
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, profile: { weightKg: 70 } },
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    let sheet = await screen.findByTestId('bottom-sheet');
    expect(within(sheet).getByTestId('body-record-date')).toBeDisabled();
    expect(within(sheet).getByTestId('body-weight-input')).toHaveValue(74.3);
    await user.type(within(sheet).getByTestId('body-waist-input'), '80.5');
    await user.click(within(sheet).getByTestId('body-record-save'));

    // 补腰围保存前展示原值与新值确认
    const confirmBox = await screen.findByTestId('body-record-confirm');
    expect(confirmBox).toHaveTextContent('腰围');
    expect(confirmBox).toHaveTextContent('80.5');
    await user.click(within(confirmBox).getByTestId('body-confirm-save'));

    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 74.3, waistCm: 80.5 }]);
    expect(stored().exercises[0].logs).toHaveLength(1);

    // 再次编辑今天 -> 删除 -> 取消：两项仍在
    await user.click(screen.getByTestId('body-card-record'));
    sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByTestId('body-record-delete'));
    await user.click(await screen.findByTestId('body-delete-cancel'));
    expect(within(sheet).getByTestId('body-weight-input')).toHaveValue(74.3);
    expect(within(sheet).getByTestId('body-waist-input')).toHaveValue(80.5);
    expect(stored().bodyRecords?.[0]).toMatchObject({ weightKg: 74.3, waistCm: 80.5 });

    // 确认删除
    await user.click(within(sheet).getByTestId('body-record-delete'));
    await user.click(await screen.findByTestId('body-delete-confirm'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(getBodyRecords(stored())).toHaveLength(0);
    expect(stored().version).toBe(1);
    expect(stored().settings.profile?.weightKg).toBe(70);
    expect(stored().exercises[0].logs).toHaveLength(1);
    const cardAfterDelete = screen.getByTestId('overview-body-changes');
    expect(cardAfterDelete).not.toHaveTextContent('80.5');
    expect(cardAfterDelete).not.toHaveTextContent('74.3');
    expect(screen.queryByTestId('body-mini-waist')).toBeNull();
  });

  it('编辑清空最后一项走删除确认；补记选中已有日期禁止静默覆盖并可打开原记录', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        bodyRecords: [{ date: d(-5), weightKg: 76.0 }],
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    // 今天无记录，点记录打开 create；改日期到已有日期触发冲突
    await user.click(screen.getByTestId('body-card-record'));
    let sheet = await screen.findByTestId('bottom-sheet');
    const dateInput = within(sheet).getByTestId('body-record-date');
    fireEvent.change(dateInput, { target: { value: d(-5) } });
    expect(await screen.findByTestId('body-date-conflict')).toBeInTheDocument();

    await user.type(within(sheet).getByTestId('body-weight-input'), '60');
    await user.click(within(sheet).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('已有身体记录');
    expect(getBodyRecords(stored()).find((r) => r.date === d(-5))).toMatchObject({ weightKg: 76 });

    await user.click(screen.getByTestId('body-open-conflict-record'));
    // 打开原记录（replaceSheet 不重建 Sheet 容器，直接找当前表单）
    await waitFor(() =>
      expect(screen.getByTestId('body-weight-input')).toHaveValue(76),
    );
    expect(screen.getByTestId('body-record-date')).toBeDisabled();

    // 清空最后一项（清掉体重、腰围本来就是空）-> 删除确认
    await user.clear(screen.getByTestId('body-weight-input'));
    await user.click(screen.getByTestId('body-record-save'));
    const confirm = await screen.findByTestId('body-record-confirm');
    expect(confirm).toHaveTextContent('清空');
    await user.click(within(confirm).getByTestId('body-delete-confirm'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(getBodyRecords(stored())).toHaveLength(0);
  });

  it('表单校验：未来日期、超出一位小数、超防误输范围、两项全空均不写入', async () => {
    seed(makeData([makeExercise([makeLog(d(-2), 50)])]));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const weight = within(sheet).getByTestId('body-weight-input');

    await user.click(within(sheet).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('至少填写');

    await user.type(weight, '74.35');
    await user.click(within(sheet).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('最多一位小数');

    await user.clear(weight);
    await user.type(weight, '20');
    await user.click(within(sheet).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('30–250');

    await user.clear(weight);
    await user.type(weight, '74.3');
    fireEvent.change(within(sheet).getByTestId('body-record-date'), { target: { value: d(1) } });
    await user.click(within(sheet).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('不能晚于今天');
    expect(getBodyRecords(stored())).toHaveLength(0);
    expect(screen.getByTestId('bottom-sheet')).toBeInTheDocument(); // 失败不关抽屉
  });

  it('区间外补记提示可在历史中查看，且不冒充近期测量；编辑保存失败时不关闭抽屉', async () => {
    seed(makeData([makeExercise([makeLog(d(-2), 50)])]));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByTestId('body-record-date'), { target: { value: '2026-10-20' } });
    await user.type(within(sheet).getByTestId('body-weight-input'), '80');
    await user.click(within(sheet).getByTestId('body-record-save'));

    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('toast')).toHaveTextContent('已补记，可在历史中查看');
    // 总览近 28 天不展示 80 为近期读数（本期无近期测量时显示引导，不显示 80）
    expect(screen.getByTestId('overview-body-changes')).not.toHaveTextContent('80 kg');
    expect(screen.queryByTestId('body-mini-weight')).toBeNull();

    // 模拟存储写失败：表单保留且不报成功
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === DATA_KEY) throw new Error('QuotaExceededError (simulated)');
      return originalSetItem.call(this, key, value);
    });

    await user.click(screen.getByTestId('body-card-record'));
    const sheet2 = await screen.findByTestId('bottom-sheet');
    await user.type(within(sheet2).getByTestId('body-weight-input'), '75');
    await user.click(within(sheet2).getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('保存失败');
    expect(screen.getByTestId('bottom-sheet')).toBeInTheDocument();
    expect(getBodyRecords(stored())).toHaveLength(1); // 仍只有 10-20 那条旧记录
  });
});

describe('身体变化 · 详情、图表依据、动作组次、关注点与跨午夜', () => {
  it('详情展示摘要与证据、点测量图看两段依据并编辑原值、动作四天与原始组次、链接动作详情', async () => {
    seed(makeData(buildExercises(), { bodyRecords: buildBodyRecords() }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-detail'));
    const panel = await screen.findByTestId('body-measurement-panel');
    expect(window.location.hash).toBe('#/body');
    expect(panel).toHaveTextContent('腰围减少了 1.6 cm');
    expect(panel).toHaveTextContent('体重变化较小');
    // 有较低项保留核对入口
    expect(screen.getByTestId('body-down-entry')).toHaveTextContent('1 个动作末段表现较低');
    expect(screen.getByTestId('body-metric-waist')).toHaveTextContent('−1.6');

    // 证据链（有 down 时优先给出 down 核对入口）
    await user.click(screen.getByTestId('body-evidence-link'));
    // 有 down 时证据跳到动作卡片展开四个训练日
    const squatDetail = await screen.findByTestId('body-action-detail-ex_squat');
    expect(squatDetail).toBeInTheDocument();

    // 点击腰围图 -> 两段依据与原值 -> 编辑 -> 取消返回历史
    await user.click(screen.getByTestId('body-metric-waist'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(sheet).toHaveAttribute('aria-label', '腰围记录');
    expect(within(sheet).getByTestId('segment-box-first')).toHaveTextContent('84.2 cm');
    expect(within(sheet).getByTestId('segment-box-last')).toHaveTextContent('82.6 cm');
    expect(within(sheet).getByTestId('body-segment-delta')).toHaveTextContent('−1.6 cm');

    const firstDate = buildBodyRecords()[0].date;
    await user.click(within(sheet).getByTestId(`body-history-row-${firstDate}`));
    await waitFor(() =>
      expect(screen.getByTestId('body-weight-input')).toBeInTheDocument(),
    );
    expect(screen.getByTestId('body-record-date')).toBeDisabled();
    expect(screen.getByTestId('body-waist-input')).toHaveValue(84.4);
    await user.click(screen.getByTestId('body-record-cancel'));
    await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toHaveAttribute('aria-label', '腰围记录'));
    await closeSheet(user);

    // 展开卧推看四个训练日并核对原始组次
    const benchCard = screen.getByTestId('body-action-ex_bench');
    await user.click(within(benchCard).getByRole('button', { name: /卧推/ }));
    const benchDetail = await screen.findByTestId('body-action-detail-ex_bench');
    expect(benchDetail).toHaveTextContent('60 kg × 8 次');
    expect(benchDetail).toHaveTextContent('60 kg × 10 次');
    const firstBenchLogId = buildExercises()[0].logs[0].id;
    await user.click(within(benchDetail).getByTestId(`body-raw-toggle-${firstBenchLogId}`));
    const rawList = within(benchDetail).getByTestId(`body-raw-sets-${firstBenchLogId}`);
    expect(rawList).toHaveTextContent('第 1 组 · 主力');
    expect(rawList).toHaveTextContent('60 kg × 8 次');

    await user.click(within(benchDetail).getByTestId('body-open-exercise-ex_bench'));
    expect(await screen.findByTestId('detail-page')).toBeInTheDocument();
  });

  it('90 天切换保留中段孤立高值且不影响首尾差值；提升力量置顶动作；关注点持久化且不改分母', async () => {
    const records = [
      { date: d(-88), waistCm: 85 }, // 90 天首段（第 1–14 天）
      { date: d(-80), waistCm: 85 },
      { date: d(-50), waistCm: 120 }, // 90 天中间段孤立高值（不进入首尾差值）
      { date: d(-13), waistCm: 82.5 }, // 90 天末段（第 77–90 天）
      { date: d(-4), waistCm: 82.5 },
    ];
    // 为 90 天首段（第 1–14 天）补早期训练，保证三个动作在 90 天下也各有首尾 2 天样本
    const baseEx = buildExercises();
    const ex90 = [
      makeExercise([workoutAt(-85, 60, [7, 7], 'b_e0'), workoutAt(-80, 60, [7, 7], 'b_e1'), ...baseEx[0].logs], baseEx[0]),
      makeExercise([workoutAt(-85, 80, [8, 8], 's_e0'), workoutAt(-80, 80, [8, 8], 's_e1'), ...baseEx[1].logs], baseEx[1]),
      makeExercise([workoutAt(-85, 30, [9, 9], 'd_e0'), workoutAt(-80, 30, [9, 9], 'd_e1'), ...baseEx[2].logs], baseEx[2]),
    ];
    seed(makeData(ex90, { bodyRecords: records }));
    const user = userEvent.setup();
    const firstView = render(<App />);

    await user.click(screen.getByTestId('body-card-detail'));
    await screen.findByTestId('body-measurement-panel');
    const beforeWaistText = screen.getByTestId('body-metric-waist').textContent;

    await user.click(screen.getByTestId('body-period-90'));
    expect(screen.getByTestId('body-period-90')).toHaveAttribute('aria-pressed', 'true');
    const waistSvg = screen.getByTestId('body-chart-svg-waist');
    expect(waistSvg.querySelector('circle[data-reading-date]')).not.toBeNull();
    const circles90 = waistSvg.querySelectorAll('circle[data-reading-date]').length;
    expect(circles90).toBe(records.filter((r) => r.waistCm !== undefined).length);
    expect(waistSvg.innerHTML).toBeTruthy();
    // 首尾差值不受中段高值影响：85.0 → 82.5，显示 −2.5
    expect(screen.getByTestId('body-metric-waist').textContent).toContain('−2.5');

    // 切关注点：提升力量 -> 动作列表置顶、非默认 goal 持久化、差值事实不变
    await user.click(screen.getByTestId('body-goal-button'));
    await user.click(await screen.findByTestId('body-goal-option-strength'));
    await waitFor(() => expect(stored().settings.bodyGoal).toBe('strength'));
    await waitFor(() =>
      expect(screen.getByTestId('body-goal-button')).toHaveTextContent('提升力量'),
    );
    const actionsPanel = screen.getByTestId('body-actions-panel');
    const measurePanel = screen.getByTestId('body-measurement-panel');
    expect(
      actionsPanel.compareDocumentPosition(measurePanel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId('body-metric-waist').textContent).toContain('−2.5');
    // 3 个动作：卧推提升、深蹲较低、推肩持平 -> 3 可比，标签与分母不变
    expect(screen.getByTestId('body-actions-method-link')).toHaveTextContent('3 个可比');
    expect(beforeWaistText).toBeTruthy();

    // 直接以 #/body 冷启动刷新：仍恢复详情页与已保存关注点
    firstView.unmount();
    window.location.hash = '#/body';
    const view = render(<App />);
    expect(await view.findByTestId('body-measurement-panel')).toBeInTheDocument();
    expect(screen.getByTestId('body-goal-button')).toHaveTextContent('提升力量');
    view.unmount();
  });

  it('跨午夜与页面恢复可见后按本地今天重算，失去依据的结论立即撤回', async () => {
    // 首段 12-02 与 12-07（相隔 5 天），末段 12-12 与 12-14（相隔 2 天不够）——构造末段 12-03? 用精确跨度：
    // today 2026-12-16 首段为 11-19..12-02，末段为 12-03..12-16
    const records: BodyRecord[] = [
      { date: '2026-11-19', waistCm: 85 }, // 跨午夜到 12-17 后首段起点变 11-20，这条掉出窗口
      { date: '2026-11-25', waistCm: 85 }, // 首段剩这条（1 天，不足）
      { date: '2026-12-04', waistCm: 83 }, // 末段
      { date: '2026-12-10', waistCm: 83 }, // 末段
    ];
    seed(makeData(buildExercises(), { bodyRecords: records }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-detail'));
    await screen.findByTestId('body-measurement-panel');
    expect(screen.getByTestId('body-metric-waist')).toHaveTextContent('−2.0');

    act(() => {
      // 本地时间跨到 2026-12-17 00:05，触发回前台/focus 立即刷新本地今天
      vi.setSystemTime(new Date(2026, 11, 17, 0, 5, 0));
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() =>
      expect(screen.getByTestId('body-metric-waist')).not.toHaveTextContent('−2.0'),
    );
    expect(screen.getByTestId('body-measurement-panel')).toHaveTextContent('11/20');
  });
});

describe('身体变化 · 导入覆盖与回滚保护', () => {
  function oldV1FileContent() {
    return JSON.stringify({
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [
        {
          id: 'ex_new',
          name: '新卧推',
          bodyPart: '胸',
          defaultCalcType: 'machine',
          defaultUnit: 'kg',
          createdAt: '2026-12-10',
          logs: [{ id: 'ln1', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 50 }],
        },
      ],
    });
  }

  it('导入不含身体记录的旧备份前明确提示会移除本地记录与日期范围；取消不写入', async () => {
    seed(makeData(buildExercises(), { bodyRecords: buildBodyRecords() }), 'dark');
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const file = jsonFile('legacy.json', oldV1FileContent());
    fireEvent.change(within(sheet).getByTestId('import-file-input'), { target: { files: [file] } });

    const preview = await screen.findByTestId('import-preview');
    expect(preview).toHaveTextContent('旧备份');
    expect(within(preview).getByTestId('local-body-records')).toHaveTextContent('8 天');
    expect(within(preview).getByTestId('incoming-body-records')).toHaveTextContent('0 天');
    expect(within(preview).getByTestId('import-warnings')).toHaveTextContent('将移除本地');
    expect(within(preview).getByTestId('body-record-range-preview')).toHaveTextContent('2026-11-19');

    await user.click(within(preview).getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('移除本地 8 天身体记录');
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(getBodyRecords(stored())).toHaveLength(8);
  });

  it('确认覆盖后身体记录与训练一起恢复；写入中途失败时训练与身体记录一起回滚', async () => {
    const local = makeData(buildExercises(), { bodyRecords: buildBodyRecords() });
    seed(local, 'dark');
    const user = userEvent.setup();
    render(<App />);

    // 1) 写入主题键失败（数据键已先写入）-> 完整回滚，内存与本地都保留原身体记录
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    let sheet = await screen.findByTestId('bottom-sheet');
    const file1 = jsonFile('v1-theme-fail.json', JSON.stringify({
      ...JSON.parse(oldV1FileContent()),
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'light' },
    }));
    fireEvent.change(within(sheet).getByTestId('import-file-input'), { target: { files: [file1] } });
    await screen.findByTestId('import-preview');
    await user.click(screen.getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('confirm-dialog');

    const originalSetItem = Storage.prototype.setItem;
    let failOnce = true;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === THEME_KEY && failOnce) {
        failOnce = false;
        throw new Error('QuotaExceededError (theme simulated)');
      }
      return originalSetItem.call(this, key, value);
    });
    await user.click(within(dialog).getByRole('button', { name: '确认覆盖' }));
    expect(await screen.findByTestId('import-write-error')).toBeInTheDocument();
    spy.mockRestore();
    expect(getBodyRecords(stored())).toHaveLength(8);
    expect(stored().exercises.map((e) => e.id)).toEqual(buildExercises().map((e) => e.id));

    // 2) 取消或正常确认后一起覆盖
    const preview = screen.getByTestId('import-preview');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    const dialog2 = await screen.findByTestId('confirm-dialog');
    await user.click(within(dialog2).getByRole('button', { name: '确认覆盖' }));
    await screen.findByTestId('import-success');
    expect(getBodyRecords(stored())).toHaveLength(0);
    expect(stored().exercises.map((e) => e.id)).toEqual(['ex_new']);
    expect(stored().version).toBe(1);
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
  });
});
