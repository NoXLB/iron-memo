import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ACTIVE_PART_KEY, DATA_KEY } from '../utils/storage';
import type { AppData, Exercise, SetEntry, WorkoutLog } from '../types';
import { makeData, makeExercise, TODAY } from '../test/fixtures';

function seed(data: AppData, activePart = '胸'): void {
  window.localStorage.setItem(DATA_KEY, JSON.stringify(data));
  window.localStorage.setItem(ACTIVE_PART_KEY, activePart);
}

function stored(): AppData {
  return JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
}

function wEntry(id: string, weight: number, reps?: number, feeling?: SetEntry['feeling']): SetEntry {
  return { id, calcType: 'machine', unit: 'kg', totalWeight: weight, reps, feeling };
}

function benchLogs(): WorkoutLog[] {
  return [
    {
      id: 'log_prev',
      date: '2026-12-13',
      calcType: 'machine',
      unit: 'kg',
      totalWeight: 60,
      entries: [
        wEntry('p1', 40, 10, 'easy'),
        wEntry('p2', 60, 10, 'good'),
        wEntry('p3', 60, 8, 'good'),
        wEntry('p4', 60, 6, 'hard'),
      ],
    },
    {
      id: 'log_today',
      date: TODAY,
      calcType: 'machine',
      unit: 'kg',
      totalWeight: 60,
      entries: [wEntry('t1', 60, 8, 'good'), wEntry('t2', 60, 8, 'good')],
    },
  ];
}

function benchExercise(logs = benchLogs()): Exercise {
  return makeExercise(logs, { id: 'ex_bench', name: '杠铃卧推', bodyPart: '胸' });
}

async function openExercise(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(await screen.findByTestId('part-pill-胸'));
  await user.click(await screen.findByTestId('exercise-card-ex_bench'));
  await screen.findByTestId('detail-page');
}

describe('看见进步 · 逐组对照与用上次', () => {
  it('有上次记录时默认逐组对照：40 kg 热身不参与对齐，缺次数行保留原位并突出下一行', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise()]));
    await openExercise(user);

    expect(screen.getByTestId('compare-tab')).toHaveAttribute('aria-pressed', 'true');
    const table = screen.getByTestId('set-comparison-table');
    expect(table).toHaveAttribute('data-same-condition', 'true');
    expect(within(table).getByText('上次 12月13日')).toBeInTheDocument();
    const row1 = screen.getByTestId('comparison-row-1');
    expect(row1).toHaveTextContent('第 1 组');
    expect(row1).toHaveTextContent('10 次');
    expect(row1).toHaveTextContent('8 次');
    expect(row1).toHaveTextContent('−2 次');
    expect(screen.getByTestId('comparison-row-2')).toHaveTextContent('持平');
    const row3 = screen.getByTestId('comparison-row-3');
    expect(row3).toHaveAttribute('data-next', 'true');
    expect(row3).toHaveTextContent('6 次');
    expect(row3).toHaveTextContent('吃力');
    expect(within(row3).getByTestId('next-pending')).toHaveTextContent('待记录');
    // 今天已有 2 组，可切回今日明细
    await user.click(screen.getByTestId('detail-tab'));
    expect(screen.getByTestId('today-sets-section')).toHaveAttribute('data-view', 'detail');
    expect(screen.getByTestId('today-set-1')).toHaveTextContent('第 1 组');
    await user.click(screen.getByTestId('compare-tab'));
    expect(screen.getByTestId('today-sets-section')).toHaveAttribute('data-view', 'compare');
  });

  it('点「用上次」只把对应组配重与已填次数带入草稿，不复制体感也不新增日志', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise()]));
    await openExercise(user);

    const before = stored().exercises[0].logs.find((l) => l.date === TODAY)!.entries!.length;
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 6 次 × 1 组');
    // 草稿不是记录
    expect(stored().exercises[0].logs.find((l) => l.date === TODAY)!.entries!.length).toBe(before);
    // 选择体感后才记一组，保存的体感是本次选的，不是上次的
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => {
      const todayLog = stored().exercises[0].logs.find((l) => l.date === TODAY)!;
      expect(todayLog.entries).toHaveLength(3);
      expect(todayLog.entries![2]).toMatchObject({ totalWeight: 60, reps: 6, feeling: 'good' });
    });
    expect(screen.getByTestId('progress-proof')).toBeInTheDocument();
  });

  it('展开依据可核对单组最佳与三组中最少次数同时出现', async () => {
    const user = userEvent.setup();
    const logs = benchLogs();
    logs[1] = {
      ...logs[1],
      entries: [wEntry('t1', 60, 8, 'good'), wEntry('t2', 60, 8, 'good'), wEntry('t3', 60, 8, 'good')],
    };
    seed(makeData([benchExercise(logs)]));
    await openExercise(user);
    expect(screen.getByTestId('progress-headline')).toHaveTextContent('60 kg 前三组都至少做到了 8 次');
    await user.click(screen.getByTestId('progress-proof'));
    const evidence = screen.getByTestId('progress-evidence');
    expect(evidence).toHaveTextContent('两天都是 24 次');
    expect(evidence).toHaveTextContent('单组最佳');
    expect(evidence).toHaveTextContent('10 次 → 8 次');
    expect(evidence).toHaveTextContent('前三组最少次数');
    expect(evidence).toHaveTextContent('6 次，今天 8 次');
  });

  it('只有旧版重量记录时只展示日期与配重，不伪造组次', async () => {
    const user = userEvent.setup();
    const legacyPrev: WorkoutLog = { id: 'log_legacy', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 60 };
    const ex = makeExercise([legacyPrev], { id: 'ex_bench', name: '杠铃卧推', bodyPart: '胸' });
    seed(makeData([ex]));
    render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    // 今天没练 → 单独展示练前对照
    const section = screen.getByTestId('set-comparison-section');
    expect(section).toHaveTextContent('上次 12月10日');
    expect(section).toHaveTextContent('旧版');
    expect(section).toHaveTextContent('旧版重量记录，仅展示日期与配重');
    expect(section.querySelectorAll('[data-testid^="today-set-"]')).toHaveLength(0);
  });
});

describe('看见进步 · 个人训练目标', () => {
  it('设目标：自然语言复述规则、保存后显示进度、补记第 3 组后达成并出现下一阶段邀请；暂停后状态保留', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise()]));
    await openExercise(user);

    await user.click(screen.getByTestId('goal-edit-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(within(sheet).getByTestId('goal-type-weighted')).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByTestId('goal-weight')).toHaveValue('60');
    await user.clear(within(sheet).getByTestId('goal-count'));
    await user.type(within(sheet).getByTestId('goal-count'), '3');
    await user.clear(within(sheet).getByTestId('goal-min'));
    await user.type(within(sheet).getByTestId('goal-min'), '8');
    await user.type(within(sheet).getByTestId('goal-max'), '12');
    expect(within(sheet).getByTestId('goal-rule-text')).toHaveTextContent('60 kg，3 组，每组至少 8 次，进阶到 12 次');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    expect(await within(sheet).findByTestId('goal-saved')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    expect(screen.getByTestId('goal-rule')).toHaveTextContent('60 kg，3 组，每组至少 8 次，进阶到 12 次');
    expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组');
    expect(screen.getByTestId('goal-foot')).toHaveTextContent('计入第 1、2 组');
    // 有进行中的目标：首页卡片用目标进度替代通用加重提示
    expect(stored().exercises[0].goals).toHaveLength(1);

    // 调整待记录：次数 8，再记一组
    await user.click(screen.getByTestId('update-weight-button'));
    const paramSheet = await screen.findByTestId('bottom-sheet');
    await user.type(within(paramSheet).getByLabelText('每组次数（选填）'), '8');
    await user.click(within(paramSheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(screen.getByTestId('goal-state')).toHaveTextContent('已达标'));
    expect(screen.getByTestId('goal-foot')).toHaveTextContent('计入第 1、2、3 组');
    // 只达到下限（8 次）时只显示达标与上限进度，不出现下一阶段邀请
    expect(screen.getByTestId('goal-foot')).toHaveTextContent('0/3 组达到 12 次');
    expect(screen.queryByTestId('goal-next-stage')).not.toBeInTheDocument();
    // 继续做 3 组 12 次 → 达到上限后才可选择保留或进入下一阶段
    await user.click(screen.getByTestId('update-weight-button'));
    const upperSheet = await screen.findByTestId('bottom-sheet');
    await user.clear(within(upperSheet).getByLabelText('每组次数（选填）'));
    await user.type(within(upperSheet).getByLabelText('每组次数（选填）'), '12');
    await user.click(within(upperSheet).getByTestId('quick-set-count-3'));
    await user.click(within(upperSheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(screen.getByTestId('goal-state')).toHaveTextContent('已达上限'));
    expect(screen.getByTestId('goal-next-stage')).toBeInTheDocument();
    const goal = stored().exercises[0].goals![0];
    expect(goal).toMatchObject({ trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: TODAY });

    // 打开目标详情：达成日期按训练日
    await user.click(screen.getByTestId('goal-detail-button'));
    const detailSheet = await screen.findByTestId('bottom-sheet');
    expect(within(detailSheet).getByTestId('goal-achieved-dates')).toHaveTextContent(TODAY);
    await user.click(within(detailSheet).getAllByRole('button', { name: '关闭' })[0]);
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    // 暂停目标：不催促，不产生未完成天数
    await user.click(screen.getByTestId('goal-edit-button'));
    const editSheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(editSheet).getByTestId('goal-pause-button'));
    expect(await within(editSheet).findByTestId('goal-saved')).toHaveTextContent('已暂停');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.getByTestId('goal-block')).toHaveTextContent('已暂停'));
  });

  it('目标条件不同（今天只做了 62.5 kg）不跨重量折算，提供调整目标入口', async () => {
    const user = userEvent.setup();
    const logs: WorkoutLog[] = [
      {
        id: 'log_today',
        date: TODAY,
        calcType: 'machine',
        unit: 'kg',
        totalWeight: 62.5,
        entries: [wEntry('t1', 62.5, 8, 'good'), wEntry('t2', 62.5, 8, 'good')],
      },
    ];
    seed(makeData([benchExercise(logs)]));
    await openExercise(user);
    await user.click(screen.getByTestId('goal-edit-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    // 默认重量带入今天的主力 62.5，改成目标 60
    const weight = within(sheet).getByTestId('goal-weight') as HTMLInputElement;
    await user.clear(weight);
    await user.type(weight, '60');
    await user.clear(within(sheet).getByTestId('goal-min'));
    await user.type(within(sheet).getByTestId('goal-min'), '8');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    await within(sheet).findByTestId('goal-saved');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.getByTestId('goal-state')).toHaveTextContent('0 / 3 组'));
    expect(screen.getByTestId('goal-foot')).toHaveTextContent('今天记录的条件与目标不同');
    expect(screen.getByTestId('goal-adjust-suggestion')).toBeInTheDocument();
  });
});

describe('看见进步 · 训练类型', () => {
  it('新建自重动作：不出现重量字段与 0 kg，记录与首页/详情按次数展示', async () => {
    const user = userEvent.setup();
    seed(makeData([]));
    render(<App />);
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const s = within(sheet);
    await user.type(s.getByLabelText('动作名称'), '俯卧撑');
    await user.click(s.getByTestId('form-training-type-bodyweight'));
    expect(s.queryByLabelText('重量')).not.toBeInTheDocument();
    expect(s.queryByText('总重预览')).not.toBeInTheDocument();
    await user.type(s.getByLabelText('每组次数（选填）'), '15');
    await user.click(s.getByTestId('form-set-count-3'));
    await user.click(s.getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    const saved = stored().exercises[0];
    expect(saved.trainingType).toBe('bodyweight');
    expect(saved.logs[0].trainingType).toBe('bodyweight');
    expect(saved.logs[0].totalWeight).toBeUndefined();
    expect(saved.logs[0].entries).toHaveLength(3);
    expect(saved.logs[0].entries!.every((e) => e.reps === 15 && e.totalWeight === undefined && e.trainingType === 'bodyweight')).toBe(true);
    expect(stored().version).toBe(3);

    await user.click(await screen.findByTestId('part-pill-胸'));
    const card = await screen.findByTestId(`exercise-card-${saved.id}`);
    expect(card).toHaveAttribute('data-training-type', 'bodyweight');
    expect(card).toHaveTextContent('15');
    expect(card).not.toHaveTextContent('0 kg');
    await user.click(card);
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('detail-total')).toHaveTextContent('15');
    expect(screen.getByTestId('detail-unit')).toHaveTextContent('次');
    expect(screen.getByTestId('detail-formula')).toHaveTextContent('自重不记重量');
    expect(screen.queryByText(/0\s*kg/)).not.toBeInTheDocument();
    // 快捷记录：不需要先设置重量即可记组
    expect(screen.getByTestId('feel-btn-good')).toBeEnabled();
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('自重');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(stored().exercises[0].logs[0].entries).toHaveLength(4));
  });

  it('新建计时动作：按分:秒填写，每组时长精确到秒；编辑动作切换类型需确认结束不兼容目标', async () => {
    const user = userEvent.setup();
    seed(makeData([]));
    render(<App />);
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const s = within(sheet);
    await user.type(s.getByLabelText('动作名称'), '平板支撑');
    await user.selectOptions(s.getByLabelText('所属部位'), '腹');
    await user.click(s.getByTestId('form-training-type-timed'));
    expect(s.queryByLabelText('重量')).not.toBeInTheDocument();
    const duration = s.getByTestId('log-duration');
    await user.type(duration, '1:05');
    await user.click(s.getByTestId('form-set-count-2'));
    await user.click(s.getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    const saved = stored().exercises[0];
    expect(saved.trainingType).toBe('timed');
    expect(saved.logs[0].entries!.map((e) => e.durationSec)).toEqual([65, 65]);
    expect(saved.logs[0].entries![0].reps).toBeUndefined();

    // 切到腹，打开详情
    await user.click(screen.getByTestId('part-pill-腹'));
    await user.click(await screen.findByTestId(`exercise-card-${saved.id}`));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('detail-total')).toHaveTextContent('1:05');
    expect(screen.getByTestId('detail-formula')).toHaveTextContent('精确到秒');

    // 设一个计时目标，再切换动作类型 → 必须确认结束不兼容目标
    await user.click(screen.getByTestId('goal-edit-button'));
    const goalSheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(goalSheet).getByTestId('goal-save-button'));
    await within(goalSheet).findByTestId('goal-saved');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    await user.click(screen.getByTestId('action-menu-button'));
    await user.click(screen.getByRole('menuitem', { name: '编辑动作' }));
    const editSheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(editSheet).getByTestId('edit-action-type-bodyweight'));
    expect(within(editSheet).getByTestId('goal-conflict-note')).toHaveTextContent('需要确认结束当前目标');
    await user.click(within(editSheet).getByRole('button', { name: '保存动作' }));
    const confirm = await screen.findByTestId('confirm-dialog');
    expect(confirm).toHaveTextContent('切换训练类型并结束原目标');
    await user.click(within(confirm).getByRole('button', { name: '确认切换' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    const after = stored().exercises[0];
    expect(after.trainingType).toBe('bodyweight');
    // 目标今天才建立、未覆盖历史训练日：切换类型时直接结束/移除，不再有进行中或暂停的目标
    expect((after.goals ?? []).some((g) => g.status === 'active' || g.status === 'paused')).toBe(false);
    // 历史记录保留原含义（仍为计时），新类型从现在开始；未记录时主区分明训练类型
    expect(after.logs[0].trainingType).toBe('timed');
    expect(screen.getByTestId('detail-unrecorded')).toHaveTextContent('训练类型：自重');
  });
});

describe('看见进步 · 组间计时与训练复盘其他进步', () => {
  it('打开组间计时后：今天成功记组才出现「距记组」正计时，可暂停与关闭', async () => {
    const user = userEvent.setup();
    const data = makeData(
      [makeExercise([], { id: 'ex_bench', name: '空杆动作', bodyPart: '胸' })],
      {
        version: 3,
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, restTimerEnabled: true },
      },
    );
    // 给一个可用的默认配重来源：先从今天以前一条记录带入
    data.exercises[0].logs = [
      { id: 'log_prev', date: '2026-12-13', calcType: 'machine', unit: 'kg', totalWeight: 45 },
    ];
    seed(data);
    await openExercise(user);
    expect(screen.queryByTestId('rest-timer')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('feel-btn-good'));
    const timer = await screen.findByTestId('rest-timer');
    expect(timer).toHaveTextContent('距记组');
    expect(screen.getByTestId('rest-timer-value')).toHaveTextContent('0:00');
    await user.click(screen.getByTestId('rest-timer-toggle'));
    expect(screen.getByTestId('rest-timer-toggle')).toHaveTextContent('继续');
    await user.click(screen.getByTestId('rest-timer-close'));
    expect(screen.queryByTestId('rest-timer')).not.toBeInTheDocument();
  });

  it('训练复盘在动作突破下显示「其他进步」，按动作合并并展示达成日期', async () => {
    const user = userEvent.setup();
    const ex = makeExercise(
      [
        { id: 'l1', date: '2026-12-01', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('a1', 60, 6, 'good'), wEntry('a2', 60, 6, 'good'), wEntry('a3', 60, 6, 'good')] },
        { id: 'l2', date: '2026-12-08', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('b1', 60, 8, 'good'), wEntry('b2', 60, 8, 'good'), wEntry('b3', 60, 8, 'good')] },
      ],
      { id: 'ex_bench', name: '杠铃卧推', bodyPart: '胸' },
    );
    seed(makeData([ex]), '总览');
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '训练复盘' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(await within(sheet).findByText('其他进步')).toBeInTheDocument();
    const group = within(sheet).getByTestId('other-progress-ex_bench');
    expect(group).toHaveTextContent('杠铃卧推');
    expect(group).toHaveTextContent('60 kg 前三组都至少做到了 8 次');
    expect(group).toHaveTextContent('2026-12-08');
  });
});

describe('验收返工回归（UI）', () => {
  async function openWith(user: ReturnType<typeof userEvent.setup>, ex: Exercise) {
    // 含目标/新训练类型的数据必须是 version 3（避免 version 1 夹带 v3 字段被写入保护拒绝）
    seed({ ...makeData([ex]), version: 3 });
    const view = render(<App />);
    window.location.hash = '';
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId(`exercise-card-${ex.id}`));
    await screen.findByTestId('detail-page');
    return view;
  }

  it('01 目标保存：固定器械选「片」再切杠铃 → 单位同步为 kg、清空重量并要求重新确认；无效组合不落盘', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise()]));
    await openExercise(user);
    await user.click(screen.getByTestId('goal-edit-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const unitSelect = within(sheet).getByTestId('goal-unit') as HTMLSelectElement;
    await user.selectOptions(unitSelect, '片');
    // 单位变化：清空重量要求重新确认（不能把 60 kg 直接当 60 片）
    expect(within(sheet).getByTestId('goal-weight')).toHaveValue('');
    expect(within(sheet).getByTestId('goal-unit-notice')).toHaveTextContent('请重新填写数值并确认单位');
    await user.type(within(sheet).getByTestId('goal-weight'), '60');
    expect(within(sheet).getByTestId('goal-rule-text')).toHaveTextContent('60 片');
    await user.click(within(sheet).getByRole('button', { name: '杠铃' }));
    // 控件、规则预览、状态保持一致；无明确换算关系时清空重量
    expect((within(sheet).getByTestId('goal-unit') as HTMLSelectElement).value).toBe('kg');
    expect(within(sheet).getByTestId('goal-weight')).toHaveValue('');
    expect(within(sheet).getByTestId('goal-rule-text')).not.toHaveTextContent('60 片');
    expect(within(sheet).getByTestId('goal-unit-notice')).toHaveTextContent('请重新填写数值并确认单位');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    expect(within(sheet).getByTestId('goal-error')).toHaveTextContent('请填写准确的目标重量');
    expect(stored().exercises[0].goals).toBeUndefined();
    // 重新确认数值与单位后可保存并持久化合法组合
    await user.type(within(sheet).getByTestId('goal-weight'), '60');
    expect(within(sheet).getByTestId('goal-rule-text')).toHaveTextContent('60 kg');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    await within(sheet).findByTestId('goal-saved');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    const rawStored = stored();
    expect(rawStored.version).toBe(3);
    expect(rawStored.exercises[0].goals?.[0]).toMatchObject({ calcType: 'barbell', unit: 'kg', weight: 60, setCount: 3, minValue: 8 });
    expect(JSON.stringify(rawStored.exercises[0].goals)).not.toContain('片');
  });

  it('01b 旧数据中已写入的 barbell + 片 异常目标不锁死记录：详情可打开并提示重新确认或结束', async () => {
    const user = userEvent.setup();
    const ex = makeExercise([{ id: 'l_old', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('o1', 60, 8, 'good')] }], {
      id: 'ex_bench', name: '卧推', bodyPart: '胸',
      goals: [{ id: 'g_bad', trainingType: 'weighted', calcType: 'barbell', unit: '片', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: '2026-12-01' }],
    });
    seed({ ...makeData([ex]), version: 3 });
    render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('goal-invalid-warning')).toHaveTextContent('不会自动换算');
    expect(screen.getByTestId('goal-invalid-warning')).toHaveTextContent('barbell + 片');
    expect(stored().exercises[0].goals?.[0]).toMatchObject({ calcType: 'barbell', unit: '片', weight: 60 });
  });

  it('03 待记条件随目标日期与草稿配重更新：补记 12 日只参考 10 日的 5 次；无更早记录禁用复用；改 60 kg 对齐上次 60 kg', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise([
      { id: 'l10', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('a', 60, 5, 'good')] },
      { id: 'l15', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('b', 60, 11, 'good')] },
    ])]));
    await openExercise(user);
    await user.click(screen.getByTestId('quick-date-button'));
    let dateSheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(dateSheet).getByLabelText('训练日期'), { target: { value: '2026-12-12' } });
    await user.click(within(dateSheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('上次 12月10日');
    expect(screen.getByTestId('comparison-row-1')).toHaveTextContent('5 次');
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 5 次');
    // 没有更早记录时禁用复用
    await user.click(screen.getByTestId('quick-date-button'));
    dateSheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(dateSheet).getByLabelText('训练日期'), { target: { value: '2026-12-10' } });
    await user.click(within(dateSheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('use-last-btn')).toBeDisabled());
    expect(screen.getByTestId('comparison-note')).toHaveTextContent('没有更早记录');
  });

  it('03b 今天先记 40 kg 热身，草稿改 60 kg 后对照切到上次第一个 60 kg 并可用「用上次」', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise([
      { id: 'l15', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('p1', 60, 11, 'good'), wEntry('p2', 60, 9, 'good')] },
      { id: 'lt', date: TODAY, calcType: 'machine', unit: 'kg', totalWeight: 40, entries: [wEntry('w1', 40, 10, 'easy')] },
    ])]));
    await openExercise(user);
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveAttribute('data-same-condition', 'false'));
    await user.click(screen.getByTestId('update-weight-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const weightInput = within(sheet).getByLabelText('重量');
    await user.clear(weightInput);
    await user.type(weightInput, '60');
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveAttribute('data-same-condition', 'true'));
    expect(screen.getByTestId('comparison-row-1')).toHaveTextContent('11 次');
    expect(screen.getByTestId('use-last-btn')).toBeEnabled();
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 11 次');
  });

  it('05 进阶时机：仅达下限无邀请；达上限无背景才可保留/调整；末组吃力隐藏邀请；固定目标不提示进阶', async () => {
    const user = userEvent.setup();
    const goalWithMax = (id: string) => ({ id, trainingType: 'weighted' as const, calcType: 'machine' as const, unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active' as const, startDate: '2026-12-01' });
    const mk = (id: string, entries: SetEntry[], goals: Exercise['goals']) => makeExercise([
      { id: `log_${id}`, date: TODAY, calcType: 'machine', unit: 'kg', totalWeight: 60, entries },
    ], { id, name: '卧推', bodyPart: '胸', goals });

    // 8、8、8：只达下限 → 显示已达标与 0/3 上限进度，无下一阶段邀请
    let view = await openWith(user, mk('ex_bench', [wEntry('a1', 60, 8, 'good'), wEntry('a2', 60, 8, 'good'), wEntry('a3', 60, 8, 'good')], [goalWithMax('g1')]));
    expect(screen.getByTestId('goal-state')).toHaveTextContent('已达标');
    expect(screen.getByTestId('goal-foot')).toHaveTextContent('0/3 组达到 12 次');
    expect(screen.queryByTestId('goal-next-stage')).not.toBeInTheDocument();
    view.unmount();

    // 12、12、13：达上限且无回归/吃力 → 显示可保留或调整
    view = await openWith(user, mk('ex_bench', [wEntry('b1', 60, 12, 'good'), wEntry('b2', 60, 12, 'good'), wEntry('b3', 60, 13, 'good')], [goalWithMax('g2')]));
    expect(screen.getByTestId('goal-state')).toHaveTextContent('已达上限');
    expect(screen.getByTestId('goal-next-stage')).toHaveTextContent('可保留目标或设置下一阶段');
    expect(screen.getByTestId('progress-proof')).toHaveTextContent('可保留目标或设置下一阶段');
    view.unmount();

    // 12、12、13 且末组吃力 → 保留成绩、隐藏邀请，反馈一致不催进阶
    view = await openWith(user, mk('ex_bench', [wEntry('c1', 60, 12, 'good'), wEntry('c2', 60, 12, 'good'), wEntry('c3', 60, 13, 'hard')], [goalWithMax('g3')]));
    expect(screen.getByTestId('goal-state')).toHaveTextContent('已达上限');
    expect(screen.queryByTestId('goal-next-stage')).not.toBeInTheDocument();
    expect(screen.getByText(/末组吃力：保留成绩，收起进阶邀请/)).toBeInTheDocument();
    expect(screen.getByTestId('progress-proof')).not.toHaveTextContent('可保留目标或设置下一阶段');
    view.unmount();

    // 固定目标（无上限）达标 → 只提示达标，不提示进阶
    view = await openWith(user, mk('ex_bench', [wEntry('d1', 60, 8, 'good'), wEntry('d2', 60, 8, 'good'), wEntry('d3', 60, 8, 'good')], [{ id: 'g4', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, status: 'active', startDate: '2026-12-01' }]));
    expect(screen.getByTestId('goal-state')).toHaveTextContent('已达标');
    expect(screen.queryByTestId('goal-next-stage')).not.toBeInTheDocument();
    expect(screen.getByTestId('progress-proof')).not.toHaveTextContent('下一阶段');
    view.unmount();
    cleanup();
  });

  it('07 辅助：依据分别显示两天真实条件（上次 30 kg、今天 25 kg）；快捷调整仅固定器械与 kg/lb，不推断越少越轻松', async () => {
    const user = userEvent.setup();
    const aEntry = (id: string, weight: number, reps: number): SetEntry => ({ id, trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: weight, reps, feeling: 'good' });
    const ex = makeExercise([
      { id: 'lp', date: '2026-12-15', trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 30, entries: [aEntry('pa', 30, 8), aEntry('pb', 30, 8)] },
      { id: 'lt', date: TODAY, trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 25, entries: [aEntry('ta', 25, 8), aEntry('tb', 25, 8)] },
    ], { id: 'ex_bench', name: '辅助引体', bodyPart: '胸', trainingType: 'assisted' });
    seed({ ...makeData([ex]), version: 3 });
    render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');

    expect(screen.getByTestId('comparison-row-1')).toHaveTextContent('相同次数，辅助少 5 kg');
    await user.click(screen.getByTestId('progress-proof'));
    const evidence = screen.getByTestId('progress-evidence');
    expect(evidence).toHaveTextContent('上次 2026-12-15 · 辅助 30 kg');
    expect(evidence).toHaveTextContent('辅助 30 kg · 8 次');
    expect(evidence).toHaveTextContent('今天 2026-12-16 · 截至目前 · 辅助 25 kg');
    expect(evidence).toHaveTextContent('辅助 25 kg · 8 次');
    expect(evidence).not.toHaveTextContent('上次 2026-12-15 · 辅助 25 kg');
    // 不跨条件比较前三组
    expect(evidence).not.toHaveTextContent('前三组最少次数');

    await user.click(screen.getByTestId('update-weight-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(within(sheet).getByTestId('total-preview')).toHaveTextContent('辅助量预览');
    expect(within(sheet).queryByText('计重类型')).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: '杠铃' })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: '哑铃' })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: '片' })).not.toBeInTheDocument();
    expect(within(sheet).getByRole('radio', { name: 'kg' })).toBeInTheDocument();
    expect(within(sheet).getByRole('radio', { name: 'lb' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('越少越轻松');
  });

  it('09 补填缺失次数后提示带「撤销」：撤销恢复原空值与体感，组号不变、目标回到 2/3', async () => {
    const user = userEvent.setup();
    const ex = makeExercise([
      { id: 'log_t', date: TODAY, calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('t1', 60, 8, 'good'), wEntry('t2', 60, undefined, 'good'), wEntry('t3', 60, 8, 'good')] },
    ], {
      id: 'ex_bench', name: '卧推', bodyPart: '胸',
      goals: [{ id: 'g_fill', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, status: 'active', startDate: '2026-12-01' }],
    });
    await openWith(user, ex);
    expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组');
    await user.click(screen.getByTestId('edit-today-set-2'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const repsInput = within(sheet).getByLabelText('单组次数（选填）');
    await user.clear(repsInput);
    await user.type(repsInput, '8');
    await user.click(within(sheet).getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('goal-state')).toHaveTextContent('已达标'));
    expect(stored().exercises[0].logs[0].entries![1]).toMatchObject({ id: 't2', reps: 8, feeling: 'good' });

    await user.click(screen.getByTestId('toast-action'));
    await waitFor(() => expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组'));
    const restored = stored().exercises[0].logs[0].entries![1];
    expect(restored).toMatchObject({ id: 't2', feeling: 'good' });
    expect(restored.reps).toBeUndefined();
    expect(stored().exercises[0].logs[0].entries!.map((e) => e.id)).toEqual(['t1', 't2', 't3']);
  });

  it('09b 仅修正日期的整日改期：不弹替换整日确认，保留全部组次/体感并整体重算', async () => {
    const user = userEvent.setup();
    const ex = makeExercise([
      { id: 'log_move', date: '2026-12-14', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('m1', 60, 10, 'good'), wEntry('m2', 60, 8, 'good')] },
    ], { id: 'ex_bench', name: '卧推', bodyPart: '胸' });
    seed(makeData([ex]));
    render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    await user.click(screen.getByTestId('edit-log-2026-12-14'));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByLabelText('训练日期'), { target: { value: '2026-12-15' } });
    await user.click(within(sheet).getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('toast')).toHaveTextContent('已改期至 2026-12-15');
    expect(screen.getByTestId('toast')).toHaveTextContent('保留 2 组');
    const after = stored().exercises[0].logs;
    expect(after).toHaveLength(1);
    expect(after[0].date).toBe('2026-12-15');
    expect(after[0].entries).toHaveLength(2);
    expect(after[0].entries!.map((e) => ({ id: e.id, reps: e.reps, feeling: e.feeling }))).toEqual([
      { id: 'm1', reps: 10, feeling: 'good' },
      { id: 'm2', reps: 8, feeling: 'good' },
    ]);
  });
});

describe('二次复验回归（UI）', () => {
  it('P0 暂停目标后同日直接点底部「保存并恢复目标」：刷新后可正常打开动作并继续使用，不进入写入保护', async () => {
    const user = userEvent.setup();
    const ex = benchExercise();
    ex.goals = [{
      id: 'g_live', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60,
      setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: '2026-12-01',
    }];
    seed({ ...makeData([ex]), version: 3 });
    const view = render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组');

    await user.click(screen.getByTestId('goal-edit-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByTestId('goal-pause-button'));
    expect(await within(sheet).findByTestId('goal-saved')).toHaveTextContent('已暂停');
    // 不点上方「恢复目标」，直接点底部「保存并恢复目标」，不改任何数值
    await user.click(within(sheet).getByTestId('goal-save-button'));
    await waitFor(() => expect(within(sheet).getByTestId('goal-saved')).toHaveTextContent('目标已保存'));
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    const savedData = stored();
    expect(savedData.exercises[0].goals).toHaveLength(2);
    expect(savedData.exercises[0].goals![0]).toMatchObject({ status: 'ended', startDate: '2026-12-01', endDate: '2026-12-15' });
    expect(savedData.exercises[0].goals![0].pausedPeriods).toBeUndefined();
    expect(savedData.exercises[0].goals![1]).toMatchObject({ status: 'active', startDate: TODAY, weight: 60 });

    // 真实重新加载：不应出现写入保护，动作与详情可正常打开
    view.unmount();
    window.location.hash = '';
    render(<App />);
    await screen.findByTestId('part-pill-胸');
    expect(screen.queryByText(/写入保护已启用/)).not.toBeInTheDocument();
    await user.click(screen.getByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('goal-rule')).toHaveTextContent('60 kg，3 组，每组至少 8 次，进阶到 12 次');
    expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组');
  });

  it('P0 已生成的异常暂停数据（已结束目标带未闭合暂停）不锁死记录：原日志保留、可正常打开动作', async () => {
    const user = userEvent.setup();
    const ex = benchExercise();
    ex.goals = [
      { id: 'g_bad_old', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'ended', startDate: '2026-12-01', endDate: '2026-12-15', pausedPeriods: [{ start: TODAY }] },
      { id: 'g_new', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: TODAY },
    ];
    seed({ ...makeData([ex]), version: 3 });
    render(<App />);
    await screen.findByTestId('part-pill-胸');
    expect(screen.queryByText(/写入保护已启用/)).not.toBeInTheDocument();
    await user.click(screen.getByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('goal-state')).toHaveTextContent('2 / 3 组');
    expect(stored().exercises[0].logs).toHaveLength(2);
  });

  it('P1 自定义旧单位「分钟」：首次打开目标编辑器不预填 3 kg，清空数值并提示重新确认；直接保存被拒', async () => {
    const user = userEvent.setup();
    const minuteLog = (id: string, date: string): WorkoutLog => ({
      id, date, calcType: 'machine', unit: '分钟', totalWeight: 3,
      entries: [{ id: `${id}_s1`, calcType: 'machine', unit: '分钟', totalWeight: 3, reps: 8, feeling: 'good' }],
    });
    const ex = makeExercise([minuteLog('m_10', '2026-12-10'), minuteLog('m_14', '2026-12-14')], {
      id: 'ex_bench', name: '平板支撑', bodyPart: '胸', defaultUnit: '分钟',
    });
    seed(makeData([ex]));
    await openExercise(user);
    expect(screen.getByTestId('detail-total')).toHaveTextContent('3');
    expect(screen.getByTestId('detail-unit')).toHaveTextContent('分钟');
    await user.click(screen.getByTestId('goal-edit-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(within(sheet).getByTestId('goal-weight')).toHaveValue('');
    expect((within(sheet).getByTestId('goal-unit') as HTMLSelectElement).value).toBe('kg');
    expect(within(sheet).getByTestId('goal-unit-notice')).toHaveTextContent('分钟');
    expect(within(sheet).getByTestId('goal-unit-notice')).toHaveTextContent('已清空原数值');
    expect(within(sheet).getByTestId('goal-rule-text')).not.toHaveTextContent('3 kg');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    expect(within(sheet).getByTestId('goal-error')).toHaveTextContent('请填写准确的目标重量');
    expect(stored().exercises[0].goals).toBeUndefined();
    // 用户显式重新填写并确认后才可保存（不会自动把 3 分钟套成 3 kg）
    await user.type(within(sheet).getByTestId('goal-weight'), '3');
    expect(within(sheet).getByTestId('goal-rule-text')).toHaveTextContent('3 kg');
    await user.click(within(sheet).getByTestId('goal-save-button'));
    await within(sheet).findByTestId('goal-saved');
    expect(stored().exercises[0].goals?.[0]).toMatchObject({ calcType: 'machine', unit: 'kg', weight: 3 });
  });

  it('P1 先点「用上次」再切补记日期：自动复用的次数随日期失效，补记 12 日只带 10 日的 5 次；手改值保留', async () => {
    const user = userEvent.setup();
    const logs: WorkoutLog[] = [
      { id: 'l10', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('a', 60, 5, 'good')] },
      { id: 'l15', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('b', 60, 11, 'good')] },
    ];
    seed(makeData([benchExercise(logs)]));
    await openExercise(user);
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 11 次');
    await user.click(screen.getByTestId('quick-date-button'));
    let dateSheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(dateSheet).getByLabelText('训练日期'), { target: { value: '2026-12-12' } });
    await user.click(within(dateSheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('11 次');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg');
    // 当前待记日期的表格（12 日 → 参考 10 日）提供复用入口，带入 5 次
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 5 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => {
      const saved = stored().exercises[0].logs.find((l) => l.date === '2026-12-12');
      expect(saved?.entries?.[0]).toMatchObject({ totalWeight: 60, reps: 5, feeling: 'good' });
    });
    expect(stored().exercises[0].logs.find((l) => l.date === '2026-12-12')?.entries?.[0].reps).not.toBe(11);
  });

  it('P1 用户手改后的值切日期仍保留；今天已练时只有当前待记日期的对照表提供复用入口', async () => {
    const user = userEvent.setup();
    const logs: WorkoutLog[] = [
      { id: 'l10', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('a', 60, 5, 'good')] },
      { id: 'l15', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('b1', 60, 11, 'good'), wEntry('b2', 60, 10, 'good'), wEntry('b3', 60, 9, 'good')] },
      { id: 'lt', date: TODAY, calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('t1', 60, 11, 'good'), wEntry('t2', 60, 10, 'good')] },
    ];
    seed(makeData([benchExercise(logs)]));
    await openExercise(user);
    // 手改次数后切补记日期：用户主动输入的值保留
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 9 次');
    await user.click(screen.getByTestId('update-weight-button'));
    let sheet = await screen.findByTestId('bottom-sheet');
    const repsInput = within(sheet).getByLabelText('每组次数（选填）');
    await user.clear(repsInput);
    await user.type(repsInput, '7');
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 7 次');
    await user.click(screen.getByTestId('quick-date-button'));
    sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByLabelText('训练日期'), { target: { value: '2026-12-12' } });
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('60 kg × 7 次');

    // 两张对照表同时存在时：今天表不提供复用入口，仅当前补记日期的表提供
    const buttons = screen.getAllByTestId('use-last-btn');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].closest('[data-testid="set-comparison-table"]')).toHaveAttribute('data-target-date', '2026-12-12');
    expect(screen.getAllByTestId('set-comparison-table').some((el) => el.getAttribute('data-target-date') === TODAY)).toBe(true);
    // 补记日没有更早记录时，当前表的复用按钮禁用
    await user.click(screen.getByTestId('quick-date-button'));
    sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByLabelText('训练日期'), { target: { value: '2026-12-10' } });
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByTestId('use-last-btn')).toHaveLength(1));
    expect(screen.getByTestId('use-last-btn')).toBeDisabled();
  });

  it('P2 进行中的目标 1/3 时点「轻松」：快捷反馈先给记录确认与目标进度，不再建议加点重量', async () => {
    const user = userEvent.setup();
    const ex = makeExercise([
      { id: 'l_prev', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 60, entries: [wEntry('p1', 60, 8, 'good')] },
    ], {
      id: 'ex_bench', name: '卧推', bodyPart: '胸',
      goals: [{ id: 'g_ui', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60, setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: '2026-12-01' }],
    });
    seed({ ...makeData([ex]), version: 3 });
    render(<App />);
    await user.click(await screen.findByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId('exercise-card-ex_bench'));
    await screen.findByTestId('detail-page');
    await user.click(screen.getByTestId('update-weight-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const repsInput = within(sheet).getByLabelText('每组次数（选填）');
    await user.clear(repsInput);
    await user.type(repsInput, '8');
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('feel-btn-easy'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent('已有 1/3 组达到 8 次'));
    expect(screen.getByTestId('toast')).toHaveTextContent('轻松');
    expect(screen.getByTestId('toast')).not.toHaveTextContent('加点重量');
    expect(screen.getByTestId('toast')).not.toHaveTextContent('有余力');
    expect(screen.getByTestId('goal-state')).toHaveTextContent('1 / 3 组');
  });
});

describe('第三次复验回归（UI）', () => {
  function twoWeights(): WorkoutLog[] {
    return [
      { id: 'l10', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 50, entries: [wEntry('a', 50, 5, 'good')] },
      { id: 'l15', date: '2026-12-15', calcType: 'machine', unit: 'kg', totalWeight: 80, entries: [wEntry('b', 80, 11, 'good')] },
    ];
  }

  async function pickDate(user: ReturnType<typeof userEvent.setup>, value: string) {
    await user.click(screen.getByTestId('quick-date-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByLabelText('训练日期'), { target: { value } });
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
  }

  it('补记 12 日默认配重只来自此前记录：两天不同重量（10 日 50 kg、15 日 80 kg）直接点体感写入 50 kg，不提前 80 kg 阶段', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise(twoWeights())]));
    await openExercise(user);
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('50 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('80 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('11 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => {
      const log = stored().exercises[0].logs.find((l) => l.date === '2026-12-12');
      expect(log?.entries).toHaveLength(1);
      expect(log?.entries?.[0]).toMatchObject({ totalWeight: 50, unit: 'kg', feeling: 'good' });
      expect(log?.entries?.[0].reps).toBeUndefined();
    });
    expect(stored().exercises[0].logs.find((l) => l.date === '2026-12-15')?.totalWeight).toBe(80);
    expect(stored().exercises[0].logs.find((l) => l.date === '2026-12-12')?.totalWeight).toBe(50);
    expect(stored().exercises[0].logs.some((l) => l.date === '2026-12-12' && l.totalWeight === 80)).toBe(false);
  });

  it('先点「用上次」再切 12 日：80 kg×11 次失效为 12 日自己的 50 kg；再点「用上次」带入 50 kg×5 次', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise(twoWeights())]));
    await openExercise(user);
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('80 kg × 11 次');
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('50 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('80 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('11 次');
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('50 kg × 5 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(stored().exercises[0].logs.find((l) => l.date === '2026-12-12')?.entries?.[0]).toMatchObject({ totalWeight: 50, reps: 5, feeling: 'good' }));
  });

  it('选 9 日（没有更早记录）：复用禁用、底栏不预填之后的重量且不能直接写入；手填 57.5 kg × 7 次后切日期保留', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise(twoWeights())]));
    await openExercise(user);
    await pickDate(user, '2026-12-09');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月9日'));
    expect(screen.getByTestId('use-last-btn')).toBeDisabled();
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('请先设置重量');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('80 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('50 kg');
    expect(screen.getByTestId('feel-btn-good')).toBeDisabled();
    expect(stored().exercises[0].logs.some((l) => l.date === '2026-12-09')).toBe(false);

    // 手填 57.5 kg × 7 次后切到 12 日应保留明确填写的值
    await pickDate(user, TODAY);
    await user.click(screen.getByTestId('update-weight-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const weightInput = within(sheet).getByLabelText('重量');
    await user.clear(weightInput);
    await user.type(weightInput, '57.5');
    const repsInput = within(sheet).getByLabelText('每组次数（选填）');
    await user.clear(repsInput);
    await user.type(repsInput, '7');
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('57.5 kg × 7 次');
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('57.5 kg × 7 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(stored().exercises[0].logs.find((l) => l.date === '2026-12-12')?.entries?.[0]).toMatchObject({ totalWeight: 57.5, reps: 7, feeling: 'good' }));
  });

  it('辅助引体同样按补记日期取辅助量：12 日默认 30 kg（10 日），不取 15 日的 50 kg', async () => {
    const user = userEvent.setup();
    const aEntry = (id: string, weight: number, reps: number): SetEntry => ({ id, trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: weight, reps, feeling: 'good' });
    const ex = makeExercise([
      { id: 'ap', date: '2026-12-10', trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 30, entries: [aEntry('a1', 30, 8)] },
      { id: 'aq', date: '2026-12-15', trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 50, entries: [aEntry('a2', 50, 8)] },
    ], { id: 'ex_bench', name: '辅助引体', bodyPart: '胸', trainingType: 'assisted' });
    seed({ ...makeData([ex]), version: 3 });
    await openExercise(user);
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('辅助 30 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('50 kg');
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('辅助 30 kg × 8 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => {
      const log = stored().exercises[0].logs.find((l) => l.date === '2026-12-12');
      expect(log?.entries?.[0]).toMatchObject({ trainingType: 'assisted', totalWeight: 30, reps: 8, feeling: 'good' });
    });
  });

  it('交互建议：复用后只改组数再切 12 日，自动带入的 80 kg×11 次不连带保留，只保留手改的 2 组并改用 12 日来源 50 kg', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise(twoWeights())]));
    await openExercise(user);
    await user.click(screen.getByTestId('use-last-btn'));
    await user.click(screen.getByTestId('update-weight-button'));
    const sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByTestId('quick-set-count-2'));
    await user.click(within(sheet).getByTestId('apply-parameter'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('80 kg × 11 次 × 2 组');
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('50 kg');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('× 2 组');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('80 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('11 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => {
      const log = stored().exercises[0].logs.find((l) => l.date === '2026-12-12');
      expect(log?.entries).toHaveLength(2);
      expect(log?.entries?.every((e) => e.totalWeight === 50 && e.reps === undefined && e.feeling === 'good')).toBe(true);
    });
  });

  it('交互建议：补记成功自动返回今天时重置自动复用值（不把 50 kg × 5 次留在今天草稿）', async () => {
    const user = userEvent.setup();
    seed(makeData([benchExercise(twoWeights())]));
    await openExercise(user);
    await pickDate(user, '2026-12-12');
    await waitFor(() => expect(screen.getByTestId('set-comparison-table')).toHaveTextContent('补记 12月12日'));
    await user.click(screen.getByTestId('use-last-btn'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('50 kg × 5 次');
    await user.click(screen.getByTestId('feel-btn-good'));
    await waitFor(() => expect(stored().exercises[0].logs.some((l) => l.date === '2026-12-12')).toBe(true));
    await waitFor(() => {
      expect(screen.getByTestId('quick-preview')).toHaveTextContent('今天');
      expect(screen.getByTestId('quick-preview')).toHaveTextContent('80 kg');
    });
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('50 kg');
    expect(screen.getByTestId('quick-preview')).not.toHaveTextContent('5 次');
  });
});