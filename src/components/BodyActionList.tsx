import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { weightToMilli } from '../utils/weight';
import {
  ACTION_STATUS_LABELS,
  briefAction,
  formatDateRangeShort,
  formatFeeling,
  formatFullDate,
  type ActionComparison,
  type ActionDaySample,
  type BodyTimeline,
} from '../utils/bodyChanges';
import { formatWeightMilli } from '../utils/weight';

interface ActionEvidenceRowProps {
  item: ActionComparison;
  timeline: BodyTimeline;
  expanded: boolean;
  onToggle: () => void;
  onOpenExercise: (id: string) => void;
  showReasonInline?: boolean;
}

function tagColorClass(status: ActionComparison['status']): string {
  if (status === 'down') return 'text-amber';
  if (status === 'up' || status === 'same' || status === 'mixed') return 'text-primary';
  return 'text-secondary';
}

/** 单个动作的证据行：四个训练日明细 + 每日原始组次 + 打开动作详情 */
export function ActionEvidenceRow({
  item,
  timeline,
  expanded,
  onToggle,
  onOpenExercise,
  showReasonInline = false,
}: ActionEvidenceRowProps) {
  const [openRaw, setOpenRaw] = useState<Record<string, boolean>>({});

  function toggleRaw(logId: string) {
    setOpenRaw((prev) => ({ ...prev, [logId]: !prev[logId] }));
  }

  function renderDay(day: ActionDaySample) {
    const rawOpen = Boolean(openRaw[day.logId]);
    return (
      <div
        key={day.logId}
        className="bg-app mb-1.5 rounded-lg px-2.5 py-2"
        data-testid={`body-day-${day.logId}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 tabular-nums">
          <span className="text-secondary text-[11px]">
            {day.segmentLabel} · {formatFullDate(day.date)}
          </span>
          {day.isLegacy ? (
            <span className="text-muted text-[11px]">旧版未拆组（仅日期）</span>
          ) : day.repsComplete && day.bestReps !== null && day.weightMilli !== null ? (
            <span className="text-primary text-[12px] font-semibold">
              {formatWeightMilli(day.weightMilli)} {day.unit} × {day.bestReps} 次
            </span>
          ) : (
            <span className="text-amber text-[11px] font-medium">
              {day.weightMilli !== null ? `${formatWeightMilli(day.weightMilli)} ${day.unit} · ` : ''}
              次数未填齐 {day.filledMainSets}/{day.totalMainSets}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => toggleRaw(day.logId)}
          aria-expanded={rawOpen}
          data-testid={`body-raw-toggle-${day.logId}`}
          className="text-secondary mt-1 flex min-h-[26px] items-center gap-1 text-[11px]"
        >
          <span>{day.isLegacy ? '原始日志说明' : `当日原始组次（${day.realEntries.length} 组）`}</span>
          <ChevronDown
            size={12}
            aria-hidden="true"
            className={`transition-transform duration-150 ${rawOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {rawOpen ? (
          day.isLegacy ? (
            <p className="text-secondary mt-1 text-[11px] leading-relaxed">
              旧版未拆组日志，无逐组明细；为避免伪造组数或借用其他重量次数，不参与表现比较。
            </p>
          ) : (
            <ol
              className="bg-surface border-subtle mt-1.5 space-y-1 rounded-lg border p-2 text-[11px] tabular-nums"
              data-testid={`body-raw-sets-${day.logId}`}
            >
              {day.realEntries.map((entry, index) => {
                const isMain = day.mainSetIds.includes(entry.id);
                return (
                  <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className={isMain ? 'text-primary font-medium' : 'text-secondary'}>
                      第 {index + 1} 组{isMain ? ' · 主力' : ''}
                    </span>
                    <span className="text-secondary">
                      <strong className="text-primary font-medium">
                        {formatWeightMilli(weightToMilli(entry.totalWeight ?? 0))} {entry.unit}
                        {entry.reps !== undefined ? ` × ${entry.reps} 次` : ' · 未填次数'}
                      </strong>{' '}
                      · {formatFeeling(entry.feeling)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )
        ) : null}
      </div>
    );
  }

  return (
    <div
      id={`body-action-${item.exerciseId}`}
      className="border-subtle border-t first:border-t-0"
      data-testid={`body-action-${item.exerciseId}`}
      data-status={item.status}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex min-h-[50px] w-full items-center gap-2 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="text-primary block break-words text-[13px] font-medium leading-snug">
            {item.name}
          </span>
          <span className="text-secondary mt-0.5 block text-[11px] leading-tight tabular-nums">
            {briefAction(item)}
          </span>
        </span>
        <span
          className={`shrink-0 text-[12px] font-semibold ${tagColorClass(item.status)}`}
          style={item.status === 'up' ? { color: 'var(--accent-bg)' } : undefined}
        >
          {ACTION_STATUS_LABELS[item.status]}
        </span>
        <ChevronRight
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className={`text-muted shrink-0 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
        />
      </button>

      {showReasonInline && item.status === 'skip' ? (
        <p className="text-secondary -mt-1 pb-2 text-[11px] leading-snug">{item.why}</p>
      ) : null}

      {expanded ? (
        <div className="pb-3 text-[12px]" data-testid={`body-action-detail-${item.exerciseId}`}>
          {item.first.length === 0 && item.last.length === 0 ? null : (
            <>
          <div>
            <p className="text-secondary mb-1.5 text-[11px] font-medium tabular-nums">
              首段 {formatDateRangeShort(timeline.firstStart, timeline.firstEnd, timeline.today)}
            </p>
            {item.first.map(renderDay)}
            {item.first.length < 2 ? (
              <p className="text-secondary mb-2 text-[11px]">
                首段还缺 {2 - item.first.length} 个训练日（已有 {item.first.length}/2 天）
              </p>
            ) : null}
          </div>

          <div className="mt-2">
            <p className="text-secondary mb-1.5 text-[11px] font-medium tabular-nums">
              末段 {formatDateRangeShort(timeline.lastStart, timeline.lastEnd, timeline.today)}
            </p>
            {item.last.map(renderDay)}
            {item.last.length < 2 ? (
              <p className="text-secondary mb-2 text-[11px]">
                末段还缺 {2 - item.last.length} 个训练日（已有 {item.last.length}/2 天）
              </p>
            ) : null}
          </div>
            </>
          )}

          {item.extraNotes && item.extraNotes.length > 0 ? (
            <div className="bg-app mt-2 rounded-lg px-2.5 py-2" data-testid={`body-extra-evidence-${item.exerciseId}`}>
              <p className="text-secondary text-[11px] font-medium">其他动作证据（整组 / 目标成绩，不额外投票）</p>
              <ul className="text-primary mt-1 space-y-0.5 text-[11px] leading-relaxed">
                {item.extraNotes.map((note) => (
                  <li key={note}>· {note}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="text-secondary mt-2 leading-relaxed">{item.why}</p>

          <button
            type="button"
            onClick={() => onOpenExercise(item.exerciseId)}
            data-testid={`body-open-exercise-${item.exerciseId}`}
            className="btn-secondary mt-2.5 h-8 rounded-lg px-3 text-[11px] font-medium"
          >
            打开「{item.name}」动作详情
          </button>
        </div>
      ) : null}
    </div>
  );
}
