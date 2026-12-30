import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { CalcType, EffortLevel, Exercise, TrainingType } from '../types';
import { addCalendarDays, validateTrainingDate } from '../utils/date';
import {
  CALC_TYPE_LABELS, formatWeightMilli, weightToInputs, weightToMilli, type BuiltLogFields,
} from '../utils/weight';
import { EFFORT_LABELS, EFFORT_LEVELS, validateReps, type AppendSetsInput } from '../utils/workout';
import {
  TRAINING_TYPE_LABELS,
  formatDurationClock,
  formatDurationInput,
  getTrainingType,
  parseDurationInput,
  usesWeight,
} from '../utils/trainingTypes';
import type { ReuseDraft } from '../utils/setComparison';
import { Sheet } from './Sheet';
import { useWeightInput, WeightFields, WeightPreview } from './WeightFields';

export interface QuickLogSetDraft extends Omit<AppendSetsInput, 'today' | 'date'> {
  /** 默认随本地日期变化，只有补录才锁定具体日期。 */
  date?: string;
  count: number;
  feeling: EffortLevel;
}

export type WeightSourceLike = {
  calcType?: CalcType;
  unit?: string;
  totalWeight?: number;
  baseWeight?: number;
  sideWeight?: number;
};

export interface ReuseRequest {
  nonce: number;
  draft: ReuseDraft;
}

export interface QuickDraftInfo {
  date: string;
  trainingType: TrainingType;
  weight: BuiltLogFields | null;
}

export interface QuickLogProps {
  barRef: Ref<HTMLDivElement>;
  exercise: Exercise;
  today: string;
  source: WeightSourceLike | null;
  previewDate: (date: string, weight: BuiltLogFields) => string;
  onRecord: (draft: QuickLogSetDraft) => Promise<{ ok: boolean; message: string }>;
  /** 点「用上次」后带入一组草稿：只改草稿，不记组、不复制体感 */
  reuse?: ReuseRequest | null;
  /** 今天成功记组后通知（重置可选的组间计时） */
  onRecordedToday?: () => void;
  /** 草稿的目标日期或配重变化时通知详情页，让逐组对照随草稿实时更新 */
  onDraftChange?: (info: QuickDraftInfo) => void;
}

type DraftAuto = { weight?: boolean; reps?: boolean; durationSec?: boolean };
type Draft = { count: number; reps?: number; durationSec?: number; weight?: BuiltLogFields; date?: string; auto?: DraftAuto };

function sameWeightFields(a: BuiltLogFields | null | undefined, b: BuiltLogFields | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.calcType === b.calcType &&
    a.unit === b.unit &&
    a.totalWeight === b.totalWeight &&
    (a.baseWeight ?? null) === (b.baseWeight ?? null) &&
    (a.sideWeight ?? null) === (b.sideWeight ?? null)
  );
}

/** 切换目标日期/补记后返回今天：自动带入的字段失效并按新日期重新取值，用户手改字段保留 */
function clearAutoFields(current: Draft, nextDate: string | undefined): Draft {
  const next: Draft = { ...current, date: nextDate };
  const auto = current.auto;
  if (!auto) return next;
  if (auto.weight) delete next.weight;
  if (auto.reps) delete next.reps;
  if (auto.durationSec) delete next.durationSec;
  delete next.auto;
  return next;
}
const fields = [
  { key: 'weight', label: '调整', testId: 'update-weight-button' },
  { key: 'date', label: '日期', testId: 'quick-date-button' },
] as const;
type Panel = (typeof fields)[number]['key'];

function sourceToFields(source: WeightSourceLike | null): BuiltLogFields | null {
  if (!source || source.calcType === undefined || source.unit === undefined || source.totalWeight === undefined) {
    return null;
  }
  const fieldsOut: BuiltLogFields = {
    calcType: source.calcType,
    unit: source.unit,
    totalWeight: source.totalWeight,
  };
  if (source.calcType === 'barbell') {
    fieldsOut.baseWeight = source.baseWeight ?? 0;
    fieldsOut.sideWeight = source.sideWeight ?? 0;
  } else if (source.calcType === 'dumbbell') {
    fieldsOut.sideWeight = source.sideWeight ?? 0;
  }
  return fieldsOut;
}

/** 重量与组次一起应用到草稿，日期单独调整。只有点选体感才写入记录。 */
export function QuickLogBar({ barRef, exercise, today, source, onRecord, previewDate, reuse, onRecordedToday, onDraftChange }: QuickLogProps) {
  const trainingType = getTrainingType(exercise);
  const weightBased = usesWeight(trainingType);
  const sourceFields = sourceToFields(source);
  const [draft, setDraft] = useState<Draft>({ count: 1 });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const logging = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const weight = draft.weight ?? (weightBased ? sourceFields : null);
  const date = draft.date ?? today;
  const backfill = date !== today;
  const ready = !weightBased || weight !== null;

  useEffect(() => {
    onDraftChange?.({
      date,
      trainingType,
      weight: weight ? { calcType: weight.calcType, unit: weight.unit, totalWeight: weight.totalWeight } : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, trainingType, weight?.calcType, weight?.unit, weight?.totalWeight, onDraftChange]);

  function close() {
    setPanel(null);
  }

  useEffect(() => {
    if (!panel) trigger.current?.focus({ preventScroll: true });
  }, [panel]);

  // 「用上次」：只带入对应组的配重与已填次数/时长；缺次数留空，体感永不复制
  useEffect(() => {
    if (!reuse) return;
    setDraft((current) => ({
      ...current,
      count: 1,
      reps: trainingType === 'timed' ? undefined : reuse.draft.reps,
      durationSec: trainingType === 'timed' ? reuse.draft.durationSec : undefined,
      weight: reuse.draft.weight,
      // 自动复用的字段：切换目标日期时失效，避免把另一天的参考写入本日；用户手改某个字段后只取消该字段的自动标记
      auto: {
        ...(reuse.draft.weight !== undefined ? { weight: true } : {}),
        ...(trainingType === 'timed' ? { durationSec: true } : { reps: true }),
      },
    }));
    setError('');
    close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reuse?.nonce]);

  function apply(changes: Partial<Draft>) {
    setDraft((current) => {
      const next: Draft = { ...current, ...changes };
      const auto: DraftAuto = { ...(current.auto ?? {}) };
      if (Object.prototype.hasOwnProperty.call(changes, 'weight')) {
        const currentWeight = current.weight ?? (weightBased ? sourceFields : null);
        if (sameWeightFields(currentWeight, changes.weight)) {
          // 未改重量：沿用原来源（fallback 的自动来源继续保持可随日期变化）
          if (current.weight === undefined) delete next.weight;
          else next.weight = current.weight;
        } else {
          auto.weight = false;
        }
      }
      if (Object.prototype.hasOwnProperty.call(changes, 'reps') && current.reps !== changes.reps) {
        auto.reps = false;
      }
      if (Object.prototype.hasOwnProperty.call(changes, 'durationSec') && current.durationSec !== changes.durationSec) {
        auto.durationSec = false;
      }
      const kept: DraftAuto = {};
      if (auto.weight) kept.weight = true;
      if (auto.reps) kept.reps = true;
      if (auto.durationSec) kept.durationSec = true;
      if (kept.weight || kept.reps || kept.durationSec) next.auto = kept;
      else delete next.auto;
      return next;
    });
    setError('');
    close();
  }

  function applyDate(nextDate: string | undefined) {
    setDraft((current) => {
      if (nextDate === current.date) return current;
      // 自动带入的配重/次数/时长随目标日期失效并回到新日期自己的来源；用户手改的字段保留
      return clearAutoFields(current, nextDate);
    });
    setError('');
    close();
  }

  async function record(feeling: EffortLevel) {
    if (!ready || panel || logging.current) return;
    logging.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await onRecord({
        exerciseId: exercise.id,
        date: draft.date,
        trainingType,
        calcType: weight?.calcType ?? exercise.defaultCalcType,
        unit: weight?.unit ?? exercise.defaultUnit,
        values: weight ? weightToInputs(weight) : {},
        count: draft.count,
        reps: trainingType === 'timed' ? undefined : draft.reps,
        durationSec: trainingType === 'timed' ? draft.durationSec : undefined,
        feeling,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // 记录成功后：今天继续同一日期保留次数/时长便于连续记组；补记完成后自动返回今天，
      // 自动带入的字段按今天重新取值，用户手改的值保留。
      setDraft((current) => {
        const next: Draft = { ...current, count: 1, date: undefined };
        if (backfill) return clearAutoFields(next, undefined);
        delete next.weight;
        return next;
      });
      if (!backfill) onRecordedToday?.();
    } finally {
      logging.current = false;
      setSaving(false);
    }
  }

  const typeBadge = trainingType === 'assisted'
    ? '辅助 · 固定器械'
    : trainingType === 'bodyweight'
      ? TRAINING_TYPE_LABELS.bodyweight
      : trainingType === 'timed'
        ? TRAINING_TYPE_LABELS.timed
        : CALC_TYPE_LABELS[weight?.calcType ?? exercise.defaultCalcType];

  return (
    <>
      <div
        ref={barRef}
        className="bg-scrim border-subtle fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[440px] space-y-1.5 border-t px-3.5 pt-1.5 backdrop-blur-md"
        style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}
        data-testid="detail-action-bar"
        data-training-type={trainingType}
        inert={panel !== null}
      >
        <div className="flex items-center gap-x-1">
          <div className="min-w-0 flex-1 tabular-nums" data-testid="quick-preview" aria-live="polite" aria-atomic="true">
            <div className="text-secondary flex flex-wrap items-baseline gap-x-1.5 text-[11px]">
              <span className={backfill ? 'text-amber font-semibold' : ''}>{backfill ? '待补录' : '待记录'}</span>
              <span>
                {backfill ? date : '今天'} · {typeBadge}
              </span>
            </div>
            <div className="text-primary mt-0.5 flex flex-wrap items-baseline gap-x-1 text-[15px] font-semibold leading-tight">
              {trainingType === 'bodyweight' ? (
                <>
                  <span>自重</span>
                  {draft.reps !== undefined && (
                    <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.reps} <span className="text-[12px] font-medium">次</span></span>
                  )}
                  <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.count} <span className="text-[12px] font-medium">组</span></span>
                </>
              ) : trainingType === 'timed' ? (
                <>
                  <span>
                    每组 {draft.durationSec !== undefined ? formatDurationClock(draft.durationSec) : '时长未填'}
                  </span>
                  <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.count} <span className="text-[12px] font-medium">组</span></span>
                </>
              ) : weight ? (
                <>
                  <span className="min-w-0 break-all">
                    {trainingType === 'assisted' ? '辅助 ' : ''}
                    {formatWeightMilli(weightToMilli(weight.totalWeight))} <span className="text-[12px] font-medium">{weight.unit}</span>
                  </span>
                  {draft.reps !== undefined && (
                    <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.reps} <span className="text-[12px] font-medium">次</span></span>
                  )}
                  <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.count} <span className="text-[12px] font-medium">组</span></span>
                </>
              ) : <span className="text-[13px]">请先设置{trainingType === 'assisted' ? '辅助量' : '重量'}</span>}
            </div>
          </div>
          <div className="text-secondary -mr-2 flex shrink-0 items-center text-[12px]">
            {fields.map(({ key, label, testId }) => (
              <button
                key={key}
                type="button"
                data-testid={testId}
                aria-haspopup="dialog"
                aria-expanded={panel === key}
                disabled={saving}
                onClick={(event) => { trigger.current = event.currentTarget; setPanel(key); }}
                className="h-11 min-w-11 border-0 bg-transparent px-2 transition-colors hover:text-primary active:text-primary"
              >
                {key === 'weight' && !ready ? (trainingType === 'assisted' ? '设辅助量' : '设置重量') : label}
              </button>
            ))}
          </div>
        </div>
        {error && <div className="text-danger text-[12px]" role="alert" data-testid="detail-error">{error}</div>}
        <div className="grid grid-cols-3 gap-2">
          {EFFORT_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              disabled={!ready || saving}
              onClick={() => void record(level)}
              data-testid={`feel-btn-${level}`}
              className={`flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[14px] font-semibold leading-tight disabled:opacity-50 ${
                level === 'good' ? 'btn-primary' : 'bg-surface border-subtle card-press border'
              }`}
            >
              <span className={level === 'easy' ? 'text-green' : level === 'hard' ? 'text-danger' : ''}>
                {EFFORT_LABELS[level]}
              </span>
              <span className={`text-[11px] font-normal ${level === 'good' ? 'opacity-90' : 'text-secondary'}`}>
                {backfill ? '补记' : '记'} {draft.count} 组
              </span>
            </button>
          ))}
        </div>
      </div>
      {panel === 'weight' && weightBased && (
        <WeightSheet exercise={exercise} weight={weight} initial={draft} onCancel={close} onApply={apply} />
      )}
      {panel === 'weight' && trainingType === 'bodyweight' && (
        <BodyweightSheet reps={draft.reps} count={draft.count} onCancel={close} onApply={apply} />
      )}
      {panel === 'weight' && trainingType === 'timed' && (
        <TimedSheet durationSec={draft.durationSec} count={draft.count} onCancel={close} onApply={apply} />
      )}
      {panel === 'date' && (
        <DateSheet today={today} date={date} exercise={exercise} onCancel={close}
          preview={weight ? (day) => previewDate(day, weight) : undefined}
          onApply={(next) => applyDate(next === today ? undefined : next)} />
      )}
    </>
  );
}

type EditorProps<T> = { onCancel: () => void; onApply: (value: T) => void };

function ParameterSheet({ title, label, onCancel, onSubmit, children }: {
  title: string; label: string; onCancel: () => void; onSubmit: () => string | void; children: ReactNode;
}) {
  const [error, setError] = useState('');
  return (
    <Sheet open title={title} onClose={onCancel}>
      <form noValidate className="space-y-4 pt-1 [@media(max-height:680px)]:space-y-2" onChange={() => setError('')}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('button[type="button"]')) setError('');
        }}
        onSubmit={(event) => { event.preventDefault(); setError(onSubmit() || ''); }}>
        {children}
        {error && <div className="bg-danger-soft text-danger rounded-xl px-3 py-2 text-[13px]" role="alert">{error}</div>}
        <div className="bg-surface sticky bottom-0 z-10 grid grid-cols-[1fr_1.8fr] gap-2 text-[14px] font-medium">
          <button type="button" className="btn-secondary h-11 rounded-xl" onClick={onCancel}>取消</button>
          <button type="submit" className="btn-primary h-11 rounded-xl" data-testid="apply-parameter">{label}</button>
        </div>
      </form>
    </Sheet>
  );
}

function optionStyle(selected: boolean) {
  return `h-11 rounded-xl text-[13px] font-medium tabular-nums ${selected ? 'btn-primary' : 'btn-secondary'}`;
}

function CountRow({ count, setCount }: { count: number; setCount: (n: number) => void }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 text-[12px]" data-testid="quick-options-panel">
      <span id="quick-count-label" className="text-secondary font-medium">组数</span>
      <div role="group" aria-labelledby="quick-count-label" className="grid grid-cols-5 gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-pressed={n === count} className={optionStyle(n === count)}
            onClick={() => setCount(n)} data-testid={`quick-set-count-${n}`}>{n}</button>
        ))}
      </div>
    </div>
  );
}

function WeightSheet({ weight, exercise, initial, onCancel, onApply }: EditorProps<Draft> & {
  weight: BuiltLogFields | null; exercise: Exercise; initial: Draft;
}) {
  const trainingType = getTrainingType(exercise);
  const assisted = trainingType === 'assisted';
  const input = useWeightInput(
    assisted
      ? { calcType: 'machine', unit: weight && (weight.unit === 'kg' || weight.unit === 'lb') ? weight.unit : 'kg', ...(weight ? weightToInputs(weight) : {}) }
      : weight
        ? { calcType: weight.calcType, unit: weight.unit, ...weightToInputs(weight) }
        : { calcType: exercise.defaultCalcType, unit: exercise.defaultUnit },
  );
  const [repsText, setRepsText] = useState(initial.reps?.toString() ?? '');
  const [localCount, setLocalCount] = useState(initial.count);

  return (
    <ParameterSheet title={trainingType === 'assisted' ? '辅助量、组数和次数' : '重量、组数和次数'} label="应用" onCancel={onCancel}
      onSubmit={() => {
        if (!input.preview.ok) return input.preview.errors.join('，');
        let reps: number | undefined;
        if (repsText.trim()) {
          const check = validateReps(Number(repsText));
          if (!check.ok || !/^\d+$/.test(repsText)) return '单组次数请填写大于等于 1 的整数，或留空';
          reps = check.value;
        }
        onApply({ ...initial, weight: input.preview.fields, count: localCount, reps });
      }}>
      <WeightFields input={input} invalid={false} trainingType={assisted ? 'assisted' : 'weighted'} />
      <WeightPreview preview={input.preview} label={assisted ? '辅助量预览' : '总重预览'} />
      <CountRow count={localCount} setCount={setLocalCount} />
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 text-[12px]">
        <label className="text-secondary font-medium" htmlFor="quick-reps">
          每组次数<span className="sr-only">（选填）</span>
        </label>
        <div className="grid grid-cols-[repeat(4,1fr)_1.6fr] gap-1">
          {['', '8', '10', '12'].map((n) => (
            <button key={n} type="button" aria-pressed={n === repsText} className={optionStyle(n === repsText)}
              onClick={() => setRepsText(n)}>{n || '不填'}</button>
          ))}
          <input id="quick-reps" type="text" inputMode="numeric" value={repsText} placeholder="自填"
            onChange={(e) => setRepsText(e.target.value)} className="input-base min-w-0 px-1 text-center" />
        </div>
      </div>
    </ParameterSheet>
  );
}

function BodyweightSheet({ reps, count, onCancel, onApply }: EditorProps<Draft> & { reps?: number; count: number }) {
  const [text, setText] = useState(reps?.toString() ?? '');
  const [localCount, setLocalCount] = useState(count);
  return (
    <ParameterSheet title="次数和组数" label="应用" onCancel={onCancel}
      onSubmit={() => {
        let value: number | undefined;
        const trimmed = text.trim();
        if (trimmed !== '') {
          const check = validateReps(Number(trimmed));
          if (!check.ok || !/^\d+$/.test(trimmed)) return '每组次数请填写大于等于 1 的整数，或留空';
          value = check.value;
        }
        onApply({ count: localCount, reps: value });
      }}>
      <div>
        <label htmlFor="quick-reps" className="text-secondary mb-1.5 block text-[12px] font-medium">
          每组次数（选填）
        </label>
        <input id="quick-reps" type="text" inputMode="numeric" value={text} placeholder="如 15，可留空只记组和体感"
          onChange={(e) => setText(e.target.value)} className="input-base h-11" />
      </div>
      <CountRow count={localCount} setCount={setLocalCount} />
    </ParameterSheet>
  );
}

function TimedSheet({ durationSec, count, onCancel, onApply }: EditorProps<Draft> & { durationSec?: number; count: number }) {
  const [text, setText] = useState(durationSec !== undefined ? formatDurationInput(durationSec) : '');
  const [localCount, setLocalCount] = useState(count);
  return (
    <ParameterSheet title="每组时长和组数" label="应用" onCancel={onCancel}
      onSubmit={() => {
        let value: number | undefined;
        const trimmed = text.trim();
        if (trimmed !== '') {
          const parsed = parseDurationInput(trimmed);
          if (!parsed.ok) return parsed.error;
          value = parsed.value;
        }
        onApply({ count: localCount, durationSec: value });
      }}>
      <div>
        <label htmlFor="quick-reps" className="text-secondary mb-1.5 block text-[12px] font-medium">
          每组时长（秒或分:秒，选填）
        </label>
        <input id="quick-reps" type="text" inputMode="text" value={text} placeholder="如 60 或 1:05，可留空"
          onChange={(e) => setText(e.target.value)} className="input-base h-11" />
        <p className="text-muted mt-1 text-[11px]">精确到秒；和组间休息钟相互独立，不从两次记组时间相减推断。</p>
      </div>
      <CountRow count={localCount} setCount={setLocalCount} />
    </ParameterSheet>
  );
}

function DateSheet({ date, today, exercise, preview, onCancel, onApply }: EditorProps<string> & {
  date: string; today: string; exercise: Exercise; preview?: (date: string) => string;
}) {
  const [value, setValue] = useState(date);
  const target = exercise.logs.find((log) => log.date === value);
  const validation = validateTrainingDate(value, today);
  return (
    <ParameterSheet title="选择日期" label="应用日期" onCancel={onCancel}
      onSubmit={() => {
        if (!validation.ok) return validation.error;
        onApply(value);
      }}>
      <input type="date" aria-label="训练日期" max={today} value={value} onChange={(e) => setValue(e.target.value)}
        className="input-base h-11" data-testid="quick-date" />
      <div className="grid grid-cols-2 gap-2">
        {['今天', '昨天'].map((label, index) => {
          const day = addCalendarDays(today, -index);
          return <button key={day} type="button" aria-pressed={day === value} className={optionStyle(day === value)}
            onClick={() => setValue(day)}>{label}</button>;
        })}
      </div>
      <div className="text-secondary text-[12px] leading-relaxed" aria-live="polite">
        {target ? (
          <p>当天已有 {target.entries?.length || 1} 组，选择体感后将追加新组。</p>
        ) : validation.ok && preview ? (
          <details>
            <summary className="cursor-pointer font-medium">按当前配重预览阶段变化</summary>
            <p className="mt-1" data-testid="draft-simulation">{preview(value)}</p>
          </details>
        ) : '可补录过去的训练，不能选择未来日期。'}
      </div>
    </ParameterSheet>
  );
}