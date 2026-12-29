import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import type { BodyRecord } from '../types';
import { addCalendarDays } from '../utils/date';
import type { BodyMetricField } from '../utils/bodyRecords';
import {
  formatDateRangeShort,
  formatFullDate,
  formatSignedTenths,
  formatTenths,
  type BodyChangesReport,
  type MetricKey,
} from '../utils/bodyChanges';

interface BodyHistoryPanelProps {
  records: readonly BodyRecord[];
  report: BodyChangesReport;
  metricFilter?: MetricKey;
  today: string;
  onSwitchMetric: (metric?: MetricKey) => void;
  onEditRecord: (date: string) => void;
  onCreateRecord: (opts: { defaultDate: string; focusField?: BodyMetricField }) => void;
}

function tagClass(active: boolean): string {
  return `rounded-full px-3 py-1.5 text-[12px] font-medium leading-none transition-colors ${
    active ? 'bg-accent text-accent' : 'bg-subtle text-secondary'
  }`;
}

/**
 * 身体记录历史内容（放在底部抽屉里）：
 * - 从测量图/证据进入（带 metricFilter）：顶部给首末两段的日期、记录天数、跨度、中位数或缺口，
 *   下方列出每条原始读数（含首段/中段/末段标签），可切换查看期间外历史，点击任意一条即可编辑；
 * - 底部「历史」进入：展示全部身体记录（不受当前 28/90 天窗口截断），支持补记、修改、删除。
 */
export function BodyHistoryPanel({
  records,
  report,
  metricFilter,
  today,
  onSwitchMetric,
  onEditRecord,
  onCreateRecord,
}: BodyHistoryPanelProps) {
  const [includeOutside, setIncludeOutside] = useState(false);

  function defaultBackfillDate(): string {
    const recorded = new Set(records.map((r) => r.date));
    // 鸽巢原理：records.length + 1 个连续本地日内必有未记录日期，连续记录超过 60 天也不会误选已记录日
    for (let i = 0; i <= records.length; i += 1) {
      const candidate = addCalendarDays(today, -i);
      if (!recorded.has(candidate)) return candidate;
    }
    return today;
  }

  function segmentTag(date: string): string {
    const t = report.timeline;
    if (date >= t.firstStart && date <= t.firstEnd) return '首段';
    if (date >= t.lastStart && date <= t.lastEnd) return '末段';
    if (date >= t.windowStart && date <= t.windowEnd) return '中段';
    return '期间外';
  }

  const field: BodyMetricField = metricFilter === 'waist' ? 'waistCm' : 'weightKg';
  const metric = metricFilter
    ? metricFilter === 'weight'
      ? report.weight
      : report.waist
    : null;

  const periodDatesWithField = new Set(
    records
      .filter(
        (r) =>
          r[field] !== undefined &&
          r.date >= report.timeline.windowStart &&
          r.date <= report.timeline.windowEnd,
      )
      .map((r) => r.date),
  );

  const allWithField = records.filter((r) => r[field] !== undefined);
  const outsideCount = allWithField.length - periodDatesWithField.size;

  let listRows: Array<{ date: string; valueText: string; tag: string }> = [];
  if (metric) {
    const source = includeOutside
      ? allWithField
      : metric.all.map((r) => ({ date: r.date, [metric.field]: r.value }));
    listRows = [...source]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map((item) => {
        const raw = item[metric.field] as number;
        return {
          date: item.date,
          valueText: `${formatTenths(Math.round(raw * 10))} ${metric.unit}`,
          tag: segmentTag(item.date),
        };
      });
  } else {
    listRows = [...records]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map((r) => ({
        date: r.date,
        valueText: '',
        tag: segmentTag(r.date),
      }));
  }

  return (
    <div className="space-y-4 pb-2" data-testid="body-history-panel">
      <div className="flex items-center gap-2" role="group" aria-label="历史筛选">
        <button
          type="button"
          onClick={() => onSwitchMetric(undefined)}
          aria-pressed={metricFilter === undefined}
          className={tagClass(metricFilter === undefined)}
          data-testid="history-filter-all"
        >
          全部
        </button>
        <button
          type="button"
          onClick={() => onSwitchMetric('weight')}
          aria-pressed={metricFilter === 'weight'}
          className={tagClass(metricFilter === 'weight')}
          data-testid="history-filter-weight"
        >
          体重
        </button>
        <button
          type="button"
          onClick={() => onSwitchMetric('waist')}
          aria-pressed={metricFilter === 'waist'}
          className={tagClass(metricFilter === 'waist')}
          data-testid="history-filter-waist"
        >
          腰围
        </button>
      </div>

      {metric ? (
        <section aria-label={`${metric.label}两段比较依据`} data-testid="body-segment-basis">
          <div className="grid grid-cols-2 gap-2.5">
            {[metric.first, metric.last].map((seg) => (
              <div key={seg.key} className="bg-app rounded-xl p-3" data-testid={`segment-box-${seg.key}`}>
                <p className="text-secondary text-[11px] font-medium">
                  {seg.label} · <span className="tabular-nums">{formatDateRangeShort(seg.startDate, seg.endDate, today)}</span>
                </p>
                <strong className="text-primary mt-2 block text-[17px] font-semibold leading-none tabular-nums">
                  {seg.ready && seg.medianTenths !== null
                    ? `${formatTenths(seg.medianTenths)} ${metric.unit}`
                    : '记录不足'}
                </strong>
                <p className="text-secondary mt-1.5 text-[11px] tabular-nums">
                  {seg.count} 天记录
                  {seg.count > 1 && seg.spanDays !== null
                    ? ` · 跨度 ${seg.spanDays} 天`
                    : seg.count === 1
                      ? ' · 单日读数'
                      : ''}
                </p>
                {!seg.ready ? (
                  <p className="text-secondary mt-1.5 text-[11px] leading-snug">{seg.missingReason}</p>
                ) : null}
              </div>
            ))}
          </div>
          <p className="text-secondary mt-2.5 text-[12px] leading-relaxed">
            每段至少 {metric.minCount} 个不同日期，最早与最晚相隔 ≥{metric.minSpanDays} 天。两段先各自四舍五入到一位小数取中位数，再用末段减首段。
          </p>
          {metric.qualified && metric.diffTenths !== null ? (
            <p className="text-primary mt-1.5 text-[13px] font-semibold tabular-nums" data-testid="body-segment-delta">
              阶段差值：{formatSignedTenths(metric.diffTenths)} {metric.unit}（{metric.medianFirstTenths !== null ? formatTenths(metric.medianFirstTenths) : '—'} →{' '}
              {metric.medianLastTenths !== null ? formatTenths(metric.medianLastTenths) : '—'} {metric.unit}）
            </p>
          ) : (
            <p className="text-secondary mt-1.5 text-[12px]" data-testid="body-segment-delta-hidden">
              未同时达标，不显示阶段差值；以下保留各段原始读数供核对。
            </p>
          )}
        </section>
      ) : null}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-secondary text-[12px] tabular-nums">
            {metric
              ? includeOutside
                ? `全部含 ${metric.label}记录共 ${listRows.length} 天`
                : `本期有 ${metric.label}记录 ${listRows.length} 天`
              : `全部共 ${listRows.length} 天`}
            ，点日期修改
          </span>
          <div className="flex items-center gap-2">
            {metric && outsideCount > 0 ? (
              <button
                type="button"
                onClick={() => setIncludeOutside((v) => !v)}
                className="text-secondary h-8 px-1 text-[11px] underline-offset-2 hover:underline"
                data-testid="body-history-toggle-outside"
              >
                {includeOutside ? '只看本期' : `含期间外 ${outsideCount} 天`}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                onCreateRecord({
                  defaultDate: defaultBackfillDate(),
                  focusField: metric ? metric.field : undefined,
                })
              }
              className="bg-subtle text-primary flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium"
              data-testid="body-history-add"
            >
              <Plus size={13} strokeWidth={2} aria-hidden="true" />
              补记
            </button>
          </div>
        </div>

        {listRows.length === 0 ? (
          <div className="bg-app rounded-xl px-4 py-6 text-center" data-testid="body-history-empty">
            <p className="text-primary text-[14px] font-medium">
              {metric ? `所选期间没有${metric.label}记录` : '还没有身体记录'}
            </p>
            <p className="text-secondary mt-1.5 text-[12px] leading-relaxed">
              {metric && outsideCount > 0
                ? `期间外有 ${outsideCount} 天${metric.label}记录，可点上方「含期间外」查看；旧资料不会当作本期测量。`
                : '每天最多一条，体重和腰围任选一项即可保存。'}
            </p>
            <button
              type="button"
              onClick={() =>
                onCreateRecord({
                  defaultDate: defaultBackfillDate(),
                  focusField: metric ? metric.field : undefined,
                })
              }
              className="btn-primary mt-4 h-9 rounded-full px-5 text-[12px] font-medium"
            >
              记一笔
            </button>
          </div>
        ) : metric ? (
          <ul className="divide-subtle" data-testid="body-metric-readings">
            {listRows.map((row) => (
              <li key={row.date}>
                <button
                  type="button"
                  onClick={() => onEditRecord(row.date)}
                  data-testid={`body-history-row-${row.date}`}
                  className="border-subtle flex w-full items-center justify-between gap-2 border-t py-3 text-left"
                >
                  <span className="flex items-center gap-2">
                    <span className="text-primary text-[13px] font-medium tabular-nums">
                      {formatFullDate(row.date)}
                    </span>
                    <span className="bg-subtle text-secondary rounded px-1.5 py-0.5 text-[10px]">
                      {row.tag}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="text-primary text-[14px] font-semibold tabular-nums">
                      {row.valueText}
                    </span>
                    <ChevronRight size={14} className="text-muted" aria-hidden="true" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div data-testid="body-all-history-list">
            <div className="text-muted grid grid-cols-[1.25fr_1fr_1fr_14px] gap-1 pb-1.5 text-right text-[11px]">
              <span className="text-left">日期</span>
              <span>体重</span>
              <span>腰围</span>
              <span />
            </div>
            {listRows.map((row) => {
              const record = records.find((r) => r.date === row.date)!;
              return (
                <button
                  key={row.date}
                  type="button"
                  onClick={() => onEditRecord(row.date)}
                  data-testid={`body-history-row-${row.date}`}
                  className="border-subtle grid min-h-[46px] w-full grid-cols-[1.25fr_1fr_1fr_14px] items-center gap-1 border-t text-right text-[12px] tabular-nums"
                >
                  <span className="text-primary text-left text-[12px] font-medium">
                    {formatFullDate(row.date)}
                  </span>
                  <span className={record.weightKg !== undefined ? 'text-primary' : 'text-muted'}>
                    {record.weightKg !== undefined ? `${formatTenths(Math.round(record.weightKg * 10))} kg` : '—'}
                  </span>
                  <span className={record.waistCm !== undefined ? 'text-primary' : 'text-muted'}>
                    {record.waistCm !== undefined ? `${formatTenths(Math.round(record.waistCm * 10))} cm` : '—'}
                  </span>
                  <ChevronRight size={14} className="text-muted justify-self-end" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
