import { useMemo, useState } from 'react';
import {
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  Info,
  Moon,
  Plus,
  Sun,
  Target,
} from 'lucide-react';
import type { Theme } from '../types';
import type { BodyMetricField } from '../utils/bodyRecords';
import { BODY_GOAL_LABELS } from '../utils/bodyRecords';
import {
  formatDateRangeShort,
  formatShortDate,
  type BodyChangesReport,
  type BodyPeriod,
  type BodyEvidenceTarget,
  type MetricKey,
} from '../utils/bodyChanges';
import { BodyMetricChart } from '../components/BodyMetricChart';
import { ActionEvidenceRow } from '../components/BodyActionList';

interface BodyChangesPageProps {
  report: BodyChangesReport;
  period: BodyPeriod;
  onPeriodChange: (period: BodyPeriod) => void;
  theme: Theme;
  onToggleTheme: () => void;
  onBack: () => void;
  onOpenGoalPicker: () => void;
  onOpenMethod: () => void;
  onOpenHistory: (metric?: MetricKey) => void;
  onOpenRecord: (date: string, focusField?: BodyMetricField) => void;
  onOpenExercise: (id: string) => void;
}

function phraseSpans(title: string) {
  // 按中文逗号切分为完整短句，短句内部保持不可拆分（inline-block），短句之间允许换行，避免「小」字单字孤行
  const chunks = title.split('，');
  const parts: string[] = [];
  chunks.forEach((chunk, idx) => {
    const text = idx < chunks.length - 1 ? `${chunk}，` : chunk;
    if (text) parts.push(text);
  });
  if (parts.length <= 1) return title;
  return parts.map((part, idx) => (
    <span key={`${idx}-${part}`} className="inline-block">
      {part}
    </span>
  ));
}

export function BodyChangesPage({
  report,
  period,
  onPeriodChange,
  theme,
  onToggleTheme,
  onBack,
  onOpenGoalPicker,
  onOpenMethod,
  onOpenHistory,
  onOpenRecord,
  onOpenExercise,
}: BodyChangesPageProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [skipOpen, setSkipOpen] = useState(false);
  const { timeline, summary } = report;

  const metricByKey = useMemo(
    () => ({ weight: report.weight, waist: report.waist }),
    [report.weight, report.waist],
  );
  const hasAnyMedian =
    report.weight.first.medianTenths !== null ||
    report.weight.last.medianTenths !== null ||
    report.waist.first.medianTenths !== null ||
    report.waist.last.medianTenths !== null;

  const hasTodayRecord =
    report.weight.latest?.date === report.today || report.waist.latest?.date === report.today;

  function toggleExercise(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function scrollAndFocus(id: string) {
    window.setTimeout(() => {
      const el = document.getElementById(`body-action-${id}`);
      if (!el) return;
      el.scrollIntoView?.({ block: 'start' });
      const btn = el.querySelector('button') as HTMLButtonElement | null;
      btn?.focus({ preventScroll: true });
    }, 30);
  }

  function openExerciseEvidence(id: string) {
    const target = report.items.find((item) => item.exerciseId === id);
    setExpandedIds((prev) => ({ ...prev, [id]: true }));
    if (target?.status === 'skip') setSkipOpen(true);
    scrollAndFocus(id);
  }

  function handleEvidence(target: BodyEvidenceTarget | null) {
    if (!target) return;
    if (target.kind === 'metric') onOpenHistory(target.metric);
    else if (target.kind === 'history') onOpenHistory();
    else openExerciseEvidence(target.exerciseId);
  }

  function handleDownEntry() {
    const downItems = report.items.filter((item) => item.status === 'down');
    if (downItems.length === 0) return;
    setExpandedIds((prev) => {
      const next = { ...prev };
      for (const item of downItems) next[item.exerciseId] = true;
      return next;
    });
    scrollAndFocus(downItems[0].exerciseId);
  }

  const measurementSection = (
    <section
      aria-label="身体变化摘要与测量"
      className="surface rounded-2xl border p-3.5"
      data-testid="body-measurement-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-secondary text-[12px] tabular-nums">
          {formatDateRangeShort(timeline.windowStart, timeline.windowEnd, timeline.today)}
        </span>
        <button
          type="button"
          onClick={onOpenMethod}
          className="text-secondary flex min-h-[30px] items-center gap-1 text-[11px] font-medium"
          data-testid="body-method-button"
        >
          比较依据
          <Info size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>

      {report.hasRecentBody ? (
        <>
          <h2 className="text-primary mt-1 text-[18px] font-semibold leading-snug tracking-tight" data-testid="body-summary-title">
            {phraseSpans(summary.title)}
          </h2>
          {summary.sub ? (
            <p className="text-secondary mt-1.5 text-[13px] leading-relaxed">{summary.sub}</p>
          ) : null}

          {summary.evidence ? (
            <button
              type="button"
              onClick={() => handleEvidence(summary.evidence)}
              data-testid="body-evidence-link"
              className="bg-app card-press mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left text-[12px] leading-snug"
            >
              <span className="text-primary">{summary.evidence.label}</span>
              <ChevronRight size={15} className="text-muted shrink-0" aria-hidden="true" />
            </button>
          ) : null}

          <div className="border-subtle mt-3 flex items-center justify-between border-t pt-2.5 text-[11px]">
            <span className="text-secondary">
              {hasAnyMedian ? '首尾各 14 天的中位数' : '观察期内实测读数分布'}
            </span>
            <span className="text-secondary tabular-nums">
              {hasAnyMedian ? (
                <>
                  ○ 实测　<span style={{ color: 'var(--accent-bg)' }}>━ 中位数</span>
                </>
              ) : (
                '○ 圆点为实测读数'
              )}
            </span>
          </div>

          <div>
            {report.metricOrder.map((key, index) => (
              <div key={key} className={index > 0 ? 'border-subtle border-t' : ''}>
                <BodyMetricChart
                  metric={metricByKey[key]}
                  timeline={timeline}
                  onOpenBasis={() => onOpenHistory(key)}
                />
              </div>
            ))}
          </div>
          <div className="text-secondary mt-1 flex justify-between text-[10px] tabular-nums" aria-hidden="true">
            <span>{formatShortDate(timeline.firstStart, timeline.today)} 起首段 14 天</span>
            <span>{formatShortDate(timeline.lastStart, timeline.today)} 起末段 14 天</span>
          </div>
        </>
      ) : (
        <div className="py-5 text-center">
          <div className="bg-app border-subtle text-secondary mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border">
            <ChartNoAxesCombined size={22} strokeWidth={1.6} aria-hidden="true" />
          </div>
          <h2 className="text-primary mt-3 text-[18px] font-semibold leading-snug">{summary.title}</h2>
          <p className="text-secondary mx-auto mt-1.5 max-w-[300px] text-[12px] leading-relaxed">
            {summary.sub}
          </p>
          <div className="mt-4 flex justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenHistory()}
              className="btn-secondary h-10 rounded-xl px-4 text-[13px] font-medium"
            >
              历史记录
            </button>
            <button
              type="button"
              onClick={() => onOpenRecord(timeline.today)}
              className="btn-primary h-10 rounded-xl px-5 text-[13px] font-semibold"
            >
              记一笔
            </button>
          </div>
        </div>
      )}
    </section>
  );

  const actionsSection = (
    <section
      aria-label="主力单组表现"
      className="surface rounded-2xl border p-3.5"
      data-testid="body-actions-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-primary text-[15px] font-semibold tracking-tight">主力单组表现</h2>
        <button
          type="button"
          onClick={onOpenMethod}
          className="text-secondary flex min-h-[30px] items-center gap-1 text-[11px] tabular-nums"
          data-testid="body-actions-method-link"
        >
          {report.n} 个可比 · {report.skip} 个未比较
          <Info size={12} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      <p className="text-secondary mt-1 text-[11px] leading-relaxed">
        首段与末段各取最后 2 个不同训练日，比较主力重量与主力单组最佳次数；每个动作最多一票。整组或目标成绩独立列在动作证据下，不额外投票；新训练类型暂未比较、不挤入分母。
      </p>

      {report.down > 0 ? (
        <button
          type="button"
          onClick={handleDownEntry}
          data-testid="body-down-entry"
          className="bg-amber-soft mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12px]"
        >
          <span className="text-primary font-medium tabular-nums">
            有 {report.down} 个动作末段表现较低
          </span>
          <span className="text-secondary flex items-center text-[11px]">
            展开核对 <ChevronRight size={13} aria-hidden="true" />
          </span>
        </button>
      ) : null}

      {report.items.length === 0 ? (
        <p className="text-secondary py-4 text-[12px] leading-relaxed">
          所选期间没有训练记录。同一动作在首尾两段各练 2 天并填齐主力重量次数后，这里会自动比较；身体测量可以一直留空。
        </p>
      ) : (
        <div className="mt-2">
          <div data-testid="body-comparable-actions">
            {report.displayItems.map((item) => (
              <ActionEvidenceRow
                key={item.exerciseId}
                item={item}
                timeline={timeline}
                expanded={Boolean(expandedIds[item.exerciseId])}
                onToggle={() => toggleExercise(item.exerciseId)}
                onOpenExercise={onOpenExercise}
              />
            ))}
          </div>

          {report.skippedItems.length > 0 ? (
            <div className="border-subtle mt-1 border-t pt-1">
              <button
                type="button"
                onClick={() => setSkipOpen((v) => !v)}
                aria-expanded={skipOpen}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-[12px]"
                data-testid="body-skip-toggle"
              >
                <span className="text-secondary">为什么有 {report.skip} 个动作未比较？</span>
                <ChevronRight
                  size={14}
                  className={`text-muted transition-transform duration-150 ${skipOpen ? 'rotate-90' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {skipOpen ? (
                <div data-testid="body-skipped-list">
                  {report.skippedItems.map((item) => (
                    <ActionEvidenceRow
                      key={item.exerciseId}
                      item={item}
                      timeline={timeline}
                      expanded={Boolean(expandedIds[item.exerciseId])}
                      onToggle={() => toggleExercise(item.exerciseId)}
                      onOpenExercise={onOpenExercise}
                      showReasonInline
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );

  return (
    <div className="app-outer bg-app min-h-[100dvh]">
      <div className="bg-app relative mx-auto min-h-[100dvh] w-full max-w-[440px] sm:border-x sm:border-subtle">
        <header className="bg-scrim border-subtle sticky top-0 z-20 border-b backdrop-blur-md">
          <div className="flex h-14 items-center gap-1 px-2">
            <button
              type="button"
              onClick={onBack}
              aria-label="返回总览"
              data-testid="body-back"
              className="text-primary card-press -ml-1 flex h-10 w-10 items-center justify-center rounded-full"
            >
              <ChevronLeft size={22} strokeWidth={1.8} aria-hidden="true" />
            </button>
            <h1 className="text-primary text-[17px] font-semibold tracking-tight">身体变化</h1>
            <div className="ml-auto flex items-center gap-1">
              <span className="text-muted hidden text-[11px] tabular-nums min-[360px]:inline">
                截至 {formatShortDate(timeline.today, timeline.today)}
              </span>
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
                className="text-primary card-press flex h-9 w-9 items-center justify-center rounded-full"
              >
                {theme === 'dark' ? (
                  <Sun size={17} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Moon size={17} strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </header>

        <main className="space-y-3 px-3.5 pb-28 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div
              className="bg-subtle flex rounded-[11px] p-[3px]"
              role="group"
              aria-label="比较周期"
            >
              {([28, 90] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onPeriodChange(p)}
                  aria-pressed={period === p}
                  data-testid={`body-period-${p}`}
                  className={`min-h-[32px] rounded-lg border px-3.5 text-[13px] transition-colors duration-150 tabular-nums ${
                    period === p
                      ? 'bg-surface text-primary border-subtle font-semibold'
                      : 'border-transparent text-secondary font-medium'
                  }`}
                >
                  近 {p} 天
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onOpenGoalPicker}
              data-testid="body-goal-button"
              className="bg-subtle text-primary flex min-h-[38px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium"
              aria-label={`关注点：${BODY_GOAL_LABELS[report.goal]}，点击切换`}
            >
              <Target size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{BODY_GOAL_LABELS[report.goal]}</span>
              <ChevronDown size={13} className="text-secondary" aria-hidden="true" />
            </button>
          </div>

          {report.actionListFirst ? (
            <>
              {actionsSection}
              {measurementSection}
            </>
          ) : (
            <>
              {measurementSection}
              {actionsSection}
            </>
          )}

          <p className="text-muted pt-0.5 text-center text-[11px] leading-relaxed">
            只描述已有记录，不设身体评分，也不推算肌肉、脂肪或热量缺口。
          </p>
        </main>

        <footer
          className="bg-surface border-subtle fixed bottom-0 left-1/2 z-20 w-full max-w-[440px] -translate-x-1/2 border-t px-3.5 pt-2.5"
          style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}
          data-testid="body-bottom-bar"
        >
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => onOpenHistory()}
              data-testid="body-open-history"
              className="btn-secondary flex h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-[13px] font-medium"
            >
              <History size={16} strokeWidth={1.8} aria-hidden="true" />
              历史
            </button>
            <button
              type="button"
              onClick={() => onOpenRecord(timeline.today)}
              data-testid="body-bottom-record"
              className="btn-primary flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[14px] font-semibold"
            >
              {hasTodayRecord ? (
                '编辑今天'
              ) : (
                <>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" />
                  记录身体数据
                </>
              )}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
