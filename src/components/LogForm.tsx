import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import type { AppData, CalcType, Exercise, WorkoutLog } from '../types';
import {
  CALC_TYPES,
  CALC_TYPE_LABELS,
  UNIT_PRESETS,
  buildLogFields,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  normalizeUnit,
  type WeightStringValues,
} from '../utils/weight';
import {
  addBodyPart,
  createExercise,
  deleteBodyPart,
  renameBodyPart,
  renameExercise,
  saveLog,
  simulateLogDraft,
  sortLogsAsc,
  type SaveLogResult,
} from '../utils/workout';
import { validateTrainingDate } from '../utils/date';
import { ConfirmDialog } from './Sheet';
import { SegmentedControl } from './SegmentedControl';

export type LogFormMode = 'create-exercise' | 'update-weight' | 'edit-log';

export interface FormInitialValues {
  name?: string;
  bodyPart?: string;
  calcType?: CalcType;
  unit?: string;
  weight?: string;
  baseWeight?: string;
  sideWeight?: string;
  date?: string;
}

export interface LogCommitInfo {
  mode: LogFormMode;
  exerciseId: string;
  logId: string;
  outcome: 'created' | 'updated' | 'overwritten' | 'first';
  bodyPart: string;
}

export interface PartChangeInfo {
  type: 'add' | 'rename' | 'delete';
  from?: string;
  to?: string;
  /** 表单应选中的部位 */
  nextSelectedPart: string;
}

interface LogFormProps {
  data: AppData;
  mode: LogFormMode;
  /** create 模式为 null */
  exerciseId: string | null;
  /** edit-log 模式必填；其他模式为 null */
  logId: string | null;
  initial?: FormInitialValues;
  /** 提交时实时读取的本地今天 */
  getToday: () => string;
  /** 持久化并更新状态；返回 true 表示已成功写入本地存储 */
  onCommit: (nextData: AppData, info: LogCommitInfo) => boolean;
  /** 在所属部位选择器内新增/改名/删除部位：持久化并同步关联动作与筛选 */
  onPartsChange?: (nextData: AppData, change: PartChangeInfo) => boolean;
  onDone: (info: LogCommitInfo) => void;
  onError?: (message: string) => void;
}

function logToFormValues(log: WorkoutLog): FormInitialValues {
  const values: FormInitialValues = {
    calcType: log.calcType,
    unit: log.unit,
    date: log.date,
    weight: log.calcType === 'machine' ? formatWeightMilli(Math.round(log.totalWeight * 1000)) : undefined,
    baseWeight:
      log.calcType === 'barbell' && log.baseWeight !== undefined
        ? formatWeightMilli(Math.round(log.baseWeight * 1000))
        : undefined,
    sideWeight:
      log.calcType !== 'machine' && log.sideWeight !== undefined
        ? formatWeightMilli(Math.round(log.sideWeight * 1000))
        : undefined,
  };
  return values;
}

function describeLogForConfirm(log: Pick<WorkoutLog, 'date' | 'calcType' | 'unit' | 'totalWeight' | 'baseWeight' | 'sideWeight'>): string {
  const formula =
    log.calcType === 'machine'
      ? '固定器械'
      : log.calcType === 'barbell'
        ? `空杆 ${formatWeightMilli(Math.round((log.baseWeight ?? 0) * 1000))} + 单边 ${formatWeightMilli(
            Math.round((log.sideWeight ?? 0) * 1000),
          )} × 2`
        : `单边 ${formatWeightMilli(Math.round((log.sideWeight ?? 0) * 1000))} × 2`;
  return `${log.date} · ${CALC_TYPE_LABELS[log.calcType]} · ${formula} · 总重 ${formatWeightMilli(
    Math.round(log.totalWeight * 1000),
  )} ${log.unit}`;
}

/**
 * 录入/编辑表单：
 * - 所有输入都在本地副本上模拟保存（simulateLogDraft），实时展示“将记为一次维持”或补录后的阶段变化；
 * - 目标日已有不同记录时展示原值/新值二次确认，确认后原位修改并保留原日志 ID；
 * - 历史记录改期冲突时阻止保存并提示；
 * - 提交期间防重复提交，只有持久化成功后才通知完成。
 */
export function LogForm({
  data,
  mode,
  exerciseId,
  logId,
  initial,
  getToday,
  onCommit,
  onPartsChange,
  onDone,
  onError,
}: LogFormProps) {
  const exercise: Exercise | undefined = exerciseId
    ? data.exercises.find((ex) => ex.id === exerciseId)
    : undefined;
  const editingLog = exercise && logId ? exercise.logs.find((log) => log.id === logId) : undefined;

  const baseValues = useMemo<FormInitialValues>(() => {
    if (initial) return initial;
    if (mode === 'edit-log' && editingLog) return logToFormValues(editingLog);
    if (mode === 'update-weight' && exercise) {
      const sorted = sortLogsAsc(exercise.logs);
      const latest = sorted[sorted.length - 1];
      if (latest) return { ...logToFormValues(latest), date: getToday() };
      return { calcType: exercise.defaultCalcType, unit: exercise.defaultUnit };
    }
    return { calcType: 'machine', unit: 'kg' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initialCalcType: CalcType = baseValues.calcType ?? 'machine';
  const initialUnit = baseValues.unit ?? (initialCalcType === 'machine' ? 'kg' : 'kg');
  const isPresetUnit = UNIT_PRESETS[initialCalcType].includes(initialUnit);

  const [name, setName] = useState(baseValues.name ?? '');
  const [bodyPart, setBodyPart] = useState(
    baseValues.bodyPart && data.bodyParts.includes(baseValues.bodyPart)
      ? baseValues.bodyPart
      : data.bodyParts[0] ?? '',
  );
  const [calcType, setCalcType] = useState<CalcType>(initialCalcType);
  const [unitPreset, setUnitPreset] = useState<string>(
    isPresetUnit ? initialUnit : '__custom__',
  );
  const [customUnit, setCustomUnit] = useState(isPresetUnit ? '' : initialUnit);
  const [weight, setWeight] = useState(baseValues.weight ?? '');
  const [baseWeight, setBaseWeight] = useState(baseValues.baseWeight ?? '');
  const [sideWeight, setSideWeight] = useState(baseValues.sideWeight ?? '');
  const [date, setDate] = useState(baseValues.date ?? getToday());
  const [errors, setErrors] = useState<string[]>([]);
  const [simulationDismissed, setSimulationDismissed] = useState(false);
  const [pendingOverwrite, setPendingOverwrite] = useState<{
    existing: WorkoutLog;
    incoming: WorkoutLog;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // 正在新增/管理部位的临时状态（仅 create 模式，在所属部位选择器内完成）
  const [partManager, setPartManager] = useState<'idle' | 'add' | 'rename' | 'delete'>('idle');
  const [partInput, setPartInput] = useState('');
  const [partError, setPartError] = useState('');
  const [partTarget, setPartTarget] = useState(bodyPart);

  // 部位被改名或删除后，同步表单当前选中的部位
  useEffect(() => {
    if (!data.bodyParts.includes(bodyPart)) {
      setBodyPart(data.bodyParts[0] ?? '');
    }
  }, [data.bodyParts, bodyPart]);

  const unit = unitPreset === '__custom__' ? customUnit : unitPreset;
  const today = getToday();

  // 任何会影响模拟结果的输入变化后，重新展示之前被收起的模拟提示
  useEffect(() => {
    setSimulationDismissed(false);
  }, [date, calcType, unitPreset, customUnit, weight, baseWeight, sideWeight]);

  const values: WeightStringValues = { weight, baseWeight, sideWeight };

  // 实时总重预览
  const preview = useMemo(() => buildLogFields(calcType, unit, values), [calcType, unit, weight, baseWeight, sideWeight]); // eslint-disable-line react-hooks/exhaustive-deps

  // 副本模拟：只有在字段基本有效时才有意义
  const simulation = useMemo(() => {
    if (mode === 'create-exercise' || !exerciseId) return null;
    if (!validateTrainingDate(date, today).ok) return null;
    const built = buildLogFields(calcType, unit, values);
    if (!built.ok) return null;
    return simulateLogDraft(data, {
      exerciseId,
      logId: logId ?? undefined,
      date,
      calcType,
      unit,
      values,
      today,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, mode, exerciseId, logId, date, calcType, unit, weight, baseWeight, sideWeight, today]);

  function changeCalcType(next: CalcType) {
    if (next === calcType) return;
    setCalcType(next);
    setErrors([]);
    // 切换类型后不保留无关字段；单位不适用于新类型时重置为 kg
    const currentUnit = normalizeUnit(unit);
    if (!UNIT_PRESETS[next].includes(currentUnit)) {
      setUnitPreset('kg');
      setCustomUnit('');
    }
    if (next === 'machine') {
      setBaseWeight('');
      setSideWeight('');
      setWeight('');
    } else if (next === 'barbell') {
      setWeight('');
      setBaseWeight('');
      setSideWeight('');
    } else {
      setWeight('');
      setBaseWeight('');
      setSideWeight('');
    }
    setPendingOverwrite(null);
  }

  function changePartPreset(next: string) {
    setUnitPreset(next);
    setErrors([]);
  }

  function buildFormInput(todayNow: string) {
    return {
      date,
      calcType,
      unit,
      values,
      today: todayNow,
    };
  }

  function persistSuccess(nextData: AppData, info: LogCommitInfo) {
    const ok = onCommit(nextData, info);
    if (!ok) {
      const message =
        '保存失败：无法写入本地存储，或本地原始数据校验异常触发了写入保护；本次未保存且未覆盖原值。请查看顶部提示，或从“设置与备份”导入有效备份恢复后重试';
      setErrors([message]);
      onError?.(message);
      return;
    }
    onDone(info);
  }

  function submit() {
    if (savingRef.current) return;
    setErrors([]);
    const todayNow = getToday();

    if (mode === 'create-exercise') {
      savingRef.current = true;
      setSaving(true);
      try {
        const result = createExercise(
          data,
          { name, bodyPart, calcType, unit, values, date, today: todayNow },
          (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
        );
        if (!result.ok) {
          setErrors(result.errors);
          return;
        }
        persistSuccess(result.data, {
          mode,
          exerciseId: result.exercise.id,
          logId: result.exercise.logs[0].id,
          outcome: 'created',
          bodyPart: result.exercise.bodyPart,
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }

    if (!exerciseId) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const result: SaveLogResult = saveLog(data, {
        exerciseId,
        logId: logId ?? undefined,
        ...buildFormInput(todayNow),
        overwriteExisting: false,
      });

      if (result.status === 'error') {
        setErrors(result.errors);
        return;
      }
      if (result.status === 'date-conflict') {
        setErrors([
          `改期冲突：目标日期 ${result.conflict.date} 已被另一条记录占用（日志 ${result.conflict.id}）。请选择其他日期，或先编辑/删除该日记录；两条原记录均未改变。`,
        ]);
        return;
      }
      if (result.status === 'exists') {
        setErrors([`${result.existing.date} 已有完全相同的记录，不会重复写入`]);
        return;
      }
      if (result.status === 'unchanged') {
        setErrors(['内容没有变化，无需保存']);
        return;
      }
      if (result.status === 'overwrite-confirmation') {
        setPendingOverwrite({ existing: result.existing, incoming: result.incoming });
        return;
      }
      const info: LogCommitInfo = {
        mode,
        exerciseId,
        logId: result.logId,
        outcome: result.outcome,
        bodyPart: exercise?.bodyPart ?? bodyPart,
      };
      persistSuccess(result.data, info);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function confirmOverwrite() {
    if (!pendingOverwrite || !exerciseId || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setErrors([]);
    try {
      const todayNow = getToday();
      const result = saveLog(data, {
        exerciseId,
        logId: logId ?? undefined,
        ...buildFormInput(todayNow),
        overwriteExisting: true,
      });
      if (result.status === 'saved') {
        const info: LogCommitInfo = {
          mode,
          exerciseId,
          logId: result.logId,
          outcome: result.outcome,
          bodyPart: exercise?.bodyPart ?? bodyPart,
        };
        setPendingOverwrite(null);
        persistSuccess(result.data, info);
      } else if (result.status === 'date-conflict') {
        setPendingOverwrite(null);
        setErrors([
          `改期冲突：目标日期 ${result.conflict.date} 已被另一条记录占用（日志 ${result.conflict.id}），未覆盖。`,
        ]);
      } else if (result.status === 'error') {
        setPendingOverwrite(null);
        setErrors(result.errors);
      } else if (result.status === 'exists' || result.status === 'unchanged') {
        setPendingOverwrite(null);
        setErrors(['记录未发生变化']);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // ------- 所属部位选择器内的新增 / 改名 / 删除 -------
  function startPartManager(kind: 'add' | 'rename' | 'delete') {
    setPartError('');
    setPartManager(kind);
    if (kind === 'add') setPartInput('');
    if (kind === 'rename') {
      setPartTarget(bodyPart);
      setPartInput(bodyPart);
    }
    if (kind === 'delete') {
      setPartTarget(bodyPart);
    }
  }

  function confirmPartManager() {
    setPartError('');
    if (partManager === 'add') {
      const value = partInput.trim();
      const result = addBodyPart(data, partInput);
      if (!result.ok) return setPartError(result.error);
      if (!onPartsChange || !onPartsChange(result.data, { type: 'add', to: value, nextSelectedPart: value })) {
        return setPartError('保存部位失败：无法写入本地存储');
      }
      setBodyPart(value);
      setPartManager('idle');
      setPartInput('');
      return;
    }
    if (partManager === 'rename') {
      const value = partInput.trim();
      const result = renameBodyPart(data, partTarget, partInput);
      if (!result.ok) return setPartError(result.error);
      const nextSelected = bodyPart === partTarget ? value : bodyPart;
      if (
        result.changed &&
        (!onPartsChange ||
          !onPartsChange(result.data, {
            type: 'rename',
            from: partTarget,
            to: value,
            nextSelectedPart: nextSelected,
          }))
      ) {
        return setPartError('保存部位失败：无法写入本地存储');
      }
      if (bodyPart === partTarget) setBodyPart(value);
      setPartManager('idle');
      return;
    }
    if (partManager === 'delete') {
      // 使用纯函数校验：已有动作引用的部位不能删除
      const check = deleteBodyPart(data, partTarget);
      if (!check.ok) {
        setPartError(check.error);
        return;
      }
      const nextParts = data.bodyParts.filter((p) => p !== partTarget);
      const nextSelected = bodyPart === partTarget ? nextParts[0] : bodyPart;
      if (
        !onPartsChange ||
        !onPartsChange(check.data, { type: 'delete', from: partTarget, nextSelectedPart: nextSelected })
      ) {
        return setPartError('保存部位失败：无法写入本地存储');
      }
      if (bodyPart === partTarget) setBodyPart(nextSelected);
      setPartManager('idle');
    }
  }

  const titleId = 'log-form-title';
  const canPreview = preview.ok;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-4 pb-1"
      aria-labelledby={titleId}
    >
      <h2 id={titleId} className="sr-only">
        {mode === 'create-exercise' ? '添加动作' : mode === 'edit-log' ? '编辑训练记录' : '更新重量'}
      </h2>

      {mode === 'create-exercise' ? (
        <>
          <div>
            <label htmlFor="log-name" className="text-secondary mb-1.5 block text-[12px] font-medium">
              动作名称
            </label>
            <input
              id="log-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：卧推、深蹲、坐姿划船"
              autoComplete="off"
              className="input-base"
              aria-invalid={errors.length > 0 && name.trim() === '' ? 'true' : undefined}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="log-part" className="text-secondary block text-[12px] font-medium">
                所属部位
              </label>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  className="text-secondary underline-offset-2 hover:underline"
                  onClick={() => startPartManager('add')}
                >
                  新增部位
                </button>
                <button
                  type="button"
                  className="text-secondary underline-offset-2 hover:underline"
                  onClick={() => startPartManager('rename')}
                >
                  改名
                </button>
                <button
                  type="button"
                  className="text-secondary underline-offset-2 hover:underline"
                  onClick={() => startPartManager('delete')}
                >
                  删除
                </button>
              </div>
            </div>
            <select
              id="log-part"
              value={bodyPart}
              onChange={(event) => setBodyPart(event.target.value)}
              className="input-base appearance-none"
            >
              {data.bodyParts.map((part) => (
                <option key={part} value={part}>
                  {part}
                </option>
              ))}
            </select>

            {partManager !== 'idle' ? (
              <div
                className="bg-subtle mt-2 rounded-xl p-2.5"
                data-testid="part-manager"
                role="group"
                aria-label="管理部位"
              >
                {partManager === 'delete' ? (
                  <div className="space-y-2">
                    <label htmlFor="part-target" className="text-secondary block text-[12px]">
                      选择要删除的部位
                    </label>
                    <select
                      id="part-target"
                      value={partTarget}
                      onChange={(event) => setPartTarget(event.target.value)}
                      className="input-base"
                    >
                      {data.bodyParts.map((part) => (
                        <option key={part} value={part}>
                          {part}
                        </option>
                      ))}
                    </select>
                    <p className="text-secondary text-[11px] leading-relaxed">
                      已有动作引用的部位不能删除。
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {partManager === 'rename' ? (
                      <>
                        <label htmlFor="part-target" className="text-secondary block text-[12px]">
                          原部位
                        </label>
                        <select
                          id="part-target"
                          value={partTarget}
                          onChange={(event) => {
                            setPartTarget(event.target.value);
                            setPartInput(event.target.value);
                          }}
                          className="input-base"
                        >
                          {data.bodyParts.map((part) => (
                            <option key={part} value={part}>
                              {part}
                            </option>
                          ))}
                        </select>
                      </>
                    ) : null}
                    <label htmlFor="part-input" className="text-secondary block text-[12px]">
                      {partManager === 'add' ? '新部位名称' : '改为'}
                    </label>
                    <input
                      id="part-input"
                      type="text"
                      value={partInput}
                      onChange={(event) => setPartInput(event.target.value)}
                      placeholder="输入部位名称"
                      autoComplete="off"
                      className="input-base"
                    />
                  </div>
                )}
                {partError ? (
                  <p role="alert" className="text-danger mt-2 text-[12px]">
                    {partError}
                  </p>
                ) : null}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPartManager('idle');
                      setPartError('');
                    }}
                    className="btn-secondary h-9 flex-1 rounded-lg text-[12px] font-medium"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={confirmPartManager}
                    className={`btn-primary h-9 flex-1 rounded-lg text-[12px] font-semibold ${
                      partManager === 'delete' ? '!bg-danger !text-white' : ''
                    }`}
                  >
                    {partManager === 'delete' ? '确认删除' : partManager === 'add' ? '添加' : '确认改名'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      <div>
        <span className="text-secondary mb-1.5 block text-[12px] font-medium">计重类型</span>
        <SegmentedControl<CalcType>
          value={calcType}
          ariaLabel="计重类型"
          options={CALC_TYPES.map((value) => ({ value, label: CALC_TYPE_LABELS[value] }))}
          onChange={changeCalcType}
        />
      </div>

      {calcType === 'machine' ? (
        <div>
          <label htmlFor="log-weight" className="text-secondary mb-1.5 block text-[12px] font-medium">
            重量
          </label>
          <input
            id="log-weight"
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
            placeholder="输入重量"
            className="input-base h-11"
            aria-invalid={errors.length > 0 && !preview.ok ? 'true' : undefined}
          />
        </div>
      ) : calcType === 'barbell' ? (
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="log-base" className="text-secondary mb-1.5 block text-[12px] font-medium">
              空杆重量
            </label>
            <input
              id="log-base"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={baseWeight}
              onChange={(event) => setBaseWeight(event.target.value)}
              placeholder="可为 0"
              className="input-base h-11"
            />
          </div>
          <div>
            <label htmlFor="log-side" className="text-secondary mb-1.5 block text-[12px] font-medium">
              单边重量
            </label>
            <input
              id="log-side"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={sideWeight}
              onChange={(event) => setSideWeight(event.target.value)}
              placeholder="例如 12.5"
              className="input-base h-11"
            />
          </div>
          <p className="text-muted col-span-2 text-[11px] tabular-nums">
            总重 = 空杆 + 单边 × 2（空杆与单边可分别为 0）
          </p>
        </div>
      ) : (
        <div>
          <label htmlFor="log-side" className="text-secondary mb-1.5 block text-[12px] font-medium">
            单边重量
          </label>
          <input
            id="log-side"
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={sideWeight}
            onChange={(event) => setSideWeight(event.target.value)}
            placeholder="例如 7.5"
            className="input-base h-11"
          />
          <p className="text-muted mt-1 text-[11px] tabular-nums">总重 = 单边 × 2</p>
        </div>
      )}

      <div>
        <span className="text-secondary mb-1.5 block text-[12px] font-medium">单位</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="单位">
          {UNIT_PRESETS[calcType].map((preset) => (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={unitPreset === preset}
              onClick={() => changePartPreset(preset)}
              className={`h-9 rounded-full px-3.5 text-[13px] font-medium tabular-nums transition-colors duration-150 ${
                unitPreset === preset ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
              }`}
            >
              {preset}
            </button>
          ))}
          {calcType === 'machine' ? (
            <button
              type="button"
              role="radio"
              aria-checked={unitPreset === '__custom__'}
              onClick={() => changePartPreset('__custom__')}
              className={`h-9 rounded-full px-3.5 text-[13px] font-medium transition-colors duration-150 ${
                unitPreset === '__custom__' ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
              }`}
            >
              自定义
            </button>
          ) : null}
        </div>
        {calcType === 'machine' && unitPreset === '__custom__' ? (
          <input
            id="log-custom-unit"
            type="text"
            value={customUnit}
            onChange={(event) => setCustomUnit(event.target.value)}
            placeholder="输入单位，如 磅、格、块"
            aria-label="自定义单位"
            autoComplete="off"
            className="input-base mt-2"
          />
        ) : null}
        {calcType !== 'machine' ? (
          <p className="text-muted mt-1 text-[11px]">杠铃与哑铃仅支持 kg 或 lb；单位变化会开启新阶段。</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="log-date" className="text-secondary mb-1.5 block text-[12px] font-medium">
          训练日期
        </label>
        <input
          id="log-date"
          type="date"
          value={date}
          max={today}
          onChange={(event) => setDate(event.target.value)}
          className="input-base h-11"
        />
        <p className="text-muted mt-1 text-[11px]">
          默认今天；可改为更早的日期补录，不能晚于今天（<span className="tabular-nums">{today}</span>）。
        </p>
      </div>

      {/* 实时总重预览条 */}
      <div
        className="bg-subtle flex items-center justify-between rounded-xl px-3.5 py-2.5"
        data-testid="total-preview"
        aria-live="polite"
      >
        <span className="text-secondary text-[12px]">总重预览</span>
        {canPreview ? (
          <span className="text-primary text-[17px] font-bold tabular-nums" data-testid="preview-total">
            {formatWeightMilli(preview.totalMilli)}{' '}
            <span className="text-secondary text-[12px] font-medium">{normalizeUnit(unit)}</span>
          </span>
        ) : (
          <span className="text-muted text-[12px]">填写有效重量后显示</span>
        )}
      </div>

      {/* 副本模拟结果：维持 / 补录后的阶段变化 / 覆盖提示 */}
      {simulation && !simulationDismissed ? (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-[12px] leading-relaxed ${
            simulation.wouldBeMaintenance ? 'bg-amber-soft text-amber' : 'bg-subtle text-secondary'
          }`}
          data-testid="draft-simulation"
          aria-live="polite"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 flex-1">
              {simulation.summary}
            </p>
            <button
              type="button"
              onClick={() => setSimulationDismissed(true)}
              className="text-muted shrink-0 text-[11px]"
              aria-label="收起模拟提示"
            >
              收起
            </button>
          </div>
        </div>
      ) : null}

      {errors.length > 0 ? (
        <div role="alert" className="text-danger bg-danger-soft rounded-xl px-3.5 py-2.5 text-[12px] leading-relaxed" data-testid="form-errors">
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={14} strokeWidth={1.9} className="mt-0.5 shrink-0" aria-hidden="true" />
            <ul className="space-y-0.5">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={saving}
        className="btn-primary flex h-12 w-full items-center justify-center gap-1.5 rounded-xl text-[14px] font-semibold disabled:opacity-60"
        data-testid="submit-log"
      >
        <Check size={16} strokeWidth={2} aria-hidden="true" />
        {saving
          ? '保存中…'
          : mode === 'create-exercise'
            ? '保存动作'
            : mode === 'edit-log'
              ? '保存修改'
              : exercise && exercise.logs.length === 0
                ? '记录首次重量'
                : '保存记录'}
      </button>

      <ConfirmDialog
        open={pendingOverwrite !== null}
        title="该日期已有记录，是否覆盖？"
        description={
          pendingOverwrite ? (
            <div className="space-y-2.5" data-testid="overwrite-compare">
              <p className="text-primary text-[12px] font-medium">
                {pendingOverwrite.existing.date} 已有不同记录。确认后将原位修改并保留原日志 ID，取消则不做任何修改。
              </p>
              <div className="bg-subtle rounded-xl p-2.5">
                <div className="text-muted mb-1 text-[11px]">原值</div>
                <div className="text-primary text-[12px] tabular-nums" data-testid="overwrite-original">
                  {describeLogForConfirm(pendingOverwrite.existing)}
                </div>
                <div className="text-muted mt-1 text-[11px]">
                  明细：{formulaCompact(pendingOverwrite.existing)}（{formulaLong(pendingOverwrite.existing)}）
                </div>
              </div>
              <div className="bg-green-soft rounded-xl p-2.5">
                <div className="text-muted mb-1 text-[11px]">新值</div>
                <div className="text-primary text-[12px] tabular-nums" data-testid="overwrite-incoming">
                  {describeLogForConfirm(pendingOverwrite.incoming)}
                </div>
                <div className="text-muted mt-1 text-[11px]">
                  明细：{formulaCompact(pendingOverwrite.incoming)}（{formulaLong(pendingOverwrite.incoming)}）
                </div>
              </div>
            </div>
          ) : null
        }
        confirmLabel="确认覆盖"
        cancelLabel="取消"
        busy={saving}
        onCancel={() => setPendingOverwrite(null)}
        onConfirm={confirmOverwrite}
      />
    </form>
  );
}

/** 编辑动作：只改名称与部位（重量走日志） */
export function EditActionForm({
  data,
  exercise,
  onCommit,
  onDone,
}: {
  data: AppData;
  exercise: Exercise;
  onCommit: (nextData: AppData) => boolean;
  onDone: () => void;
}) {
  const [name, setName] = useState(exercise.name);
  const [bodyPart, setBodyPart] = useState(exercise.bodyPart);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  function submit() {
    if (savingRef.current) return;
    setError('');
    const result = renameExercise(data, exercise.id, name, bodyPart);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (onCommit(result.data)) onDone();
      else setError('保存失败：无法写入本地存储，或本地原始数据校验异常触发了写入保护；原值未被覆盖');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-4 pb-1"
    >
      <div>
        <label htmlFor="edit-action-name" className="text-secondary mb-1.5 block text-[12px] font-medium">
          动作名称
        </label>
        <input
          id="edit-action-name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="input-base"
          autoComplete="off"
        />
      </div>
      <div>
        <label htmlFor="edit-action-part" className="text-secondary mb-1.5 block text-[12px] font-medium">
          所属部位
        </label>
        <select
          id="edit-action-part"
          value={bodyPart}
          onChange={(event) => setBodyPart(event.target.value)}
          className="input-base appearance-none"
        >
          {data.bodyParts.map((part) => (
            <option key={part} value={part}>
              {part}
            </option>
          ))}
        </select>
        <p className="text-muted mt-1 text-[11px]">编辑动作只修改名称与部位；重量与计重类型请在训练记录中调整。</p>
      </div>
      {error ? (
        <p role="alert" className="text-danger text-[12px]">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={saving}
        className="btn-primary h-12 w-full rounded-xl text-[14px] font-semibold disabled:opacity-60"
      >
        {saving ? '保存中…' : '保存动作'}
      </button>
    </form>
  );
}

/** 兜底导出：防止未使用的导入告警 */
export const __logFormHelpers = { logToFormValues };
