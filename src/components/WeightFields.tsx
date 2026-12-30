import { useState } from 'react';
import type { CalcType } from '../types';
import {
  CALC_TYPES,
  CALC_TYPE_LABELS,
  UNIT_PRESETS,
  buildLogFields,
  formatWeightMilli,
  normalizeUnit,
  type BuildLogFieldsResult,
  type WeightStringValues,
} from '../utils/weight';
import { SegmentedControl } from './SegmentedControl';

type WeightInitial = WeightStringValues & { calcType?: CalcType; unit?: string };

/** 只维护当前表单的输入。新增动作、编辑历史、调整待记录配重共用同一套校验和总重预览。 */
export function useWeightInput(initial: WeightInitial) {
  const initialType = initial.calcType ?? 'machine';
  const initialUnit = initial.unit ?? 'kg';
  const isPreset = UNIT_PRESETS[initialType].includes(initialUnit);
  const [calcType, setCalcType] = useState(initialType);
  const [unitPreset, setUnitPreset] = useState(isPreset ? initialUnit : '__custom__');
  const [customUnit, setCustomUnit] = useState(isPreset ? '' : initialUnit);
  const [weight, setWeight] = useState(initial.weight ?? '');
  const [baseWeight, setBaseWeight] = useState(initial.baseWeight ?? '');
  const [sideWeight, setSideWeight] = useState(initial.sideWeight ?? '');
  const unit = unitPreset === '__custom__' ? customUnit : unitPreset;
  const values = { weight, baseWeight, sideWeight };
  const preview = buildLogFields(calcType, unit, values);

  function changeCalcType(next: CalcType) {
    if (next === calcType) return;
    setCalcType(next);
    const normalized = normalizeUnit(unit);
    setUnitPreset(UNIT_PRESETS[next].includes(normalized) ? normalized : 'kg');
    setCustomUnit('');
    setWeight('');
    setBaseWeight('');
    setSideWeight('');
  }

  return {
    calcType, unit, values, preview, changeCalcType,
    unitPreset, changeUnit: setUnitPreset, customUnit, setCustomUnit,
    setWeight, setBaseWeight, setSideWeight,
  };
}

export function WeightFields({ input, invalid, trainingType = 'weighted' }: {
  input: ReturnType<typeof useWeightInput>;
  invalid: boolean;
  trainingType?: 'weighted' | 'assisted';
}) {
  const { calcType, changeCalcType, unitPreset, changeUnit, customUnit, setCustomUnit,
    setWeight, setBaseWeight, setSideWeight } = input;
  const { weight, baseWeight, sideWeight } = input.values;
  const assisted = trainingType === 'assisted';
  const presetUnits = assisted ? ['kg', 'lb'] : UNIT_PRESETS[calcType];
  return (
    <>
      {!assisted ? (
        <div>
          <span className="text-secondary mb-1.5 block text-[12px] font-medium">计重类型</span>
          <SegmentedControl<CalcType>
            value={calcType}
            ariaLabel="计重类型"
            options={CALC_TYPES.map((value) => ({ value, label: CALC_TYPE_LABELS[value] }))}
            onChange={changeCalcType}
          />
        </div>
      ) : null}

      {assisted ? (
        <div>
          <label htmlFor="log-weight" className="text-secondary mb-1.5 block text-[12px] font-medium">
            辅助量
          </label>
          <input
            id="log-weight"
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
            placeholder="同一台器械上的辅助重量"
            className="input-base h-11"
            aria-invalid={invalid ? 'true' : undefined}
          />
          <p className="text-muted mt-1 text-[11px]">辅助动作只支持固定器械，始终写明「辅助」；不与自重相减推算实际负荷。</p>
        </div>
      ) : calcType === 'machine' ? (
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
            aria-invalid={invalid ? 'true' : undefined}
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
          {presetUnits.map((preset) => (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={unitPreset === preset}
              onClick={() => changeUnit(preset)}
              className={`h-11 rounded-full px-3.5 text-[13px] font-medium tabular-nums transition-colors duration-150 ${
                unitPreset === preset ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
              }`}
            >
              {preset}
            </button>
          ))}
          {calcType === 'machine' && !assisted ? (
            <button
              type="button"
              role="radio"
              aria-checked={unitPreset === '__custom__'}
              onClick={() => changeUnit('__custom__')}
              className={`h-11 rounded-full px-3.5 text-[13px] font-medium transition-colors duration-150 ${
                unitPreset === '__custom__' ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
              }`}
            >
              自定义
            </button>
          ) : null}
        </div>
        {calcType === 'machine' && !assisted && unitPreset === '__custom__' ? (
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
        {!assisted && calcType !== 'machine' ? (
          <p className="text-muted mt-1 text-[11px]">杠铃与哑铃仅支持 kg 或 lb；单位变化会开启新阶段。</p>
        ) : null}
      </div>
    </>
  );
}

export function WeightPreview({ preview, label = '总重预览' }: { preview: BuildLogFieldsResult; label?: string }) {
  return (
    <div
      className="bg-subtle flex items-center justify-between rounded-xl px-3.5 py-2.5"
      data-testid="total-preview"
      aria-live="polite"
    >
      <span className="text-secondary text-[12px]">{label}</span>
      {preview.ok ? (
        <span className="text-primary text-[17px] font-bold tabular-nums" data-testid="preview-total">
          {formatWeightMilli(preview.totalMilli)}{' '}
          <span className="text-secondary text-[12px] font-medium">{preview.fields.unit}</span>
        </span>
      ) : (
        <span className="text-muted text-[12px]">填写有效重量后显示</span>
      )}
    </div>
  );
}
