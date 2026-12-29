import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { DATA_KEY } from '../utils/storage';
import { addCalendarDays } from '../utils/date';
import { canonicalizeAppData } from '../utils/bodyRecords';
import type { AppData, BodyRecord, Theme } from '../types';
import { makeData, makeExercise, makeLog } from '../test/fixtures';

const TODAY = '2026-12-16';

function d(offset: number): string {
  return addCalendarDays(TODAY, offset);
}

function seed(data: AppData, theme?: Theme) {
  window.localStorage.setItem(DATA_KEY, JSON.stringify(canonicalizeAppData(data)));
  if (theme) window.localStorage.setItem('fitness_tracker_theme', theme);
}

function stored(): AppData {
  return JSON.parse(window.localStorage.getItem(DATA_KEY) as string) as AppData;
}

/** 模拟另一个浏览器标签页直接写 localStorage（可控制是否派发 storage 事件） */
function externalWrite(next: AppData, dispatchEvent = true) {
  act(() => {
    const payload = JSON.stringify(canonicalizeAppData(next));
    window.localStorage.setItem(DATA_KEY, payload);
    if (dispatchEvent) {
      window.dispatchEvent(new StorageEvent('storage', { key: DATA_KEY, newValue: payload }));
    }
  });
}

function jsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', { value: async () => content });
  }
  return file;
}

function v1FileText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
    bodyParts: ['胸', '肩', '背', '腹'],
    exercises: [
      {
        id: 'ex_imported',
        name: '导入深蹲',
        bodyPart: '胸',
        defaultCalcType: 'machine',
        defaultUnit: 'kg',
        createdAt: '2026-12-10',
        logs: [{ id: 'lin1', date: '2026-12-10', calcType: 'machine', unit: 'kg', totalWeight: 80 }],
      },
    ],
    ...overrides,
  });
}

let cloudFixtureText = '';

vi.mock('../components/CloudBackupSection', () => ({
  CloudBackupSection: (props: {
    onPreviewCloudFile: (fileName: string, bodyText: string, meta: { version: string; createdAt: string }) => void;
  }) => (
    <button
      type="button"
      data-testid="test-cloud-preview-trigger"
      onClick={() =>
        props.onPreviewCloudFile('cloud-restore.json', cloudFixtureText, {
          version: 'v-cloud-001',
          createdAt: '2026-12-16T01:00:00.000Z',
        })
      }
    >
      载入云端测试快照
    </button>
  ),
}));

describe('返工 1：跨标签页旧确认不覆盖他页刚保存的身体记录', () => {
  it('A 停在体重确认框，B 保存腰围 82：A 的确认刷新基准，确认后得到 71 kg + 82 cm（保留 82）', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }],
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const weight = await screen.findByTestId('body-weight-input');
    await user.clear(weight);
    await user.type(weight, '71');
    await user.click(screen.getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-confirm')).toBeInTheDocument();

    // B 在其他页面保存腰围 82
    const current = stored();
    externalWrite({
      ...current,
      bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 82 }],
    });

    await waitFor(() => expect(screen.getByTestId('body-stale-notice')).toBeInTheDocument());
    const confirmBox = screen.getByTestId('body-record-confirm');
    expect(confirmBox).toHaveTextContent('82');
    expect(screen.getByTestId('body-confirm-result')).toHaveTextContent('71.0 kg');
    expect(screen.getByTestId('body-confirm-result')).toHaveTextContent('82.0 cm');

    await user.click(screen.getByTestId('body-confirm-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 71, waistCm: 82 }]);
  });

  it('storage 事件尚未到达就点击确认（竞态）：第一次点击不写入并刷新差异，再次确认才写入 71+82', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }],
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const weight = await screen.findByTestId('body-weight-input');
    await user.clear(weight);
    await user.type(weight, '71');
    await user.click(screen.getByTestId('body-record-save'));
    await screen.findByTestId('body-record-confirm');

    // 不发 storage 事件：模拟 B 刚写完磁盘、A 的事件还没派发
    externalWrite(
      { ...stored(), bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 82 }] },
      false,
    );

    await user.click(screen.getByTestId('body-confirm-save'));
    // 仍在确认界面，未写入旧快照（82 未被抹掉）
    expect(screen.getByTestId('body-record-confirm')).toBeInTheDocument();
    expect(stored().bodyRecords?.[0]).toMatchObject({ weightKg: 70, waistCm: 82 });
    expect(screen.getByTestId('body-confirm-result')).toHaveTextContent('82.0 cm');

    await user.click(screen.getByTestId('body-confirm-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 71, waistCm: 82 }]);
  });

  it('同一字段双方改成不同值：提示冲突并禁用保存，必须显式选择；选后外部再变仍重选', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }],
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const waist = await screen.findByTestId('body-waist-input');
    await user.clear(waist);
    await user.type(waist, '83');
    await user.click(screen.getByTestId('body-record-save'));
    await screen.findByTestId('body-record-confirm');

    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 82 }] });

    const conflictBox = await screen.findByTestId('body-conflict-box-waistCm');
    expect(conflictBox).toHaveTextContent('82.0 cm');
    expect(conflictBox).toHaveTextContent('83.0 cm');
    expect(screen.getByTestId('body-confirm-save')).toBeDisabled();

    // 保留我的 83 -> 冲突解除
    await user.click(screen.getByTestId('body-conflict-mine-waistCm'));
    await waitFor(() => expect(screen.queryByTestId('body-conflict-box-waistCm')).not.toBeInTheDocument());
    expect(screen.getByTestId('body-confirm-save')).toBeEnabled();

    // 外部再改成 82.5 -> 需重新选择
    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 82.5 }] });
    await screen.findByTestId('body-conflict-box-waistCm');
    expect(screen.getByTestId('body-confirm-save')).toBeDisabled();

    // 采用最新 82.5 -> 与最新一致，无剩余差异
    await user.click(screen.getByTestId('body-conflict-latest-waistCm'));
    await waitFor(() => expect(screen.queryByTestId('body-conflict-box-waistCm')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('body-confirm-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords?.[0].waistCm).toBe(82.5);
  });

  it('删除确认依据的原始记录在他页被修改或删除时不静默删错', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }],
      }),
    );
    const user = userEvent.setup();
    const firstView = render(<App />);

    // 1) 外部修改后再点删除：第一次点击撤回旧删除并展示最新待删内容
    await user.click(screen.getByTestId('body-card-record'));
    await screen.findByTestId('body-record-form');
    await user.click(screen.getByTestId('body-record-delete'));
    await screen.findByTestId('body-delete-confirm');

    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 71.5, waistCm: 83 }] }, false);
    await user.click(screen.getByTestId('body-delete-confirm'));
    expect(screen.getByTestId('body-record-confirm')).toHaveTextContent('71.5');
    expect(screen.getByTestId('body-record-confirm')).toHaveTextContent('83');
    expect(stored().bodyRecords).toHaveLength(1); // 尚未删除

    await user.click(screen.getByTestId('body-delete-confirm'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords ?? []).toHaveLength(0);
    expect(stored().exercises[0].logs).toHaveLength(1);

    // 2) 外部已删除：确认框提示已删除，不再写入/报错
    firstView.unmount();
    seed(makeData([makeExercise([makeLog(d(-2), 50)])], { bodyRecords: [{ date: TODAY, weightKg: 70 }] }));
    render(<App />);
    await user.click(screen.getByTestId('body-card-record'));
    await screen.findByTestId('body-record-delete');
    await user.click(screen.getByTestId('body-record-delete'));
    await screen.findByTestId('body-delete-confirm');
    externalWrite({ ...stored(), bodyRecords: [] });
    await waitFor(() =>
      expect(screen.getByTestId('body-stale-notice')).toHaveTextContent('已在其他页面删除'),
    );
  });
});

describe('返工 2：导入与云端恢复预览绑定本地快照，新增/删除/同日改值均不静默丢记录', () => {
  it('确认框展示前发现本地新增身体记录：显示最新 1 天与移除警告；点确认覆盖也不写，须从最新预览重新确认', async () => {
    const local = makeData([makeExercise([makeLog(d(-2), 50)], { id: 'ex_local' })]);
    seed(local);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByTestId('import-file-input'), {
      target: { files: [jsonFile('v1.json', v1FileText())] },
    });
    const preview = await screen.findByTestId('import-preview');
    expect(within(preview).getByTestId('local-body-records')).toHaveTextContent('0 天');

    // B 新增当天体重 73 kg
    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 73 }] });
    await waitFor(() => expect(stored().bodyRecords).toHaveLength(1));

    await user.click(within(screen.getByTestId('import-preview')).getByTestId('confirm-import-button'));
    const dialog = await screen.findByTestId('import-confirm-dialog');
    expect(dialog).toHaveTextContent('1 天身体记录');
    expect(dialog).toHaveTextContent('覆盖后将移除本地 1 天身体记录');

    // 过期复核框主按钮明确叫「查看最新预览」（不是误导性的「确认覆盖」），点击也不写，73 kg 保留
    const staleBox = screen.getByTestId('confirm-dialog');
    expect(within(staleBox).queryByRole('button', { name: '确认覆盖' })).not.toBeInTheDocument();
    await user.click(within(staleBox).getByRole('button', { name: '查看最新预览' }));
    await waitFor(() => expect(screen.queryByTestId('import-confirm-dialog')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 73 }]);
    expect(stored().exercises.map((e) => e.id)).toContain('ex_local');
    expect(screen.getByTestId('import-preview-stale-notice')).toHaveTextContent('本次未执行写入');

    // 用户看过已重建预览后再次确认 -> 正常走完二次确认并导入
    await user.click(screen.getByTestId('confirm-import-button'));
    const dialog2 = await screen.findByTestId('import-confirm-dialog');
    expect(dialog2).toHaveTextContent('本地：1 个动作 / 1 条日志 / 1 天身体记录');
    await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));
    await screen.findByTestId('import-success');
    expect(stored().exercises.map((e) => e.id)).toEqual(['ex_imported']);
    expect(stored().bodyRecords ?? []).toHaveLength(0);
  });

  const beforeWriteCases: Array<{
    name: string;
    initial: BodyRecord[];
    mutate: (cur: AppData) => AppData;
    expectedKept: (d: AppData) => void;
  }> = [
    {
      name: '新增记录',
      initial: [{ date: d(-5), weightKg: 70 }],
      mutate: (cur) => ({ ...cur, bodyRecords: [...(cur.bodyRecords ?? []), { date: TODAY, weightKg: 73 }] }),
      expectedKept: (d) => expect(d.bodyRecords).toHaveLength(2),
    },
    {
      name: '删除记录',
      initial: [{ date: TODAY, weightKg: 73 }, { date: d(-5), weightKg: 70 }],
      mutate: (cur) => ({ ...cur, bodyRecords: (cur.bodyRecords ?? []).filter((r) => r.date !== TODAY) }),
      expectedKept: (data) => expect(data.bodyRecords).toEqual([{ date: d(-5), weightKg: 70 }]),
    },
    {
      name: '同日改值且总条数不变',
      initial: [{ date: TODAY, weightKg: 73, waistCm: 80 }],
      mutate: (cur) => ({ ...cur, bodyRecords: [{ date: TODAY, weightKg: 74.6, waistCm: 80 }] }),
      expectedKept: (d) => {
        expect(d.bodyRecords).toHaveLength(1);
        expect(d.bodyRecords?.[0]).toMatchObject({ date: TODAY, weightKg: 74.6 });
      },
    },
  ];

  for (const tc of beforeWriteCases) {
    it(`写入前核对（确认框已打开后本地${tc.name}）：点击确认覆盖停止写入，保留最新本地数据`, async () => {
      seed(makeData([makeExercise([makeLog(d(-2), 50)], { id: 'ex_local' })], { bodyRecords: tc.initial }));
      const user = userEvent.setup();
      render(<App />);

      await user.click(screen.getByRole('button', { name: '设置与备份' }));
      const sheet = await screen.findByTestId('bottom-sheet');
      const incomingBody = [{ date: d(-3), waistCm: 82 }];
      fireEvent.change(within(sheet).getByTestId('import-file-input'), {
        target: {
          files: [
            jsonFile('v2.json', v1FileText({
              version: 2,
              settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 },
              bodyRecords: incomingBody,
            })),
          ],
        },
      });
      await screen.findByTestId('import-preview');
      await user.click(screen.getByTestId('confirm-import-button'));
      await screen.findByTestId('import-confirm-dialog');

      // 确认框打开后才发生外部修改
      externalWrite(tc.mutate(stored()), true);
      // 模拟 storage 事件未到时立即点击也能拦截（再补一次纯磁盘直写场景）
      await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));

      await waitFor(() => expect(screen.queryByTestId('import-confirm-dialog')).not.toBeInTheDocument());
      expect(screen.queryByTestId('import-success')).not.toBeInTheDocument();
      expect(screen.getByTestId('import-preview-stale-notice')).toHaveTextContent('未写入');
      if (tc.name === '同日改值且总条数不变') {
        expect(screen.getByTestId('import-preview-stale-notice')).toHaveTextContent('本地记录内容已更新');
      }
      tc.expectedKept(stored());
    });
  }

  it('不发 storage 事件的写入前竞态：applyImport 原子 expectedDataRaw 拦截，本地数据不被覆盖', async () => {
    seed(makeData([makeExercise([makeLog(d(-2), 50)], { id: 'ex_local' })], { bodyRecords: [{ date: TODAY, weightKg: 70 }] }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByTestId('import-file-input'), {
      target: { files: [jsonFile('v1.json', v1FileText())] },
    });
    await screen.findByTestId('import-preview');
    await user.click(screen.getByTestId('confirm-import-button'));
    await screen.findByTestId('import-confirm-dialog');

    // 直接改 localStorage，不发 storage 事件（App 内存 data 仍旧，但 applyImport 读真实快照拦截）
    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 79.5 }] }, false);
    await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));

    await waitFor(() => expect(stored().bodyRecords?.[0].weightKg).toBe(79.5));
    expect(stored().exercises.map((e) => e.id)).toEqual(['ex_local']);
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 79.5 }]);
  });

  it('云端恢复预览复用同一确认流程：预览后本地新增记录同样拦截并要求重新确认', async () => {
    seed(makeData([makeExercise([makeLog(d(-2), 50)], { id: 'ex_local' })]));
    cloudFixtureText = v1FileText();
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    await screen.findByTestId('bottom-sheet');
    await user.click(await screen.findByTestId('test-cloud-preview-trigger'));
    await screen.findByTestId('import-preview');

    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 73 }] });
    await user.click(screen.getByTestId('confirm-import-button'));
    await screen.findByTestId('import-confirm-dialog');
    await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '查看最新预览' }));

    await waitFor(() => expect(screen.getByTestId('import-preview-stale-notice')).toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 73 }]);
    expect(stored().exercises.map((e) => e.id)).toEqual(['ex_local']);
  });
});

describe('返工 3：零训练动作入口、纯身体备份提示、补记、资料小数与首屏轻量对照', () => {
  it('全新空应用无需先建动作即可记录、查看历史；删除最后一个动作后身体入口仍在', async () => {
    const user = userEvent.setup();
    const first = render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /添加第一个动作/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '已有备份？导入 JSON 数据' })).toBeInTheDocument();

    await user.click(screen.getByTestId('body-card-record'));
    const weight = await screen.findByTestId('body-weight-input');
    await user.type(weight, '72.5');
    await user.click(screen.getByTestId('body-record-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 72.5 }]);
    expect(stored().exercises).toHaveLength(0);

    // 进详情与历史查看编辑
    await user.click(screen.getByTestId('body-card-detail'));
    await screen.findByTestId('body-measurement-panel');
    await user.click(screen.getByTestId('body-open-history'));
    await screen.findByTestId('body-all-history-list');
    expect(screen.getByTestId(`body-history-row-${TODAY}`)).toHaveTextContent('72.5');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    // 新建一个动作再删除它 -> 回到首页仍有身体变化入口（部位空状态也有）
    await user.click(screen.getByRole('button', { name: '返回总览' }));
    await screen.findByTestId('global-empty');
    await user.click(screen.getByRole('button', { name: /添加第一个动作/ }));
    const createSheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(createSheet).getByLabelText('动作名称'), { target: { value: '卧推' } });
    await user.type(within(createSheet).getByLabelText('重量'), '20');
    await user.click(within(createSheet).getByTestId('form-feel-good'));
    await screen.findByTestId('overview-panel');
    expect(stored().exercises).toHaveLength(1);

    await user.click(screen.getByTestId('part-pill-胸'));
    await user.click(await screen.findByTestId(`exercise-card-${stored().exercises[0].id}`));
    await screen.findByTestId('detail-page');
    await user.click(screen.getByTestId('action-menu-button'));
    await user.click(await screen.findByRole('menuitem', { name: '删除动作' }));
    const delDialog = await screen.findByTestId('confirm-dialog');
    await user.click(within(delDialog).getByRole('button', { name: '确认删除动作' }));
    // 删除最后一个动作后若仍在「胸」部位，部位空状态下也直接提供身体变化入口
    await screen.findByTestId('part-empty');
    expect(stored().exercises).toHaveLength(0);
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();
    expect(screen.getByTestId('body-mini-weight')).toHaveTextContent('72.5');

    await user.click(screen.getByTestId('part-pill-总览'));
    await screen.findByTestId('global-empty');
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();

    first.unmount();
    render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();
  });

  it('导入纯身体 v2 备份（89.5 cm + 身体重组、0 动作）后首页与详情可直接访问；预览不再自相矛盾', async () => {
    const user = userEvent.setup();
    const firstView = render(<App />);
    const bodyOnlyText = JSON.stringify({
      version: 2,
      settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'recomp' },
      bodyParts: ['胸', '肩', '背', '腹'],
      exercises: [],
      bodyRecords: [{ date: TODAY, waistCm: 89.5 }],
    });

    await user.click(screen.getByRole('button', { name: '设置与备份' }));
    const sheet = await screen.findByTestId('bottom-sheet');
    fireEvent.change(within(sheet).getByTestId('import-file-input'), {
      target: { files: [jsonFile('body-only.json', bodyOnlyText)] },
    });
    const preview = await screen.findByTestId('import-preview');
    expect(within(preview).getByTestId('incoming-body-records')).toHaveTextContent('1 天');
    expect(preview).not.toHaveTextContent('待导入备份为空');
    expect(preview).toHaveTextContent('1 天身体记录');

    await user.click(within(preview).getByTestId('confirm-import-button'));
    await screen.findByTestId('import-confirm-dialog');
    await user.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: '确认覆盖' }));
    await screen.findByTestId('import-success');
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());

    // 刷新后（重新挂载 App）首页零动作也有身体卡，可进详情与历史
    expect(stored().settings.bodyGoal).toBe('recomp');
    expect(stored().version).toBe(2);
    firstView.unmount();
    window.location.hash = '#/';
    render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.getByTestId('overview-body-changes')).toBeInTheDocument();
    await user.click(screen.getByTestId('body-card-detail'));
    await screen.findByTestId('body-measurement-panel');
    expect(screen.getByTestId('body-goal-button')).toHaveTextContent('身体重组');
    await user.click(screen.getByTestId('body-open-history'));
    await screen.findByTestId('body-all-history-list');
    expect(screen.getByTestId(`body-history-row-${TODAY}`)).toHaveTextContent('89.5');
  });

  it('连续记录 61 天后补记默认选最近空缺日，而不是冲突的当天', async () => {
    const rows: BodyRecord[] = Array.from({ length: 61 }, (_, i) => ({ date: d(-i), weightKg: 75.1 }));
    seed(makeData([], { bodyRecords: rows }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-detail'));
    await screen.findByTestId('body-measurement-panel');
    await user.click(screen.getByTestId('body-period-90'));
    await user.click(screen.getByTestId('body-open-history'));
    await screen.findByTestId('body-history-panel');
    await user.click(screen.getByTestId('body-history-add'));

    await waitFor(() => expect(screen.getByTestId('body-record-date')).toHaveValue(d(-61)));
    expect(screen.queryByTestId('body-date-conflict')).not.toBeInTheDocument();
    expect(d(-61)).toBe('2026-10-16');
  });

  it('资料体重 70.25 kg 带入时展示原值与建议值 70.3，用户确认后可保存且不改旧资料', async () => {
    seed(
      makeData([makeExercise([makeLog(d(-2), 50)])], {
        settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, profile: { weightKg: 70.25 } },
      }),
    );
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-profile-weight-hint'));
    await screen.findByTestId('body-record-form');
    expect(screen.getByTestId('body-weight-input')).toHaveValue(70.3);
    const notice = screen.getByTestId('body-prefill-rounding');
    expect(notice).toHaveTextContent('70.25');
    expect(notice).toHaveTextContent('70.3');
    expect(notice).toHaveTextContent('不会被修改');

    await user.click(screen.getByTestId('body-record-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 70.3 }]);
    expect(stored().settings.profile?.weightKg).toBe(70.25);
  });

  it('单笔体重首屏仅显示读数日期与下次提示（无 0 天、无纵轴假范围），≥2 笔未达标给两次实测对照', async () => {
    seed(makeData([], { bodyRecords: [{ date: TODAY, weightKg: 75.2 }] }));
    const user = userEvent.setup();
    const view = render(<App />);

    await user.click(screen.getByTestId('body-card-detail'));
    const panel = await screen.findByTestId('body-measurement-panel');
    expect(panel).toHaveTextContent('75.2');
    expect(panel).toHaveTextContent('12/16');
    expect(panel).toHaveTextContent('下次在相近时间再记');
    expect(panel).not.toHaveTextContent('0 天');
    expect(panel).not.toHaveTextContent('纵轴');
    expect(screen.getByTestId('body-range-label-weight')).toHaveTextContent('单点实测读数');
    expect(screen.getByTestId('body-range-label-weight')).not.toHaveTextContent('75.2–75.2');
    expect(screen.getByTestId('body-next-hint-weight')).toBeInTheDocument();

    view.unmount();
    window.location.hash = '#/body';
    seed(makeData([], { bodyRecords: [{ date: d(-12), waistCm: 85 }, { date: d(-3), waistCm: 84.2 }] }));
    render(<App />);
    const pair = await screen.findByTestId('body-pair-compare-waist');
    expect(pair).toHaveTextContent('85.0');
    expect(pair).toHaveTextContent('84.2');
    expect(pair).toHaveTextContent('12/4');
    expect(pair).toHaveTextContent('12/13');
    expect(pair).toHaveTextContent('非阶段差值');
    // 证据门槛不变：仍不作为阶段差值展示 −0.8
    expect(screen.getByTestId('body-metric-waist')).not.toHaveTextContent('−0.8');
  });
});

describe('二次复验 P2/P3：取消确认不回填他页已清空字段、按钮名与短句排版', () => {
  it('B 清空腰围后 A 取消确认：未改腰围回填为空白而非旧值 80，再次保存只改体重，刷新后腰围仍缺省', async () => {
    seed(makeData([], { bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }] }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const weight = await screen.findByTestId('body-weight-input');
    await user.clear(weight);
    await user.type(weight, '71');
    await user.click(screen.getByTestId('body-record-save'));
    await screen.findByTestId('body-record-confirm');

    // B 清空腰围保存（当天只剩 weightKg: 70）
    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, weightKg: 70 }] });
    await screen.findByTestId('body-stale-notice');

    await user.click(screen.getByTestId('body-confirm-cancel'));
    await screen.findByTestId('body-record-form');
    expect((screen.getByTestId('body-weight-input') as HTMLInputElement).value).toBe('71');
    expect((screen.getByTestId('body-waist-input') as HTMLInputElement).value).toBe('');

    await user.click(screen.getByTestId('body-record-save'));
    const second = await screen.findByTestId('body-record-confirm');
    expect(second).toHaveTextContent('70.0 kg → 71.0 kg');
    expect(second.textContent ?? '').not.toContain('80');
    await user.click(screen.getByTestId('body-confirm-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, weightKg: 71 }]);
  });

  it('反向（B 清空体重后 A 取消）：体重框空白、腰围草稿保留，再次确认只列腰围，刷新后体重仍缺省', async () => {
    seed(makeData([], { bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }] }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const waist = await screen.findByTestId('body-waist-input');
    await user.clear(waist);
    await user.type(waist, '81');
    await user.click(screen.getByTestId('body-record-save'));
    await screen.findByTestId('body-record-confirm');

    externalWrite({ ...stored(), bodyRecords: [{ date: TODAY, waistCm: 80 }] });
    await screen.findByTestId('body-stale-notice');

    await user.click(screen.getByTestId('body-confirm-cancel'));
    await screen.findByTestId('body-record-form');
    expect((screen.getByTestId('body-weight-input') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('body-waist-input') as HTMLInputElement).value).toBe('81');

    await user.click(screen.getByTestId('body-record-save'));
    const second = await screen.findByTestId('body-record-confirm');
    expect(second).toHaveTextContent('80.0 cm → 81.0 cm');
    expect(second.textContent ?? '').not.toContain('70');
    await user.click(screen.getByTestId('body-confirm-save'));
    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).not.toBeInTheDocument());
    expect(stored().bodyRecords).toEqual([{ date: TODAY, waistCm: 81 }]);
  });

  it('取消确认时整条记录已在外部消失：不回填旧值、不写入，展示已删除提示', async () => {
    seed(makeData([], { bodyRecords: [{ date: TODAY, weightKg: 70, waistCm: 80 }] }));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('body-card-record'));
    const weight = await screen.findByTestId('body-weight-input');
    await user.clear(weight);
    await user.type(weight, '71');
    await user.click(screen.getByTestId('body-record-save'));
    await screen.findByTestId('body-record-confirm');

    externalWrite({ ...stored(), bodyRecords: [] });
    await screen.findByTestId('body-stale-notice');
    await user.click(screen.getByTestId('body-confirm-cancel'));

    await screen.findByTestId('body-external-deleted');
    await user.click(screen.getByTestId('body-record-save'));
    expect(await screen.findByTestId('body-record-error')).toHaveTextContent('已在其他页面被删除');
    expect(stored().bodyRecords ?? []).toHaveLength(0);
  });

  it('摘要标题按完整短句拆为不可拆分片段，拼接文本与原字符串完全一致', async () => {
    const rows: BodyRecord[] = [
      { date: d(-27), weightKg: 75.2, waistCm: 84.4 },
      { date: d(-22), weightKg: 75.2 },
      { date: d(-20), waistCm: 84.0 },
      { date: d(-16), weightKg: 75.2 },
      { date: d(-13), weightKg: 75.3, waistCm: 82.8 },
      { date: d(-7), weightKg: 75.3 },
      { date: d(-2), waistCm: 82.4 },
      { date: d(-1), weightKg: 75.3 },
    ];
    seed(makeData([], { bodyRecords: rows }));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByTestId('body-card-detail'));
    const h2 = await screen.findByTestId('body-summary-title');
    expect(h2.textContent).toBe('腰围减少了 1.6 cm，体重变化较小');
    const spans = Array.from(h2.querySelectorAll('span.inline-block')).map((s) => s.textContent);
    expect(spans.join('')).toBe('腰围减少了 1.6 cm，体重变化较小');
    expect(spans[spans.length - 1]).toBe('体重变化较小');
  });
});
