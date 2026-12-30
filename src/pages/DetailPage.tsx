import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Target,
  Timer,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { DerivedExercise, EffortLevel, Exercise, GoalProgress, SetEntry, Settings, TrainingGoal, WorkoutLog } from '../types';
import {
  CALC_TYPE_LABELS,
  formatSignedWeight,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  weightToMilli,
} from '../utils/weight';
import {
  EFFORT_LABELS,
  countLogs,
  formatMonthDay,
  formatRelativeTrainingTime,
  formatStageDelta,
} from '../utils/workout';
import { TrendChart } from '../components/TrendChart';
import { ConfirmDialog } from '../components/Sheet';
import { QuickLogBar, type QuickDraftInfo, type QuickLogProps, type ReuseRequest, type WeightSourceLike } from '../components/QuickLogBar';
import { MOTION } from '../constants/motion';
import {
  TRAINING_TYPE_LABELS,
  formatAchievement,
  formatDuration,
  formatDurationClock,
  getEntryTrainingType,
  getLogTrainingType,
  getTrainingType,
  usesWeight,
} from '../utils/trainingTypes';
import {
  describeGoalProgress,
  describeGoalRule,
  describeGoalTitle,
  isGoalConditionValid,
  realEntries,
} from '../utils/goals';
import {
  buildSetComparison,
  compactValue,
  draftFromComparisonSet,
  originalOrder,
  type ComparisonRow,
  type ComparisonSet,
  type SetComparison,
} from '../utils/setComparison';
import { progressOnDate, PROGRESS_PRIORITY, type ProgressAchievement } from '../utils/progress';

interface DetailPageProps {
  exercise: Exercise | null;
  derived: DerivedExercise | null;
  today: string;
  settings: Settings;
  onBack: () => void;
  onReview: () => void;
  onEditAction: () => void;
  onDeleteAction: () => void;
  onOpenGoalEditor: () => void;
  onOpenGoalDetail: () => void;
  onQuickLogSet: QuickLogProps['onRecord'];
  previewDate: QuickLogProps['previewDate'];
  onEditLog: (log: WorkoutLog) => void;
  onEditEntry: (log: WorkoutLog, entry: SetEntry, setNumber: number) => void;
  onDeleteLog: (log: WorkoutLog) => Promise<{ ok: boolean; message: string }>;
  onDeleteEntry: (log: WorkoutLog, entry: SetEntry) => Promise<{ ok: boolean; message: string }>;
}

function feelingTextClass(feeling: EffortLevel | null | undefined): string {
  if (feeling === 'easy') return 'text-green';
  if (feeling === 'hard') return 'text-danger';
  if (feeling === 'good') return 'text-primary';
  return 'text-muted';
}

function feelingBadgeClass(feeling: EffortLevel | null | undefined): string {
  if (feeling === 'easy') return 'bg-green-soft text-green';
  if (feeling === 'hard') return 'bg-danger-soft text-danger';
  if (feeling === 'good') return 'bg-subtle text-primary';
  return 'bg-subtle text-secondary';
}

function entryValue(entry: SetEntry, timed: boolean): number | undefined {
  return timed ? entry.durationSec : entry.reps;
}

function deltaClass(tone: ComparisonRow['deltaTone']): string {
  if (tone === 'up' || tone === 'good') return 'text-green font-medium';
  if (tone === 'down') return 'text-secondary';
  if (tone === 'same') return 'text-secondary';
  return 'text-muted';
}

function proofSummary(
  comparison: SetComparison,
  items: ProgressAchievement[],
  goal: TrainingGoal | null,
  progress: GoalProgress | null,
  advanceAllowed = true,
): { headline: string; detail: string; quiet: boolean } | null {
  const type = comparison.trainingType;
  const valueWord = (v: number) => formatAchievement(v, type);
  const change = (i: number) => {
    const prev = comparison.prevSets[i]?.value;
    const cur = comparison.todaySets[i]?.value;
    if (prev === null || prev === undefined || cur === null || cur === undefined) return '';
    return `第 ${i + 1} 组从 ${valueWord(prev)} 到 ${valueWord(cur)}`;
  };
  const aligned =
    comparison.sameCondition &&
    comparison.prevSets.length === comparison.todaySets.length &&
    comparison.todaySets.length > 0 &&
    comparison.totalDelta !== null;
  const totalLine = aligned
    ? comparison.totalDelta === 0
      ? `两天都是 ${valueWord(comparison.totalToday as number)}`
      : `合计 ${valueWord(comparison.totalPrev as number)} → ${valueWord(comparison.totalToday as number)}`
    : '';
  const changedIndexes = comparison.todaySets
    .map((s, i) => {
      const p = comparison.prevSets[i]?.value;
      return s.value !== null && p !== null && p !== undefined && s.value > p ? i : -1;
    })
    .filter((i) => i >= 0);

  if (goal && progress && progress.done) {
    const headline = progress.upperDone && goal.maxValue !== undefined
      ? `${goal.setCount} 组都达到上限 ${valueWord(goal.maxValue)}`
      : `已完成 ${goal.setCount} 组，每组至少 ${valueWord(goal.minValue)}`;
    let detail = describeGoalProgress(goal, progress);
    if (goal.maxValue !== undefined && progress.done && !progress.upperDone) {
      detail = `${detail} · ${progress.upperSetNumbers.length}/${goal.setCount} 组达到 ${formatAchievement(goal.maxValue, goal.trainingType)}`;
    }
    if (progress.upperDone) {
      if (progress.lastSetHard) detail = `${detail} · 末组吃力，保留成绩并收起进阶邀请`;
      else if (advanceAllowed) detail = `${detail} · 已达上限，可保留目标或设置下一阶段，重量不自动修改`;
    }
    if (aligned) {
      const last = changedIndexes[changedIndexes.length - 1];
      detail = `${totalLine}${last !== undefined ? `，${change(last)}` : ''}。${detail}`;
    }
    return { headline, detail, quiet: false };
  }
  const primary = items.find((item) => item.isRecord) ?? items[0];
  if (primary) {
    let detail = primary.detail;
    if (primary.kind === 'attempt-main' && comparison.hasPrevious) {
      detail = '最初只试了一组，最近三个训练日都用它作主力。';
    } else if (primary.kind === 'later-sets' && changedIndexes.length > 0) {
      const idx = changedIndexes[0];
      detail = `第 ${idx + 1} 组从 ${valueWord(comparison.prevSets[idx].value as number)} 到 ${valueWord(comparison.todaySets[idx].value as number)}。${totalLine ? totalLine + '。' : ''}`;
    }
    return { headline: primary.headline, detail, quiet: false };
  }
  if (comparison.todaySets.length === 0) return null;
  if (comparison.totalDelta !== null && comparison.totalDelta !== 0) {
    return {
      headline: totalLine,
      detail: comparison.bestToday !== null && comparison.bestPrev !== null
        ? `单组最佳 ${valueWord(comparison.bestPrev)} → ${valueWord(comparison.bestToday)}。点开看逐组依据。`
        : '点开看逐组依据。',
      quiet: true,
    };
  }
  const count = Math.min(comparison.todaySets.length, comparison.prevSets.length || comparison.todaySets.length);
  const sum = (sets: ComparisonSet[], n: number) => {
    const values = sets.slice(0, n).map((s) => s.value);
    return values.every((v): v is number => v !== null) ? values.reduce((a, b) => a + b, 0) : null;
  };
  const todaySum = sum(comparison.todaySets, count);
  const prevSum = comparison.sameCondition ? sum(comparison.prevSets, count) : null;
  if (todaySum !== null && prevSum !== null) {
    return {
      headline: `前 ${count} 组合计 ${valueWord(todaySum)}`,
      detail: `上次前 ${count} 组为 ${valueWord(prevSum)}。点开看逐组依据。`,
      quiet: true,
    };
  }
  if (comparison.bestToday !== null) {
    return {
      headline: `今天截至目前 · 单组最佳 ${valueWord(comparison.bestToday)}`,
      detail: comparison.todaySets.some((s) => s.value === null)
        ? '有组未填次数/时长，空白不按 0 计算，可点该组补记。'
        : '点今天的组次可修改；继续记录会实时更新对照。',
      quiet: true,
    };
  }
  return {
    headline: `今天已记 ${comparison.todaySets.length} 组`,
    detail: '有组未填次数/时长，空白不按 0 计算，可点该组补记。',
    quiet: true,
  };
}

function RestTimer({ active, resetTick, bottom }: { active: boolean; resetTick: number; bottom: number }) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [pausedElapsed, setPausedElapsed] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const lastTick = useRef(resetTick);

  useEffect(() => {
    if (!active) return;
    if (resetTick !== lastTick.current) {
      lastTick.current = resetTick;
      setStartedAt(Date.now());
      setPausedElapsed(null);
      setNow(Date.now());
      setOpen(true);
    }
  }, [resetTick, active]);

  useEffect(() => {
    if (!open || pausedElapsed !== null || startedAt === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [open, pausedElapsed, startedAt]);

  if (!active || !open || startedAt === null) return null;
  const elapsed = pausedElapsed !== null ? pausedElapsed : Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <div
      className="surface fixed inset-x-0 z-30 mx-auto flex w-full max-w-[440px] items-center justify-between gap-2 border-t px-3.5 py-1.5 text-[12px] tabular-nums"
      style={{ bottom: `${bottom}px` }}
      data-testid="rest-timer"
    >
      <span className="text-secondary flex items-center gap-1.5">
        <Timer size={13} strokeWidth={1.9} aria-hidden="true" />
        距记组
        <strong className="text-primary font-semibold" data-testid="rest-timer-value">
          {formatDurationClock(elapsed)}
        </strong>
        <span className="text-muted hidden min-[360px]:inline">从零正计时 · 不计入表现</span>
      </span>
      <span className="flex items-center gap-1">
        <button
          type="button"
          data-testid="rest-timer-toggle"
          onClick={() => {
            if (pausedElapsed !== null) {
              setStartedAt(Date.now() - pausedElapsed * 1000);
              setPausedElapsed(null);
              setNow(Date.now());
            } else {
              setPausedElapsed(elapsed);
            }
          }}
          className="btn-secondary flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium"
          aria-label={pausedElapsed !== null ? '继续组间计时' : '暂停组间计时'}
        >
          {pausedElapsed !== null ? <Play size={11} aria-hidden="true" /> : <Pause size={11} aria-hidden="true" />}
          {pausedElapsed !== null ? '继续' : '暂停'}
        </button>
        <button
          type="button"
          data-testid="rest-timer-close"
          onClick={() => setOpen(false)}
          className="text-secondary flex h-7 w-7 items-center justify-center rounded-lg"
          aria-label="关闭组间计时"
        >
          <X size={13} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

const layoutClass =
  'text-primary space-y-3 px-4 pt-3';

export function DetailPage({
  exercise,
  derived,
  today,
  settings,
  onBack,
  onReview,
  onEditAction,
  onDeleteAction,
  onOpenGoalEditor,
  onOpenGoalDetail,
  onQuickLogSet,
  previewDate,
  onEditLog,
  onEditEntry,
  onDeleteLog,
  onDeleteEntry,
}: DetailPageProps) {
  const reduce = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [actionError, setActionError] = useState('');
  const [pendingDeleteAction, setPendingDeleteAction] = useState(false);
  const [pendingDeleteLog, setPendingDeleteLog] = useState<WorkoutLog | null>(null);
  const [pendingDeleteLastEntry, setPendingDeleteLastEntry] = useState<{
    log: WorkoutLog;
    entry: SetEntry;
    setNumber: number;
  } | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const [actionBarHeight, setActionBarHeight] = useState(123);
  const [viewMode, setViewMode] = useState<'compare' | 'detail'>('detail');
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [reuseRequest, setReuseRequest] = useState<ReuseRequest | null>(null);
  const reuseNonceRef = useRef(0);
  const [restTick, setRestTick] = useState(0);
  const [draftInfo, setDraftInfo] = useState<QuickDraftInfo | null>(null);
  const handleDraftChange = (info: QuickDraftInfo) => {
    setDraftInfo((prev) => {
      if (
        prev &&
        prev.date === info.date &&
        prev.trainingType === info.trainingType &&
        prev.weight?.calcType === info.weight?.calcType &&
        prev.weight?.unit === info.weight?.unit &&
        prev.weight?.totalWeight === info.weight?.totalWeight
      ) {
        return prev;
      }
      return info;
    });
  };

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  useEffect(() => {
    const el = actionBarRef.current;
    if (!el) return;
    const measure = () => setActionBarHeight(el.getBoundingClientRect().height || 123);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      vv?.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
    };
  }, [exercise?.id]);

  useEffect(() => {
    const stages = derived?.stages ?? [];
    setExpanded(new Set(stages.length > 0 ? [stages[stages.length - 1].index] : []));
    setMenuOpen(false);
    setActionError('');
    setEvidenceOpen(false);
    setReuseRequest(null);
    setDraftInfo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id]);

  // 逐组对照：随草稿的目标日期与配重实时更新；今天的进度反馈仍以今天实际记录为准
  const targetDate = draftInfo?.date ?? today;
  const comparison = useMemo(() => {
    if (!exercise) return null;
    const type = getTrainingType(exercise);
    const weight = draftInfo && usesWeight(type) && draftInfo.weight ? draftInfo.weight : null;
    const condition = weight && weight.totalWeight !== undefined && weight.unit !== undefined
      ? { calcType: weight.calcType, unit: weight.unit, totalWeight: weight.totalWeight }
      : null;
    return buildSetComparison(exercise, targetDate, condition);
  }, [exercise, today, targetDate, draftInfo]);
  const todayComparison = useMemo(
    () => (exercise ? buildSetComparison(exercise, today) : null),
    [exercise, today],
  );
  useEffect(() => {
    if (!todayComparison) return;
    setViewMode(todayComparison.hasPrevious ? 'compare' : 'detail');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id, today, todayComparison?.hasPrevious]);

  const stageCount = derived?.stages.length ?? 0;
  useEffect(() => {
    if (stageCount === 0) return;
    setExpanded((prev) => {
      if (prev.has(stageCount - 1)) return prev;
      const next = new Set(prev);
      next.add(stageCount - 1);
      return next;
    });
  }, [stageCount]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const active = document.activeElement;
      if (active && active !== document.body) {
        (active as HTMLElement).scrollIntoView?.({ block: 'nearest' });
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  const orderedStagesDesc = useMemo(
    () => (derived ? [...derived.stages].reverse() : []),
    [derived],
  );

  const todayProgress = useMemo(
    () => (exercise ? progressOnDate(exercise, today, settings).sort((a, b) => PROGRESS_PRIORITY[a.kind] - PROGRESS_PRIORITY[b.kind]) : []),
    [exercise, today, settings],
  );

  if (!exercise || !derived) {
    return (
      <div className="bg-app flex min-h-[100dvh] flex-col items-center justify-center px-6 text-center">
        <p className="text-primary text-[15px] font-medium">找不到这个动作</p>
        <p className="text-secondary mt-1 text-xs">它可能已被删除，或链接有误。</p>
        <button
          type="button"
          onClick={onBack}
          className="btn-primary mt-4 h-10 rounded-full px-5 text-[13px] font-medium"
        >
          返回训练记录
        </button>
      </div>
    );
  }

  const ex = exercise;
  const { currentStage,
    showHint,
    hasLogs,
    lastLog,
    trainedToday,
    currentCalcType,
    currentUnit,
    todaySummary,
    lastDaySummary,
    isReturning,
    returnGapDays,
    statusKind,
    prMilli,
    trainingType,
    activeGoal,
    pausedGoal,
    goalProgress,
    typeState,
    reminderKind,
    reminderText,
  } = derived;

  const weightBased = usesWeight(trainingType);
  const timed = trainingType === 'timed';
  const todayLog = exercise.logs.find((log) => log.date === today) ?? null;
  // 待记录/补记的默认配重只来自目标日已有的组，或目标日之前最近的同类型记录；
  // 目标日之前没有记录时留空，由用户明确填写，绝不带入目标日之后的成绩。
  const typeLogsForSource = exercise.logs.filter((log) => getLogTrainingType(log) === trainingType);
  const targetLogForSource = typeLogsForSource.find((log) => log.date === targetDate) ?? null;
  const sourceForTarget: WeightSourceLike | null = targetLogForSource
    ? targetLogForSource.entries?.at(-1) ?? targetLogForSource
    : [...typeLogsForSource]
        .filter((log) => log.date < targetDate)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .at(-1) ?? null;
  const repFeeling = todaySummary?.representative.feeling ?? lastDaySummary?.representative.feeling ?? null;
  const repTotalMilli = todaySummary?.representative.totalMilli ?? 0;
  const todayEntries = realEntries(todayLog);
  const comp = comparison as SetComparison;
  const baseComp = todayComparison as SetComparison;
  const todayTableComp = targetDate === today ? comp : baseComp;
  const advanceAllowed =
    reminderKind !== 'returning' &&
    reminderKind !== 'overload' &&
    !goalProgress?.lastSetHard;
  const activeGoalInvalid = activeGoal ? !isGoalConditionValid(activeGoal) : false;
  const proof = baseComp
    ? proofSummary(baseComp, todayProgress, activeGoal, goalProgress, advanceAllowed)
    : null;

  function toggleStage(index: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function useLastFrom(c: SetComparison) {
    const draft = draftFromComparisonSet(c.nextReference, trainingType);
    if (!draft) return;
    reuseNonceRef.current += 1;
    setReuseRequest({ nonce: reuseNonceRef.current, draft });
    setActionError('');
  }

  async function handleRequestDeleteEntry(log: WorkoutLog, entry: SetEntry, setNumber: number) {
    if (log.entries && log.entries.length === 1) {
      setPendingDeleteLastEntry({ log, entry, setNumber });
      return;
    }
    setActionError('');
    const result = await onDeleteEntry(log, entry);
    if (!result.ok) setActionError(result.message);
  }

  async function handleConfirmDeleteLastEntry() {
    if (!pendingDeleteLastEntry || busyDelete) return;
    setBusyDelete(true);
    try {
      const result = await onDeleteEntry(pendingDeleteLastEntry.log, pendingDeleteLastEntry.entry);
      if (!result.ok) setActionError(result.message);
      setPendingDeleteLastEntry(null);
    } finally {
      setBusyDelete(false);
    }
  }

  async function handleDeleteConfirmedLog() {
    if (!pendingDeleteLog || busyDelete) return;
    setBusyDelete(true);
    try {
      const result = await onDeleteLog(pendingDeleteLog);
      if (!result.ok) setActionError(result.message);
      setPendingDeleteLog(null);
    } finally {
      setBusyDelete(false);
    }
  }

  // ---- 今日块头部（逐组对照 / 今日明细 可切换） ----
  const todaySummaryText = (() => {
    if (!todayLog) return '';
    if (weightBased) {
      return todaySummary && !todaySummary.isLegacy
        ? `共 ${todaySummary.totalSets} 组 · 有效 ${todaySummary.effectiveSets} 组`
        : '旧版记录（1 条）';
    }
    if (todayEntries.length === 0) return '旧版记录（1 条）';
    const effective = todayEntries.filter((entry) => entry.feeling !== 'easy').length;
    return `共 ${todayEntries.length} 组 · 有效 ${effective} 组`;
  })();

  function renderComparisonTable(c: SetComparison, interactive: boolean, showReuse = true) {
    return (
      <div data-testid="set-comparison-table" data-same-condition={c.sameCondition ? 'true' : 'false'} data-target-date={c.today}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-primary text-[13px] font-semibold tracking-tight">逐组对照</h3>
          {showReuse ? (
            <button
              type="button"
              data-testid="use-last-btn"
              disabled={!c.nextReference}
              onClick={() => useLastFrom(c)}
              className="text-secondary h-8 rounded-lg px-2 text-[12px] font-medium disabled:opacity-40"
              aria-label="用上次对应组的配重和已填次数填入一组草稿，不复制体感"
            >
              用上次
            </button>
          ) : <span aria-hidden="true" />}
        </div>
        <table className="mt-1 w-full table-fixed border-separate border-spacing-0 text-left text-[12px] tabular-nums">
          <thead>
            <tr className="text-muted">
              <th className="w-[16%] py-1 font-normal">组次</th>
              <th className="w-[27%] py-1 font-normal">上次 {c.lastDate ? formatMonthDay(c.lastDate, today) : '—'}</th>
              <th className="w-[28%] py-1 font-normal">
                {c.today === today ? '今天' : '补记'} {formatMonthDay(c.today, today)}
              </th>
              <th className="w-[29%] py-1 text-right font-normal">{c.deltaDimension}</th>
            </tr>
          </thead>
          <tbody>
            {c.rows.map((row) => (
              <tr
                  key={row.setNumber}
                  data-testid={`comparison-row-${row.setNumber}`}
                  data-next={row.isNext ? 'true' : 'false'}
                  className={`border-subtle border-t ${row.isNext ? 'bg-app' : ''}`}
                >
                  <td className="text-muted py-2 text-[11px]">第 {row.setNumber} 组</td>
                  <td className="text-secondary py-2">
                    {row.prev ? (
                      <span>
                        {compactValue(row.prev.value, c.trainingType)}
                        {row.prev.feeling ? <small className="ml-1 text-[10px]">{EFFORT_LABELS[row.prev.feeling]}</small> : null}
                        {(!c.sameCondition || c.trainingType === 'assisted') && row.prev.weightText ? (
                          <small className="text-muted block text-[10px]">{row.prev.weightText}</small>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-muted">{c.prevLegacy ? '旧版仅配重' : '—'}</span>
                    )}
                  </td>
                  <td className="py-2">
                    {row.today ? (
                      <div className="flex items-center gap-1" data-testid={`today-set-${row.today.originalSetNumber ?? row.setNumber}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (!interactive || !todayLog || !row.today?.entry) return;
                            onEditEntry(todayLog, row.today.entry, row.today.originalSetNumber ?? row.setNumber);
                          }}
                          className="text-primary min-h-[28px] flex-1 text-left font-semibold"
                          aria-label={`编辑第 ${row.today.originalSetNumber ?? row.setNumber} 组`}
                        >
                          {compactValue(row.today.value, c.trainingType)}
                          {row.today.feeling ? (
                            <small className={`ml-1 text-[10px] font-normal ${feelingTextClass(row.today.feeling)}`}>
                              {EFFORT_LABELS[row.today.feeling]}
                            </small>
                          ) : null}
                        </button>
                        {interactive && todayLog && row.today.entry ? (
                          <>
                            <button
                              type="button"
                              data-testid={`edit-today-set-${row.today.originalSetNumber ?? row.setNumber}`}
                              onClick={() => onEditEntry(todayLog, row.today!.entry as SetEntry, row.today!.originalSetNumber ?? row.setNumber)}
                              aria-label={`编辑第 ${row.today.originalSetNumber ?? row.setNumber} 组`}
                              className="text-secondary flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                            >
                              <Pencil size={12} strokeWidth={1.8} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-today-set-${row.today.originalSetNumber ?? row.setNumber}`}
                              onClick={() => void handleRequestDeleteEntry(todayLog, row.today!.entry as SetEntry, row.today!.originalSetNumber ?? row.setNumber)}
                              aria-label={`删除第 ${row.today.originalSetNumber ?? row.setNumber} 组`}
                              className="text-danger flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                            >
                              <Trash2 size={12} strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          </>
                        ) : null}
                      </div>
                    ) : row.isNext ? (
                      <span className="text-green text-[13px] font-semibold" data-testid="next-pending">待记录</span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className={`py-2 text-right text-[11px] ${deltaClass(row.deltaTone)}`}>{row.deltaText}</td>
                </tr>
            ))}
          </tbody>
        </table>
        {c.todayOtherSets > 0 && c.sameCondition ? (
          <p className="text-muted mt-1 text-[11px]">今天另有 {c.todayOtherSets} 组其他重量单列，不计入本次对齐。</p>
        ) : null}
        {c.note ? <p className="text-secondary mt-2 text-[11px] leading-relaxed" data-testid="comparison-note">{c.note}</p> : null}
        <details className="mt-2 text-[11px]" data-testid="original-order">
          <summary className="text-secondary cursor-pointer">展开原始顺序（含其他重量与热身）</summary>
          <div className="text-secondary mt-1.5 space-y-1 tabular-nums">
            {c.lastDate ? (
              <p>
                上次 {c.lastDate}：
                {originalOrder(ex, c.lastDate).map((o) => `第${o.setNumber}组 ${o.text}`).join('；') || '旧版记录，仅配重'}
              </p>
            ) : null}
            <p>
              {c.today === today ? '今天' : '补记'} {c.today}：
              {originalOrder(ex, c.today).map((o) => `第${o.setNumber}组 ${o.text}`).join('；') || '还没记录'}
            </p>
          </div>
        </details>
      </div>
    );
  }

  const evidenceRows: { title: string; text: string }[] = [];
  if (activeGoal && goalProgress) {
    evidenceRows.push({
      title: `目标 · ${describeGoalRule(activeGoal)}`,
      text:
        (goalProgress.matchedSetNumbers.length
          ? `计入基础目标的是第 ${goalProgress.matchedSetNumbers.join('、')} 组。`
          : '还没有确认达标的组。') +
        (activeGoal.maxValue !== undefined && goalProgress.upperSetNumbers.length
          ? `上限单独统计，计入第 ${goalProgress.upperSetNumbers.join('、')} 组。`
          : '') +
        (goalProgress.missingCount > 0 ? '未填项不参与达标判断。' : '') +
        `当天累计够 ${activeGoal.setCount} 组就能完成目标。`,
    });
  }
  const assistNote = (s: ComparisonSet) =>
    `${usesWeight(baseComp.trainingType) ? `${s.weightText} · ` : ''}${compactValue(s.value, baseComp.trainingType)}${s.feeling ? `（${EFFORT_LABELS[s.feeling]}）` : ''}`;
  if (baseComp.lastDate) {
    evidenceRows.push({
      title: `上次 ${baseComp.lastDate} · ${baseComp.prevConditionLabel || baseComp.conditionLabel}`,
      text: baseComp.prevLegacy
        ? originalOrder(ex, baseComp.lastDate).map((o) => o.text).join('；') || '旧版记录，仅日期与配重。'
        : baseComp.prevSets.map(assistNote).join('、') || '无对应组',
    });
  }
  evidenceRows.push({
    title: `今天 ${today} · 截至目前${baseComp.conditionLabel ? ` · ${baseComp.conditionLabel}` : ''}`,
    text: baseComp.todaySets.length
      ? baseComp.todaySets.map(assistNote).join('、')
      : '还没记录',
  });
  for (const item of todayProgress) {
    evidenceRows.push({ title: item.headline, text: `${item.detail} 计入组号：第 ${item.setNumbers.join('、')} 组。` });
  }
  if (baseComp.sameCondition && baseComp.bestPrev !== null && baseComp.bestToday !== null) {
    evidenceRows.push({
      title: baseComp.trainingType === 'timed' ? '单组最长' : '单组最佳',
      text: `${formatAchievement(baseComp.bestPrev, baseComp.trainingType)} → ${formatAchievement(baseComp.bestToday, baseComp.trainingType)}。`,
    });
  }
  if (baseComp.sameCondition && baseComp.first3Prev !== null && baseComp.first3Today !== null) {
    evidenceRows.push({
      title: baseComp.trainingType === 'timed' ? '前三组最短时长' : '前三组最少次数',
      text: `上次 ${formatAchievement(baseComp.first3Prev, baseComp.trainingType)}，今天 ${formatAchievement(baseComp.first3Today, baseComp.trainingType)}。固定看前 3 组，不挑成绩最好的三组。`,
    });
  }
  if (baseComp.totalPrev !== null && baseComp.totalToday !== null) {
    evidenceRows.push({
      title: baseComp.totalPrev === baseComp.totalToday ? `两天都是 ${formatAchievement(baseComp.totalToday, baseComp.trainingType)}` : '总次数',
      text: `${formatAchievement(baseComp.totalPrev, baseComp.trainingType)} → ${formatAchievement(baseComp.totalToday, baseComp.trainingType)}（组数相同且逐组填齐才比较）。`,
    });
  } else if (baseComp.todaySets.length > 0) {
    evidenceRows.push({
      title: '为什么不比全部组的总量？',
      text: '两天组数相同、组次都填齐时再比较。空白没有被算成零，少做或多做的组不和零比较。',
    });
  }
  if (trainingType === 'assisted') {
    evidenceRows.push({
      title: '为什么不直接标次数增减？',
      text: '只有次数相同的组才单独说明辅助量差值；次数和辅助量同时变化时并列原值，不推断轻松程度。',
    });
  }

  return (
    <motion.div
      className="bg-app min-h-[100dvh]"
      initial={{ opacity: 0, x: reduce ? 0 : 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: reduce ? 0 : 24 }}
      transition={reduce ? { duration: 0.01 } : MOTION.pageIn}
      data-testid="detail-page"
      data-training-type={trainingType}
    >
      <div className="bg-app relative mx-auto min-h-[100dvh] w-full max-w-[440px] sm:border-x sm:border-subtle">
        {/* 1. 顶部导航与动作信息头 */}
        <header className="bg-scrim border-subtle sticky top-0 z-20 border-b backdrop-blur-md">
          <div className="flex h-14 items-center justify-between gap-2 px-2">
            <button
              type="button"
              onClick={onBack}
              aria-label="返回训练记录"
              data-testid="back-button"
              className="text-primary card-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            >
              <ChevronLeft size={20} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h1 className="text-primary truncate text-[17px] font-semibold tracking-tight" data-testid="detail-title">
                {exercise.name}
              </h1>
              <span className="bg-subtle text-secondary shrink-0 rounded-full px-2 py-1 text-[11px] font-medium leading-none">
                {exercise.bodyPart}
              </span>
            </div>
            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="动作菜单"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                data-testid="action-menu-button"
                className="text-primary card-press flex h-9 w-9 items-center justify-center rounded-full"
              >
                <MoreHorizontal size={19} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <AnimatePresence>
                {menuOpen ? (
                  <motion.div
                    role="menu"
                    aria-label="动作操作"
                    className="bg-surface border-subtle absolute right-0 top-11 z-30 w-40 rounded-xl border p-1 shadow-none"
                    initial={{ opacity: 0, y: reduce ? 0 : -4, scale: reduce ? 1 : 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: reduce ? 0 : -4, scale: reduce ? 1 : 0.98 }}
                    transition={reduce ? { duration: 0.01 } : MOTION.snappy}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onEditAction();
                      }}
                      className="text-primary flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] hover:bg-subtle"
                    >
                      <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                      编辑动作
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setPendingDeleteAction(true);
                      }}
                      className="text-danger flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] hover:bg-subtle"
                    >
                      <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                      删除动作
                    </button>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </div>
        </header>

        <main
          className={layoutClass}
          style={{ paddingBottom: `${actionBarHeight + 24 + (settings.restTimerEnabled ? 40 : 0)}px` }}
          data-testid="detail-scroll"
        >
          {/* 2. 当前 / 当日主力状态卡 */}
          <section
            aria-label="当前重量"
            data-testid="hero-card"
            data-hint={showHint ? 'true' : 'false'}
            data-status={statusKind}
            data-training-type={trainingType}
            className={`surface relative overflow-hidden rounded-2xl border p-4 ${
              showHint ? 'border-l-amber' : ''
            }`}
          >
            {showHint ? (
              <span
                aria-hidden="true"
                data-testid="detail-hint-bar"
                className="bg-amber absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full"
              />
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary text-[12px] font-medium">
                {trainingType === 'assisted'
                  ? '当前辅助量'
                  : trainingType === 'bodyweight'
                    ? '自重'
                    : trainingType === 'timed'
                      ? '每组时长'
                      : trainedToday && todaySummary && !todaySummary.isLegacy
                        ? '当日主力工作重量'
                        : '当前重量'}
              </span>
              <div className="flex items-center gap-1.5">
                {repFeeling ? (
                  <span
                    data-testid="detail-feeling-badge"
                    className={`rounded-full px-2 py-1 text-[11px] font-medium leading-none ${feelingBadgeClass(repFeeling)}`}
                  >
                    主力 · {EFFORT_LABELS[repFeeling]}
                  </span>
                ) : null}
                <span
                  data-testid="detail-type-badge"
                  className="bg-subtle text-secondary rounded-full px-2 py-1 text-[11px] font-medium leading-none"
                >
                  {trainingType === 'weighted'
                    ? CALC_TYPE_LABELS[currentCalcType]
                    : trainingType === 'assisted'
                      ? '辅助 · 固定器械'
                      : TRAINING_TYPE_LABELS[trainingType]}
                </span>
              </div>
            </div>

            {hasLogs && lastLog && (weightBased ? currentStage !== null : true) ? (
              <>
                {weightBased && currentStage ? (
                  <>
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                      {trainingType === 'assisted' ? (
                        <span className="text-secondary mr-1 text-[13px] font-medium">辅助</span>
                      ) : null}
                      <span
                        className="text-primary text-[36px] font-bold leading-none tracking-tight tabular-nums"
                        data-testid="detail-total"
                      >
                        {formatWeightMilli(currentStage.totalMilli)}
                      </span>
                      <span className="text-secondary text-base font-medium tabular-nums" data-testid="detail-unit">
                        {currentUnit}
                      </span>
                    </div>
                    <p className="text-secondary mt-1.5 text-[12px] tabular-nums" data-testid="detail-formula">
                      {formulaLong(lastLog)}
                      {trainingType === 'assisted' ? ' · 数值为辅助量' : ''}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
                      <span
                        className="text-primary text-[36px] font-bold leading-none tracking-tight tabular-nums"
                        data-testid="detail-total"
                      >
                        {typeState.lastBest !== null
                          ? timed
                            ? formatDurationClock(typeState.lastBest)
                            : String(typeState.lastBest)
                          : timed
                            ? '计时'
                            : '自重'}
                      </span>
                      <span className="text-secondary text-base font-medium tabular-nums" data-testid="detail-unit">
                        {typeState.lastBest !== null ? (timed ? '分:秒' : '次') : ''}
                      </span>
                    </div>
                    <p className="text-secondary mt-1.5 text-[12px] tabular-nums" data-testid="detail-formula">
                      {timed ? '每组单独记录时长，精确到秒' : '自重不记重量，只记次数'}
                      {typeState.lastFirst3 !== null
                        ? ` · 上次前三组${timed ? '最短' : '最少'} ${formatAchievement(typeState.lastFirst3, trainingType)}`
                        : ''}
                    </p>
                  </>
                )}

                {todaySummary?.peakHardAttempt ? (
                  <p className="text-secondary mt-1 text-[12px] tabular-nums" data-testid="detail-peak-hard">
                    摸高试探：
                    <span className="text-danger font-medium">
                      {formatWeightMilli(todaySummary.peakHardAttempt.totalMilli)}{' '}
                      {todaySummary.peakHardAttempt.unit}（吃力）
                    </span>
                  </p>
                ) : null}

                {/* 状态提示条：目标 / 回归 / 吃力 / 加重提示 */}
                {isReturning || reminderKind === 'returning' ? (
                  <div
                    className="text-primary bg-subtle mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-returning"
                  >
                    <RefreshCw size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                    中断 {returnGapDays ?? 0} 天后回归适应中，先稳固动作不急着加重
                  </div>
                ) : reminderKind === 'overload' || statusKind === 'overload' ? (
                  <div
                    className="text-danger bg-danger-soft mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-overload"
                  >
                    <TriangleAlert size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                    {reminderText ?? '近期偏吃力，注意动作变形与安全'}
                  </div>
                ) : reminderKind === 'increase' || reminderKind === 'easy' || showHint ? (
                  <div
                    className="text-amber bg-amber-soft mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-hint"
                  >
                    <ArrowUp size={13} strokeWidth={2.2} aria-hidden="true" />
                    {reminderText ?? (derived.hintReason === 'consecutive-easy' ? '连续轻松，可小调整' : '同重已练多天，查看表现')}
                  </div>
                ) : null}

                {/* 个人训练目标 */}
                {activeGoal && goalProgress ? (
                  <div className="border-subtle mt-3 border-t pt-2.5" data-testid="goal-block">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Target size={13} strokeWidth={1.9} className="text-secondary shrink-0" aria-hidden="true" />
                        <span className="text-primary truncate text-[13px] font-semibold" data-testid="goal-rule">
                          {describeGoalRule(activeGoal)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenGoalEditor}
                        data-testid="goal-edit-button"
                        className="text-secondary bg-app shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium"
                      >
                        调整目标
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2" data-testid="goal-progress">
                      <span className="text-secondary text-[12px] tabular-nums">{describeGoalTitle(activeGoal)}</span>
                      <span
                        className={`text-[12px] font-semibold tabular-nums ${goalProgress.done ? 'text-green' : 'text-primary'}`}
                        data-testid="goal-state"
                      >
                        {goalProgress.upperDone
                          ? '已达上限'
                          : goalProgress.done
                            ? '已达标'
                            : `${goalProgress.achievedCount} / ${goalProgress.goalCount} 组`}
                      </span>
                    </div>
                    <div className="mt-2 flex gap-1" aria-hidden="true" data-testid="goal-bar">
                      {Array.from({ length: activeGoal.setCount }, (_, i) => {
                        const hit = i < goalProgress.achievedCount;
                        const uncertain = !hit && i < goalProgress.achievedCount + goalProgress.missingCount;
                        return (
                          <i
                            key={i}
                            className={`h-1.5 flex-1 rounded-full ${hit ? 'bg-green' : uncertain ? 'bg-subtle' : 'bg-subtle'}`}
                            data-hit={hit ? 'true' : 'false'}
                            data-uncertain={uncertain ? 'true' : 'false'}
                          />
                        );
                      })}
                    </div>
                    <p className="text-secondary mt-1.5 text-[11px] leading-relaxed" data-testid="goal-foot">
                      {goalProgress.matchedSetNumbers.length > 0
                        ? `计入第 ${goalProgress.matchedSetNumbers.join('、')} 组`
                        : describeGoalProgress(activeGoal, goalProgress)}
                      {goalProgress.done && activeGoal.maxValue !== undefined && activeGoal.maxValue !== goalProgress.goalCount
                        ? goalProgress.upperDone
                          ? ''
                          : ` · ${goalProgress.upperSetNumbers.length}/${activeGoal.setCount} 组达到 ${formatAchievement(activeGoal.maxValue, activeGoal.trainingType)}`
                        : ''}
                      {goalProgress.missingCount > 0 && !goalProgress.done
                        ? ` · ${goalProgress.missingCount} 组未填，可点该组补记，不宣判未达标`
                        : ''}
                      {goalProgress.conditionMismatch
                        ? ` 今天记录的条件与目标不同，原目标仍为 ${describeGoalRule(activeGoal)}；不跨重量折算。`
                        : ''}
                    </p>
                    {activeGoalInvalid ? (
                      <p className="text-amber mt-1 text-[11px] leading-relaxed" data-testid="goal-invalid-warning">
                        该目标的条件组合无效（{activeGoal.calcType} + {activeGoal.unit}），无法按当前记录推进。
                        为保留原始数据，系统不会自动换算；请重新确认数值和单位，或结束这个目标。
                      </p>
                    ) : null}
                    {activeGoal.maxValue !== undefined &&
                    goalProgress.done &&
                    goalProgress.upperDone &&
                    advanceAllowed ? (
                      <button
                        type="button"
                        onClick={onOpenGoalEditor}
                        data-testid="goal-next-stage"
                        className="text-green mt-1 text-[11px] font-medium underline-offset-2"
                      >
                        已达上限：可保留目标或设置下一阶段（不自动改重量）
                      </button>
                    ) : null}
                    {goalProgress.done && goalProgress.upperDone && goalProgress.lastSetHard ? (
                      <p className="text-secondary mt-1 text-[11px]">末组吃力：保留成绩，收起进阶邀请。</p>
                    ) : null}
                    <div className="mt-1.5 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={onOpenGoalDetail}
                        data-testid="goal-detail-button"
                        className="text-secondary text-[11px] underline-offset-2 hover:underline"
                      >
                        目标详情（计入组号与达成日期）
                      </button>
                      {goalProgress.conditionMismatch || activeGoalInvalid ? (
                        <button
                          type="button"
                          onClick={onOpenGoalEditor}
                          data-testid="goal-adjust-suggestion"
                          className="text-primary text-[11px] font-medium underline-offset-2 hover:underline"
                        >
                          调整目标
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : pausedGoal ? (
                  <div className="border-subtle mt-3 border-t pt-2.5" data-testid="goal-block">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-secondary text-[12px]">已暂停 · {describeGoalRule(pausedGoal)}</span>
                      <button
                        type="button"
                        onClick={onOpenGoalEditor}
                        data-testid="goal-edit-button"
                        className="text-secondary bg-app shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium"
                      >
                        管理目标
                      </button>
                    </div>
                    <p className="text-muted mt-1 text-[11px] leading-relaxed">
                      暂停期间不计未完成天数，也不催加重；随时可以恢复或结束。
                    </p>
                  </div>
                ) : (
                  <div className="border-subtle mt-3 flex items-center justify-between gap-2 border-t pt-2.5">
                    <span className="text-muted text-[11px]">每个动作最多一个进行中的目标，随时可不用</span>
                    <button
                      type="button"
                      onClick={onOpenGoalEditor}
                      data-testid="goal-edit-button"
                      className="text-secondary bg-app flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                    >
                      <Target size={12} strokeWidth={1.9} aria-hidden="true" />
                      设目标
                    </button>
                  </div>
                )}

                <div className="border-subtle mt-3 grid grid-cols-3 gap-2 border-t pt-3">
                  {weightBased && currentStage ? (
                    <>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">维持次数</div>
                        <div
                          className="text-primary mt-1.5 text-[15px] font-semibold tabular-nums"
                          data-testid="detail-count"
                        >
                          {currentStage.count} 次
                        </div>
                        {prMilli !== null && prMilli > currentStage.totalMilli ? (
                          <div className="text-secondary mt-0.5 text-[11px] leading-tight tabular-nums" data-testid="detail-pr">
                            历史最高主力 {formatWeightMilli(prMilli)} {currentUnit}
                          </div>
                        ) : null}
                      </div>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">当前阶段起始</div>
                        <div
                          className="text-primary mt-1.5 text-[13px] font-semibold leading-snug tabular-nums"
                          data-testid="detail-start"
                        >
                          {formatMonthDay(currentStage.startDate, today)}
                        </div>
                        <div
                          className="text-secondary mt-0.5 text-[11px] leading-tight tabular-nums"
                          data-testid="detail-span"
                        >
                          跨度 {currentStage.spanDays} 天
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">上次训练</div>
                        <div
                          className="text-primary mt-1.5 text-[13px] font-semibold leading-snug tabular-nums"
                          data-testid="detail-last-date"
                        >
                          {formatMonthDay(lastLog.date, today)}
                        </div>
                        <div className="text-secondary mt-0.5 text-[11px] leading-tight tabular-nums">
                          {todaySummary && !todaySummary.isLegacy
                            ? `今日${todaySummary.totalSets}组 · 有效${todaySummary.effectiveSets}`
                            : formatRelativeTrainingTime(derived.daysSinceLast)}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">训练天数</div>
                        <div className="text-primary mt-1.5 text-[15px] font-semibold tabular-nums" data-testid="detail-count">
                          {typeState.dayCount} 天
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">{timed ? '单组最长' : '单组最佳'}</div>
                        <div className="text-primary mt-1.5 text-[13px] font-semibold leading-snug tabular-nums" data-testid="detail-start">
                          {typeState.lastBest !== null ? formatAchievement(typeState.lastBest, trainingType) : '未填'}
                        </div>
                        <div className="text-secondary mt-0.5 text-[11px] leading-tight tabular-nums" data-testid="detail-span">
                          {typeState.lastFirst3 !== null
                            ? `前三组${timed ? '最短' : '最少'} ${formatAchievement(typeState.lastFirst3, trainingType)}`
                            : '前三组未填齐'}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-muted text-[11px] leading-none">上次训练</div>
                        <div className="text-primary mt-1.5 text-[13px] font-semibold leading-snug tabular-nums" data-testid="detail-last-date">
                          {formatMonthDay(lastLog.date, today)}
                        </div>
                        <div className="text-secondary mt-0.5 text-[11px] leading-tight tabular-nums">
                          {typeState.lastSetCount !== null ? `共 ${typeState.lastSetCount} 组` : formatRelativeTrainingTime(derived.daysSinceLast)}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="py-3" data-testid="detail-unrecorded">
                <p className="text-primary text-[20px] font-semibold tracking-tight">未记录</p>
                <p className="text-secondary mt-1.5 text-[12px] leading-relaxed">
                  {weightBased ? '先在下方设置重量，再点选体感记录第一组。' : '在下方调整每组次数或时长，再点选体感记录第一组。'}
                </p>
                <p className="text-muted mt-2 text-[11px]">
                  训练类型：{TRAINING_TYPE_LABELS[trainingType]}
                  {weightBased ? ` · 默认 ${CALC_TYPE_LABELS[exercise.defaultCalcType]} · ${exercise.defaultUnit}` : ''}
                </p>
              </div>
            )}
          </section>

          {actionError ? (
            <div
              role="alert"
              data-testid="detail-error"
              className="text-danger bg-danger-soft rounded-xl px-3 py-2.5 text-[12px] leading-relaxed"
            >
              {actionError}
            </div>
          ) : null}

          {/* 3. 今日明细扩展为可切换的「逐组对照 / 今日明细」 */}
          {trainedToday && todayLog && baseComp ? (
            <section
              aria-labelledby="today-sets-heading"
              className="surface rounded-2xl border p-4"
              data-testid="today-sets-section"
              data-view={todayTableComp.hasPrevious ? viewMode : 'detail'}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                {todayTableComp.hasPrevious ? (
                  <div className="bg-subtle flex rounded-[10px] p-[2px]" role="group" aria-label="今日视图">
                    <button
                      type="button"
                      data-testid="compare-tab"
                      aria-pressed={viewMode === 'compare'}
                      onClick={() => setViewMode('compare')}
                      className={`min-h-[30px] rounded-lg px-2.5 text-[12px] ${viewMode === 'compare' ? 'bg-surface text-primary border-subtle border font-semibold' : 'text-secondary font-medium'}`}
                    >
                      逐组对照
                    </button>
                    <button
                      type="button"
                      data-testid="detail-tab"
                      aria-pressed={viewMode === 'detail'}
                      onClick={() => setViewMode('detail')}
                      className={`min-h-[30px] rounded-lg px-2.5 text-[12px] ${viewMode === 'detail' ? 'bg-surface text-primary border-subtle border font-semibold' : 'text-secondary font-medium'}`}
                    >
                      今日明细
                    </button>
                  </div>
                ) : (
                  <h2 id="today-sets-heading" className="text-primary text-[13px] font-semibold tracking-tight">
                    今日明细
                  </h2>
                )}
                <span className="text-secondary text-[11px] tabular-nums" data-testid="today-sets-summary">
                  {todaySummaryText}
                </span>
              </div>

              {todayTableComp.hasPrevious && viewMode === 'compare' ? (
                renderComparisonTable(todayTableComp, true, targetDate === today)
              ) : todayLog.entries && todayLog.entries.length > 0 ? (
                <ol className="space-y-1.5">
                  {todayLog.entries.map((entry, idx) => {
                    const setNumber = idx + 1;
                    const entryMilli = weightToMilli(entry.totalWeight ?? 0);
                    const isMain =
                      todaySummary !== null &&
                      !todaySummary.isLegacy &&
                      entry.calcType === todaySummary.representative.calcType &&
                      entry.unit === todaySummary.representative.unit &&
                      entryMilli === repTotalMilli &&
                      (todaySummary.representative.feeling === null ||
                        entry.feeling === todaySummary.representative.feeling);
                    const entryType = getEntryTrainingType(entry);
                    const amount = entryValue(entry, entryType === 'timed');
                    return (
                      <li
                        key={entry.id}
                        data-testid={`today-set-${setNumber}`}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] tabular-nums ${
                          isMain ? 'border-subtle bg-app' : 'border-subtle/70 bg-transparent'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-muted shrink-0">第 {setNumber} 组</span>
                          {usesWeight(entryType) ? (
                            <span className="text-primary font-semibold">
                              {entryType === 'assisted' ? '辅助 ' : ''}
                              {formatWeightMilli(entryMilli)} {entry.unit}
                            </span>
                          ) : null}
                          <span className={`font-medium ${feelingTextClass(entry.feeling)}`}>
                            {entry.feeling ? EFFORT_LABELS[entry.feeling] : '未标体感'}
                          </span>
                          {amount !== undefined ? (
                            <span className="text-secondary">
                              · {entryType === 'timed' ? formatDuration(amount) : `${amount}次`}
                            </span>
                          ) : (
                            <span className="text-muted">· 未填{entryType === 'timed' ? '时长' : '次数'}</span>
                          )}
                          {isMain ? (
                            <span className="bg-subtle text-primary rounded px-1.5 py-0.5 text-[10px] font-medium leading-none">
                              主力
                            </span>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onEditEntry(todayLog, entry, setNumber)}
                            aria-label={`编辑第 ${setNumber} 组`}
                            data-testid={`edit-today-set-${setNumber}`}
                            className="text-secondary card-press flex h-7 w-7 items-center justify-center rounded-full"
                          >
                            <Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRequestDeleteEntry(todayLog, entry, setNumber)}
                            aria-label={`删除第 ${setNumber} 组`}
                            data-testid={`delete-today-set-${setNumber}`}
                            className="text-danger card-press flex h-7 w-7 items-center justify-center rounded-full"
                          >
                            <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <div className="border-subtle bg-app flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] tabular-nums">
                  <div className="min-w-0">
                    <span className="text-primary font-semibold">
                      {formatWeightMilli(weightToMilli(todayLog.totalWeight ?? 0))} {todayLog.unit}
                    </span>
                    <span className="text-muted ml-2">旧版记录（无体感）</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onEditLog(todayLog)}
                      aria-label="编辑今日记录"
                      className="text-secondary card-press flex h-7 w-7 items-center justify-center rounded-full"
                    >
                      <Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteLog(todayLog)}
                      aria-label="删除今日记录"
                      className="text-danger card-press flex h-7 w-7 items-center justify-center rounded-full"
                    >
                      <Trash2 size={13} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          ) : !trainedToday && comp && (comp.hasPrevious || targetDate !== today) ? (
            <section
              className="surface rounded-2xl border p-4"
              data-testid="set-comparison-section"
            >
              {renderComparisonTable(comp, false, true)}
              <p className="text-muted mt-2 text-[11px] leading-relaxed">
                上次数据只作参考，不计入出勤、组数、目标或备份。点「用上次」只填入一组草稿，选择体感并保存成功才算记组。
              </p>
            </section>
          ) : null}

          {/* 已记录今天后再改目标日期补记：单独显示补记日的对照，不影响今天的进度反馈 */}
          {trainedToday && targetDate !== today && comp ? (
            <section
              className="surface rounded-2xl border p-4"
              data-testid="set-comparison-section"
            >
              {renderComparisonTable(comp, false, true)}
              <p className="text-muted mt-2 text-[11px] leading-relaxed">
                补记 {targetDate} 的参考：只对照该日期之前的记录；保存后按实际日期重算，不会改动今天的进度。
              </p>
            </section>
          ) : null}

          {/* 练后进度反馈卡（可展开依据） */}
          {trainedToday && baseComp && proof ? (
            <div>
              <button
                type="button"
                onClick={() => setEvidenceOpen((v) => !v)}
                aria-expanded={evidenceOpen}
                data-testid="progress-proof"
                data-quiet={proof.quiet ? 'true' : 'false'}
                className={`${
                  proof.quiet ? 'surface border-subtle text-primary border' : 'surface border-green text-primary border'
                } card-press flex w-full items-center justify-between gap-2 rounded-2xl p-3.5 text-left`}
              >
                <span className="min-w-0">
                  <strong className="block text-[13px] font-semibold" data-testid="progress-headline">{proof.headline}</strong>
                  <span className="text-secondary mt-1 block text-[11px] leading-relaxed">{proof.detail}</span>
                </span>
                <ChevronDown
                  size={15}
                  strokeWidth={1.8}
                  className={`text-muted shrink-0 transition-transform duration-150 ${evidenceOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {evidenceOpen ? (
                <div className="surface border-subtle mt-2 space-y-2.5 rounded-2xl border p-3.5" data-testid="progress-evidence">
                  <p className="text-primary text-[12px] font-semibold">对照依据</p>
                  {evidenceRows.map((row, i) => (
                    <div key={`${row.title}-${i}`} className="border-subtle border-t pt-2 text-[11px] leading-relaxed">
                      <p className="text-primary font-medium">{row.title}</p>
                      <p className="text-secondary mt-0.5">{row.text}</p>
                    </div>
                  ))}
                  <p className="text-muted text-[10px] leading-relaxed">
                    体感变化只是主观记录，不表述为体能测量结果；单组纪录仍归原复盘。
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          <button type="button" onClick={onReview} aria-label="动作复盘"
            className="surface card-press flex w-full items-center justify-between rounded-2xl border p-4 text-[13px] font-semibold">
            动作复盘
            <span className="text-secondary text-xs font-normal">最近的进步、同重量表现与单组纪录 ›</span>
          </button>

          {/* 4. 进阶趋势（按当前训练类型展示） */}
          <section aria-labelledby="trend-heading" className="surface rounded-2xl border p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 id="trend-heading" className="text-primary shrink-0 text-[13px] font-semibold tracking-tight">
                {weightBased ? '进阶趋势' : timed ? '时长趋势' : '次数趋势'}
              </h2>
              {weightBased && derived.stages.length > 1 ? (
                <span
                  data-testid="trend-stage-chain"
                  title={derived.stages.map((stage) => `${formatWeightMilli(stage.totalMilli)} ${stage.unit}`).join(' → ')}
                  className="no-scrollbar text-secondary min-w-0 overflow-x-auto whitespace-nowrap text-right text-[11px] leading-tight tabular-nums"
                >
                  {derived.stages.map((stage, index) => (
                    <span key={stage.index}>
                      {index > 0 ? ' → ' : null}
                      {formatWeightMilli(stage.totalMilli)}{' '}
                      <span className="text-muted">{stage.unit}</span>
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
            {weightBased ? (
              hasLogs ? (
                <TrendChart stages={derived.stages} today={today} />
              ) : (
                <p className="text-muted rounded-xl border border-dashed border-subtle px-4 py-6 text-center text-[12px]">
                  记录首次重量后，这里会按阶段展示进阶趋势
                </p>
              )
            ) : (
              <TypeTrend exercise={exercise} today={today} timed={timed} />
            )}
          </section>

          {/* 5. 历史 */}
          {weightBased ? (
            <section aria-labelledby="history-heading" data-testid="history-section">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <h2 id="history-heading" className="text-primary text-[13px] font-semibold tracking-tight">
                  阶段历史
                </h2>
                {hasLogs ? (
                  <span className="text-muted text-[11px] tabular-nums" data-testid="history-count">
                    共 {countLogs({ exercises: [exercise] })} 天 · {derived.stages.length} 个阶段
                  </span>
                ) : null}
              </div>

              {hasLogs ? (
                <div className="relative pl-5">
                  <span aria-hidden="true" className="bg-subtle absolute bottom-3 left-[5px] top-3 w-px" />
                  <ol className="space-y-2">
                    {orderedStagesDesc.map((stage) => {
                      const isCurrent = currentStage?.index === stage.index;
                      const open = expanded.has(stage.index);
                      const delta = formatStageDelta(stage);
                      const sortedLogsDesc = [...stage.logs].reverse();
                      return (
                        <li key={stage.index} className="relative" data-testid={`stage-item-${stage.index}`}>
                          <span
                            aria-hidden="true"
                            data-testid={`stage-dot-${stage.index}`}
                            data-current={isCurrent ? 'true' : 'false'}
                            className={`absolute -left-[19px] top-4 h-[9px] w-[9px] rounded-full border ${
                              isCurrent ? 'bg-accent border-subtle' : 'bg-surface border-subtle'
                            }`}
                          />
                          <div className="surface overflow-hidden rounded-xl border">
                            <button
                              type="button"
                              onClick={() => toggleStage(stage.index)}
                              aria-expanded={open}
                              aria-controls={`stage-logs-${stage.index}`}
                              data-testid={`stage-toggle-${stage.index}`}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                            >
                              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="text-primary text-[15px] font-semibold tabular-nums">
                                  {formatWeightMilli(stage.totalMilli)}{' '}
                                  <span className="text-secondary text-[12px] font-normal">{stage.unit}</span>
                                </span>
                                {delta ? (
                                  <span
                                    data-testid={`stage-delta-${stage.index}`}
                                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums ${
                                      stage.deltaMilli !== null && stage.deltaMilli > 0
                                        ? trainingType === 'assisted'
                                          ? 'bg-subtle text-secondary'
                                          : 'bg-green-soft text-green'
                                        : 'bg-subtle text-secondary'
                                    }`}
                                  >
                                    {delta}
                                    {trainingType === 'assisted' && stage.deltaMilli !== null && stage.deltaMilli < 0 ? '（辅助更少）' : ''}
                                  </span>
                                ) : stage.index === 0 ? (
                                  <span className="bg-subtle text-secondary rounded-full px-1.5 py-0.5 text-[10px] leading-none">
                                    首段
                                  </span>
                                ) : (
                                  <span
                                    className="bg-subtle text-secondary rounded-full px-1.5 py-0.5 text-[10px] leading-none"
                                    data-testid={`stage-cross-unit-${stage.index}`}
                                  >
                                    单位变化 · 不计算差值
                                  </span>
                                )}
                                {isCurrent ? (
                                  <span className="bg-subtle text-secondary rounded-full px-1.5 py-0.5 text-[10px] leading-none">
                                    当前阶段
                                  </span>
                                ) : null}
                              </div>
                              <ChevronDown
                                size={15}
                                strokeWidth={1.8}
                                aria-hidden="true"
                                className={`text-muted shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
                              />
                            </button>
                            <div className="text-secondary flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 pb-2.5 text-[11px] leading-tight tabular-nums">
                              <span>{stage.count} 次</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {stage.startDate === stage.endDate
                                  ? formatMonthDay(stage.startDate, today)
                                  : `${formatMonthDay(stage.startDate, today)} – ${formatMonthDay(stage.endDate, today)}`}
                              </span>
                              {isCurrent ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>跨度 {stage.spanDays} 天</span>
                                </>
                              ) : null}
                            </div>

                            <AnimatePresence initial={false}>
                              {open ? (
                                <motion.div
                                  id={`stage-logs-${stage.index}`}
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={reduce ? { duration: 0.01 } : MOTION.snappy}
                                  className="overflow-hidden"
                                >
                                  <ul className="border-subtle border-t">
                                    {sortedLogsDesc.map((log) => (
                                      <LogHistoryRow
                                        key={log.id}
                                        log={log}
                                        today={today}
                                        onEditLog={onEditLog}
                                        onEditEntry={onEditEntry}
                                        onDeleteLog={setPendingDeleteLog}
                                        onDeleteEntry={handleRequestDeleteEntry}
                                      />
                                    ))}
                                  </ul>
                                </motion.div>
                              ) : null}
                            </AnimatePresence>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ) : (
                <div
                  className="surface text-secondary rounded-xl border px-4 py-6 text-center text-[12px]"
                  data-testid="history-empty"
                >
                  暂无历史记录
                </div>
              )}
            </section>
          ) : (
            <section aria-labelledby="history-heading" data-testid="history-section">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <h2 id="history-heading" className="text-primary text-[13px] font-semibold tracking-tight">
                  训练历史
                </h2>
                {hasLogs ? (
                  <span className="text-muted text-[11px] tabular-nums" data-testid="history-count">
                    共 {exercise.logs.filter((log) => getLogTrainingType(log) === trainingType).length} 天
                  </span>
                ) : null}
              </div>
              {hasLogs ? (
                <ul className="surface divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border">
                  {[...exercise.logs]
                    .filter((log) => getLogTrainingType(log) === trainingType)
                    .sort((a, b) => (a.date < b.date ? 1 : -1))
                    .map((log) => (
                      <LogHistoryRow
                        key={log.id}
                        log={log}
                        today={today}
                        onEditLog={onEditLog}
                        onEditEntry={onEditEntry}
                        onDeleteLog={setPendingDeleteLog}
                        onDeleteEntry={handleRequestDeleteEntry}
                      />
                    ))}
                </ul>
              ) : (
                <div className="surface text-secondary rounded-xl border px-4 py-6 text-center text-[12px]" data-testid="history-empty">
                  暂无历史记录
                </div>
              )}
            </section>
          )}
        </main>

        <RestTimer active={settings.restTimerEnabled === true} resetTick={restTick} bottom={actionBarHeight} />
        <QuickLogBar
          barRef={actionBarRef}
          exercise={exercise}
          today={today}
          source={sourceForTarget}
          onRecord={onQuickLogSet}
          previewDate={previewDate}
          reuse={reuseRequest}
          onRecordedToday={() => setRestTick((n) => n + 1)}
          onDraftChange={handleDraftChange}
        />
      </div>

      {/* 删除整个动作确认 */}
      <ConfirmDialog
        open={pendingDeleteAction}
        title="删除整个动作？"
        description={
          <div data-testid="delete-action-description">
            将删除动作「<strong className="text-primary">{exercise.name}</strong>」及其全部{' '}
            <strong className="text-primary tabular-nums">{exercise.logs.length}</strong> 天训练记录。此操作无法撤销。
          </div>
        }
        confirmLabel="确认删除动作"
        cancelLabel="取消"
        busy={busyDelete}
        onCancel={() => setPendingDeleteAction(false)}
        onConfirm={() => {
          setPendingDeleteAction(false);
          onDeleteAction();
        }}
      />

      {/* 删除整日记录确认 */}
      <ConfirmDialog
        open={pendingDeleteLog !== null}
        title="删除这一天的记录？"
        description={
          pendingDeleteLog ? (
            <div className="tabular-nums" data-testid="delete-log-description">
              将删除 {pendingDeleteLog.date} 的记录（
              {usesWeight(getLogTrainingType(pendingDeleteLog))
                ? `${formulaCompact(pendingDeleteLog)} · ${formatWeightMilli(weightToMilli(pendingDeleteLog.totalWeight ?? 0))} ${pendingDeleteLog.unit}`
                : TRAINING_TYPE_LABELS[getLogTrainingType(pendingDeleteLog)]}
              {pendingDeleteLog.entries ? `，共 ${pendingDeleteLog.entries.length} 组` : ''}），并重新计算。
            </div>
          ) : null
        }
        confirmLabel={busyDelete ? '删除中…' : '确认删除'}
        cancelLabel="取消"
        busy={busyDelete}
        onCancel={() => setPendingDeleteLog(null)}
        onConfirm={() => void handleDeleteConfirmedLog()}
      />

      {/* 删除当天最后一组确认 */}
      <ConfirmDialog
        open={pendingDeleteLastEntry !== null}
        title="撤销当天最后一组？"
        description={
          pendingDeleteLastEntry ? (
            <div className="tabular-nums">
              删除 {pendingDeleteLastEntry.log.date} 第 {pendingDeleteLastEntry.setNumber} 组后，该日期将无记录；如果是最后一条日志，动作会保留并进入「未记录」态。
            </div>
          ) : null
        }
        confirmLabel={busyDelete ? '撤销中…' : '确认撤销'}
        cancelLabel="取消"
        busy={busyDelete}
        onCancel={() => setPendingDeleteLastEntry(null)}
        onConfirm={() => void handleConfirmDeleteLastEntry()}
      />
    </motion.div>
  );
}

function LogHistoryRow({
  log,
  today,
  onEditLog,
  onEditEntry,
  onDeleteLog,
  onDeleteEntry,
}: {
  log: WorkoutLog;
  today: string;
  onEditLog: (log: WorkoutLog) => void;
  onEditEntry: (log: WorkoutLog, entry: SetEntry, setNumber: number) => void;
  onDeleteLog: (log: WorkoutLog) => void;
  onDeleteEntry: (log: WorkoutLog, entry: SetEntry, setNumber: number) => Promise<void>;
}) {
  const type = getLogTrainingType(log);
  return (
    <li className="border-subtle border-b px-3 py-2 last:border-b-0" data-testid={`log-row-${log.date}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-primary text-[12px] font-medium tabular-nums">
            {log.date}
            {log.date === today ? <span className="text-green ml-1.5 text-[11px] font-normal">今天</span> : null}
            {log.entries && log.entries.length > 0 ? (
              <span className="text-muted ml-1.5 text-[11px] font-normal">共 {log.entries.length} 组</span>
            ) : (
              <span className="text-muted ml-1.5 text-[10px] font-normal">旧版</span>
            )}
          </div>
          <div className="text-secondary mt-0.5 truncate text-[11px] tabular-nums">
            {usesWeight(type) ? (
              <>
                {type === 'assisted' ? '辅助 · ' : ''}
                {formulaCompact(log)} · {formatWeightMilli(weightToMilli(log.totalWeight ?? 0))} {log.unit}
              </>
            ) : type === 'timed' ? (
              '计时'
            ) : (
              '自重'
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onEditLog(log)}
            aria-label={`编辑 ${log.date} 的记录`}
            data-testid={`edit-log-${log.date}`}
            className="text-secondary card-press flex h-8 w-8 items-center justify-center rounded-full"
          >
            <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteLog(log)}
            aria-label={`删除 ${log.date} 的记录`}
            data-testid={`delete-log-${log.date}`}
            className="text-danger card-press flex h-8 w-8 items-center justify-center rounded-full"
          >
            <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </div>

      {log.entries && log.entries.length > 0 ? (
        <ol className="border-subtle/70 mt-1.5 space-y-1 border-t pt-1.5">
          {log.entries.map((entry, idx) => {
            const entryType = getEntryTrainingType(entry);
            const amount = entryValue(entry, entryType === 'timed');
            return (
              <li key={entry.id} className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span className="text-muted">第 {idx + 1} 组</span>
                  {usesWeight(entryType) ? (
                    <span className="text-primary font-medium">
                      {entryType === 'assisted' ? '辅助 ' : ''}
                      {formatWeightMilli(weightToMilli(entry.totalWeight ?? 0))} {entry.unit}
                    </span>
                  ) : null}
                  <span className={feelingTextClass(entry.feeling)}>
                    {entry.feeling ? EFFORT_LABELS[entry.feeling] : '未标体感'}
                  </span>
                  {amount !== undefined ? (
                    <span className="text-secondary">· {entryType === 'timed' ? formatDuration(amount) : `${amount}次`}</span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onEditEntry(log, entry, idx + 1)}
                    aria-label={`编辑 ${log.date} 第 ${idx + 1} 组`}
                    className="text-muted hover:text-primary flex h-6 w-6 items-center justify-center rounded-full"
                  >
                    <Pencil size={11} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteEntry(log, entry, idx + 1)}
                    aria-label={`删除 ${log.date} 第 ${idx + 1} 组`}
                    className="text-muted hover:text-danger flex h-6 w-6 items-center justify-center rounded-full"
                  >
                    <Trash2 size={11} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
    </li>
  );
}

function TypeTrend({ exercise, today, timed }: { exercise: Exercise; today: string; timed: boolean }) {
  const type = getTrainingType(exercise);
  const days = [...exercise.logs]
    .filter((log) => getLogTrainingType(log) === type)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-8);
  if (days.length === 0) {
    return (
      <p className="text-muted rounded-xl border border-dashed border-subtle px-4 py-6 text-center text-[12px]">
        记录第一组后，这里会按训练日展示{timed ? '每组最长时长' : '单组最佳次数'}
      </p>
    );
  }
  const points = days.map((log) => {
    const entries = realEntries(log);
    const values = entries
      .map((e) => (timed ? e.durationSec : e.reps))
      .filter((v): v is number => v !== undefined);
    return { date: log.date, best: values.length ? Math.max(...values) : null };
  });
  const max = Math.max(1, ...points.map((p) => p.best ?? 0));
  return (
    <div data-testid="type-trend" className="space-y-1.5">
      <p className="text-secondary text-[11px]">最近 {points.length} 个训练日 · {timed ? '单组最长时长' : '单组最佳次数'}（已填值）</p>
      <div className="flex h-28 items-end gap-1.5">
        {points.map((p) => (
          <div key={p.date} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={p.date}>
            <span className="text-primary text-[10px] font-semibold tabular-nums">
              {p.best !== null ? (timed ? formatDurationClock(p.best) : p.best) : '—'}
            </span>
            <div
              className="bg-accent w-full rounded-t"
              style={{ height: `${p.best !== null ? Math.max(6, (p.best / max) * 72) : 3}px`, opacity: p.date === today ? 1 : 0.55 }}
            />
            <span className="text-muted text-[9px] tabular-nums">{formatMonthDay(p.date, today).replace('月', '/').replace('日', '')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export { Plus, formatSignedWeight };