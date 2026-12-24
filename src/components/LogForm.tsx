import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { AppData, CalcType, EffortLevel, Exercise, SetEntry, WorkoutLog } from '../types';
import {
  CALC_TYPES,
  CALC_TYPE_LABELS,
  UNIT_PRESETS,
  buildLogFields,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  normalizeUnit,
  weightToMilli,
  type WeightStringValues,
} from '../utils/weight';
import {
  EFFORT_LABELS,
  EFFORT_LEVELS,
  addBodyPart,
  appendSetsToDay,
  createExercise,
  deleteBodyPart,
  deriveDaySummary,
  renameBodyPart,
  renameExercise,
  saveLog,
  simulateLogDraft,
  sortLogsAsc,
  updateSetEntry,
  type SaveLogResult,
} from '../utils/workout';
import { validateTrainingDate } from '../utils/date';
import { ConfirmDialog } from './Sheet';
import { SegmentedControl } from './SegmentedControl';

export type LogFormMode = 'create-exercise' | 'update-weight' | 'edit-log' | 'edit-entry';

export interface FormInitialValues {
  name?: string;
  bodyPart?: string;
  calcType?: CalcType;
  unit?: string;
  weight?: string;
  baseWeight?: string;
  sideWeight?: string;
  date?: string;
  feeling?: EffortLevel;
  reps?: string;
  setCount?: number;
}

export interface LogCommitInfo {
  mode: LogFormMode;
  exerciseId: string;
  logId: string;
  outcome: 'created' | 'updated' | 'overwritten' | 'first' | 'appended';
  bodyPart: string;
  addedEntryIds?: string[];
  feedbackMessage?: string;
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
  /** edit-log / edit-entry 模式必填；其他模式为 null */
  logId: string | null;
  /** edit-entry 模式必填 */
  entryId?: string | null;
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
  const summaryFeeling = log.entries && log.entries.length > 0
    ? deriveDaySummary(log).representative.feeling ?? undefined
    : undefined;
  const singleReps =
    log.entries && log.entries.length === 1 && log.entries[0].reps !== undefined
      ? String(log.entries[0].reps)
      : '';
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
    feeling: summaryFeeling,
    reps: singleReps,
  };
  return values;
}

function describeLogForConfirm(log: WorkoutLog): string {
  const formula =
    log.calcType === 'machine'
      ? '固定器械'
      : log.calcType === 'barbell'
        ? `空杆 ${formatWeightMilli(Math.round((log.baseWeight ?? 0) * 1000))} + 单边 ${formatWeightMilli(
            Math.round((log.sideWeight ?? 0) * 1000),
          )} × 2`
        : `单边 ${formatWeightMilli(Math.round((log.sideWeight ?? 0) * 1000))} × 2`;
  const repFeeling =
    log.entries && log.entries.length > 0 ? deriveDaySummary(log).representative.feeling : null;
  const feelText = repFeeling ? ` · ${EFFORT_LABELS[repFeeling]}` : '';
  return `${log.date} · ${CALC_TYPE_LABELS[log.calcType]} · ${formula} · 总重 ${formatWeightMilli(
    Math.round(log.totalWeight * 1000),
  )} ${log.unit}${feelText}`;
}

/**
 * 录入/编辑表单：
 * - 所有输入都在本地副本上模拟保存（simulateLogDraft），实时展示“将记为一次维持”或补录后的阶段变化；
 * - 目标日已有不同记录时展示原值/新值二次确认，确认后原位修改并保留原日志 ID；
 * - 历史记录改期冲突时阻止保存并提示；
 * - 提交期间防重复提交，只有持久化成功后才通知完成。
 */
function entryToFormValues(entry: SetEntry, date: string): FormInitialValues {
  return {
    calcType: entry.calcType,
    unit: entry.unit,
    date,
    weight: entry.calcType === 'machine' ? formatWeightMilli(weightToMilli(entry.totalWeight)) : undefined,
    baseWeight:
      entry.calcType === 'barbell' && entry.baseWeight !== undefined
        ? formatWeightMilli(weightToMilli(entry.baseWeight))
        : undefined,
    sideWeight:
      entry.calcType !== 'machine' && entry.sideWeight !== undefined
        ? formatWeightMilli(weightToMilli(entry.sideWeight))
        : undefined,
    feeling: entry.feeling,
    reps: entry.reps !== undefined ? String(entry.reps) : '',
  };
}

export function LogForm({
  data,
  mode,
  exerciseId,
  logId,
  entryId = null,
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
  const editingEntry =
    mode === 'edit-entry' && editingLog && entryId
      ? editingLog.entries?.find((entry) => entry.id === entryId)
      : undefined;

  const baseValues = useMemo<FormInitialValues>(() => {
    if (initial) return initial;
    if (mode === 'edit-entry' && editingEntry && editingLog) {
      return entryToFormValues(editingEntry, editingLog.date);
    }
    if (mode === 'edit-log' && editingLog) return logToFormValues(editingLog);
    if (mode === 'update-weight' && exercise) {
      const sorted = sortLogsAsc(exercise.logs);
      const latest = sorted[sorted.length - 1];
      if (latest) {
        const lastEntry =
          latest.entries && latest.entries.length > 0
            ? latest.entries[latest.entries.length - 1]
            : null;
        if (lastEntry) {
          return { ...entryToFormValues(lastEntry, getToday()), feeling: undefined, reps: '', setCount: 1 };
        }
        return { ...logToFormValues(latest), date: getToday(), setCount: 1 };
      }
      return { calcType: exercise.defaultCalcType, unit: exercise.defaultUnit, setCount: 1 };
    }
    return { calcType: 'machine', unit: 'kg', setCount: 1 };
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
  const isEditMode = mode === 'edit-log' || mode === 'edit-entry';
  const initialFeeling: EffortLevel | undefined = isEditMode ? baseValues.feeling : undefined;
  const [repsText, setRepsText] = useState<string>(baseValues.reps ?? '');
  const [setCount, setSetCount] = useState<number>(baseValues.setCount ?? 1);
  const [sameDayAction, setSameDayAction] = useState<'append' | 'overwrite'>('append');
  const [errors, setErrors] = useState<string[]>([]);
  const [simulationDismissed, setSimulationDismissed] = useState(false);
  const [pendingOverwrite, setPendingOverwrite] = useState<{
    existing: WorkoutLog;
    incoming: WorkoutLog;
    feeling: EffortLevel;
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
  const targetDayLog = exercise ? exercise.logs.find((log) => log.date === date) ?? null : null;
  const isTodayAppendEligible = mode === 'update-weight' && date === today && targetDayLog !== null;
  const willAppendToday = isTodayAppendEligible && sameDayAction === 'append';

  // 任何会影响模拟结果的输入变化后，重新展示之前被收起的模拟提示
  useEffect(() => {
    setSimulationDismissed(false);
  }, [date, calcType, unitPreset, customUnit, weight, baseWeight, sideWeight, setCount, sameDayAction]);

  const values: WeightStringValues = { weight, baseWeight, sideWeight };

  // 实时总重预览
  const preview = useMemo(() => buildLogFields(calcType, unit, values), [calcType, unit, weight, baseWeight, sideWeight]); // eslint-disable-line react-hooks/exhaustive-deps

  // 副本模拟：仅在非 edit-entry 且非同日追加模式下运行原有模拟
  const simulation = useMemo(() => {
    if (mode === 'create-exercise' || mode === 'edit-entry' || willAppendToday || !exerciseId) return null;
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
      feeling: initialFeeling,
      setCount,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, mode, exerciseId, logId, date, calcType, unit, weight, baseWeight, sideWeight, today, willAppendToday, initialFeeling, setCount]);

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

  function parseOptionalReps(): { ok: true; value: number | undefined } | { ok: false; error: string } {
    const trimmed = repsText.trim();
    if (trimmed === '') return { ok: true, value: undefined };
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: '次数必须是大于等于 1 的整数' };
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < 1) return { ok: false, error: '次数必须是大于等于 1 的整数' };
    return { ok: true, value: n };
  }

  function buildFormInput(todayNow: string, selectedFeeling: EffortLevel, reps?: number) {
    return {
      date,
      calcType,
      unit,
      values,
      today: todayNow,
      feeling: selectedFeeling,
      reps,
      setCount: mode === 'edit-log' || mode === 'edit-entry' ? 1 : setCount,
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

  function submit(selectedFeeling: EffortLevel) {
    if (savingRef.current) return;
    setErrors([]);
    const todayNow = getToday();
    const repsCheck = parseOptionalReps();
    if (!repsCheck.ok) {
      setErrors([repsCheck.error]);
      return;
    }

    if (mode === 'create-exercise') {
      savingRef.current = true;
      setSaving(true);
      try {
        const result = createExercise(
          data,
          {
            name,
            bodyPart,
            calcType,
            unit,
            values,
            date,
            today: todayNow,
            feeling: selectedFeeling,
            reps: repsCheck.value,
            setCount,
          },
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

    // 编辑单组 SetEntry
    if (mode === 'edit-entry') {
      if (!logId || !entryId) {
        setErrors(['要编辑的组记录不存在']);
        return;
      }
      savingRef.current = true;
      setSaving(true);
      try {
        const result = updateSetEntry(data, {
          exerciseId,
          logId,
          entryId,
          calcType,
          unit,
          values,
          feeling: selectedFeeling,
          reps: repsCheck.value,
        });
        if (!result.ok) {
          setErrors(result.errors);
          return;
        }
        persistSuccess(result.data, {
          mode,
          exerciseId,
          logId: result.log.id,
          outcome: 'updated',
          bodyPart: exercise?.bodyPart ?? bodyPart,
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }

    // 今日换重量/加组：默认追加为今日新组，不覆盖已有热身/主力组
    if (mode === 'update-weight' && date === todayNow && targetDayLog && sameDayAction === 'append') {
      savingRef.current = true;
      setSaving(true);
      try {
        const appended = appendSetsToDay(
          data,
          {
            exerciseId,
            date,
            calcType,
            unit,
            values,
            today: todayNow,
            feeling: selectedFeeling,
            reps: repsCheck.value,
            count: setCount,
          },
          (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
        );
        if (appended.status === 'error') {
          setErrors(appended.errors);
          return;
        }
        persistSuccess(appended.data, {
          mode,
          exerciseId,
          logId: appended.log.id,
          outcome: 'appended',
          bodyPart: exercise?.bodyPart ?? bodyPart,
          addedEntryIds: appended.addedEntryIds,
          feedbackMessage: appended.feedbackMessage,
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const result: SaveLogResult = saveLog(data, {
        exerciseId,
        logId: logId ?? undefined,
        ...buildFormInput(todayNow, selectedFeeling, repsCheck.value),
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
        setPendingOverwrite({ existing: result.existing, incoming: result.incoming, feeling: selectedFeeling });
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
      const repsCheck = parseOptionalReps();
      const result = saveLog(data, {
        exerciseId,
        logId: logId ?? undefined,
        ...buildFormInput(todayNow, pendingOverwrite.feeling, repsCheck.ok ? repsCheck.value : undefined),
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

      {/* 可选：组数 / 单组次数（体感直接并入底部三个保存按钮） */}
      <div className="grid grid-cols-2 gap-2.5">
        {mode === 'create-exercise' || mode === 'update-weight' ? (
          <div>
            <span className="text-secondary mb-1.5 block text-[12px] font-medium">组数</span>
            <div className="flex items-center gap-1" role="group" aria-label="组数">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={setCount === n}
                  data-testid={`form-set-count-${n}`}
                  onClick={() => setSetCount(n)}
                  className={`h-9 flex-1 rounded-lg text-[12px] font-medium tabular-nums transition-colors ${
                    setCount === n ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
                  }`}
                >
                  ×{n}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className={mode === 'create-exercise' || mode === 'update-weight' ? '' : 'col-span-2'}>
          <label htmlFor="log-reps" className="text-secondary mb-1.5 block text-[12px] font-medium">
            单组次数（选填）
          </label>
          <input
            id="log-reps"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={repsText}
            onChange={(event) => setRepsText(event.target.value)}
            placeholder="如 10"
            className="input-base h-9 min-h-[36px]"
          />
        </div>
      </div>

      {mode !== 'edit-entry' ? (
        <div className="space-y-2">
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
          {isTodayAppendEligible ? (
            <div className="space-y-1.5" data-testid="same-day-action-group">
              <SegmentedControl<'append' | 'overwrite'>
                value={sameDayAction}
                ariaLabel="今日已有记录时的保存方式"
                options={[
                  { value: 'append', label: '追加为新一组' },
                  { value: 'overwrite', label: '覆盖今日原记录' },
                ]}
                onChange={setSameDayAction}
              />
              {willAppendToday ? (
                <p className="text-secondary text-[11px] leading-relaxed">
                  今日已有{' '}
                  <span className="tabular-nums">
                    {targetDayLog?.entries ? targetDayLog.entries.length : 1}
                  </span>{' '}
                  组记录；保存后将按顺序追加{' '}
                  <span className="tabular-nums">{setCount}</span> 组，并自动重算当日主力重量。
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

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

      {/* 底部统一为三个体感保存按钮：点哪个直接以该体感保存/追加/修改 */}
      <div className="space-y-1.5" data-testid="submit-feeling-group">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-secondary font-medium">
            {saving
              ? '保存中…'
              : mode === 'create-exercise'
                ? '选择体感并保存动作'
                : isEditMode
                  ? '选择体感并保存修改'
                  : exercise && exercise.logs.length === 0
                    ? '选择体感并记录首次重量'
                    : willAppendToday
                      ? `选择体感并追加${setCount > 1 ? ` ${setCount} 组` : '为今日新组'}`
                      : '选择体感并保存记录'}
          </span>
          {isEditMode && initialFeeling !== undefined ? (
            <span className="text-muted">原体感：{EFFORT_LABELS[initialFeeling]}</span>
          ) : null}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {EFFORT_LEVELS.map((level) => {
            const hasInitial = isEditMode && initialFeeling !== undefined;
            const isCurrent = hasInitial && initialFeeling === level;
            const subText = isCurrent
              ? '原体感'
              : level === 'easy'
                ? '有余力'
                : level === 'good'
                  ? '主力正好'
                  : '近变形';
            let buttonClass = 'bg-surface border-subtle card-press border';
            let titleClass =
              level === 'easy'
                ? 'text-green'
                : level === 'hard'
                  ? 'text-danger'
                  : 'text-primary';
            let subClass = 'text-muted';

            if (hasInitial) {
              if (isCurrent) {
                if (level === 'easy') {
                  buttonClass = 'bg-green-soft border-green-soft card-press border';
                  titleClass = 'text-green';
                  subClass = 'text-green opacity-80';
                } else if (level === 'hard') {
                  buttonClass = 'bg-danger-soft border-danger card-press border';
                  titleClass = 'text-danger';
                  subClass = 'text-danger opacity-80';
                } else {
                  buttonClass = 'btn-primary';
                  titleClass = '';
                  subClass = 'opacity-80';
                }
              }
            } else if (level === 'good') {
              buttonClass = 'btn-primary';
              titleClass = '';
              subClass = 'opacity-80';
            }

            return (
              <button
                key={level}
                type="button"
                disabled={saving}
                aria-pressed={hasInitial ? isCurrent : undefined}
                data-testid={`form-feel-${level}`}
                onClick={() => submit(level)}
                className={`flex h-12 flex-col items-center justify-center rounded-xl leading-tight disabled:opacity-60 ${buttonClass}`}
              >
                <span className={`text-[13px] font-semibold ${titleClass}`}>
                  {EFFORT_LABELS[level]}
                </span>
                <span className={`text-[10px] ${subClass}`}>{subText}</span>
              </button>
            );
          })}
        </div>
      </div>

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
