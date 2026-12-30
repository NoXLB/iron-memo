import { ArrowUp, ChevronRight, RefreshCw, Target, TriangleAlert } from 'lucide-react';
import type { TrainingOverview } from '../utils/status';
import type { BodyChangesReport } from '../utils/bodyChanges';
import { EFFORT_LABELS } from '../utils/workout';
import { formatWeightMilli } from '../utils/weight';
import { formatAchievement, formatDurationClock } from '../utils/trainingTypes';
import { BodyChangesCard } from './BodyChangesCard';

interface OverviewPanelProps {
  overview: TrainingOverview;
  bodyReport: BodyChangesReport;
  hasTodayBodyRecord: boolean;
  profileWeightKg?: number;
  hasAnyBodyRecords: boolean;
  onOpenBodyChanges: () => void;
  onOpenBodyRecord: () => void;
  onConfirmProfileWeight: () => void;
  onSelectPart: (part: string) => void;
  onReview: () => void;
  onOpenExercise: (id: string) => void;
}

/**
 * 首页「总览」面板（替换原「全部」）：
 * - 本周概览 3 格卡 + 7 日出勤圆点条 + 原有训练复盘入口
 * - 身体变化卡（原代谢卡位置；代谢估算与资料移至设置）
 * - 今日已练快捷清单（点击直达详情继续加组）
 * - 部位恢复与周组数（按最久未练排序，点击切换部位 Tab）
 * - 动作状态提示（可尝试加重 / 注意负荷 / 回归适应）
 */
export function OverviewPanel({
  overview,
  bodyReport,
  hasTodayBodyRecord,
  profileWeightKg,
  hasAnyBodyRecords,
  onOpenBodyChanges,
  onOpenBodyRecord,
  onConfirmProfileWeight,
  onSelectPart,
  onReview,
  onOpenExercise,
}: OverviewPanelProps) {
  const loadColor =
    overview.overallLoadKind === 'high'
      ? 'text-danger'
      : overview.overallLoadKind === 'good'
        ? 'text-green'
        : overview.overallLoadKind === 'light'
          ? 'text-amber'
          : 'text-secondary';

  return (
    <div className="space-y-3 px-3.5 pb-8 pt-2" data-testid="overview-panel">
      {/* 1. 本周概览 3 格 + 7 日出勤条 */}
      <section aria-label="本周训练概览" className="surface space-y-3 rounded-2xl border p-3.5">
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-subtle/60 bg-app min-w-0 rounded-xl p-2.5">
            <div className="text-muted text-[11px] leading-none">本周出勤</div>
            <div
              className="text-primary mt-1.5 text-[20px] font-bold leading-none tabular-nums"
              data-testid="overview-week-days"
            >
              {overview.thisWeekTrainingDays}{' '}
              <span className="text-secondary text-[11px] font-normal">天</span>
            </div>
            <div className="text-secondary mt-1 truncate text-[10px] leading-tight tabular-nums">
              近4周均 {overview.avg4WeekDays} 天
            </div>
          </div>

          <div className="bg-app min-w-0 rounded-xl p-2.5">
            <div className="text-muted text-[11px] leading-none">本周有效组</div>
            <div
              className="text-primary mt-1.5 text-[20px] font-bold leading-none tabular-nums"
              data-testid="overview-effective-sets"
            >
              {overview.thisWeekEffectiveSets}{' '}
              <span className="text-secondary text-[11px] font-normal">组</span>
            </div>
            <div className="text-secondary mt-1 truncate text-[10px] leading-tight tabular-nums">
              合适{overview.thisWeekGoodSets} · 吃力{overview.thisWeekHardSets}
            </div>
          </div>

          <div className="bg-app min-w-0 rounded-xl p-2.5">
            <div className="text-muted text-[11px] leading-none">整体负荷</div>
            <div
              className={`mt-1.5 truncate text-[13px] font-semibold leading-snug ${loadColor}`}
              data-testid="overview-load-label"
            >
              {overview.overallLoadLabel}
            </div>
            <div className="text-secondary mt-1 truncate text-[10px] leading-tight tabular-nums">
              {overview.hardRatio !== null
                ? `吃力占比 ${overview.hardRatio}%`
                : overview.thisWeekLegacyLogs > 0
                  ? `${overview.thisWeekLegacyLogs}条旧记录`
                  : '待记组数'}
            </div>
          </div>
        </div>

        {overview.thisWeekLegacyLogs > 0 && overview.thisWeekEffectiveSets > 0 ? (
          <p className="text-muted text-[11px] leading-tight tabular-nums">
            另有 {overview.thisWeekLegacyLogs} 条旧版记录未拆组，不计入有效组数
          </p>
        ) : null}

        {/* 7 日出勤小点条 */}
        <div
          className="border-subtle grid grid-cols-7 gap-1 border-t pt-2.5 text-center"
          aria-label="本周每日出勤情况"
        >
          {overview.thisWeekDays.map((day) => (
            <div key={day.date} className="flex flex-col items-center gap-1">
              <span
                className={`text-[10px] leading-none ${
                  day.isToday ? 'text-primary font-semibold' : 'text-muted'
                }`}
              >
                {day.label}
              </span>
              <span
                aria-label={`${day.date}${day.trained ? ' 已练' : day.isFuture ? ' 未到' : ' 休息'}`}
                className={`h-2.5 w-2.5 rounded-full transition-colors ${
                  day.trained
                    ? 'bg-green'
                    : day.isToday
                      ? 'border-subtle border-2 bg-transparent'
                      : day.isFuture
                        ? 'bg-subtle/50 opacity-40'
                        : 'bg-subtle'
                }`}
              />
            </div>
          ))}
        </div>
        <button type="button" onClick={onReview} aria-label="训练复盘"
          className="border-subtle card-press flex w-full items-center gap-2 border-t pt-3 text-[13px] font-semibold">
          训练复盘
          <span className="text-secondary ml-auto text-xs font-normal">近 28 天突破与分布</span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </section>

      {/* 1.5 身体变化卡（替换原基础代谢卡位置；近 28 天固定） */}
      <BodyChangesCard
        report={bodyReport}
        hasTodayRecord={hasTodayBodyRecord}
        profileWeightKg={profileWeightKg}
        hasAnyBodyRecords={hasAnyBodyRecords}
        onOpenDetail={onOpenBodyChanges}
        onRecordToday={onOpenBodyRecord}
        onConfirmProfileWeight={onConfirmProfileWeight}
      />

      {/* 2. 今日已练快捷清单 */}
      {overview.todayTrained.length > 0 ? (
        <section
          aria-label="今日已练"
          className="surface rounded-2xl border p-3.5"
          data-testid="overview-today-list"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-primary text-[13px] font-semibold tracking-tight">今日已练</h2>
            <span className="text-muted text-[11px] tabular-nums">
              {overview.todayTrained.length} 个动作 · 点击续记
            </span>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {overview.todayTrained.map(({ exercise, derived, setsCount, repFeeling }) => (
              <li key={exercise.id}>
                <button
                  type="button"
                  onClick={() => onOpenExercise(exercise.id)}
                  className="card-press flex w-full items-center justify-between gap-2 rounded-lg py-2 text-left"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="bg-green h-1.5 w-1.5 shrink-0 rounded-full" aria-hidden="true" />
                    <span className="text-primary truncate text-[13px] font-medium">
                      {exercise.name}
                    </span>
                    <span className="bg-subtle text-secondary shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none">
                      {exercise.bodyPart}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[12px] tabular-nums">
                    {derived.currentStage ? (
                      <span className="text-primary font-semibold">
                        {formatWeightMilli(derived.currentStage.totalMilli)} {derived.currentStage.unit}
                      </span>
                    ) : derived.trainingType !== 'weighted' && derived.typeState.lastBest !== null ? (
                      <span className="text-primary font-semibold">
                        {derived.trainingType === 'timed'
                          ? formatDurationClock(derived.typeState.lastBest)
                          : formatAchievement(derived.typeState.lastBest, derived.trainingType)}
                      </span>
                    ) : null}
                    {setsCount !== null ? (
                      <span className="text-secondary">· {setsCount}组</span>
                    ) : null}
                    {repFeeling ? (
                      <span
                        className={`text-[11px] font-medium ${
                          repFeeling === 'easy'
                            ? 'text-green'
                            : repFeeling === 'hard'
                              ? 'text-danger'
                              : 'text-secondary'
                        }`}
                      >
                        {EFFORT_LABELS[repFeeling]}
                      </span>
                    ) : null}
                    <ChevronRight size={14} strokeWidth={1.8} className="text-muted" aria-hidden="true" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* 3. 部位恢复与周组数 */}
      <section
        aria-label="部位恢复与周组数"
        className="surface rounded-2xl border p-3.5"
        data-testid="overview-bodyparts"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-primary text-[13px] font-semibold tracking-tight">部位恢复与周组数</h2>
          <span className="text-muted text-[11px]">按最久未练排序</span>
        </div>
        <ul className="divide-y divide-[var(--border-subtle)]">
          {overview.bodyPartStatuses.map((status) => {
            const recoveryColor =
              status.recoveryKind === 'overdue'
                ? 'text-amber font-medium'
                : status.recoveryKind === 'ready' || status.recoveryKind === 'today'
                  ? 'text-green'
                  : 'text-secondary';

            const timeText =
              status.daysSinceLast === null
                ? '未记录'
                : status.daysSinceLast <= 0
                  ? '今天已练'
                  : `${status.daysSinceLast} 天前`;

            return (
              <li key={status.bodyPart}>
                <button
                  type="button"
                  onClick={() => onSelectPart(status.bodyPart)}
                  data-testid={`overview-part-${status.bodyPart}`}
                  className="card-press flex w-full items-center justify-between gap-2 rounded-lg py-2.5 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="bg-subtle text-primary inline-flex min-w-[28px] shrink-0 items-center justify-center rounded-md px-1.5 py-1 text-[12px] font-medium leading-none">
                      {status.bodyPart}
                    </span>
                    <div className="flex min-w-0 items-baseline gap-1.5 text-[12px] tabular-nums">
                      <span className={status.daysSinceLast === null ? 'text-muted' : 'text-primary font-medium'}>
                        {timeText}
                      </span>
                      {status.recoveryKind !== 'today' && status.exerciseCount > 0 && status.daysSinceLast !== null ? (
                        <span className={`truncate text-[11px] ${recoveryColor}`}>
                          {status.recoveryLabel}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 text-[11px] tabular-nums">
                    {status.exerciseCount === 0 ? (
                      <span className="text-muted">去添加</span>
                    ) : status.thisWeekEffectiveSets > 0 ? (
                      <span className="text-secondary">本周 {status.thisWeekEffectiveSets} 组</span>
                    ) : status.thisWeekLegacyLogs > 0 ? (
                      <span className="text-muted">本周 {status.thisWeekLegacyLogs} 条旧记录</span>
                    ) : (
                      <span className="text-muted">本周 0 组</span>
                    )}
                    <ChevronRight size={14} strokeWidth={1.8} className="text-muted" aria-hidden="true" />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 4. 动作状态提示 */}
      <section
        aria-label="动作状态提示"
        className="surface rounded-2xl border p-3.5"
        data-testid="overview-alerts"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-primary text-[13px] font-semibold tracking-tight">动作状态提示</h2>
          {overview.alerts.length > 0 ? (
            <span className="text-muted text-[11px] tabular-nums">{overview.alerts.length} 项关注</span>
          ) : null}
        </div>
        {overview.alerts.length === 0 ? (
          <p className="text-secondary py-1 text-[12px]">各动作负荷平稳，按计划推进即可。</p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {overview.alerts.map((alert) => {
              const badgeClass =
                alert.kind === 'goal'
                  ? 'text-green'
                  : alert.kind === 'increase'
                    ? 'text-amber'
                    : alert.kind === 'overload'
                      ? 'text-danger'
                      : 'text-primary';
              return (
                <li key={alert.exercise.id}>
                  <button
                    type="button"
                    onClick={() => onOpenExercise(alert.exercise.id)}
                    data-testid={`overview-alert-${alert.exercise.id}`}
                    className="card-press flex w-full items-center justify-between gap-2 rounded-lg py-2 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-1.5 text-[12px]">
                      {alert.kind === 'goal' ? (
                        <Target size={13} strokeWidth={1.9} className="text-green shrink-0" aria-hidden="true" />
                      ) : alert.kind === 'increase' ? (
                        <ArrowUp size={13} strokeWidth={2.2} className="text-amber shrink-0" aria-hidden="true" />
                      ) : alert.kind === 'overload' ? (
                        <TriangleAlert size={13} strokeWidth={2} className="text-danger shrink-0" aria-hidden="true" />
                      ) : (
                        <RefreshCw size={12} strokeWidth={2} className="text-secondary shrink-0" aria-hidden="true" />
                      )}
                      <span className={`shrink-0 font-semibold ${badgeClass}`}>{alert.title}</span>
                      <span className="text-muted" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-primary truncate font-medium">{alert.exercise.name}</span>
                      {alert.derived.trainingType !== 'weighted' && alert.derived.typeState.lastBest !== null ? (
                        <span className="text-secondary shrink-0 tabular-nums">
                          {alert.derived.trainingType === 'timed'
                            ? formatDurationClock(alert.derived.typeState.lastBest)
                            : formatAchievement(alert.derived.typeState.lastBest, alert.derived.trainingType)}
                        </span>
                      ) : null}
                      {alert.derived.currentStage ? (
                        <span className="text-secondary shrink-0 tabular-nums">
                          {formatWeightMilli(alert.derived.currentStage.totalMilli)} {alert.derived.currentStage.unit}
                        </span>
                      ) : null}
                    </div>
                    <span className="text-secondary shrink-0 text-[11px] tabular-nums">{alert.reasonText}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
