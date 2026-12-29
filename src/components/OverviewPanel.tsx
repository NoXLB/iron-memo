import { ArrowUp, ChevronRight, Flame, RefreshCw, TriangleAlert } from 'lucide-react';
import type { TrainingOverview } from '../utils/status';
import type { MetabolismSummary } from '../utils/metabolism';
import { EFFORT_LABELS } from '../utils/workout';
import { formatWeightMilli } from '../utils/weight';

interface OverviewPanelProps {
  overview: TrainingOverview;
  metabolism: MetabolismSummary;
  onOpenSettings: () => void;
  onSelectPart: (part: string) => void;
  onReview: () => void;
  onOpenExercise: (id: string) => void;
}

const fmtKcal = (value: number) => Math.round(value).toLocaleString('en-US');

/**
 * 首页「总览」面板（替换原「全部」）：
 * - 本周概览 3 格卡 + 7 日出勤圆点条
 * - 今日已练快捷清单（点击直达详情继续加组）
 * - 部位恢复与周组数（按最久未练排序，点击切换部位 Tab）
 * - 动作状态提示（可尝试加重 / 注意负荷 / 回归适应）
 */
export function OverviewPanel({
  overview,
  metabolism,
  onOpenSettings,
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

      {/* 1.5 当前基础代谢（结合近 28 天力量训练估算每日总消耗） */}
      <section
        aria-label="当前基础代谢"
        className="surface rounded-2xl border p-3.5"
        data-testid="overview-metabolism"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-primary flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
            <Flame size={15} strokeWidth={2} className="text-amber" aria-hidden="true" />
            当前基础代谢
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-secondary hover:text-primary flex items-center gap-0.5 text-[11px] font-medium"
            data-testid="metabolism-edit"
          >
            {metabolism.ready ? '修改资料' : '去填写'}
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>

        {metabolism.ready && metabolism.bmr !== null ? (
          <>
            <div className="mt-2 flex items-baseline gap-2">
              <span
                className="text-primary text-[26px] font-bold leading-none tabular-nums"
                data-testid="metabolism-bmr-value"
              >
                {fmtKcal(metabolism.bmr)}
              </span>
              <span className="text-secondary text-[12px]">kcal/天</span>
              <span className="bg-subtle text-secondary ml-auto rounded-full px-2 py-0.5 text-[10px] leading-none">
                {metabolism.formula === 'katch-mcardle' ? '瘦体重公式' : 'Mifflin–St Jeor'}
              </span>
            </div>
            {metabolism.uncertaintyRange ? (
              <p className="text-muted mt-1.5 text-[11px] tabular-nums">
                公式估算 · 常见个体差异约 {fmtKcal(metabolism.uncertaintyRange.min)}–{fmtKcal(metabolism.uncertaintyRange.max)}
              </p>
            ) : null}
            <div className="border-subtle mt-3 flex items-center justify-between gap-2 border-t pt-2.5 text-[12px]">
              <span className="text-secondary">结合训练频次的每日总消耗</span>
              <span className="text-primary font-semibold tabular-nums" data-testid="metabolism-tdee-value">
                约 {metabolism.tdee !== null ? fmtKcal(metabolism.tdee) : '-'} kcal/天
              </span>
            </div>
            <p className="text-muted mt-1 text-[11px] leading-relaxed tabular-nums">
              近 28 天力量训练 {metabolism.activity.trainingDays28} 天（周均 {metabolism.activity.weeklyTrainingDays} 天）· {metabolism.activity.factorLabel}，活动系数 {metabolism.activity.factor}
            </p>

            <details className="text-secondary mt-2.5 text-[11px] leading-relaxed" data-testid="metabolism-details">
              <summary className="text-muted cursor-pointer select-none py-0.5">计算依据与精度说明</summary>
              <ul className="bg-subtle mt-2 space-y-1.5 rounded-xl px-3 py-2.5 tabular-nums">
                <li>当前公式：{metabolism.formulaLabel}{metabolism.leanMassKg !== null ? `（瘦体重约 ${metabolism.leanMassKg} kg）` : ''}</li>
                {metabolism.mifflinBmr !== null && metabolism.formula !== 'mifflin-st-jeor' ? (
                  <li>Mifflin–St Jeor 对照：{fmtKcal(metabolism.mifflinBmr)} kcal/天</li>
                ) : null}
                {metabolism.harrisBenedictBmr !== null ? (
                  <li>修订版 Harris–Benedict 对照：{fmtKcal(metabolism.harrisBenedictBmr)} kcal/天</li>
                ) : null}
                {metabolism.referenceBmr !== null ? (
                  <li>
                    你填写的参考值：{fmtKcal(metabolism.referenceBmr)} kcal/天
                    {metabolism.referenceDelta !== null && metabolism.referenceDelta !== 0
                      ? `（比当前公式${metabolism.referenceDelta > 0 ? '高' : '低'} ${fmtKcal(Math.abs(metabolism.referenceDelta))}）`
                      : ''}
                  </li>
                ) : null}
                <li className="text-secondary pt-1">
                  力量训练频次主要影响日常活动消耗（TDEE），对基础代谢本身的直接拉动很小；瘦体重才是代谢的核心。每日总消耗未单独计入额外步数与有氧差异，仅作参考。
                </li>
              </ul>
            </details>
          </>
        ) : (
          <div className="mt-2 space-y-2" data-testid="metabolism-empty">
            <p className="text-primary text-[14px] font-medium">填写身体数据后自动估算</p>
            <p className="text-secondary text-[12px] leading-relaxed">
              还缺：{metabolism.missingLabels.join('、')}
              {metabolism.missingLabels.length > 0 ? '；或只填「体重 + 体脂率」按瘦体重估算。' : '。'}
            </p>
            <p className="text-muted text-[11px] leading-relaxed tabular-nums">
              近 28 天力量训练 {metabolism.activity.trainingDays28} 天（周均 {metabolism.activity.weeklyTrainingDays} 天），填好后会同步给出每日总消耗参考。
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="btn-secondary h-9 w-full rounded-xl text-[12px] font-medium"
              data-testid="metabolism-fill-button"
            >
              去填写身高、体重、性别、年龄
            </button>
          </div>
        )}
      </section>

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
                alert.kind === 'increase'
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
                      {alert.kind === 'increase' ? (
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
