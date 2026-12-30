import { useMemo, useState } from 'react';
import type { CalcType, DerivedExercise, Exercise, TrainingGoal, TrainingType } from '../types';
import {
  TRAINING_TYPE_DESCRIPTIONS,
  TRAINING_TYPE_LABELS,
  formatDuration,
  formatDurationInput,
  getTrainingType,
  parseDurationInput,
  usesWeight,
} from '../utils/trainingTypes';
import {
  activeGoalOf,
  currentGoalOf,
  describeGoalProgress,
  describeGoalRule,
  describeGoalTitle,
  goalAchievementDates,
  goalHistory,
  goalValueText,
  isGoalConditionValid,
  validateGoalDraft,
  type GoalProgressInput,
} from '../utils/goals';
import { formatWeightMilli, isUnitAllowedForType, normalizeUnit, weightToInputs } from '../utils/weight';
import { CALC_TYPES, CALC_TYPE_LABELS, UNIT_PRESETS } from '../utils/weight';
import { ConfirmDialog } from './Sheet';

interface GoalEditorProps {
  exercise: Exercise;
  derived: DerivedExercise;
  today: string;
  onSave: (input: GoalProgressInput) => { ok: boolean; message?: string };
  onPause: () => boolean;
  onResume: () => boolean;
  onEnd: () => boolean;
}

function recentMainWeight(derived: DerivedExercise, exercise: Exercise): string {
  const stage = derived.currentStage;
  if (stage) return formatWeightMilli(stage.totalMilli);
  const inputs = weightToInputs(exercise.logs.at(-1) ?? {});
  return inputs.weight ?? '';
}

export function GoalEditor({ exercise, derived, today, onSave, onPause, onResume, onEnd }: GoalEditorProps) {
  const current = currentGoalOf(exercise);
  const active = activeGoalOf(exercise);
  const paused = current?.status === 'paused';

  // 目标沿用动作当前的训练类型（若允许切换需明确确认动作类型变化，这里统一在「编辑动作」中处理）
  const trainingType: TrainingType = getTrainingType(exercise);
  const weightBased = usesWeight(trainingType);
  const currentSameType = current && current.trainingType === trainingType ? current : null;
  const currentCondValid = currentSameType ? isGoalConditionValid(currentSameType) : true;
  const lastLog = derived.lastLog;
  const initialCalc: CalcType = trainingType === 'assisted'
    ? 'machine'
    : (currentSameType?.calcType ?? lastLog?.calcType ?? exercise.defaultCalcType);
  const initialUnitPresets = trainingType === 'assisted' ? ['kg', 'lb'] : UNIT_PRESETS[initialCalc];
  const currentUnit = currentSameType?.unit ? normalizeUnit(currentSameType.unit) : '';
  // 最近一条记录的真实单位：自定义旧单位（分钟等）不在目标单位预设中时不能沿用，也不能把原值直接套到默认单位
  const recentUnitRaw = derived.currentStage?.unit ?? lastLog?.unit ?? exercise.defaultUnit;
  const recentUnit = normalizeUnit(recentUnitRaw);
  const recentUnitAllowed =
    !weightBased ||
    (initialUnitPresets.includes(recentUnit) &&
      isUnitAllowedForType(initialCalc, recentUnit) &&
      (trainingType !== 'assisted' || recentUnit === 'kg' || recentUnit === 'lb'));

  const currentCanKeep = Boolean(
    currentSameType &&
      currentCondValid &&
      currentUnit &&
      initialUnitPresets.includes(currentUnit) &&
      isUnitAllowedForType(initialCalc, currentUnit),
  );
  const initialUnit = currentSameType
    ? currentCanKeep ? currentUnit : initialUnitPresets[0]
    : recentUnitAllowed
      ? recentUnit
      : initialUnitPresets[0];
  const initialWeight = currentSameType
    ? currentCanKeep
      ? currentSameType.weight !== undefined ? formatWeightMilli(Math.round(currentSameType.weight * 1000)) : ''
      : ''
    : weightBased && lastLog && recentUnitAllowed
      ? recentMainWeight(derived, exercise)
      : '';
  const initialUnitNotice = !weightBased
    ? ''
    : currentSameType
      ? currentCanKeep
        ? ''
        : currentCondValid
          ? `当前目标单位「${currentSameType.unit ?? ''}」不在目标单位预设中，已清空原数值；请重新确认数值和单位后再保存。`
          : '当前目标保存时使用了不匹配的单位组合，未自动换算；请重新确认数值和单位后再保存，或结束该目标。'
      : lastLog && !recentUnitAllowed
        ? `最近记录使用「${recentUnitRaw}」，不能直接沿用为目标单位，已清空原数值；请重新确认数值和单位后再保存。`
        : '';

  const [calcType, setCalcType] = useState<CalcType>(initialCalc);
  const [unit, setUnit] = useState(initialUnit);
  const [weightText, setWeightText] = useState(initialWeight);
  const [setCountText, setSetCountText] = useState(String(current?.setCount ?? 3));
  const [minText, setMinText] = useState(
    currentSameType
      ? currentSameType.trainingType === 'timed' ? formatDurationInput(currentSameType.minValue) : String(currentSameType.minValue)
      : trainingType === 'timed' ? '1:00' : '8',
  );
  const [maxText, setMaxText] = useState(
    currentSameType?.maxValue !== undefined
      ? currentSameType.trainingType === 'timed'
        ? formatDurationInput(currentSameType.maxValue)
        : String(currentSameType.maxValue)
      : '',
  );
  const [error, setError] = useState('');
  const [pendingEnd, setPendingEnd] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [unitNotice, setUnitNotice] = useState(initialUnitNotice);

  function changeCalcType(next: CalcType) {
    if (next === calcType) return;
    setCalcType(next);
    const presets = trainingType === 'assisted' ? ['kg', 'lb'] : UNIT_PRESETS[next];
    if (!presets.includes(unit)) {
      // 计重方式与单位必须同步：没有明确换算关系时清空重量并要求重新确认
      setUnit(presets[0]);
      setWeightText('');
      setUnitNotice(`计重方式已改为「${CALC_TYPE_LABELS[next]}」，原单位「${unit}」不适用，已清空重量；请重新填写数值并确认单位。`);
    } else {
      setUnitNotice('');
    }
    setError('');
  }

  function changeUnit(next: string) {
    if (next === unit) return;
    // 单位之间没有明确换算关系：切换后清空重量，要求重新确认数值和单位
    setUnit(next);
    setWeightText('');
    setUnitNotice(`单位已改为「${next}」，已清空重量；请重新填写数值并确认单位。`);
    setError('');
  }

  function parseValue(text: string, type: TrainingType, label: string): { ok: true; value?: number } | { ok: false; error: string } {
    const trimmed = text.trim();
    if (trimmed === '') return { ok: true, value: undefined };
    if (type === 'timed') {
      const parsed = parseDurationInput(trimmed);
      if (!parsed.ok) return { ok: false, error: `${label}：${parsed.error}` };
      return { ok: true, value: parsed.value };
    }
    if (!/^\d+$/.test(trimmed)) return { ok: false, error: `${label}请填写正整数` };
    return { ok: true, value: Number(trimmed) };
  }

  const draft: GoalProgressInput = useMemo(() => {
    const min = parseValue(minText, trainingType, '每组最低要求');
    const max = parseValue(maxText, trainingType, '进阶目标');
    return {
      trainingType,
      calcType: trainingType === 'assisted' ? 'machine' : calcType,
      unit,
      weight: weightBased && weightText.trim() !== '' ? Number(weightText) : undefined,
      setCount: Number(setCountText),
      minValue: min.ok && min.value !== undefined ? min.value : NaN,
      maxValue: max.ok ? max.value : undefined,
    };
  }, [trainingType, calcType, unit, weightText, setCountText, minText, maxText, weightBased]);

  const previewRule = (() => {
    const validation = validateGoalDraft({ ...draft, setCount: Number.isInteger(draft.setCount) ? draft.setCount : 0, minValue: Number.isInteger(draft.minValue) ? draft.minValue : 0 });
    if (!validation.ok) return '';
    return describeGoalRule(validation.value);
  })();

  function submit() {
    setError('');
    setSavedMessage('');
    const min = parseValue(minText, trainingType, '每组最低要求');
    if (!min.ok) return setError(min.error);
    if (min.value === undefined) return setError(trainingType === 'timed' ? '请填写每组最短时长' : '请填写每组最低次数');
    const max = parseValue(maxText, trainingType, '进阶目标');
    if (!max.ok) return setError(max.error);
    if (!/^\d+$/.test(setCountText.trim())) return setError('目标组数请填写正整数');
    let weight: number | undefined;
    if (weightBased) {
      if (weightText.trim() === '' || !/^\d+(\.\d{1,3})?$/.test(weightText.trim())) {
        return setError(trainingType === 'assisted' ? '请填写准确的辅助量（最多三位小数）' : '请填写准确的目标重量（最多三位小数）');
      }
      weight = Number(weightText);
    }
    const input: GoalProgressInput = {
      trainingType,
      calcType: trainingType === 'assisted' ? 'machine' : calcType,
      unit,
      weight,
      setCount: Number(setCountText),
      minValue: min.value,
      maxValue: max.value,
    };
    const result = onSave(input);
    if (!result.ok) setError(result.message ?? '保存失败');
    else setSavedMessage('目标已保存');
  }

  return (
    <div className="space-y-4 pb-2 text-[13px]" data-testid="goal-editor">
      {current ? (
        <div className="bg-app rounded-xl px-3 py-2 text-[12px] leading-relaxed" data-testid="goal-history-notice">
          <p className="text-primary font-medium">已有{current.status === 'paused' ? '暂停中的' : '进行中的'}目标</p>
          <p className="text-secondary mt-0.5">{describeGoalRule(current)}</p>
          {!currentCondValid ? (
            <p className="text-amber mt-1" data-testid="goal-invalid-notice">
              当前目标保存时使用了不匹配的单位组合，未自动换算；请重新确认数值和单位后保存，或结束该目标。
            </p>
          ) : null}
          <p className="text-amber mt-1">修改前提示：今天按新目标重算，以前的训练日保留原目标。</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {paused ? (
              <button
                type="button"
                data-testid="goal-resume-button"
                onClick={() => { setSavedMessage(onResume() ? '已恢复目标' : ''); }}
                className="btn-secondary h-8 rounded-lg px-3 text-[12px] font-medium"
              >
                恢复目标
              </button>
            ) : (
              <button
                type="button"
                data-testid="goal-pause-button"
                onClick={() => { setSavedMessage(onPause() ? '已暂停目标，暂停不产生未完成天数' : ''); }}
                className="btn-secondary h-8 rounded-lg px-3 text-[12px] font-medium"
              >
                暂停目标
              </button>
            )}
            <button
              type="button"
              data-testid="goal-end-button"
              onClick={() => setPendingEnd(true)}
              className="text-danger bg-danger-soft border-danger h-8 rounded-lg border px-3 text-[12px] font-medium"
            >
              结束目标
            </button>
          </div>
        </div>
      ) : null}

      <div>
        <span className="text-secondary mb-1.5 block text-[12px] font-medium">训练类型（沿用动作当前类型）</span>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="目标训练类型">
          <button
            type="button"
            disabled
            data-testid={`goal-type-${trainingType}`}
            aria-pressed="true"
            className="bg-accent text-accent col-span-1 h-10 rounded-lg text-[12px] font-medium opacity-100"
          >
            {TRAINING_TYPE_LABELS[trainingType]}
          </button>
        </div>
        <p className="text-muted mt-1 text-[11px] leading-relaxed">
          {TRAINING_TYPE_DESCRIPTIONS[trainingType]}。目标沿用动作当前训练类型；如需更换训练类型，请先在「编辑动作」切换（会先确认是否结束不兼容目标）。
        </p>
      </div>

      {weightBased ? (
        <div className="space-y-2.5">
          {trainingType === 'weighted' ? (
            <div>
              <span className="text-secondary mb-1.5 block text-[12px] font-medium">计重方式</span>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="目标计重方式">
                {CALC_TYPES.map((value) => (
                  <button key={value} type="button" aria-pressed={calcType === value} onClick={() => changeCalcType(value)}
                    className={`h-10 rounded-lg text-[12px] font-medium ${calcType === value ? 'bg-accent text-accent' : 'bg-subtle text-secondary'}`}>
                    {CALC_TYPE_LABELS[value]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="goal-weight" className="text-secondary mb-1.5 block text-[12px] font-medium">
                {trainingType === 'assisted' ? '辅助档位' : '准确重量'}
              </label>
              <input id="goal-weight" data-testid="goal-weight" type="text" inputMode="decimal" value={weightText}
                onChange={(e) => setWeightText(e.target.value)} placeholder="可从最近主力带入" className="input-base h-11" />
            </div>
            <div>
              <label htmlFor="goal-unit" className="text-secondary mb-1.5 block text-[12px] font-medium">单位</label>
              <select id="goal-unit" data-testid="goal-unit" value={unit} onChange={(e) => changeUnit(e.target.value)} className="input-base h-11">
                {(trainingType === 'assisted' ? ['kg', 'lb'] : UNIT_PRESETS[calcType]).map((preset) => (
                  <option key={preset} value={preset}>{preset}</option>
                ))}
              </select>
            </div>
          </div>
          {unitNotice ? (
            <p className="text-amber text-[11px] leading-relaxed" role="status" data-testid="goal-unit-notice">{unitNotice}</p>
          ) : null}
          {!UNIT_PRESETS[trainingType === 'assisted' ? 'machine' : calcType].includes(unit) ? (
            <p className="text-amber text-[11px] leading-relaxed" data-testid="goal-unit-warning">
              单位「{unit}」不适用于当前计重方式，请重新选择数值和单位后再保存。
            </p>
          ) : null}
        </div>
      ) : (
        <p className="bg-app text-secondary rounded-xl px-3 py-2 text-[12px] leading-relaxed">
          {trainingType === 'bodyweight' ? '自重不填重量，只按次数判断。' : '计时按每组时长判断，精确到秒，可填写秒数或「分:秒」。'}
        </p>
      )}

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label htmlFor="goal-count" className="text-secondary mb-1.5 block text-[12px] font-medium">目标组数</label>
          <input id="goal-count" data-testid="goal-count" type="number" inputMode="numeric" min={1} max={20} step={1}
            value={setCountText} onChange={(e) => setSetCountText(e.target.value)} className="input-base h-11" />
        </div>
        <div>
          <label htmlFor="goal-min" className="text-secondary mb-1.5 block text-[12px] font-medium">
            {trainingType === 'timed' ? '每组最短（分:秒）' : '每组至少（次）'}
          </label>
          <input id="goal-min" data-testid="goal-min" type="text" inputMode={trainingType === 'timed' ? 'text' : 'numeric'}
            value={minText} onChange={(e) => setMinText(e.target.value)} className="input-base h-11" />
        </div>
        <div>
          <label htmlFor="goal-max" className="text-secondary mb-1.5 block text-[12px] font-medium">
            {trainingType === 'timed' ? '进阶（选填）' : '进阶到（选填）'}
          </label>
          <input id="goal-max" data-testid="goal-max" type="text" inputMode={trainingType === 'timed' ? 'text' : 'numeric'}
            value={maxText} onChange={(e) => setMaxText(e.target.value)} placeholder="固定目标留空" className="input-base h-11" />
        </div>
      </div>

      <div className="bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed" data-testid="goal-rule-preview">
        <p className="text-primary font-medium">保存前复述规则</p>
        <p className="text-primary mt-1" data-testid="goal-rule-text">
          {previewRule ? `${previewRule}。` : '请填写完整后查看规则复述。'}
        </p>
        <p className="text-secondary mt-1">
          目标从今天（{today}）生效，今天已记录的组一起算。任意 {Number.isInteger(draft.setCount) ? draft.setCount : 'N'} 个同条件真实组各自达线即完成；轻松、合适、吃力都可以计入。
        </p>
        {current ? <p className="text-amber mt-1">今天按新目标重算，以前的训练日保留原目标。</p> : null}
      </div>

      {error ? (
        <div role="alert" className="text-danger bg-danger-soft rounded-xl px-3 py-2 text-[12px]" data-testid="goal-error">{error}</div>
      ) : null}
      {savedMessage ? <p className="text-green text-[12px]" data-testid="goal-saved" role="status">{savedMessage}</p> : null}

      <button
        type="button"
        data-testid="goal-save-button"
        onClick={submit}
        className="btn-primary h-11 w-full rounded-xl text-[14px] font-semibold"
      >
        {paused ? '保存并恢复目标' : current ? '保存新目标' : '保存目标'}
      </button>

      {active && active.maxValue !== undefined && derived.goalProgress?.done && derived.goalProgress.upperDone && !derived.goalProgress.lastSetHard ? (
        <p className="text-secondary text-[11px] leading-relaxed">
          已达上限：可保留目标，或在这里把进阶次数/时长设为新的最低要求；重量不会自动修改。
        </p>
      ) : null}

      <ConfirmDialog
        open={pendingEnd}
        title="结束这个目标？"
        description={
          <div className="text-[12px] leading-relaxed">
            结束后不再统计这个目标的进度，历史训练日仍可追溯。可以随时重新设定新目标。
          </div>
        }
        confirmLabel="结束目标"
        cancelLabel="取消"
        onCancel={() => setPendingEnd(false)}
        onConfirm={() => {
          setPendingEnd(false);
          if (onEnd()) {
            setSavedMessage('目标已结束');
            setError('');
          } else {
            setError('结束目标失败，请先保存数据或稍后重试');
          }
        }}
      />
    </div>
  );
}

export function GoalDetail({ exercise }: { exercise: Exercise; today: string }) {
  const goals = exercise.goals ?? [];
  const [selectedId, setSelectedId] = useState<string>(
    () => currentGoalOf(exercise)?.id ?? goals[goals.length - 1]?.id ?? '',
  );
  const goal: TrainingGoal | undefined = goals.find((g) => g.id === selectedId) ?? goals[goals.length - 1];
  const history = useMemo(() => (goal ? goalHistory(exercise, goal) : []), [exercise, goal]);
  if (!goal) {
    return <p className="text-secondary py-4 text-[13px]">还没有目标。在动作详情的「设目标」里可以设置每个动作的目标。</p>;
  }
  const achieved = goalAchievementDates(exercise, goal);
  const statusLabel = goal.status === 'active' ? '进行中' : goal.status === 'paused' ? '已暂停' : '已结束';
  return (
    <div className="space-y-4 pb-2 text-[13px]" data-testid="goal-detail">
      {goals.length > 1 ? (
        <select
          aria-label="选择目标"
          value={goal.id}
          onChange={(e) => setSelectedId(e.target.value)}
          className="bg-app border-subtle w-full rounded-xl border p-3 text-[13px] font-semibold"
        >
          {[...goals].reverse().map((g) => (
            <option key={g.id} value={g.id}>
              {g.startDate}–{g.endDate ?? '至今'} · {g.status === 'active' ? '进行中' : g.status === 'paused' ? '已暂停' : '已结束'} · {describeGoalTitle(g)}
            </option>
          ))}
        </select>
      ) : null}
      <div className="bg-app rounded-xl p-3">
        <p className="text-primary font-semibold">{describeGoalRule(goal)}</p>
        <p className="text-secondary mt-1 text-[12px] tabular-nums">
          {statusLabel} · {goal.startDate} 起{goal.endDate ? ` 至 ${goal.endDate}` : '至今'}
        </p>
        {goal.pausedPeriods && goal.pausedPeriods.length > 0 ? (
          <p className="text-muted mt-1 text-[11px] leading-relaxed" data-testid="goal-paused-note">
            暂停期间保留训练日志但不补算目标进度：
            {goal.pausedPeriods.map((p) => `${p.start}${p.end ? ` 至 ${p.end}（不含）` : ' 起至今'}`).join('、')}。
          </p>
        ) : null}
      </div>
      <section>
        <h3 className="mb-1 text-sm font-semibold">达成与重复达成</h3>
        {achieved.length > 0 ? (
          <p className="text-secondary text-[12px] leading-relaxed" data-testid="goal-achieved-dates">
            已在 {achieved.length} 个不同训练日达成：{achieved.join('、')}。重复达成按不同训练日计，不按同日完成套数累计。
          </p>
        ) : (
          <p className="text-secondary text-[12px]">还没有达成记录。当天累计够 {goal.setCount} 个同条件真实组、每组达到要求即完成。</p>
        )}
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">最近进度</h3>
        {history.length === 0 ? (
          <p className="text-secondary text-[12px]">目标生效期间还没有同类型的训练记录。</p>
        ) : (
          <ul className="space-y-2">
            {[...history].reverse().slice(0, 8).map(({ date, progress }) => (
              <li key={date} className="border-subtle border-b pb-2 text-[12px] tabular-nums" data-testid={`goal-day-${date}`}>
                <div className="flex justify-between gap-2">
                  <span className="text-primary font-medium">{date}</span>
                  <span className={progress.done ? 'text-green font-semibold' : 'text-secondary'}>
                    {progress.upperDone ? '已达上限' : progress.done ? '已达标' : `${progress.achievedCount}/${progress.goalCount} 组`}
                  </span>
                </div>
                <p className="text-secondary mt-0.5">{describeGoalProgress(goal, progress)}</p>
                <p className="text-muted mt-0.5">
                  计入组号：{progress.matchedSetNumbers.length ? `第 ${progress.matchedSetNumbers.join('、')} 组` : '无'}
                  {goal.maxValue !== undefined && progress.upperSetNumbers.length > 0
                    ? ` · 上限组号：第 ${progress.upperSetNumbers.join('、')} 组（${goalValueText(goal.maxValue, goal.trainingType)}）`
                    : ''}
                  {progress.missingCount > 0 ? ` · ${progress.missingCount} 组未填，不宣判未达标` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-muted text-[11px] leading-relaxed">
        前三组新高衡量固定组序的变化，个人目标衡量你要求的组数是否完成；两处分别展示各自选取的组。设置或修改目标不改写历史主力、个人纪录或身体变化结论。
        {goal.trainingType === 'timed' ? ' 计时与组间休息钟独立。' : ''}
      </p>
    </div>
  );
}

export { formatDuration };