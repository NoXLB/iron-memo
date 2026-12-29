import { ChevronRight } from 'lucide-react';
import { calendarDaysBetween } from '../utils/date';
import {
  formatShortDate,
  formatSignedTenths,
  formatTenths,
  type BodyMetricResult,
  type BodyTimeline,
} from '../utils/bodyChanges';

interface BodyMetricChartProps {
  metric: BodyMetricResult;
  timeline: BodyTimeline;
  onOpenBasis: () => void;
}

/**
 * 单指标测量图 + 变化数值：与另一指标共享横向日历刻度、各自独立纵轴缩放。
 * - 圆点为原始读数，粗横线为达标段的中位数；
 * - 仅相邻读数相隔 ≤8 天连细线，中间缺测不补零、不跨段画斜率；
 * - 纵轴范围包含观察期内全部读数（含 90 天中间孤立高值）；
 * - 数值统一中性主色，不给变大/变小贴好坏颜色。
 */
export function BodyMetricChart({ metric, timeline, onOpenBasis }: BodyMetricChartProps) {
  const { unit, key } = metric;
  const qualified = metric.diffTenths !== null;
  const W = 360;
  const H = 68;
  const PAD_X = 8;
  const plotW = W - PAD_X * 2;
  const xForOffset = (offset: number) =>
    PAD_X + (offset * plotW) / Math.max(1, timeline.period - 1);
  const xForDate = (date: string) =>
    xForOffset(calendarDaysBetween(timeline.windowStart, date));

  const band1Start = xForDate(timeline.firstStart);
  const band1End = xForDate(timeline.firstEnd);
  const band2Start = xForDate(timeline.lastStart);
  const band2End = xForDate(timeline.lastEnd);

  const values = metric.all.map((r) => r.tenths);
  const lo = values.length > 0 ? Math.min(...values) : 0;
  const hi = values.length > 0 ? Math.max(...values) : 0;
  const minSpan = key === 'weight' ? 20 : 30;
  const span = Math.max(hi - lo, minSpan);
  const mid = (lo + hi) / 2;
  const centerY = 30;
  const y = (n: number) => centerY - ((n - mid) * 46) / span;

  const connectors: Array<{ from: string; to: string; x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 1; i < metric.all.length; i += 1) {
    const prev = metric.all[i - 1];
    const cur = metric.all[i];
    const gap = calendarDaysBetween(prev.date, cur.date);
    if (gap <= 8 && gap > 0) {
      connectors.push({
        from: prev.date,
        to: cur.date,
        x1: xForDate(prev.date),
        y1: y(prev.tenths),
        x2: xForDate(cur.date),
        y2: y(cur.tenths),
      });
    }
  }

  const firstBandW = Math.max(10, band1End - band1Start);
  const lastBandW = Math.max(10, band2End - band2Start);

  return (
    <button
      type="button"
      onClick={onOpenBasis}
      data-testid={`body-metric-${key}`}
      aria-label={`${metric.label}变化与图表，点查看两段依据和原始读数`}
      className="card-press mt-3 block w-full rounded-xl text-left"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <b className="text-primary text-[14px] font-semibold">{metric.label}</b>
          {qualified && metric.medianFirstTenths !== null && metric.medianLastTenths !== null ? (
            <span className="text-secondary text-[11px] tabular-nums">
              {formatTenths(metric.medianFirstTenths)} → {formatTenths(metric.medianLastTenths)} {unit}
            </span>
          ) : metric.latest ? (
            <span className="text-secondary text-[11px] tabular-nums">
              {formatShortDate(metric.latest.date, timeline.today)} 最近一次
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {metric.latest || qualified ? (
            <span className="text-primary text-[19px] font-semibold leading-none tracking-tight tabular-nums">
              {qualified && metric.diffTenths !== null
                ? formatSignedTenths(metric.diffTenths)
                : metric.latest
                  ? formatTenths(metric.latest.tenths)
                  : '—'}{' '}
              <em className="text-[11px] font-medium not-italic">{unit}</em>
            </span>
          ) : (
            <span className="text-secondary text-[12px]">无近期记录</span>
          )}
          <ChevronRight size={14} strokeWidth={1.8} className="text-muted ml-1" aria-hidden="true" />
        </span>
      </span>

      {metric.all.length === 0 ? (
        <span className="border-subtle text-muted mt-2 flex items-center justify-between rounded-lg border border-dashed px-3 py-2.5 text-[11px]">
          <span>此期间没有{metric.label}记录，旧资料不冒充近期测量</span>
          <span>查看历史 / 补记</span>
        </span>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            data-testid={`body-chart-svg-${key}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={
              metric.all.length === 1
                ? `${metric.label}趋势图，单位 ${unit}，单点实测读数 ${formatTenths(lo)} ${unit}`
                : `${metric.label}趋势图，单位 ${unit}，读数范围 ${formatTenths(lo)} 到 ${formatTenths(hi)} ${unit}`
            }
            className="mt-1 h-16 w-full overflow-visible"
          >
            <rect
              x={0}
              y={2}
              width={Math.min(W, band1End + 5)}
              height={H - 4}
              rx={5}
              fill="var(--bg-app)"
            />
            <rect
              x={Math.max(0, band2Start - 5)}
              y={2}
              width={W - Math.max(0, band2Start - 5)}
              height={H - 4}
              rx={5}
              fill="var(--bg-app)"
            />
            <line
              x1={0}
              y1={centerY}
              x2={W}
              y2={centerY}
              stroke="var(--text-muted)"
              strokeOpacity={0.35}
              strokeDasharray="2 4"
              strokeWidth={1}
            />
            {connectors.map((line) => (
              <line
                key={`${line.from}-${line.to}`}
                data-connector="true"
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="var(--text-muted)"
                strokeWidth={1.25}
              />
            ))}
            {metric.first.medianTenths !== null ? (
              <line
                data-median="first"
                x1={Math.max(1, band1Start - 3)}
                y1={y(metric.first.medianTenths)}
                x2={Math.min(W - 1, band1Start + Math.max(firstBandW - 2, 8))}
                y2={y(metric.first.medianTenths)}
                stroke="var(--accent-bg)"
                strokeWidth={2.6}
                strokeLinecap="round"
              />
            ) : null}
            {metric.last.medianTenths !== null ? (
              <line
                data-median="last"
                x1={Math.max(1, band2Start - Math.min(4, lastBandW / 4))}
                y1={y(metric.last.medianTenths)}
                x2={W - 2}
                y2={y(metric.last.medianTenths)}
                stroke="var(--accent-bg)"
                strokeWidth={2.6}
                strokeLinecap="round"
              />
            ) : null}
            {metric.all.map((point) => (
              <circle
                key={point.date}
                data-reading-date={point.date}
                cx={xForDate(point.date)}
                cy={y(point.tenths)}
                r={timeline.period === 28 ? 3.3 : 2.5}
                fill="var(--bg-surface)"
                stroke="var(--text-primary)"
                strokeWidth={1.5}
              />
            ))}
          </svg>
          <span className="text-secondary flex items-center justify-between text-[10px] leading-tight tabular-nums" data-testid={`body-range-label-${key}`}>
            <span>
              {metric.all.length === 1
                ? '单点实测读数'
                : lo === hi
                  ? `读数均为 ${formatTenths(lo)} ${unit} · 独立缩放`
                  : `读数范围 ${formatTenths(lo)}–${formatTenths(hi)} ${unit} · 独立缩放`}
            </span>
            {metric.all.length >= 2 ? <span>相邻 ≤8 天连线</span> : <span />}
          </span>
        </>
      )}

      {!qualified && metric.latest ? (
        metric.recentPair ? (
          <span className="mt-1 block space-y-0.5 text-[11px] leading-snug" data-testid={`body-pair-compare-${key}`}>
            <span className="text-primary block tabular-nums">
              最近两次实测：{formatShortDate(metric.recentPair.earlier.date, timeline.today)}{' '}
              {formatTenths(metric.recentPair.earlier.tenths)} →{' '}
              {formatShortDate(metric.recentPair.later.date, timeline.today)}{' '}
              {formatTenths(metric.recentPair.later.tenths)} {unit}（相隔 {metric.recentPair.gapDays} 天）
            </span>
            <span className="text-secondary block text-[10px]">
              仅作两次实测对照，非阶段差值 · 下次在相近时间再记即可
            </span>
          </span>
        ) : (
          <span className="text-secondary mt-1 block text-[11px]" data-testid={`body-next-hint-${key}`}>
            下次在相近时间再记一笔即可，点此核对原始读数
          </span>
        )
      ) : null}
    </button>
  );
}
