import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ACTIVE_PART_KEY, DATA_KEY, THEME_KEY } from '../utils/storage';
import type { AppData, Exercise, WorkoutLog } from '../types';
import { localToday } from '../utils/date';
import { makeData, makeExercise, makeLog, TODAY } from '../test/fixtures';

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------
function seed(data: AppData, theme?: 'light' | 'dark', activePart?: string): void {
  window.localStorage.setItem(DATA_KEY, JSON.stringify(data));
  if (theme) window.localStorage.setItem(THEME_KEY, theme);
  if (activePart) window.localStorage.setItem(ACTIVE_PART_KEY, activePart);
}

function stored(): AppData {
  return JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
}

function kgLogs(dates: string[], weight = 45, unit = 'kg'): WorkoutLog[] {
  return dates.map((date, i) => makeLog(date, weight, unit, 'machine', { id: `log_${date}_${i}` }));
}

function seriesExercise(id: string, name: string, dates: string[], overrides: Partial<Exercise> = {}): Exercise {
  return makeExercise(kgLogs(dates), { id, name, ...overrides });
}

async function openDetail(id: string, user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByTestId(`exercise-card-${id}`)) {
    const raw = window.localStorage.getItem(DATA_KEY);
    if (raw) {
      const data = JSON.parse(raw) as AppData;
      const ex = data.exercises.find((item) => item.id === id);
      if (ex && screen.queryByTestId(`part-pill-${ex.bodyPart}`)) {
        await user.click(screen.getByTestId(`part-pill-${ex.bodyPart}`));
      }
    }
  }
  await user.click(await screen.findByTestId(`exercise-card-${id}`));
  await screen.findByTestId('detail-page');
}

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

async function uploadFile(file: File) {
  const input = screen.getByTestId('import-file-input');
  fireEvent.change(input, { target: { files: [file] } });
}

function jsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', { value: async () => content });
  }
  return file;
}

async function createExerciseViaUI(
  user: ReturnType<typeof userEvent.setup>,
  opts: { name: string; part: string; calcType: 'machine' | 'barbell' | 'dumbbell'; values: { weight?: string; base?: string; side?: string }; unit?: string; date?: string },
) {
  await user.click(screen.getByRole('button', { name: '新增动作' }));
  const sheet = await screen.findByTestId('bottom-sheet');
  const s = within(sheet);
  await user.type(s.getByLabelText('动作名称'), opts.name);
  await user.selectOptions(s.getByLabelText('所属部位'), opts.part);
  const typeLabel = opts.calcType === 'machine' ? '固定器械' : opts.calcType === 'barbell' ? '杠铃' : '哑铃';
  await user.click(s.getByRole('radio', { name: typeLabel }));
  if (opts.calcType === 'machine') {
    await user.type(s.getByLabelText('重量'), opts.values.weight ?? '');
  } else if (opts.calcType === 'barbell') {
    await user.type(s.getByLabelText('空杆重量'), opts.values.base ?? '');
    await user.type(s.getByLabelText('单边重量'), opts.values.side ?? '');
  } else {
    await user.type(s.getByLabelText('单边重量'), opts.values.side ?? '');
  }
  if (opts.unit) {
    const unitRadio = s.queryByRole('radio', { name: opts.unit });
    if (unitRadio) await user.click(unitRadio);
    else {
      await user.click(s.getByRole('radio', { name: '自定义' }));
      await user.type(s.getByLabelText('自定义单位'), opts.unit);
    }
  }
  if (opts.date) {
    fireEvent.change(s.getByLabelText('训练日期'), { target: { value: opts.date } });
  }
  await user.click(s.getByTestId('form-feel-good'));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

async function updateWeightViaUI(
  user: ReturnType<typeof userEvent.setup>,
  opts: { weight?: string; base?: string; side?: string; unit?: string; calcType?: 'machine' | 'barbell' | 'dumbbell' },
) {
  await user.click(screen.getByTestId('update-weight-button'));
  const sheet = await screen.findByTestId('bottom-sheet');
  const s = within(sheet);
  if (opts.calcType) {
    const typeLabel = opts.calcType === 'machine' ? '固定器械' : opts.calcType === 'barbell' ? '杠铃' : '哑铃';
    await user.click(s.getByRole('radio', { name: typeLabel }));
  }
  if (opts.weight !== undefined) {
    const input = s.getByLabelText('重量') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, opts.weight);
  }
  if (opts.base !== undefined) {
    const input = s.getByLabelText('空杆重量') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, opts.base);
  }
  if (opts.side !== undefined) {
    const input = s.getByLabelText('单边重量') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, opts.side);
  }
  if (opts.unit) {
    const radio = s.queryByRole('radio', { name: opts.unit });
    if (radio) await user.click(radio);
    else {
      await user.click(s.getByRole('radio', { name: '自定义' }));
      const custom = s.getByLabelText('自定义单位') as HTMLInputElement;
      await user.clear(custom);
      await user.type(custom, opts.unit);
    }
  }
  expect(s.queryByLabelText('训练日期')).not.toBeInTheDocument();
  expect(s.queryByTestId('submit-feeling-group')).not.toBeInTheDocument();
  expect(s.getByRole('group', { name: '组数' })).toBeInTheDocument();
  expect(s.getByLabelText('每组次数（选填）')).toBeInTheDocument();
  expect(s.queryByText('覆盖今日原记录')).not.toBeInTheDocument();
}

async function applyParameter(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('apply-parameter'));
  await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
}

async function selectDate(user: ReturnType<typeof userEvent.setup>, date: string) {
  await user.click(screen.getByTestId('quick-date-button'));
  fireEvent.change(screen.getByLabelText('训练日期'), { target: { value: date } });
  await applyParameter(user);
}

// ---------------------------------------------------------------------------
// T01 / T02 / 首页提示呈现
// ---------------------------------------------------------------------------
describe('首页、部位筛选与 T01 / T02', () => {
  it('T01: 首次打开仅四个默认部位、零动作；切到背点击“添加到背” → 新增抽屉预选背', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.queryByTestId(/^exercise-card-/)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(DATA_KEY)).toBeNull();

    await user.click(screen.getByTestId('part-pill-背'));
    expect(screen.getByTestId('part-empty')).toHaveTextContent('「背」还没有记录动作');
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('背');

    await user.click(screen.getByTestId('add-to-part'));
    const sheet = await screen.findByTestId('bottom-sheet');
    expect(within(sheet).getByLabelText('所属部位')).toHaveValue('背');
    const pills = screen.getAllByTestId(/^part-pill-/).map((el) => el.textContent);
    expect(pills).toEqual(['总览', '胸', '肩', '背', '腹']);
  });

  it('T02: 深色模式下导入 PRD §6.2 原样示例 → 保留深色、阈值 3/30；卧推 45 kg、1 段 2 次跨度 6 天、今天已练、无提示、无折线', async () => {
    const user = userEvent.setup();
    seed(makeData([]), 'dark', '总览');
    render(<App />);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const prdExample = {
      version: 1,
      exportedAt: '2026-12-16T17:30:00.000Z',
      settings: { maintainAlertThreshold: 3 },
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
            { id: 'log_1702166400000', date: '2026-12-10', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg' },
            { id: 'log_1702684800000', date: '2026-12-16', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg' },
          ],
        },
      ],
    };
    await uploadFile(jsonFile('prd-example.json', JSON.stringify(prdExample)));
    const preview = await within(sheet).findByTestId('import-preview');
    expect(within(preview).getByTestId('local-exercises')).toHaveTextContent('0');
    expect(within(preview).getByTestId('incoming-exercises')).toHaveTextContent('1');
    expect(within(preview).getByTestId('incoming-logs')).toHaveTextContent('2');
    expect(preview).toHaveTextContent('3 次 / 30 天');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('confirm-dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认覆盖' }));
    await within(sheet).findByTestId('import-success');

    // 保留深色，阈值为 3 次 / 30 天
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(within(sheet).getByLabelText('提示所需维持次数')).toHaveValue(3);
    expect(within(sheet).getByLabelText('超过多少天未练后隐藏')).toHaveValue(30);
    expect(stored().settings).toEqual({ maintainAlertThreshold: 3, inactivityThresholdDays: 30 });

    await closeSheet(user);
    expect(screen.getByTestId('overview-panel')).toBeInTheDocument();
    await user.click(screen.getByTestId('part-pill-胸'));
    const card = await screen.findByTestId('exercise-card-ex_bench_press');
    expect(card).toHaveAttribute('data-weight', '45');
    expect(card).toHaveAttribute('data-today', 'true');
    expect(card).toHaveAttribute('data-hint', 'false');
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 2 次 · 今天');
    expect(within(card).queryByTestId('hint-bar')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('hint-icon')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('hint-text')).not.toBeInTheDocument();
    expect(card).toHaveTextContent('20+12.5×2');

    await openDetail('ex_bench_press', user);
    expect(screen.getByTestId('detail-total')).toHaveTextContent('45');
    expect(screen.getByTestId('detail-unit')).toHaveTextContent('kg');
    expect(screen.getByTestId('detail-count')).toHaveTextContent('2 次');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 6 天');
    expect(screen.queryByTestId('detail-hint')).not.toBeInTheDocument(); // 阈值 3 且 2 次 → 不显示
  });

  it('T02 补充：3 次时沿用阈值 3 显示详情提示；首页提示生效时同时出现竖条、琥珀次数、ArrowUp 与文案', async () => {
    const user = userEvent.setup();
    const logs = kgLogs(['2026-12-10', '2026-12-13', '2026-12-16']);
    seed(makeData([makeExercise(logs, { id: 'ex_a', name: '卧推' })], { settings: { maintainAlertThreshold: 3, inactivityThresholdDays: 30 } }));
    render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    const card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-hint', 'true');
    expect(within(card).getByTestId('hint-bar')).toBeInTheDocument();
    expect(within(card).getByTestId('hint-icon')).toBeInTheDocument();
    expect(within(card).getByTestId('hint-icon')).toHaveAttribute('aria-label', '同重已练 3 天，查看表现');
    expect(within(card).getByTestId('hint-text')).toHaveTextContent('同重已练 3 天，查看表现');
    const summary = within(card).getByTestId('summary');
    expect(summary).toHaveTextContent('维持 3 次 · 今天');
    expect(summary.querySelector('.text-amber')).toHaveTextContent('维持 3 次');
    // 第二行只有一行内容，不出现第三行
    await openDetail('ex_a', user);
    expect(screen.getByTestId('detail-hint')).toHaveTextContent('同重已练 3 天，查看表现');
    expect(screen.getByTestId('detail-hint-bar')).toBeInTheDocument();
  });

  it('提示隐藏时同步移除竖条、箭头、文案和次数高亮；次数保持正常颜色', async () => {
    const user = userEvent.setup();
    seed(makeData([makeExercise(kgLogs(['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15']), { id: 'ex_a' })]));
    render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    const card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-hint', 'false');
    expect(within(card).queryByTestId('hint-bar')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('hint-icon')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('hint-text')).not.toBeInTheDocument();
    expect(within(card).getByTestId('summary').querySelector('.text-amber')).toBeNull();
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 4 次 · 31 天前');
  });
});

// ---------------------------------------------------------------------------
// T03 / T04 / T05 / T10
// ---------------------------------------------------------------------------
describe('写入流程与反馈', () => {
  it('T03: 通过界面记录固定器械 3 片、杠铃 0+15×2 kg、哑铃 7.5×2 kg，导出再导入后总重与分项一致', async () => {
    const user = userEvent.setup();
    const initialView = render(<App />);
    await createExerciseViaUI(user, { name: '器械', part: '胸', calcType: 'machine', values: { weight: '3' }, unit: '片' });
    await createExerciseViaUI(user, { name: '杠铃', part: '胸', calcType: 'barbell', values: { base: '0', side: '15' } });
    await createExerciseViaUI(user, { name: '哑铃', part: '胸', calcType: 'dumbbell', values: { side: '7.5' } });

    await user.click(screen.getByTestId('part-pill-胸'));
    expect(screen.getAllByTestId(/^exercise-card-/)).toHaveLength(3);
    const saved = stored();
    expect(saved.exercises.map((ex) => ex.logs[0])).toMatchObject([
      { calcType: 'machine', unit: '片', totalWeight: 3 },
      { calcType: 'barbell', unit: 'kg', baseWeight: 0, sideWeight: 15, totalWeight: 30 },
      { calcType: 'dumbbell', unit: 'kg', sideWeight: 7.5, totalWeight: 15 },
    ]);

    // 导出：拦截下载
    let exportedText = '';
    let exportedName = '';
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      const b = blob as Blob;
      const reader = new FileReader();
      reader.onload = () => {
        exportedText = String(reader.result);
      };
      reader.readAsText(b);
      return 'blob:mock';
    });
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      exportedName = this.download;
    });
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByTestId('export-backup'));
    await waitFor(() => expect(exportedText).not.toBe(''));
    expect(exportedName).toBe('fitness-log-20261216.json');
    const exported = JSON.parse(exportedText);
    expect(exported.version).toBe(1);
    expect(exported.settings.theme).toBe('light');
    expect(exported.exercises.map((ex: Exercise) => ex.logs[0])).toMatchObject([
      { calcType: 'machine', unit: '片', totalWeight: 3 },
      { calcType: 'barbell', unit: 'kg', baseWeight: 0, sideWeight: 15, totalWeight: 30 },
      { calcType: 'dumbbell', unit: 'kg', sideWeight: 7.5, totalWeight: 15 },
    ]);
    clickSpy.mockRestore();
    createUrl.mockRestore();
    revokeUrl.mockRestore();

    // 清空本地后重新渲染：应回到全局空状态
    await closeSheet(user);
    initialView.unmount();
    window.localStorage.clear();
    const view = render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^exercise-card-/)).toHaveLength(0);
    view.unmount();
    window.localStorage.setItem(DATA_KEY, JSON.stringify(makeData([])));
    const view2 = render(<App />);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet2 = await screen.findByTestId('bottom-sheet');
    await uploadFile(jsonFile('fitness-log-20261216.json', exportedText));
    await within(sheet2).findByTestId('import-preview');
    await user.click(within(sheet2).getByTestId('confirm-import-button'));
    await user.click(within(await screen.findByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));
    await within(sheet2).findByTestId('import-success');
    await closeSheet(user);
    await user.click(screen.getByTestId('part-pill-胸'));
    const cards = screen.getAllByTestId(/^exercise-card-/);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveAttribute('data-weight', '3');
    expect(cards[1]).toHaveAttribute('data-weight', '30');
    expect(cards[2]).toHaveAttribute('data-weight', '15');
    const reimported = stored();
    expect(reimported.exercises[0].logs[0]).not.toHaveProperty('baseWeight');
    expect(reimported.exercises[0].logs[0]).not.toHaveProperty('sideWeight');
    expect(reimported.exercises[1].logs[0]).toMatchObject({ baseWeight: 0, sideWeight: 15, totalWeight: 30 });
    expect(reimported.exercises[2].logs[0]).toMatchObject({ sideWeight: 7.5, totalWeight: 15 });
    expect(reimported.exercises[2].logs[0]).not.toHaveProperty('baseWeight');
    view2.unmount();
  }, 20000);

  it('新增动作校验：未来日期、空名称、非法重量显示错误且不写入', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const s = within(sheet);
    await user.type(s.getByLabelText('动作名称'), '测试');
    await user.type(s.getByLabelText('重量'), '20');
    fireEvent.change(s.getByLabelText('训练日期'), { target: { value: '2026-12-17' } });
    await user.click(s.getByTestId('form-feel-good'));
    expect(await s.findByTestId('form-errors')).toHaveTextContent('不能晚于今天');
    expect(window.localStorage.getItem(DATA_KEY)).toBeNull();

    fireEvent.change(s.getByLabelText('训练日期'), { target: { value: '2026-12-16' } });
    const weight = s.getByLabelText('重量') as HTMLInputElement;
    await user.clear(weight);
    await user.type(weight, '-5');
    await user.click(s.getByTestId('form-feel-good'));
    expect(await s.findByTestId('form-errors')).toHaveTextContent('不能为负数');
    expect(window.localStorage.getItem(DATA_KEY)).toBeNull();
  });

  it('T04: 12/7、10、13 各一次 45 kg，今天快速点「合适」 → 累计 4 次，提示出现', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-07', '2026-12-10', '2026-12-13'])]));
    render(<App />);
    await openDetail('ex_a', user);
    await user.click(screen.getByTestId('feel-btn-good'));
    await screen.findByTestId('today-set-1');
    expect(stored().exercises[0].logs).toHaveLength(4);
    expect(stored().exercises[0].logs.filter((l) => l.date === TODAY)).toHaveLength(1);
    expect(screen.getByTestId('detail-count')).toHaveTextContent('4 次');
    expect(screen.getByTestId('detail-hint')).toHaveTextContent('同重已练 4 天，查看表现');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 9 天');
    expect(screen.getByTestId('toast')).toHaveTextContent('合适');
  });

  it('T05: 从历史修正今天的重量，取消不变，保存后仍为 4 天并重算阶段', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16'])]));
    render(<App />);
    await openDetail('ex_a', user);
    expect(screen.getByTestId('detail-hint')).toBeInTheDocument();
    await updateWeightViaUI(user, { weight: '47.5' });
    await closeSheet(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 kg');
    expect(stored().exercises[0].logs.find((l) => l.date === TODAY)?.totalWeight).toBe(45);

    await user.click(screen.getByTestId(`edit-log-${TODAY}`));
    const sheet = within(await screen.findByTestId('bottom-sheet'));
    await user.clear(sheet.getByLabelText('重量'));
    await user.type(sheet.getByLabelText('重量'), '47.5');
    expect(sheet.getByTestId('draft-simulation')).toHaveTextContent('47.5 kg');
    await user.click(sheet.getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    const logs = stored().exercises[0].logs;
    expect(logs).toHaveLength(4);
    expect(logs.filter((l) => l.date === TODAY)).toHaveLength(1);
    expect(logs[3]).toMatchObject({ id: 'log_2026-12-16_3', date: TODAY, totalWeight: 47.5 });
    expect(screen.getByTestId('detail-total')).toHaveTextContent('47.5');
    expect(screen.getByTestId('detail-count')).toHaveTextContent('1 次');
    expect(screen.getByTestId('detail-start')).toHaveTextContent('12月16日');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 0 天');
    expect(screen.queryByTestId('detail-hint')).not.toBeInTheDocument();
    expect(screen.getByTestId('stage-item-0')).toHaveTextContent('3 次');
    expect(screen.getByTestId('stage-delta-1')).toHaveTextContent('+2.5 kg');
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 4 天 · 2 个阶段');
  });

  it('T10: 20+12.5×2 kg 与 15+15×2 kg 两天，今天点「合适」 → 1 个 45 kg 阶段 3 次；今天沿用后一种配重，最早配重不变', async () => {
    const user = userEvent.setup();
    const logs: WorkoutLog[] = [
      { id: 'log_1', date: '2026-12-10', calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'kg' },
      { id: 'log_2', date: '2026-12-12', calcType: 'barbell', baseWeight: 15, sideWeight: 15, totalWeight: 45, unit: 'kg' },
    ];
    seed(makeData([makeExercise(logs, { id: 'ex_a', name: '杠铃卧推', defaultCalcType: 'barbell', defaultUnit: 'kg' })]));
    render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    const card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveTextContent('15+15×2');
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 2 次 · 4 天前');

    await openDetail('ex_a', user);
    expect(screen.getByTestId('detail-formula')).toHaveTextContent('空杆 15 + 单边 15 × 2');
    await user.click(screen.getByTestId('feel-btn-good'));
    await screen.findByTestId('today-set-1');
    const after = stored().exercises[0].logs;
    expect(after).toHaveLength(3);
    expect(after[0]).toMatchObject({ baseWeight: 20, sideWeight: 12.5, totalWeight: 45 });
    expect(after[2]).toMatchObject({ date: TODAY, baseWeight: 15, sideWeight: 15, totalWeight: 45 });
    expect(screen.getByTestId('detail-count')).toHaveTextContent('3 次');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 6 天');
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 3 天 · 1 个阶段');
    expect(screen.getByTestId('chart-placeholder')).toHaveTextContent('记录新重量后自动生成进阶曲线');
  });

  it('同一抽屉一次应用 45 kg、3 组、每组 10 次，取消后续更改，点一次体感只追加 3 组', async () => {
    const user = userEvent.setup();
    seed(makeData([makeExercise([makeLog(TODAY, 40)], { id: 'ex_a' })]));
    render(<App />);
    await openDetail('ex_a', user);
    const original = stored();
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    expect(screen.queryByTestId('toggle-quick-options')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '调整' }));
    await user.click(screen.getByTestId('quick-set-count-3'));
    await user.click(within(screen.getByTestId('bottom-sheet')).getByRole('button', { name: '10' }));
    await user.clear(screen.getByLabelText('重量'));
    await user.type(screen.getByLabelText('重量'), '45');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('40 kg × 1 组');
    await applyParameter(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 kg × 10 次 × 3 组');
    expect(screen.getByTestId('detail-total')).toHaveTextContent('40');
    await updateWeightViaUI(user, { weight: '50' });
    expect(screen.getByTestId('quick-set-count-3')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('每组次数（选填）')).toHaveValue('10');
    await user.click(screen.getByTestId('quick-set-count-5'));
    await user.click(within(screen.getByTestId('bottom-sheet')).getByRole('button', { name: '不填' }));
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 kg × 10 次 × 3 组');
    expect(stored()).toEqual(original);
    expect(spy.mock.calls.filter(([key]) => key === DATA_KEY)).toHaveLength(0);
    await user.click(screen.getByTestId('feel-btn-good'));
    const logs = stored().exercises[0].logs;
    expect(logs).toHaveLength(1);
    expect(logs[0].entries).toHaveLength(4);
    expect(logs[0].entries![0].totalWeight).toBe(40);
    for (const entry of logs[0].entries!.slice(1)) {
      expect(entry).toMatchObject({ totalWeight: 45, reps: 10, feeling: 'good' });
    }
    expect(spy.mock.calls.filter(([key]) => key === DATA_KEY)).toHaveLength(1);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 kg × 10 次 × 1 组');
    await user.click(screen.getByTestId('feel-btn-hard'));
    expect(stored().exercises[0].logs[0].entries).toHaveLength(5);
    expect(stored().exercises[0].logs[0].entries!.at(-1)).toMatchObject({ totalWeight: 45, reps: 10, feeling: 'hard' });
  });

  it('日期、次数和重量验证失败或关闭抽屉均不改变草稿，器械和单位按应用值记录', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-10'])]));
    render(<App />);
    await openDetail('ex_a', user);
    const initial = stored();
    await user.click(screen.getByTestId('quick-date-button'));
    expect(screen.queryByTestId('quick-options-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('total-preview')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('训练日期'), { target: { value: '2026-12-17' } });
    await user.click(screen.getByTestId('apply-parameter'));
    expect(screen.getByRole('alert')).toHaveTextContent('不能晚于今天');
    await user.click(within(screen.getByTestId('bottom-sheet')).getByRole('button', { name: '昨天' }));
    await user.keyboard('{Escape}');
    await updateWeightViaUI(user, { weight: '55' });
    await user.click(screen.getByTestId('quick-set-count-3'));
    await user.type(screen.getByLabelText('每组次数（选填）'), '2.5');
    await user.click(screen.getByTestId('apply-parameter'));
    expect(screen.getByRole('alert')).toHaveTextContent('整数');
    await user.click(screen.getByTestId('sheet-overlay'));
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 kg × 1 组');
    await updateWeightViaUI(user, { calcType: 'barbell', unit: 'lb', base: '20', side: '-1' });
    await user.click(screen.getByTestId('apply-parameter'));
    expect(screen.getByRole('alert')).toHaveTextContent('不能为负数');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('今天 · 固定器械');
    await user.clear(screen.getByLabelText('单边重量'));
    await user.type(screen.getByLabelText('单边重量'), '12.5');
    await applyParameter(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('45 lb × 1 组');
    expect(stored()).toEqual(initial);
    await user.click(screen.getByTestId('feel-btn-easy'));
    expect(stored().exercises[0].logs.at(-1)?.entries?.[0]).toMatchObject({
      calcType: 'barbell', baseWeight: 20, sideWeight: 12.5, totalWeight: 45, unit: 'lb', feeling: 'easy',
    });
    await updateWeightViaUI(user, { calcType: 'machine', weight: '4', unit: '格' });
    await applyParameter(user);
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(stored().exercises[0].logs.at(-1)?.entries?.[1]).toMatchObject({ calcType: 'machine', totalWeight: 4, unit: '格' });
  });

  it('编辑整日多组记录时先确认替换，取消保留各组', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', [TODAY])]));
    render(<App />);
    await openDetail('ex_a', user);
    await user.click(screen.getByTestId('feel-btn-hard'));
    const before = stored();
    await user.click(screen.getByTestId(`edit-log-${TODAY}`));
    await user.click(screen.getByTestId('form-feel-good'));
    const dialog = within(screen.getByTestId('confirm-dialog'));
    expect(dialog.getByTestId('overwrite-compare')).toHaveTextContent('全部 2 组');
    await user.click(dialog.getByRole('button', { name: '取消' }));
    expect(stored()).toEqual(before);
    await user.click(screen.getByTestId('form-feel-good'));
    await user.click(screen.getByRole('button', { name: '确认覆盖' }));
    expect(stored().exercises[0].logs[0].entries).toHaveLength(1);
  });

  it('底部体感按钮持久化失败时保留参数，以便原样重试', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-10', '2026-12-12'])]));
    render(<App />);
    await openDetail('ex_a', user);
    await selectDate(user, '2026-12-15');
    await updateWeightViaUI(user, { weight: '52.5' });
    await user.click(screen.getByTestId('quick-set-count-2'));
    await applyParameter(user);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(await screen.findByTestId('detail-error')).toHaveTextContent('保存失败');
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-count')).toHaveTextContent('2 次');
    expect(stored().exercises[0].logs).toHaveLength(2);
    spy.mockRestore();
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('52.5 kg × 2 组');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('2026-12-15');
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(stored().exercises[0].logs.find((log) => log.date === '2026-12-15')?.entries).toHaveLength(2);
    expect(screen.queryByTestId('detail-error')).not.toBeInTheDocument();
  });

  it('T11: 只有今天一条日志 → 撤销确认后动作保留并进入未记录态（无绿点、无提示、需先设置重量）；重录首重后为 1 次', async () => {
    const user = userEvent.setup();
    seed(makeData([makeExercise([makeLog(TODAY, 30, 'kg', 'dumbbell', { id: 'log_only', sideWeight: 15 })], { id: 'ex_a', name: '哑铃弯举', defaultCalcType: 'dumbbell' })]));
    render(<App />);
    await openDetail('ex_a', user);
    await user.click(screen.getByTestId(`delete-log-${TODAY}`));
    const dialog = await screen.findByTestId('confirm-dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }));
    await screen.findByTestId('detail-unrecorded');

    const after = stored();
    expect(after.exercises).toHaveLength(1);
    expect(after.exercises[0].logs).toEqual([]);
    expect(after.exercises[0]).toMatchObject({ id: 'ex_a', defaultCalcType: 'dumbbell', defaultUnit: 'kg' });
    expect(screen.getByTestId('detail-unrecorded')).toHaveTextContent('未记录');
    expect(screen.queryByTestId('detail-hint')).not.toBeInTheDocument();
    expect(screen.queryByTestId('today-dot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trend-chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chart-placeholder')).not.toBeInTheDocument();
    expect(screen.getByTestId('history-empty')).toBeInTheDocument();
    const firstWeightButton = screen.getByTestId('update-weight-button');
    expect(firstWeightButton).toHaveTextContent('设置重量');
    expect(screen.getByTestId('feel-btn-good')).toBeDisabled();
    await user.click(firstWeightButton);
    expect(await screen.findByTestId('bottom-sheet')).toBeInTheDocument();
    expect(stored().exercises[0].logs).toEqual([]);
    await closeSheet(user);

    await updateWeightViaUI(user, { side: '15' });
    await applyParameter(user);
    expect(stored().exercises[0].logs).toEqual([]);
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(stored().exercises[0].logs).toHaveLength(1);
    expect(stored().exercises[0].logs[0]).toMatchObject({ calcType: 'dumbbell', sideWeight: 15, totalWeight: 30, unit: 'kg' });
    expect(screen.getByTestId('detail-count')).toHaveTextContent('1 次');
    await user.click(screen.getByTestId('back-button'));
    const card = await screen.findByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-today', 'true');
    expect(card).toHaveAttribute('data-hint', 'false');
    expect(within(card).getByTestId('today-dot')).toBeInTheDocument();
  });

  it('T12: 历史日志改期至已有记录的日期 → 表单明确提示冲突，两条原记录均不变', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_a' }), makeLog('2026-12-16', 45, 'kg', 'machine', { id: 'log_b' })],
          { id: 'ex_a', name: '卧推' },
        ),
      ]),
    );
    render(<App />);
    await openDetail('ex_a', user);
    // 当前阶段（1）默认展开；历史首段（0）需展开
    await user.click(screen.getByTestId('stage-toggle-0'));
    await user.click(await screen.findByTestId('edit-log-2026-12-10'));
    const sheet = await screen.findByTestId('bottom-sheet');
    const s = within(sheet);
    expect(s.getByLabelText('训练日期')).toHaveValue('2026-12-10');
    expect(s.getByLabelText('重量')).toHaveValue(40);
    fireEvent.change(s.getByLabelText('训练日期'), { target: { value: '2026-12-16' } });
    await user.click(s.getByTestId('form-feel-good'));
    expect(await s.findByTestId('form-errors')).toHaveTextContent('改期冲突');
    expect(s.getByTestId('form-errors')).toHaveTextContent('2026-12-16');
    const logs = stored().exercises[0].logs;
    expect(logs.map((l) => [l.id, l.date, l.totalWeight])).toEqual([
      ['log_a', '2026-12-10', 40],
      ['log_b', '2026-12-16', 45],
    ]);
    await closeSheet(user);
  });
});

// ---------------------------------------------------------------------------
// T06 / T07 / T08 / T09 界面验证（补录、删除、多单位断线）
// ---------------------------------------------------------------------------
describe('补录、删除与多单位趋势图界面', () => {
  it('T06 / T07: 先补录 12 日 40 kg，再追加 45 kg，保留原组并重算阶段', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_10' }), makeLog('2026-12-16', 45, 'kg', 'machine', { id: 'log_16' })],
          { id: 'ex_a', name: '卧推' },
        ),
      ]),
    );
    render(<App />);
    await openDetail('ex_a', user);

    await updateWeightViaUI(user, { weight: '40' });
    await applyParameter(user);
    await user.click(screen.getByTestId('quick-date-button'));
    fireEvent.change(screen.getByLabelText('训练日期'), { target: { value: '2026-12-12' } });
    await user.click(screen.getByText('按当前配重预览阶段变化'));
    const preview = screen.getByTestId('draft-simulation');
    expect(preview).toHaveTextContent('40 kg 阶段共 2 次');
    expect(preview).toHaveTextContent('跨度 2 天');
    expect(preview).toHaveTextContent('当前阶段仍为 45 kg · 1 次');
    await applyParameter(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('待补录');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('2026-12-12');
    expect(screen.getByTestId('feel-btn-good')).toHaveTextContent('补记 1 组');
    expect(stored().exercises[0].logs).toHaveLength(2);
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(screen.getByTestId('toast')).toHaveTextContent('已补录 2026-12-12');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('今天');
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('40 kg');
    expect(screen.getByTestId('detail-total')).toHaveTextContent('45');
    expect(screen.getByTestId('detail-count')).toHaveTextContent('1 次');
    expect(screen.getByTestId('detail-start')).toHaveTextContent('12月16日');
    expect(screen.getByTestId('stage-item-0')).toHaveTextContent('2 次');
    expect(screen.getByTestId('stage-item-0')).toHaveTextContent('12月10日 – 12月12日');
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 3 天 · 2 个阶段');

    const prior = stored().exercises[0].logs.find((log) => log.date === '2026-12-12')!;
    await user.click(screen.getByTestId('quick-date-button'));
    fireEvent.change(screen.getByLabelText('训练日期'), { target: { value: '2026-12-12' } });
    expect(screen.getByTestId('bottom-sheet')).toHaveTextContent('当天已有 1 组');
    await applyParameter(user);
    await updateWeightViaUI(user, { weight: '45' });
    await applyParameter(user);
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
    const next = stored().exercises[0].logs.find((log) => log.date === '2026-12-12')!;
    expect(next.id).toBe(prior.id);
    expect(next.entries).toHaveLength(2);
    expect(next.entries![0]).toEqual(prior.entries![0]);
    expect(next.entries![1].totalWeight).toBe(45);
    expect(stored().exercises[0].logs.find((log) => log.date === TODAY)?.entries).toBeUndefined();
    expect(screen.getByTestId('detail-total')).toHaveTextContent('45');
    expect(screen.getByTestId('detail-count')).toHaveTextContent('2 次');
    expect(screen.getByTestId('detail-start')).toHaveTextContent('12月12日');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 4 天');
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 3 天 · 2 个阶段');
    await user.click(screen.getByTestId('toast-action'));
    expect(stored().exercises[0].logs.find((log) => log.date === '2026-12-12')).toEqual(prior);
  });

  it('T08: 12/10 40、12/12 45、12/16 40 → 删除前 3 段末段差值 −5 kg；删除中间后合并为 1 段 2 次跨度 6 天', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [
            makeLog('2026-12-10', 40, 'kg', 'machine', { id: 'log_10' }),
            makeLog('2026-12-12', 45, 'kg', 'machine', { id: 'log_12' }),
            makeLog('2026-12-16', 40, 'kg', 'machine', { id: 'log_16' }),
          ],
          { id: 'ex_a', name: '卧推' },
        ),
      ]),
    );
    render(<App />);
    await openDetail('ex_a', user);
    expect(screen.getByTestId('stage-delta-1')).toHaveTextContent('+5 kg');
    expect(screen.getByTestId('stage-delta-2')).toHaveTextContent('−5 kg'); // U+2212
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 3 天 · 3 个阶段');
    expect(screen.getByTestId('trend-chart')).toBeInTheDocument();

    await user.click(screen.getByTestId('stage-toggle-1'));
    await user.click(await screen.findByTestId('delete-log-2026-12-12'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('2026-12-12');
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('detail-count')).toHaveTextContent('2 次');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 6 天');
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 2 天 · 1 个阶段');
    expect(screen.getByTestId('chart-placeholder')).toBeInTheDocument();
    expect(stored().exercises[0].logs.map((l) => l.id)).toEqual(['log_10', 'log_16']);
  });

  it('T09: 依次记录 45 kg、45 lb、3 片 → 3 段；趋势图 3 个单点区间不连线、不显示差值', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [
            makeLog('2026-12-10', 45, 'kg', 'machine', { id: 'log_1' }),
            makeLog('2026-12-12', 45, 'lb', 'machine', { id: 'log_2' }),
            makeLog('2026-12-14', 3, '片', 'machine', { id: 'log_3' }),
          ],
          { id: 'ex_a', name: '器械推举' },
        ),
      ]),
    );
    render(<App />);
    await openDetail('ex_a', user);
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 3 天 · 3 个阶段');
    expect(screen.queryByTestId('stage-delta-0')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stage-delta-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stage-delta-2')).not.toBeInTheDocument();
    const chart = screen.getByTestId('trend-chart');
    expect(chart).toHaveAttribute('data-run-count', '3');
    expect(within(chart).queryByTestId('chart-line-0')).not.toBeInTheDocument();
    expect(within(chart).queryByTestId('chart-line-1')).not.toBeInTheDocument();
    expect(within(chart).queryByTestId('chart-line-2')).not.toBeInTheDocument();
    expect(within(chart).getByTestId('chart-run-0')).toHaveAttribute('data-unit', 'kg');
    expect(within(chart).getByTestId('chart-run-1')).toHaveAttribute('data-unit', 'lb');
    expect(within(chart).getByTestId('chart-run-2')).toHaveAttribute('data-unit', '片');
    expect(within(chart).getByTestId('stage-chain')).toHaveTextContent('45 kg → 45 lb → 3 片');
    // 3 个点 3 个阶段
    expect(chart.querySelectorAll('circle')).toHaveLength(3);
  });

  it('连续同单位多阶段才画折线；跨单位断线，跃迁串逐项带单位', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [
            makeLog('2026-12-01', 40, 'kg', 'machine', { id: 'log_1' }),
            makeLog('2026-12-02', 45, 'kg', 'machine', { id: 'log_2' }),
            makeLog('2026-12-03', 45, 'lb', 'machine', { id: 'log_3' }),
            makeLog('2026-12-04', 50, 'lb', 'machine', { id: 'log_4' }),
            makeLog('2026-12-05', 3, '片', 'machine', { id: 'log_5' }),
          ],
          { id: 'ex_a', name: '器械推举' },
        ),
      ]),
    );
    render(<App />);
    await openDetail('ex_a', user);
    const chart = screen.getByTestId('trend-chart');
    expect(chart).toHaveAttribute('data-run-count', '3');
    expect(within(chart).getByTestId('chart-line-0')).toBeInTheDocument();
    expect(within(chart).getByTestId('chart-line-1')).toBeInTheDocument();
    expect(within(chart).queryByTestId('chart-line-2')).not.toBeInTheDocument();
    expect(within(chart).getByTestId('stage-chain')).toHaveTextContent('40 kg → 45 kg → 45 lb → 50 lb → 3 片');
    // 跨单位阶段无差值；同单位区间内有差值
    expect(screen.queryByTestId('stage-delta-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('stage-delta-1')).toHaveTextContent('+5 kg');
    expect(screen.getByTestId('stage-delta-3')).toHaveTextContent('+5 lb');
    expect(screen.queryByTestId('stage-delta-4')).not.toBeInTheDocument();
    // 数据表可切换查看每段区间
    await user.click(within(chart).getByRole('button', { name: /数据表/ }));
    expect(within(chart).getByTestId('chart-table')).toBeInTheDocument();
  });

  it('仅 1 个阶段时无论有几条日志都显示占位提示；多个阶段才显示曲线', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16'])]));
    render(<App />);
    await openDetail('ex_a', user);
    expect(screen.getByTestId('chart-placeholder')).toHaveTextContent('记录新重量后自动生成进阶曲线');
    expect(screen.queryByTestId('trend-chart')).not.toBeInTheDocument();
    expect(screen.getByTestId('history-count')).toHaveTextContent('共 4 天 · 1 个阶段');
  });
});

// ---------------------------------------------------------------------------
// T13 / T14 导入界面
// ---------------------------------------------------------------------------
describe('设置与备份界面：阈值、导入校验、取消、写入失败、T14', () => {
  it('修改搁置阈值为 45 天并保存 → 立即恢复提示、刷新后仍显示（A04 界面）', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-11-06', '2026-11-09', '2026-11-12', '2026-11-15'])]));
    const view = render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    let card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-hint', 'false');
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 4 次 · 31 天前');

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const inactive = within(sheet).getByLabelText('超过多少天未练后隐藏');
    await user.clear(inactive);
    await user.type(inactive, '45');
    await user.click(within(sheet).getByTestId('save-settings'));
    await waitFor(() => expect(stored().settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 45 }));
    expect(await screen.findByTestId('toast')).toHaveTextContent('设置已保存');
    await closeSheet(user);
    card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-hint', 'true');
    expect(within(card).getByTestId('hint-bar')).toBeInTheDocument();
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 4 次 · 31 天前');

    // 模拟刷新：冷启动默认落在「总览」，切回「胸」后仍显示提示
    view.unmount();
    render(<App />);
    expect(screen.getByTestId('part-pill-总览')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByTestId('part-pill-胸'));
    const reloaded = screen.getByTestId('exercise-card-ex_a');
    expect(reloaded).toHaveAttribute('data-hint', 'true');
    expect(stored().settings.inactivityThresholdDays).toBe(45);
  });

  it('设置校验：次数 <2、非整数、天数 <1 报错且不写入', async () => {
    const user = userEvent.setup();
    seed(makeData([]));
    render(<App />);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const maintain = within(sheet).getByLabelText('提示所需维持次数');
    await user.clear(maintain);
    await user.type(maintain, '1');
    await user.click(within(sheet).getByTestId('save-settings'));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('大于等于 2');
    expect(stored().settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30 });

    await user.clear(maintain);
    await user.type(maintain, '4');
    const inactive = within(sheet).getByLabelText('超过多少天未练后隐藏');
    await user.clear(inactive);
    await user.type(inactive, '0');
    await user.click(within(sheet).getByTestId('save-settings'));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('大于等于 1');
    expect(stored().settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30 });
  });

  it('T13: 无效文件可定位原因并拒绝；取消导入预览与确认弹窗均不写入', async () => {
    const user = userEvent.setup();
    const local = makeData([seriesExercise('ex_local', '本地动作', ['2026-12-10'])]);
    seed(local, 'light', '全部');
    const rawBefore = window.localStorage.getItem(DATA_KEY);
    render(<App />);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');

    const invalid = {
      version: 1,
      settings: { maintainAlertThreshold: 1 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [
        {
          id: 'ex_1',
          name: '坏数据',
          bodyPart: '胸',
          defaultCalcType: 'barbell',
          defaultUnit: 'kg',
          createdAt: '2026-12-10',
          logs: [
            { id: 'log_1', date: '2026-12-10', calcType: 'barbell', baseWeight: 20, sideWeight: 10, totalWeight: 50, unit: 'kg' },
            { id: 'log_1', date: '2026-12-11', calcType: 'barbell', baseWeight: 20, sideWeight: 10, totalWeight: 40, unit: 'kg' },
          ],
        },
      ],
    };
    await uploadFile(jsonFile('broken.json', JSON.stringify(invalid)));
    const errors = await within(sheet).findByTestId('import-errors');
    expect(errors).toHaveTextContent('maintainAlertThreshold');
    expect(errors).toHaveTextContent('重复');
    expect(errors).toHaveTextContent('与公式不一致');
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawBefore);
    expect(within(sheet).queryByTestId('import-preview')).not.toBeInTheDocument();

    // 取消导入预览
    const valid = {
      version: 1,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
    };
    await uploadFile(jsonFile('empty.json', JSON.stringify(valid)));
    const preview = await within(sheet).findByTestId('import-preview');
    expect(preview).toHaveTextContent('空备份警告');
    expect(preview).toHaveTextContent('清空本地现有的 1 个动作、1 条记录');
    await user.click(within(preview).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(within(sheet).queryByTestId('import-preview')).not.toBeInTheDocument());
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawBefore);
    await closeSheet(user);
    await user.click(screen.getByTestId('part-pill-胸'));
    expect(screen.getByTestId('exercise-card-ex_local')).toBeInTheDocument();

    // 打开二次确认后取消
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheetReopen = await screen.findByTestId('bottom-sheet');
    await uploadFile(jsonFile('empty.json', JSON.stringify(valid)));
    const preview2 = await within(sheetReopen).findByTestId('import-preview');
    await user.click(within(preview2).getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('空备份将清空现有数据');
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawBefore);
    expect(screen.getByTestId('exercise-card-ex_local')).toBeInTheDocument();
  });

  it('空备份确认导入后清空训练数据', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_local', '本地动作', ['2026-12-10'])]));
    render(<App />);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const empty = { version: 1, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 }, bodyParts: ['胸', '肩', '背', '腹'], exercises: [] };
    await uploadFile(jsonFile('empty.json', JSON.stringify(empty)));
    const preview = await within(sheet).findByTestId('import-preview');
    expect(preview).toHaveTextContent('空备份警告');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('confirm-dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认清空并导入' }));
    await within(sheet).findByTestId('import-success');
    expect(stored().exercises).toEqual([]);
    await closeSheet(user);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
  });

  it('T13: 模拟写入失败 → 不报成功、明确回滚结果，并保留旧快照导出兜底', async () => {
    const user = userEvent.setup();
    const local = makeData([seriesExercise('ex_local', '本地动作', ['2026-12-10'])]);
    seed(local, 'light', '全部');
    const rawBefore = window.localStorage.getItem(DATA_KEY);
    render(<App />);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    const incoming = {
      version: 1,
      settings: { maintainAlertThreshold: 5, inactivityThresholdDays: 45, theme: 'dark' },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
    };
    await uploadFile(jsonFile('incoming.json', JSON.stringify(incoming)));
    const preview = await within(sheet).findByTestId('import-preview');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    await screen.findByTestId('confirm-dialog');

    let failOnce = true;
    const originalSetItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DATA_KEY && failOnce) {
        failOnce = false;
        throw new Error('QuotaExceededError (simulated)');
      }
      originalSetItem.call(this, key, value);
    });

    await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '确认清空并导入' }));
    const writeError = await within(sheet).findByTestId('import-write-error');
    expect(writeError).toHaveTextContent('导入失败');
    expect(writeError).toHaveTextContent('已回滚到导入前的数据');
    expect(writeError).toHaveTextContent('回滚结果：已回滚');
    expect(within(sheet).queryByTestId('import-success')).not.toBeInTheDocument();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    spy.mockRestore();

    // 本地数据保持原值，主题未被修改
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawBefore);
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    // 旧快照导出兜底按钮可用，下载文件名带 snapshot 标记
    let downloaded = '';
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fallback');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = this.download;
    });
    await user.click(within(writeError).getByTestId('export-fallback'));
    expect(downloaded).toMatch(/^fitness-log-snapshot-20261216-\d{6}\.json$/);
    click.mockRestore();
    createUrl.mockRestore();
    revoke.mockRestore();
  });

  it('T14: 深色、阈值 5 次和 45 天导出后在另一设备恢复 → 深色与阈值保留、筛选回全部、按恢复当日重算提示', async () => {
    const user = userEvent.setup();
    // 另一设备：浅色、当前筛选“腿”、有本地数据
    seed(
      makeData([seriesExercise('ex_local', '本地动作', ['2026-12-10'], { bodyPart: '背' })], {
        bodyParts: ['胸', '肩', '背', '腹', '腿'],
      }),
      'light',
      '腿',
    );
    render(<App />);
    await user.click(screen.getByTestId('part-pill-腿'));
    expect(screen.getByTestId('part-empty')).toHaveTextContent('「腿」还没有记录动作');

    const backup = {
      version: 1,
      exportedAt: '2026-12-10T10:00:00.000Z',
      settings: { maintainAlertThreshold: 5, inactivityThresholdDays: 45, theme: 'dark' },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [
        {
          id: 'ex_src',
          name: '肩推',
          bodyPart: '肩',
          defaultCalcType: 'machine',
          defaultUnit: 'kg',
          createdAt: '2026-11-20',
          logs: ['2026-11-20', '2026-11-22', '2026-11-25', '2026-11-28', '2026-12-01'].map((date, i) => ({
            id: `log_src_${i}`,
            date,
            calcType: 'machine',
            totalWeight: 45,
            unit: 'kg',
          })),
        },
      ],
    };
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    await uploadFile(jsonFile('other-device.json', JSON.stringify(backup)));
    const preview = await within(sheet).findByTestId('import-preview');
    expect(preview).toHaveTextContent('5 次 / 45 天');
    expect(preview).toHaveTextContent('深色');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    await user.click(within(await screen.findByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));
    await within(sheet).findByTestId('import-success');

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('总览');
    expect(stored().settings).toEqual({ maintainAlertThreshold: 5, inactivityThresholdDays: 45 });
    await closeSheet(user);
    expect(screen.getByTestId('part-pill-总览')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByTestId('part-pill-肩'));
    const card = screen.getByTestId('exercise-card-ex_src');
    // 12/01 → 今天 12/16 为 15 天前；5 次达到阈值 5，且 15 <= 45 → 显示提示
    expect(card).toHaveAttribute('data-hint', 'true');
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 5 次 · 15 天前');
    expect(within(card).getByTestId('hint-bar')).toBeInTheDocument();
  });

  it('导出时写入当前主题（切换为深色后导出 settings.theme = dark）', async () => {
    const user = userEvent.setup();
    seed(makeData([]), 'light', '全部');
    render(<App />);
    await user.click(screen.getByRole('button', { name: '切换到深色主题' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');

    let exported = '';
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      const reader = new FileReader();
      reader.onload = () => {
        exported = String(reader.result);
      };
      reader.readAsText(blob as Blob);
      return 'blob:mock';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByTestId('export-backup'));
    await waitFor(() => expect(exported).not.toBe(''));
    expect(JSON.parse(exported).settings).toEqual({ maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'dark' });
  });
});

// ---------------------------------------------------------------------------
// T15 / T17 / T18
// ---------------------------------------------------------------------------
describe('T15 跨午夜恢复 / T17 部位更名与删除 / T18 Hash 路由', () => {
  it('T15: 今天已记录，页面留在后台到 12 月 17 日再返回 → 今日明细消失，累计次数不变；次日再点「合适」写入 17 日', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16'])]), 'light', '胸');
    render(<App />);
    await openDetail('ex_a', user);
    expect(screen.getByTestId('today-sets-section')).toBeInTheDocument();
    expect(screen.getByTestId('detail-count')).toHaveTextContent('4 次');

    // 留在后台，跨到 12 月 17 日，再恢复可见
    vi.setSystemTime(new Date(2026, 11, 17, 9, 0, 0, 0));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => expect(screen.queryByTestId('today-sets-section')).not.toBeInTheDocument());
    expect(screen.getByTestId('detail-count')).toHaveTextContent('4 次');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 6 天');
    expect(screen.getByTestId('detail-last-date')).toHaveTextContent('12月16日');
    expect(stored().exercises[0].logs).toHaveLength(4);

    await user.click(screen.getByTestId('feel-btn-good'));
    await screen.findByTestId('today-sets-section');
    const logs = stored().exercises[0].logs;
    expect(logs).toHaveLength(5);
    expect(logs[4].date).toBe('2026-12-17');
    expect(screen.getByTestId('detail-count')).toHaveTextContent('5 次');
    expect(screen.getByTestId('detail-last-date')).toHaveTextContent('12月17日');
    expect(screen.getByTestId('detail-span')).toHaveTextContent('跨度 7 天');

    await user.click(screen.getByTestId('back-button'));
    const card = await screen.findByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-today', 'true');
    expect(card).toHaveAttribute('data-hint', 'true');
    expect(within(card).getByTestId('summary')).toHaveTextContent('维持 5 次 · 今天');
  });

  it('T15 补充：跨过本地午夜定时器触发重算（首页卡片绿点消失、次数不变）', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 16, 23, 59, 50, 0));
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16'])]), 'light', '胸');
    render(<App />);
    // 冷启动默认总览，切到胸观察卡片跨午夜变化
    fireEvent.click(screen.getByTestId('part-pill-胸'));
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-today', 'true');
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-hint', 'true');
    // 推进到本地午夜之后：定时器在 00:00 附近触发并重新安排下一次
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });
    expect(localToday(new Date())).toBe('2026-12-17');
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-today', 'false');
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-hint', 'true'); // 4 次、1 天前，仍满足
    expect(within(screen.getByTestId('exercise-card-ex_a')).getByTestId('summary')).toHaveTextContent('维持 4 次 · 1 天前');
    // 定时器继续工作：再推进 30 天到 2027-01-16（31 天前）提示隐藏，次数仍为 4
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 86_400_000);
    });
    expect(localToday(new Date())).toBe('2027-01-16');
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-hint', 'false');
    expect(screen.getByTestId('exercise-card-ex_a')).toHaveAttribute('data-today', 'false');
    expect(within(screen.getByTestId('exercise-card-ex_a')).getByTestId('summary')).toHaveTextContent('维持 4 次 · 31 天前');
    expect(stored().exercises[0].logs).toHaveLength(4);
    vi.useRealTimers();
  });

  it('T17: 更名已选部位并刷新，筛选和动作同步更新；删除仍有关联动作的部位被阻止，原动作仍可找到', async () => {
    const user = userEvent.setup();
    seed(
      makeData([seriesExercise('ex_back', '引体向上', ['2026-12-10'], { bodyPart: '背' })], {
        bodyParts: ['胸', '肩', '背', '腹'],
      }),
      'light',
      '全部',
    );
    const view = render(<App />);
    await user.click(screen.getByTestId('part-pill-背'));
    expect(screen.getByTestId('exercise-card-ex_back')).toBeInTheDocument();
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('背');

    // 在新增抽屉的所属部位选择器内把“背”改名为“背部”
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    let sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByRole('button', { name: '改名' }));
    const manager = within(sheet).getByTestId('part-manager');
    expect(within(manager).getByLabelText('原部位')).toHaveValue('背');
    const input = within(manager).getByLabelText('改为');
    await user.clear(input);
    await user.type(input, ' 背部 ');
    await user.click(within(manager).getByRole('button', { name: '确认改名' }));
    await waitFor(() => expect(within(sheet).queryByTestId('part-manager')).not.toBeInTheDocument());

    expect(screen.getByTestId('part-pill-背部')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('part-pill-背')).not.toBeInTheDocument();
    expect(screen.getByTestId('exercise-card-ex_back')).toBeInTheDocument();
    expect(stored().bodyParts).toEqual(['胸', '肩', '背部', '腹']);
    expect(stored().exercises[0].bodyPart).toBe('背部');
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('背部');
    expect(within(sheet).getByLabelText('所属部位')).toHaveValue('背部');

    // 尝试删除仍有关联动作的部位“背部” → 阻止
    await user.click(within(sheet).getByRole('button', { name: '删除' }));
    const delManager = within(sheet).getByTestId('part-manager');
    await user.selectOptions(within(delManager).getByLabelText('选择要删除的部位'), '背部');
    await user.click(within(delManager).getByRole('button', { name: '确认删除' }));
    expect(await within(delManager).findByRole('alert')).toHaveTextContent('还有 1 个动作');
    expect(stored().bodyParts).toContain('背部');
    expect(stored().exercises[0].bodyPart).toBe('背部');
    // 取消删除并关闭抽屉
    await user.click(within(delManager).getByRole('button', { name: '取消' }));
    await closeSheet(user);
    expect(screen.getByTestId('part-pill-背部')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('exercise-card-ex_back')).toBeInTheDocument();

    // 刷新后默认回到「总览」，且改名结果保留，点击「背部」仍可见原动作
    view.unmount();
    render(<App />);
    expect(screen.getByTestId('part-pill-总览')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('part-pill-背部')).toBeInTheDocument();
    expect(screen.queryByTestId('part-pill-背')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('part-pill-背部'));
    expect(screen.getByTestId('exercise-card-ex_back')).toBeInTheDocument();
    await openDetail('ex_back', user);
    expect(screen.getByTestId('detail-page')).toHaveTextContent('背部');
    expect(screen.getByTestId('detail-title')).toHaveTextContent('引体向上');
  });

  it('部位管理：新增空部位、删除空部位后回到全部；保留名/重名被拒绝', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_a', '卧推', ['2026-12-10'], { bodyPart: '胸' })]), 'light', '全部');
    render(<App />);
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    await user.click(within(sheet).getByRole('button', { name: '新增部位' }));
    let manager = within(sheet).getByTestId('part-manager');
    await user.type(within(manager).getByLabelText('新部位名称'), '全部');
    await user.click(within(manager).getByRole('button', { name: '添加' }));
    expect(await within(manager).findByRole('alert')).toHaveTextContent('保留名称');
    await user.clear(within(manager).getByLabelText('新部位名称'));
    await user.type(within(manager).getByLabelText('新部位名称'), '胸');
    await user.click(within(manager).getByRole('button', { name: '添加' }));
    expect(await within(manager).findByRole('alert')).toHaveTextContent('已存在');
    await user.clear(within(manager).getByLabelText('新部位名称'));
    await user.type(within(manager).getByLabelText('新部位名称'), '腿');
    await user.click(within(manager).getByRole('button', { name: '添加' }));
    await waitFor(() => expect(within(sheet).queryByTestId('part-manager')).not.toBeInTheDocument());
    expect(stored().bodyParts).toEqual(['胸', '肩', '背', '腹', '腿']);
    expect(within(sheet).getByLabelText('所属部位')).toHaveValue('腿');
    await closeSheet(user);
    expect(screen.getByTestId('part-pill-腿')).toBeInTheDocument();

    // 选中空部位“腿”，在抽屉中删除它 → 回到“全部”
    await user.click(screen.getByTestId('part-pill-腿'));
    expect(screen.getByTestId('part-empty')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    const sheet2 = await screen.findByTestId('bottom-sheet');
    expect(within(sheet2).getByLabelText('所属部位')).toHaveValue('腿');
    await user.click(within(sheet2).getByRole('button', { name: '删除' }));
    manager = within(sheet2).getByTestId('part-manager');
    await user.click(within(manager).getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(within(sheet2).queryByTestId('part-manager')).not.toBeInTheDocument());
    expect(stored().bodyParts).toEqual(['胸', '肩', '背', '腹']);
    await closeSheet(user);
    expect(screen.getByTestId('part-pill-总览')).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('总览');
  });

  it('T18（本地 Hash 路由）: 首页 → 详情（#/exercise/:id）→ 返回首页后保留原部位筛选；刷新详情仍解析到同一动作', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        seriesExercise('ex_a', '卧推', ['2026-12-10', '2026-12-16'], { bodyPart: '胸' }),
        seriesExercise('ex_b', '深蹲', ['2026-12-10', '2026-12-16'], { bodyPart: '肩' }),
      ]),
      'light',
      '全部',
    );
    const view = render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    expect(screen.getByTestId('exercise-card-ex_a')).toBeInTheDocument();
    expect(screen.queryByTestId('exercise-card-ex_b')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(ACTIVE_PART_KEY)).toBe('胸');

    await openDetail('ex_a', user);
    expect(window.location.hash).toBe('#/exercise/ex_a');
    expect(screen.getByTestId('detail-title')).toHaveTextContent('卧推');
    // 直接刷新详情 URL（重新挂载 App）：Hash 路由解析到同一动作
    view.unmount();
    render(<App />);
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('detail-title')).toHaveTextContent('卧推');
    expect(window.location.hash).toBe('#/exercise/ex_a');

    await user.click(screen.getByTestId('back-button'));
    await screen.findByTestId('exercise-list');
    expect(window.location.hash).toBe('#/');
    expect(screen.getByTestId('part-pill-胸')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('exercise-card-ex_a')).toBeInTheDocument();
    expect(screen.queryByTestId('exercise-card-ex_b')).not.toBeInTheDocument();
  });

  it('编辑动作只改名称和部位，保留日志；删除整个动作确认显示动作名与日志数，确认后返回原筛选页', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        seriesExercise('ex_a', '卧推', ['2026-12-10', '2026-12-12'], { bodyPart: '胸' }),
        seriesExercise('ex_b', '划船', ['2026-12-11'], { bodyPart: '背' }),
      ]),
      'light',
      '全部',
    );
    const view = render(<App />);
    await user.click(screen.getByTestId('part-pill-胸'));
    await openDetail('ex_a', user);
    await user.click(screen.getByTestId('action-menu-button'));
    await user.click(await screen.findByRole('menuitem', { name: '编辑动作' }));
    let sheet = await screen.findByTestId('bottom-sheet');
    const nameInput = within(sheet).getByLabelText('动作名称');
    await user.clear(nameInput);
    await user.type(nameInput, '上斜卧推');
    await user.selectOptions(within(sheet).getByLabelText('所属部位'), '肩');
    await user.click(within(sheet).getByRole('button', { name: '保存动作' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('detail-title')).toHaveTextContent('上斜卧推');
    expect(stored().exercises[0]).toMatchObject({ name: '上斜卧推', bodyPart: '肩' });
    expect(stored().exercises[0].logs).toHaveLength(2);

    // 删除动作确认：显示动作名与将删除的日志数
    await user.click(screen.getByTestId('action-menu-button'));
    await user.click(await screen.findByRole('menuitem', { name: '删除动作' }));
    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveTextContent('上斜卧推');
    expect(within(dialog).getByTestId('delete-action-description')).toHaveTextContent('2 天训练记录');
    await user.click(within(dialog).getByRole('button', { name: '确认删除动作' }));
    await screen.findByTestId('part-empty');
    expect(window.location.hash).toBe('#/');
    expect(screen.getByTestId('part-pill-胸')).toHaveAttribute('aria-pressed', 'true');
    expect(stored().exercises.map((ex) => ex.id)).toEqual(['ex_b']);
    view.unmount();
  });

  it('高风险回归：本地原始数据损坏时显示写入保护，任何写入入口都不覆盖原值；导出原始数据可用；导入有效备份后恢复并可正常写入', async () => {
    const user = userEvent.setup();
    const rawCorrupt = '{"version":1,"settings":{"maintainAlertThreshold":1},"bodyParts":["胸"],"exercises":"oops"}';
    window.localStorage.setItem(DATA_KEY, rawCorrupt);
    const view = render(<App />);
    const banner = await screen.findByTestId('storage-issue');
    expect(banner).toHaveAttribute('data-corrupted', 'true');
    expect(banner).toHaveTextContent('写入保护已启用');
    expect(banner).toHaveTextContent('已保留原始内容未覆盖');
    expect(banner).toHaveTextContent('当前已禁止写入训练数据');
    // 不能关闭写入保护提示
    expect(within(banner).queryByRole('button', { name: '知道了' })).not.toBeInTheDocument();

    // 1) 新增动作（应打开抽屉但提交时被写入保护拦截）
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    let sheet = await screen.findByTestId('bottom-sheet');
    await user.type(within(sheet).getByLabelText('动作名称'), '不应写入');
    await user.type(within(sheet).getByLabelText('重量'), '20');
    await user.click(within(sheet).getByTestId('form-feel-good'));
    expect(await within(sheet).findByTestId('form-errors')).toHaveTextContent('写入保护');
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawCorrupt);
    // 提示中的说明：写入保护拦截，未覆盖原始数据
    expect(within(sheet).getByTestId('form-errors')).toHaveTextContent('未覆盖');
    await closeSheet(user);

    // 2) 导出原始数据（未修改）
    let rawDownloaded = '';
    let rawFileName = '';
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      const reader = new FileReader();
      reader.onload = () => {
        rawDownloaded = String(reader.result);
      };
      reader.readAsText(blob as Blob);
      return 'blob:raw';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      rawFileName = this.download;
    });
    await user.click(within(banner).getByTestId('export-raw-data'));
    await waitFor(() => expect(rawDownloaded).not.toBe(''));
    expect(rawFileName).toMatch(/^fitness-log-corrupted-\d{8}-\d{6}\.json$/);
    const rawPayload = JSON.parse(rawDownloaded);
    expect(rawPayload.kind).toBe('iron-memo-corrupted-local-data');
    expect(rawPayload.raw).toBe(rawCorrupt);
    clickSpy.mockRestore();

    // 3) 设置保存（写入保护拦截，不覆盖）
    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    sheet = await screen.findByTestId('bottom-sheet');
    const inactive = within(sheet).getByLabelText('超过多少天未练后隐藏');
    await user.clear(inactive);
    await user.type(inactive, '45');
    await user.click(within(sheet).getByTestId('save-settings'));
    const alerts = await within(sheet).findAllByRole('alert');
    expect(alerts.some((el) => el.textContent?.includes('写入保护'))).toBe(true);
    expect(window.localStorage.getItem(DATA_KEY)).toBe(rawCorrupt);

    // 4) 导入有效备份 → 确认 → 恢复成功并解除写入保护
    const validBackup = {
      version: 1,
      exportedAt: '2026-12-16T10:00:00.000Z',
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
    };
    await uploadFile(jsonFile('valid.json', JSON.stringify(validBackup)));
    const preview = await within(sheet).findByTestId('import-preview');
    await user.click(within(preview).getByTestId('confirm-import-button'));
    await user.click(within(await screen.findByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));
    await within(sheet).findByTestId('import-success');
    await closeSheet(user);
    expect(screen.queryByTestId('storage-issue')).not.toBeInTheDocument();
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();

    // 恢复后可正常写入（新增动作落盘）
    await user.click(screen.getByRole('button', { name: '新增动作' }));
    sheet = await screen.findByTestId('bottom-sheet');
    await user.type(within(sheet).getByLabelText('动作名称'), '恢复后的动作');
    await user.type(within(sheet).getByLabelText('重量'), '20');
    await user.click(within(sheet).getByTestId('form-feel-good'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    const after = JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
    expect(after.exercises).toHaveLength(1);
    expect(after.exercises[0].name).toBe('恢复后的动作');
    view.unmount();
  });

  it('方案 B 逐组展开与快捷组数：10轻→15吃→12.5合×2 严格显示第 1–4 组，且 ×2 自动复位 ×1 与 Toast 撤销可用', async () => {
    const user = userEvent.setup();
    seed(
      makeData([
        makeExercise(
          [{ id: 'log_init', date: TODAY, calcType: 'dumbbell', sideWeight: 5, totalWeight: 10, unit: 'kg', entries: [{ id: 's1', calcType: 'dumbbell', sideWeight: 5, totalWeight: 10, unit: 'kg', feeling: 'easy' }] }],
          { id: 'ex_press', name: '哑铃推举', bodyPart: '肩', defaultCalcType: 'dumbbell' },
        ),
      ]),
      'light',
      '总览',
    );
    render(<App />);
    // 从总览的「今日已练」直接点进详情
    await user.click(await screen.findByText('哑铃推举'));
    await screen.findByTestId('detail-page');
    expect(screen.getByTestId('today-set-1')).toHaveTextContent('第 1 组');

    await updateWeightViaUI(user, { side: '7.5' });
    await applyParameter(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('15 kg');
    expect(screen.queryByTestId('today-set-2')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('feel-btn-hard'));
    expect(screen.getByTestId('today-set-2')).toHaveTextContent('第 2 组');
    expect(screen.getByTestId('toast')).toHaveTextContent('减重');

    await updateWeightViaUI(user, { side: '6.25' });
    await applyParameter(user);
    await user.click(screen.getByTestId('feel-btn-good'));
    await user.click(screen.getByTestId('feel-btn-good'));

    // 严格逐组命名，绝无区间号
    expect(screen.getByTestId('today-set-1')).toHaveTextContent('第 1 组');
    expect(screen.getByTestId('today-set-2')).toHaveTextContent('第 2 组');
    expect(screen.getByTestId('today-set-3')).toHaveTextContent('第 3 组');
    expect(screen.getByTestId('today-set-4')).toHaveTextContent('第 4 组');
    expect(screen.getByTestId('detail-total')).toHaveTextContent('12.5');
    expect(screen.getByTestId('detail-peak-hard')).toHaveTextContent('15 kg（吃力）');
    expect(screen.getByTestId('today-sets-summary')).toHaveTextContent('共 4 组 · 有效 3 组');

    // 编辑第 2 组：底部三按钮高亮「原体感」吃力，点「轻松」直接保存修改
    await user.click(screen.getByTestId('edit-today-set-2'));
    const editSheet = await screen.findByTestId('bottom-sheet');
    expect(within(editSheet).getByTestId('submit-feeling-group')).toHaveTextContent('原体感：吃力');
    expect(within(editSheet).getByTestId('form-feel-hard')).toHaveAttribute('aria-pressed', 'true');
    expect(within(editSheet).getByTestId('form-feel-hard')).toHaveTextContent('原体感');
    await user.click(within(editSheet).getByTestId('form-feel-easy'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(screen.getByTestId('today-set-2')).toHaveTextContent('轻松');
    expect(screen.queryByTestId('detail-peak-hard')).not.toBeInTheDocument();
    expect(screen.getByTestId('today-sets-summary')).toHaveTextContent('共 4 组 · 有效 2 组');

    // 保持哑铃配重，只调组次，记录后自动复位为 1 组
    await user.click(screen.getByTestId('update-weight-button'));
    expect(screen.getByLabelText('单边重量')).toHaveValue(6.25);
    await user.click(await screen.findByTestId('quick-set-count-2'));
    await user.type(screen.getByLabelText('每组次数（选填）'), '9');
    await applyParameter(user);
    expect(screen.getByTestId('quick-preview')).toHaveTextContent('12.5 kg × 9 次 × 2 组');
    await user.click(screen.getByTestId('feel-btn-good'));
    expect(await screen.findByTestId('today-set-5')).toHaveTextContent('第 5 组');
    expect(screen.getByTestId('today-set-6')).toHaveTextContent('第 6 组');
    expect(screen.getByTestId('feel-btn-good')).toHaveTextContent('记 1 组');

    // 点击 Toast「撤销」一键撤回第 5、6 组
    await user.click(await screen.findByTestId('toast-action'));
    await waitFor(() => expect(screen.queryByTestId('today-set-5')).not.toBeInTheDocument());
    expect(screen.getByTestId('today-sets-summary')).toHaveTextContent('共 4 组 · 有效 2 组');
  });

  it('从「总览」面板点击部位行可直接切换至对应部位列表', async () => {
    const user = userEvent.setup();
    seed(makeData([seriesExercise('ex_back', '高位下拉', ['2026-12-10'], { bodyPart: '背' })]), 'light', '总览');
    render(<App />);
    expect(screen.getByTestId('overview-panel')).toBeInTheDocument();
    await user.click(screen.getByTestId('overview-part-背'));
    expect(screen.getByTestId('part-pill-背')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('exercise-card-ex_back')).toBeInTheDocument();
    expect(screen.getByTestId('add-to-part-footer')).toHaveTextContent('添加「背」动作');
  });

  it('旧版未拆组日志补记后快捷撤销与手动删光补记组均还原未拆组，刷新后仍保持', async () => {
    const user = userEvent.setup();
    const legacyLog = makeLog(TODAY, 60, 'kg', 'machine', { id: 'log_legacy_today' });
    const earlier = dayWithReps('2026-11-17', 45, 8);
    function dayWithReps(date: string, weight: number, reps: number) {
      return makeLog(date, weight, 'kg', 'machine', {
        id: `log_${date}`,
        entries: [{ id: `s_${date}`, calcType: 'machine', unit: 'kg', totalWeight: weight, reps, feeling: 'good' }],
      });
    }
    const initialData = makeData([makeExercise([earlier, legacyLog], { id: 'ex_a', name: '卧推' })]);
    seed(initialData, 'light', '胸');
    const first = render(<App />);
    await openDetail('ex_a', user);

    // 快捷补记 1 组（无次数、默认“合适”）后点击 Toast 撤销
    await user.click(await screen.findByTestId('feel-btn-good'));
    expect(stored().exercises[0].logs.find((l) => l.id === legacyLog.id)!.entries).toHaveLength(2);
    await user.click(await screen.findByTestId('toast-action'));
    await waitFor(() => {
      const log = stored().exercises[0].logs.find((l) => l.id === legacyLog.id)!;
      expect(log).toEqual(legacyLog);
    });

    // 再补记 2 组并在今日明细手动逐组删除补记组 → 自动还原为未拆组旧日志
    await user.click(screen.getByTestId('update-weight-button'));
    await screen.findByTestId('bottom-sheet');
    await user.click(await screen.findByTestId('quick-set-count-2'));
    await applyParameter(user);
    await user.click(screen.getByTestId('feel-btn-good'));
    await screen.findByTestId('today-set-3');
    await user.click(screen.getByTestId('delete-today-set-3'));
    await user.click(await screen.findByTestId('delete-today-set-2'));
    await waitFor(() => {
      const log = stored().exercises[0].logs.find((l) => l.id === legacyLog.id)!;
      expect(log).toEqual(legacyLog);
    });
    expect(screen.getByTestId('today-sets-summary')).toHaveTextContent('旧版记录（1 条）');

    // 刷新（重新挂载 App 从 localStorage 读取）后仍保持未拆组原样
    first.unmount();
    render(<App />);
    await screen.findByTestId('detail-page');
    expect(stored().exercises[0].logs.find((l) => l.id === legacyLog.id)).toEqual(legacyLog);
  });
});
