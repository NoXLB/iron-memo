import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Stage } from '../types';
import {
  buildChartRuns,
  formatMonthDay,
  formatStageChain,
  formatStageDelta,
  type ChartRun,
} from '../utils/workout';
import { formatWeightMilli } from '../utils/weight';

interface TrendChartProps {
  stages: Stage[];
  today: string;
}

const VIEW_W = 320;
const VIEW_H = 150;
const PAD_LEFT = 10;
const PAD_RIGHT = 14;
const PAD_TOP = 18;
const PAD_BOTTOM = 24;

/**
 * 多单位进阶趋势图（纯内联 SVG）：
 * - 每个阶段一个数据点，横轴按阶段先后排列并标注阶段起始日；
 * - 仅 1 个阶段（无论多少条日志）显示占位提示，不画空坐标系；
 * - 单位变化时断开折线，按连续同单位区间使用独立刻度；
 * - 跨单位不计算差值/涨跌方向/百分比；单点区间只列重量和单位。
 */
export function TrendChart({ stages, today }: TrendChartProps) {
  const runs = useMemo(() => buildChartRuns(stages), [stages]);
  const [showTable, setShowTable] = useState(false);

  if (stages.length <= 1) {
    return (
      <div
        data-testid="chart-placeholder"
        className="text-secondary border-subtle flex h-40 flex-col items-center justify-center rounded-xl border border-dashed px-4 text-center"
      >
        <span className="text-[13px]">记录新重量后自动生成进阶曲线</span>
        <span className="text-muted mt-1 text-[11px]">
          {stages.length === 1
            ? '每个阶段对应曲线上的一个数据点'
            : '同一阶段的多次维持只算一个点'}
        </span>
      </div>
    );
  }

  // 为每个连续同单位区间计算独立的纵向刻度（各自归一化到图表高度）
  const geometry = computeGeometry(runs);

  return (
    <div data-testid="trend-chart" data-run-count={runs.length}>
      <div className="text-secondary mb-1 flex items-center justify-between gap-2 text-[11px]">
        <span>每个阶段 1 个点 · 横轴为阶段起始日</span>
        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          className="text-secondary inline-flex items-center gap-1 text-[11px] underline-offset-2 hover:underline"
          aria-pressed={showTable}
        >
          <RefreshCw size={11} strokeWidth={1.8} aria-hidden="true" />
          {showTable ? '收起数据' : '数据表'}
        </button>
      </div>
      <div className="h-40 w-full">
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="xMidYMid meet"
          className="mx-auto block h-full w-full overflow-visible"
          role="img"
          aria-label="进阶趋势图：每个阶段一个数据点"
        >
          <defs>
            {geometry.map((g) => (
              <linearGradient
                key={`grad-${g.run.runIndex}`}
                id={`chart-gradient-${g.run.runIndex}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor="var(--chart-line)" stopOpacity="0.15" />
                <stop offset="100%" stopColor="var(--chart-line)" stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>

          {/* 仅 3 条极淡水平虚线；隐藏垂直网格与坐标轴实线 */}
          {[0.25, 0.5, 0.75].map((ratio) => (
            <line
              key={ratio}
              x1={PAD_LEFT}
              x2={VIEW_W - PAD_RIGHT}
              y1={PAD_TOP + (VIEW_H - PAD_TOP - PAD_BOTTOM) * ratio}
              y2={PAD_TOP + (VIEW_H - PAD_TOP - PAD_BOTTOM) * ratio}
              stroke="var(--border-subtle)"
              strokeWidth="1"
              strokeDasharray="3 4"
              strokeOpacity="0.15"
            />
          ))}

          {geometry.map((g) => {
            const { run } = g;
            const first = run.points[0];
            const last = run.points[run.points.length - 1];
            const areaPath = `${g.path} L ${g.points[g.points.length - 1].x} ${
              VIEW_H - PAD_BOTTOM
            } L ${g.points[0].x} ${VIEW_H - PAD_BOTTOM} Z`;
            return (
              <g key={run.runIndex} data-testid={`chart-run-${run.runIndex}`} data-unit={run.unit}>
                {/* 区间背景微区分，提示独立刻度 */}
                <rect
                  x={g.points[0].x - 10}
                  y={PAD_TOP - 6}
                  width={g.points[g.points.length - 1].x - g.points[0].x + 20}
                  height={VIEW_H - PAD_TOP - PAD_BOTTOM + 12}
                  rx="8"
                  fill="var(--bg-subtle)"
                  opacity="0.35"
                />
                {run.isSinglePoint ? null : (
                  <>
                    <path d={areaPath} fill={`url(#chart-gradient-${run.runIndex})`} />
                    <path
                      d={g.path}
                      fill="none"
                      stroke="var(--chart-line)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      data-testid={`chart-line-${run.runIndex}`}
                    />
                  </>
                )}
                {g.points.map((pt) => (
                  <g key={pt.stageIndex}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={pt.stageIndex === stages[stages.length - 1].index ? 4 : 3}
                      fill={pt.stageIndex === stages[stages.length - 1].index ? 'var(--chart-line)' : 'var(--bg-surface)'}
                      stroke="var(--chart-line)"
                      strokeWidth="2"
                    />
                    <text
                      x={pt.x}
                      y={pt.y - 9}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="600"
                      fill="var(--text-primary)"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {formatWeightMilli(g.points.find((p) => p.stageIndex === pt.stageIndex)?.totalMilli ?? 0)}
                    </text>
                    <text
                      x={pt.x}
                      y={VIEW_H - 8}
                      textAnchor="middle"
                      fontSize="9"
                      fill="var(--text-secondary)"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {formatMonthDay(g.points.find((p) => p.stageIndex === pt.stageIndex)?.date ?? '', today).replace(
                        /年|月|日/g,
                        (m) => (m === '月' ? '/' : m === '日' ? '' : ''),
                      )}
                    </text>
                  </g>
                ))}
                {/* 区间单位标签，标明每段独立刻度 */}
                <text
                  x={(g.points[0].x + g.points[g.points.length - 1].x) / 2}
                  y={PAD_TOP - 7}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--text-secondary)"
                >
                  {run.unit}
                </text>
                <title>
                  {`${run.unit} 区间：${run.points
                    .map((pt) => `${formatWeightMilli(pt.totalMilli)} ${pt.unit}`)
                    .join('、')}${run.isSinglePoint ? '（单点区间，不连线）' : ''}；${first.date} 至 ${last.date}`}
                </title>
              </g>
            );
          })}
        </svg>
      </div>

      {/* 跃迁串：逐项带单位，过长可横向查看 */}
      <div
        className="no-scrollbar text-secondary mt-2 overflow-x-auto whitespace-nowrap text-[12px] tabular-nums"
        data-testid="stage-chain"
      >
        {formatStageChain(stages)}
      </div>

      {showTable ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-[12px] tabular-nums" data-testid="chart-table">
            <thead className="text-muted">
              <tr>
                <th className="py-1 font-normal">阶段起始</th>
                <th className="py-1 font-normal">重量</th>
                <th className="py-1 font-normal">次数</th>
                <th className="py-1 font-normal">区间刻度</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((stage) => (
                <tr key={stage.index} className="border-subtle border-t">
                  <td className="py-1">{stage.startDate}</td>
                  <td className="text-primary py-1 font-medium">
                    {formatWeightMilli(stage.totalMilli)} {stage.unit}
                  </td>
                  <td className="py-1">{stage.count}</td>
                  <td className="text-secondary py-1">
                    {runs.find((run) => run.points.some((pt) => pt.stageIndex === stage.index))?.unit ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

interface GeometryRun {
  run: ChartRun;
  points: { x: number; y: number; stageIndex: number; totalMilli: number; date: string; unit: string }[];
  path: string;
}

/** 每个连续同单位区间各自独立归一化纵轴刻度，并在横轴按阶段先后均分位置 */
function computeGeometry(runs: ChartRun[]): GeometryRun[] {
  const totalPoints = runs.reduce((sum, run) => sum + run.points.length, 0);
  const usableW = VIEW_W - PAD_LEFT - PAD_RIGHT;
  const usableH = VIEW_H - PAD_TOP - PAD_BOTTOM;
  const step = totalPoints > 1 ? usableW / (totalPoints - 1) : 0;
  const allPoints = runs.flatMap((run) => run.points);

  return runs.map((run) => {
    const range = run.maxMilli - run.minMilli;
    const points = run.points.map((pt) => {
      const globalIndex = allPoints.findIndex((p) => p.stageIndex === pt.stageIndex);
      const x = totalPoints > 1 ? PAD_LEFT + step * globalIndex : VIEW_W / 2;
      // 区间内独立刻度：range 为 0 时画在中间高度，避免除零
      const ratio = range === 0 ? 0.5 : (pt.totalMilli - run.minMilli) / range;
      const y = PAD_TOP + (1 - ratio) * usableH;
      return { x, y, stageIndex: pt.stageIndex, totalMilli: pt.totalMilli, date: pt.date, unit: pt.unit };
    });
    const path = points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
      .join(' ');
    return { run, points, path };
  });
}

export { formatStageDelta };
