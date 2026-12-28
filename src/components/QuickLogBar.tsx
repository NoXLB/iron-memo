import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { EffortLevel, Exercise } from '../types';
import { addCalendarDays, validateTrainingDate } from '../utils/date';
import {
  CALC_TYPE_LABELS, formatWeightMilli, weightToInputs, weightToMilli, type BuiltLogFields,
} from '../utils/weight';
import { EFFORT_LABELS, EFFORT_LEVELS, validateReps, type AppendSetsInput } from '../utils/workout';
import { Sheet } from './Sheet';
import { useWeightInput, WeightFields, WeightPreview } from './WeightFields';

export interface QuickLogSetDraft extends Omit<AppendSetsInput, 'today' | 'date'> {
  /** 默认随本地日期变化，只有补录才锁定具体日期。 */
  date?: string;
  count: number;
  feeling: EffortLevel;
}

export interface QuickLogProps {
  barRef: Ref<HTMLDivElement>;
  exercise: Exercise;
  today: string;
  source: BuiltLogFields | null;
  previewDate: (date: string, weight: BuiltLogFields) => string;
  onRecord: (draft: QuickLogSetDraft) => Promise<{ ok: boolean; message: string }>;
}

type Sets = { count: number; reps?: number };
type Draft = Sets & { weight?: BuiltLogFields; date?: string };
type Panel = 'weight' | 'date' | 'sets';
const fields = [
  { key: 'weight', label: '换重量', testId: 'update-weight-button' },
  { key: 'date', label: '日期', testId: 'quick-date-button' },
  { key: 'sets', label: '组数/次数', testId: 'toggle-quick-options' },
] as const;

/** 草稿只属于当前动作。三个抽屉仅回传各自的参数，体感按钮是唯一的记录入口。 */
export function QuickLogBar({ barRef, exercise, today, source, onRecord, previewDate }: QuickLogProps) {
  const [draft, setDraft] = useState<Draft>({ count: 1 });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const logging = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const weight = draft.weight ?? source;
  const date = draft.date ?? today;
  const backfill = date !== today;

  function close() {
    setPanel(null);
  }

  useEffect(() => {
    if (!panel) trigger.current?.focus({ preventScroll: true });
  }, [panel]);

  function apply(changes: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...changes }));
    setError('');
    close();
  }

  async function record(feeling: EffortLevel) {
    if (!weight || panel || logging.current) return;
    logging.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await onRecord({
        exerciseId: exercise.id, date: draft.date, calcType: weight.calcType, unit: weight.unit,
        values: weightToInputs(weight), count: draft.count, reps: draft.reps, feeling,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // 今天的配重随最后一组更新。补录不改变今天的明细，显式保留刚用过的配重。
      setDraft({ count: 1, reps: draft.reps, weight: backfill ? weight : undefined });
    } finally {
      logging.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <div
        ref={barRef}
        className="bg-scrim border-subtle fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[440px] space-y-1.5 border-t px-3.5 pt-1.5 backdrop-blur-md"
        style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}
        data-testid="detail-action-bar"
        inert={panel !== null}
      >
        <div className="flex items-center gap-x-1">
          <div className="min-w-0 flex-1 tabular-nums" data-testid="quick-preview" aria-live="polite" aria-atomic="true">
            <div className="text-secondary flex flex-wrap items-baseline gap-x-1.5 text-[11px]">
              <span className={backfill ? 'text-amber font-semibold' : ''}>{backfill ? '待补录' : '待记录'}</span>
              <span>
                {backfill ? date : '今天'} · {CALC_TYPE_LABELS[weight?.calcType ?? exercise.defaultCalcType]}
              </span>
            </div>
            <div className="text-primary mt-0.5 flex flex-wrap items-baseline gap-x-1 text-[15px] font-semibold leading-tight">
              {weight ? (
                <span className="min-w-0 break-all">
                  {formatWeightMilli(weightToMilli(weight.totalWeight))} <span className="text-[12px] font-medium">{weight.unit}</span>
                </span>
              ) : <span className="text-[13px]">请先设置重量</span>}
              {draft.reps !== undefined && (
                <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.reps} <span className="text-[12px] font-medium">次</span></span>
              )}
              <span><span className="text-secondary text-[12px] font-normal"> × </span>{draft.count} <span className="text-[12px] font-medium">组</span></span>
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
                {key === 'weight' && !weight ? '设置重量' : label}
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
              disabled={!weight || saving}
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
      {panel === 'weight' && (
        <WeightSheet exercise={exercise} weight={weight} onCancel={close} onApply={(next) => apply({ weight: next })} />
      )}
      {panel === 'date' && (
        <DateSheet today={today} date={date} exercise={exercise} onCancel={close}
          preview={weight ? (day) => previewDate(day, weight) : undefined}
          onApply={(next) => apply({ date: next === today ? undefined : next })} />
      )}
      {panel === 'sets' && <SetsSheet initial={draft} onCancel={close} onApply={apply} />}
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
      <form noValidate className="space-y-4 pt-1" onChange={() => setError('')}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('button[type="button"]')) setError('');
        }}
        onSubmit={(event) => { event.preventDefault(); setError(onSubmit() || ''); }}>
        {children}
        {error && <div className="bg-danger-soft text-danger rounded-xl px-3 py-2 text-[13px]" role="alert">{error}</div>}
        <div className="grid grid-cols-[1fr_1.8fr] gap-2 text-[14px] font-medium">
          <button type="button" className="btn-secondary h-11 rounded-xl" onClick={onCancel}>取消</button>
          <button type="submit" className="btn-primary h-11 rounded-xl" data-testid="apply-parameter">{label}</button>
        </div>
      </form>
    </Sheet>
  );
}

function WeightSheet({ weight, exercise, onCancel, onApply }: EditorProps<BuiltLogFields> & {
  weight: BuiltLogFields | null; exercise: Exercise;
}) {
  const input = useWeightInput(weight
    ? { calcType: weight.calcType, unit: weight.unit, ...weightToInputs(weight) }
    : { calcType: exercise.defaultCalcType, unit: exercise.defaultUnit });
  return (
    <ParameterSheet title={weight ? '换重量' : '设置重量'} label="应用重量" onCancel={onCancel}
      onSubmit={() => {
        if (!input.preview.ok) return input.preview.errors.join('，');
        onApply(input.preview.fields);
      }}>
      <WeightFields input={input} invalid={false} />
      <WeightPreview preview={input.preview} />
    </ParameterSheet>
  );
}

function optionStyle(selected: boolean) {
  return `h-11 rounded-xl text-[13px] font-medium tabular-nums ${selected ? 'btn-primary' : 'btn-secondary'}`;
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

function SetsSheet({ initial, onCancel, onApply }: EditorProps<Sets> & { initial: Sets }) {
  const [count, setCount] = useState(initial.count);
  const [text, setText] = useState(initial.reps?.toString() ?? '');
  return (
    <ParameterSheet title="组数 / 次数" label="确定组数和次数" onCancel={onCancel}
      onSubmit={() => {
        if (!text.trim()) return onApply({ count, reps: undefined });
        const check = validateReps(Number(text));
        if (!check.ok || !/^\d+$/.test(text)) return '单组次数请填写大于等于 1 的整数，或留空';
        onApply({ count, reps: check.value });
      }}>
      <fieldset data-testid="quick-options-panel">
        <legend className="text-secondary mb-1.5 text-[12px]">一次记录几组</legend>
        <div className="grid grid-cols-5 gap-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={n === count} className={optionStyle(n === count)}
              onClick={() => setCount(n)} data-testid={`quick-set-count-${n}`}>{n}</button>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="text-secondary mb-1.5 block text-[12px]" htmlFor="quick-reps">每组次数（选填）</label>
        <div className="grid grid-cols-[repeat(4,1fr)_1.6fr] gap-1.5">
          {['', '8', '10', '12'].map((n) => (
            <button key={n} type="button" aria-pressed={n === text} className={optionStyle(n === text)}
              onClick={() => setText(n)}>{n || '不填'}</button>
          ))}
          <input id="quick-reps" type="text" inputMode="numeric" value={text} placeholder="自填"
            onChange={(e) => setText(e.target.value)} className="input-base min-w-0 px-1 text-center" />
        </div>
      </div>
    </ParameterSheet>
  );
}
