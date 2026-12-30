import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { AppData, CalcType, EffortLevel, Exercise, SetEntry, TrainingType, WorkoutLog } from '../types';
import {
  CALC_TYPE_LABELS,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  weightToInputs,
} from '../utils/weight';
import {
  EFFORT_LABELS,
  EFFORT_LEVELS,
  addBodyPart,
  createExercise,
  deleteBodyPart,
  deriveDaySummary,
  renameBodyPart,
  renameExercise,
  rescheduleLog,
  saveLog,
  simulateLogDraft,
  updateSetEntry,
  type SaveLogResult,
} from '../utils/workout';
import {
  TRAINING_TYPES,
  TRAINING_TYPE_LABELS,
  formatDurationInput,
  getEntryTrainingType,
  getLogTrainingType,
  getTrainingType,
  parseDurationInput,
  usesWeight,
} from '../utils/trainingTypes';
import { currentGoalOf, describeGoalRule, endGoal, goalIncompatibleWithType } from '../utils/goals';
import { validateTrainingDate } from '../utils/date';
import { ConfirmDialog } from './Sheet';
import { useWeightInput, WeightFields, WeightPreview } from './WeightFields';

export type LogFormMode = 'create-exercise' | 'edit-log' | 'edit-entry';

export interface FormInitialValues {
  name?: string;
  bodyPart?: string;
  trainingType?: TrainingType;
  calcType?: CalcType;
  unit?: string;
  weight?: string;
  baseWeight?: string;
  sideWeight?: string;
  date?: string;
  feeling?: EffortLevel;
  reps?: string;
  durationSec?: string;
  setCount?: number;
}

export interface LogCommitInfo {
  mode: LogFormMode;
  exerciseId: string;
  logId: string;
  outcome: 'created' | 'updated' | 'overwritten';
  bodyPart: string;
  /** 仅修正日期的整日改期（保留各组并整体重算） */
  rescheduled?: boolean;
  /** edit-entry 模式对应的组 ID（供编辑后撤销恢复原值） */
  entryId?: string | null;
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
  const type = getLogTrainingType(log);
  if (!usesWeight(type)) {
    const single = log.entries && log.entries.length === 1 ? log.entries[0] : undefined;
    return {
      trainingType: type,
      calcType: 'machine',
      unit: 'kg',
      date: log.date,
      feeling: single?.feeling,
      reps: single?.reps !== undefined ? String(single.reps) : '',
      durationSec: single?.durationSec !== undefined ? formatDurationInput(single.durationSec) : '',
    };
  }
  const summaryFeeling = log.entries && log.entries.length > 0
    ? deriveDaySummary(log).representative.feeling ?? undefined
    : undefined;
  const single = log.entries && log.entries.length === 1 ? log.entries[0] : undefined;
  const singleReps = single && single.reps !== undefined ? String(single.reps) : '';
  const values: FormInitialValues = {
    trainingType: type,
    calcType: log.calcType ?? 'machine',
    unit: log.unit ?? 'kg',
    date: log.date,
    ...weightToInputs(log),
    feeling: summaryFeeling,
    reps: singleReps,
  };
  return values;
}

function describeLogForConfirm(log: WorkoutLog): string {
  const formula =
    log.calcType === 'machine' || log.calcType === undefined
      ? '固定器械'
      : log.calcType === 'barbell'
        ? `空杆 ${formatWeightMilli(Math.round((log.baseWeight ?? 0) * 1000))} + 单边 ${formatWeightMilli(
            Math.round((log.sideWeight ?? 0) * 1000),
          )} × 2`
        : `单边 ${formatWeightMilli(Math.round((log.sideWeight ?? 0) * 1000))} × 2`;
  const repFeeling =
    log.entries && log.entries.length > 0 ? deriveDaySummary(log).representative.feeling : null;
  const feelText = repFeeling ? ` · ${EFFORT_LABELS[repFeeling]}` : '';
  const calcLabel = log.trainingType === 'bodyweight' ? '自重' : log.trainingType === 'timed' ? '计时' : CALC_TYPE_LABELS[log.calcType ?? 'machine'];
  if (!log.calcType || log.totalWeight === undefined) {
    return `${log.date} · ${calcLabel}`;
  }
  return `${log.date} · ${calcLabel} · ${formula} · 总重 ${formatWeightMilli(
    Math.round(log.totalWeight * 1000),
  )} ${log.unit}${feelText}`;
}

function entryToFormValues(entry: SetEntry, date: string): FormInitialValues {
  const type = getEntryTrainingType(entry);
  return {
    trainingType: type,
    calcType: entry.calcType ?? 'machine',
    unit: entry.unit ?? 'kg',
    date,
    ...weightToInputs(entry),
    feeling: entry.feeling,
    reps: entry.reps !== undefined ? String(entry.reps) : '',
    durationSec: entry.durationSec !== undefined ? formatDurationInput(entry.durationSec) : '',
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
    return { calcType: 'machine', unit: 'kg', setCount: 1 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [name, setName] = useState(baseValues.name ?? '');
  const [bodyPart, setBodyPart] = useState(
    baseValues.bodyPart && data.bodyParts.includes(baseValues.bodyPart)
      ? baseValues.bodyPart
      : data.bodyParts[0] ?? '',
  );
  const weightInput = useWeightInput(baseValues);
  const { calcType, unit, values, preview } = weightInput;
  const { weight, baseWeight, sideWeight } = values;
  const [trainingType, setTrainingType] = useState<TrainingType>(
    baseValues.trainingType ??
      (mode === 'create-exercise'
        ? 'weighted'
        : editingLog
          ? getLogTrainingType(editingLog)
          : editingEntry
            ? getEntryTrainingType(editingEntry)
            : 'weighted'),
  );
  const weightBased = usesWeight(trainingType);
  const timed = trainingType === 'timed';
  const [durationText, setDurationText] = useState<string>(baseValues.durationSec ?? '');
  const [date, setDate] = useState(baseValues.date ?? getToday());
  const isEditMode = mode === 'edit-log' || mode === 'edit-entry';
  const initialFeeling: EffortLevel | undefined = isEditMode ? baseValues.feeling : undefined;
  const [repsText, setRepsText] = useState<string>(baseValues.reps ?? '');
  const [setCount, setSetCount] = useState<number>(baseValues.setCount ?? 1);

  function changeTrainingType(next: TrainingType) {
    if (isEditMode || next === trainingType) return;
    setTrainingType(next);
    if (next === 'assisted') weightInput.changeCalcType('machine');
    if (next !== 'timed') setDurationText('');
    setErrors([]);
  }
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

  const today = getToday();
  useEffect(() => {
    setSimulationDismissed(false);
    setErrors([]);
  }, [date, calcType, unit, weight, baseWeight, sideWeight, setCount, repsText]);

  const simulation = useMemo(() => {
    if (!weightBased) return null;
    if (mode !== 'edit-log' || !exerciseId || !logId) return null;
    if (!validateTrainingDate(date, today).ok || !preview.ok) return null;
    return simulateLogDraft(data, {
      exerciseId, logId, date, calcType, unit,
      values: { weight, baseWeight, sideWeight },
      today, feeling: initialFeeling, setCount: 1,
    });
  }, [weightBased, mode, data, exerciseId, logId, date, calcType, unit, weight, baseWeight, sideWeight, today, preview.ok, initialFeeling]);

  function parseOptionalDuration(): { ok: true; value: number | undefined } | { ok: false; error: string } {
    const trimmed = durationText.trim();
    if (trimmed === '') return { ok: true, value: undefined };
    const parsed = parseDurationInput(trimmed);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return { ok: true, value: parsed.value };
  }

  function parseOptionalReps(): { ok: true; value: number | undefined } | { ok: false; error: string } {
    const trimmed = repsText.trim();
    if (trimmed === '') return { ok: true, value: undefined };
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: '次数必须是大于等于 1 的整数' };
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n < 1) return { ok: false, error: '次数必须是大于等于 1 的整数' };
    return { ok: true, value: n };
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

  function submit(selectedFeeling: EffortLevel, confirmedLog?: WorkoutLog) {
    if (savingRef.current) return;
    setErrors([]);
    const todayNow = getToday();
    const repsCheck = parseOptionalReps();
    if (!repsCheck.ok) {
      setErrors([repsCheck.error]);
      return;
    }
    const durationCheck = parseOptionalDuration();
    if (!durationCheck.ok) {
      setErrors([durationCheck.error]);
      return;
    }
    const repsValue = timed ? undefined : repsCheck.value;
    const durationValue = timed ? durationCheck.value : undefined;

    if (mode === 'create-exercise') {
      savingRef.current = true;
      setSaving(true);
      try {
        const result = createExercise(
          data,
          {
            name,
            bodyPart,
            trainingType,
            calcType: trainingType === 'assisted' ? 'machine' : calcType,
            unit: weightBased ? unit : trainingType === 'bodyweight' ? '次' : '秒',
            values: weightBased ? values : {},
            date,
            today: todayNow,
            feeling: selectedFeeling,
            reps: repsValue,
            durationSec: durationValue,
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
          calcType: trainingType === 'assisted' ? 'machine' : calcType,
          unit,
          values: weightBased ? values : {},
          feeling: selectedFeeling,
          reps: repsValue,
          durationSec: durationValue,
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
          entryId: entryId ?? null,
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }

    if (!editingLog || !logId) {
      setErrors(['要编辑的记录不存在']);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      // 仅修正日期：与替换整日内容分开，保留当天全部组次/体感，移到新日期后整体重算
      const baseType = baseValues.trainingType ?? getLogTrainingType(editingLog);
      const baseCalc = baseType === 'assisted' ? 'machine' : baseValues.calcType ?? 'machine';
      const baseUnit = baseValues.unit ?? 'kg';
      const trim = (value: string | undefined) => (value ?? '').trim();
      const contentSame =
        trainingType === baseType &&
        (!usesWeight(baseType) ||
          (calcType === baseCalc &&
            unit === baseUnit &&
            trim(weight) === trim(baseValues.weight) &&
            trim(baseWeight) === trim(baseValues.baseWeight) &&
            trim(sideWeight) === trim(baseValues.sideWeight))) &&
        (timed ? trim(durationText) === trim(baseValues.durationSec) : trim(repsText) === trim(baseValues.reps)) &&
        (selectedFeeling === baseValues.feeling || baseValues.feeling === undefined);
      if (contentSame && date !== editingLog.date) {
        const moved = rescheduleLog(data, exerciseId, logId, date, todayNow);
        if (!moved.ok) {
          setErrors([moved.error]);
          return;
        }
        persistSuccess(moved.data, {
          mode,
          exerciseId,
          logId: moved.log.id,
          outcome: 'updated',
          bodyPart: exercise?.bodyPart ?? bodyPart,
          rescheduled: true,
        });
        return;
      }
      const result: SaveLogResult = saveLog(data, {
        exerciseId,
        logId,
        date,
        trainingType,
        calcType: trainingType === 'assisted' ? 'machine' : calcType,
        unit,
        values: weightBased ? values : {},
        today: todayNow,
        feeling: selectedFeeling,
        reps: repsValue,
        durationSec: durationValue,
        setCount: 1,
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
      // 整日编辑会把多组替换成一组，必须明确确认。单组编辑不受影响。
      if ((editingLog.entries?.length ?? 0) > 1 && confirmedLog !== editingLog) {
        setPendingOverwrite({ existing: editingLog, incoming: result.log, feeling: selectedFeeling });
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
    if (!pendingOverwrite) return;
    setPendingOverwrite(null);
    submit(pendingOverwrite.feeling, pendingOverwrite.existing);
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
        {mode === 'create-exercise' ? '添加动作' : mode === 'edit-log' ? '编辑训练记录' : '编辑单组'}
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

      {mode === 'create-exercise' ? (
        <div>
          <span className="text-secondary mb-1.5 block text-[12px] font-medium">训练类型</span>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="训练类型">
            {TRAINING_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                data-testid={`form-training-type-${type}`}
                aria-pressed={trainingType === type}
                onClick={() => changeTrainingType(type)}
                className={`h-10 rounded-lg text-[12px] font-medium ${
                  trainingType === type ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
                }`}
              >
                {TRAINING_TYPE_LABELS[type]}
              </button>
            ))}
          </div>
          <p className="text-muted mt-1 text-[11px] leading-relaxed">
            {trainingType === 'weighted'
              ? '固定器械、杠铃或哑铃总重，次数选填。新手默认普通负重，可随时切换。'
              : trainingType === 'bodyweight'
                ? '只记次数，不出现虚构的 0 kg；可只记组和体感。'
                : trainingType === 'assisted'
                  ? '同一台器械的辅助量与次数，始终写明「辅助」，不与自重相减推算实际负荷。'
                  : '每组时长，精确到秒；可填写秒数或「分:秒」，时长可留空。'}
          </p>
        </div>
      ) : (
        <p className="text-secondary text-[12px]" data-testid="form-training-type-readonly">
          训练类型：{TRAINING_TYPE_LABELS[trainingType]}（历史记录保留原含义）
        </p>
      )}

      {weightBased ? (
        <WeightFields
          input={weightInput}
          invalid={errors.length > 0 && !preview.ok}
          trainingType={trainingType === 'assisted' ? 'assisted' : 'weighted'}
        />
      ) : null}

      {/* 可选：组数 / 单组次数或时长（体感直接并入底部三个保存按钮） */}
      <div className="grid grid-cols-2 gap-2.5">
        {mode === 'create-exercise' ? (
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

        {timed ? (
          <div className={mode === 'create-exercise' ? '' : 'col-span-2'}>
            <label htmlFor="log-duration" className="text-secondary mb-1.5 block text-[12px] font-medium">
              每组时长（秒或分:秒，选填）
            </label>
            <input
              id="log-duration"
              data-testid="log-duration"
              type="text"
              inputMode="text"
              value={durationText}
              onChange={(event) => setDurationText(event.target.value)}
              placeholder="如 60 或 1:05，可留空"
              className="input-base h-9 min-h-[36px]"
            />
          </div>
        ) : (
          <div className={mode === 'create-exercise' ? '' : 'col-span-2'}>
            <label htmlFor="log-reps" className="text-secondary mb-1.5 block text-[12px] font-medium">
              {trainingType === 'bodyweight' ? '每组次数（选填）' : '单组次数（选填）'}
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
        )}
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
        </div>
      ) : null}

      {weightBased ? <WeightPreview preview={preview} /> : null}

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
                : '选择体感并保存修改'}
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
        title="替换整天的训练记录？"
        description={
          pendingOverwrite ? (
            <div className="space-y-2.5" data-testid="overwrite-compare">
              <p className="text-primary text-[12px] font-medium">
                确认后将用 1 组替换 {pendingOverwrite.existing.date} 的全部 {pendingOverwrite.existing.entries?.length} 组。只需修改一组时，请取消并点击该组旁的编辑按钮。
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

/** 编辑动作：名称、部位与训练类型（重量走日志） */
export function EditActionForm({
  data,
  exercise,
  today,
  onCommit,
  onDone,
}: {
  data: AppData;
  exercise: Exercise;
  today: string;
  onCommit: (nextData: AppData) => boolean;
  onDone: () => void;
}) {
  const [name, setName] = useState(exercise.name);
  const [bodyPart, setBodyPart] = useState(exercise.bodyPart);
  const [trainingType, setTrainingType] = useState<TrainingType>(getTrainingType(exercise));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState(false);
  const savingRef = useRef(false);
  const currentGoal = currentGoalOf(exercise);
  const needsGoalConfirm =
    trainingType !== getTrainingType(exercise) &&
    currentGoal !== null &&
    goalIncompatibleWithType(currentGoal, trainingType);

  function commit(forceEndGoal: boolean) {
    if (savingRef.current) return;
    setError('');
    const result = renameExercise(data, exercise.id, name, bodyPart, trainingType);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    let nextData = result.data;
    if (forceEndGoal) {
      const target = nextData.exercises.find((ex) => ex.id === exercise.id);
      if (target) {
        const ended = endGoal(target, currentGoal?.id ?? '', today);
        if (ended) {
          nextData = { ...nextData, exercises: nextData.exercises.map((ex) => (ex.id === exercise.id ? ended : ex)) };
        }
      }
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (onCommit(nextData)) onDone();
      else setError('保存失败：无法写入本地存储，或本地原始数据校验异常触发了写入保护；原值未被覆盖');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function submit() {
    if (needsGoalConfirm) {
      setPendingSwitch(true);
      return;
    }
    commit(false);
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
      </div>
      <div>
        <span className="text-secondary mb-1.5 block text-[12px] font-medium">训练类型</span>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="训练类型">
          {TRAINING_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              data-testid={`edit-action-type-${type}`}
              aria-pressed={trainingType === type}
              onClick={() => {
                setTrainingType(type);
                setError('');
              }}
              className={`h-10 rounded-lg text-[12px] font-medium ${
                trainingType === type ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
              }`}
            >
              {TRAINING_TYPE_LABELS[type]}
            </button>
          ))}
        </div>
        <p className="text-muted mt-1 text-[11px] leading-relaxed">
          新类型从确认后开始使用，历史记录保留原含义。改变动作实质或更换不可比器械时建议另建动作；自重与负重引体分开看，辅助量不能与自重相减推算实际负荷。
        </p>
        {needsGoalConfirm ? (
          <p className="text-amber mt-1 text-[11px] leading-relaxed" data-testid="goal-conflict-note">
            切换训练类型前需要确认结束当前目标「{describeGoalRule(currentGoal)}」。
          </p>
        ) : null}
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
      <ConfirmDialog
        open={pendingSwitch}
        title="切换训练类型并结束原目标？"
        description={
          currentGoal ? (
            <div className="text-[12px] leading-relaxed">
              将把训练类型改为「{TRAINING_TYPE_LABELS[trainingType]}」，并结束不兼容的当前目标「{describeGoalRule(currentGoal)}」。历史训练日和原目标仍可查看，新类型的记录从现在开始。
            </div>
          ) : null
        }
        confirmLabel="确认切换"
        cancelLabel="取消"
        busy={saving}
        onCancel={() => setPendingSwitch(false)}
        onConfirm={() => {
          setPendingSwitch(false);
          commit(true);
        }}
      />
    </form>
  );
}

/** 兜底导出：防止未使用的导入告警 */
export const __logFormHelpers = { logToFormValues };
