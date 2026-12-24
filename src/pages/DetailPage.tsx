import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import type { CalcType, DerivedExercise, EffortLevel, Exercise, SetEntry, WorkoutLog } from '../types';
import {
  CALC_TYPE_LABELS,
  formatSignedWeight,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
  weightToMilli,
  type WeightStringValues,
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
import { MOTION } from '../constants/motion';

export interface QuickLogSetDraft {
  calcType: CalcType;
  unit: string;
  values: WeightStringValues;
  feeling: EffortLevel;
  count: number;
  reps?: number;
}

interface DetailPageProps {
  exercise: Exercise | null;
  derived: DerivedExercise | null;
  today: string;
  onBack: () => void;
  onEditAction: () => void;
  onDeleteAction: () => void;
  onQuickLogSet: (draft: QuickLogSetDraft) => Promise<{ ok: boolean; message: string }>;
  onOpenUpdate: () => void;
  onEditLog: (log: WorkoutLog) => void;
  onEditEntry: (log: WorkoutLog, entry: SetEntry, setNumber: number) => void;
  onDeleteLog: (log: WorkoutLog) => Promise<{ ok: boolean; message: string }>;
  onDeleteEntry: (log: WorkoutLog, entry: SetEntry) => Promise<{ ok: boolean; message: string }>;
}

function sourceToValues(source: Pick<WorkoutLog, 'calcType' | 'totalWeight' | 'baseWeight' | 'sideWeight'>): WeightStringValues {
  if (source.calcType === 'barbell') {
    return {
      baseWeight: formatWeightMilli(weightToMilli(source.baseWeight ?? 0)),
      sideWeight: formatWeightMilli(weightToMilli(source.sideWeight ?? 0)),
    };
  }
  if (source.calcType === 'dumbbell') {
    return {
      sideWeight: formatWeightMilli(weightToMilli(source.sideWeight ?? 0)),
    };
  }
  return {
    weight: formatWeightMilli(weightToMilli(source.totalWeight)),
  };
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

const SET_COUNT_OPTIONS = [1, 2, 3, 4, 5] as const;
const REPS_PRESETS = ['', '8', '10', '12'] as const;

/**
 * 动作详情页：
 * 1) 顶部导航与动作信息头
 * 2) 当前/当日主力重量状态卡（含体感徽标、摸高试探、PR、状态提示）
 * 3) 今日明细（方案 B：严格按「第 1 组、第 2 组…」逐条顺序展开）
 * 4) 进阶趋势
 * 5) 阶段历史时间线（展开每日后同样逐组顺序展示）
 * 6) 底部固定操作栏（紧凑控制条 + 轻松/合适/吃力三按钮直记 + 可选快捷组数/次数）
 */
export function DetailPage({
  exercise,
  derived,
  today,
  onBack,
  onEditAction,
  onDeleteAction,
  onQuickLogSet,
  onOpenUpdate,
  onEditLog,
  onEditEntry,
  onDeleteLog,
  onDeleteEntry,
}: DetailPageProps) {
  const reduce = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [loggingFeel, setLoggingFeel] = useState<EffortLevel | null>(null);
  const [quickSetCount, setQuickSetCount] = useState<number>(1);
  const [quickRepsText, setQuickRepsText] = useState<string>('');
  const [showQuickOptions, setShowQuickOptions] = useState<boolean>(false);
  const [actionError, setActionError] = useState('');
  const [pendingDeleteAction, setPendingDeleteAction] = useState(false);
  const [pendingDeleteLog, setPendingDeleteLog] = useState<WorkoutLog | null>(null);
  const [pendingDeleteLastEntry, setPendingDeleteLastEntry] = useState<{
    log: WorkoutLog;
    entry: SetEntry;
    setNumber: number;
  } | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const loggingRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const [actionBarHeight, setActionBarHeight] = useState(118);

  // 菜单点击外部关闭
  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // 底部栏实际高度（含快捷选项展开与安全区）变化时，更新滚动区留白
  useEffect(() => {
    const el = actionBarRef.current;
    if (!el) return;
    const measure = () => setActionBarHeight(el.getBoundingClientRect().height || 118);
    measure();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    return () => {
      vv?.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
    };
  }, [exercise?.id, showQuickOptions, derived?.hasLogs]);

  // 切换动作时重置展开与快捷选项
  useEffect(() => {
    const stages = derived?.stages ?? [];
    setExpanded(new Set(stages.length > 0 ? [stages[stages.length - 1].index] : []));
    setMenuOpen(false);
    setActionError('');
    setQuickSetCount(1);
    setQuickRepsText('');
    setShowQuickOptions(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id]);

  // 阶段数量变化时自动展开最新阶段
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

  // 软键盘展开时确保聚焦元素可见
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

  const {
    currentStage,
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
    hintReason,
    prMilli,
  } = derived;

  const todayLog = exercise.logs.find((log) => log.date === today) ?? null;

  // 底部直记默认沿用今天最后一组配重；若今天未记或无 entries 则沿用 lastLog
  const activeWeightSource: Pick<WorkoutLog, 'calcType' | 'unit' | 'totalWeight' | 'baseWeight' | 'sideWeight'> | null =
    todayLog?.entries && todayLog.entries.length > 0
      ? todayLog.entries[todayLog.entries.length - 1]
      : lastLog;

  const activeWeightLabel = activeWeightSource
    ? `${formatWeightMilli(weightToMilli(activeWeightSource.totalWeight))} ${activeWeightSource.unit}`
    : '';

  const repFeeling = todaySummary?.representative.feeling ?? lastDaySummary?.representative.feeling ?? null;
  const repTotalMilli = currentStage?.totalMilli ?? 0;

  const parsedQuickReps = (() => {
    const trimmed = quickRepsText.trim();
    if (!trimmed) return undefined;
    if (!/^\d+$/.test(trimmed)) return NaN;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 1 ? n : NaN;
  })();

  function toggleStage(index: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  async function handleQuickFeel(feeling: EffortLevel) {
    if (!activeWeightSource || loggingRef.current) return;
    if (Number.isNaN(parsedQuickReps)) {
      setActionError('单组次数请填写大于等于 1 的整数，或留空');
      return;
    }
    loggingRef.current = true;
    setLoggingFeel(feeling);
    setActionError('');
    try {
      const result = await onQuickLogSet({
        calcType: activeWeightSource.calcType,
        unit: activeWeightSource.unit,
        values: sourceToValues(activeWeightSource),
        feeling,
        count: quickSetCount,
        reps: parsedQuickReps,
      });
      if (!result.ok) {
        setActionError(result.message);
        return;
      }
      // 每次记录完成后立即复位组数为 ×1，防止下次误点批量追加
      setQuickSetCount(1);
    } finally {
      loggingRef.current = false;
      setLoggingFeel(null);
    }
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

  const hintText = hintReason === 'consecutive-easy' ? '连续轻松，可尝试小幅加重' : '需要增加重量';

  return (
    <motion.div
      className="bg-app min-h-[100dvh]"
      initial={{ opacity: 0, x: reduce ? 0 : 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: reduce ? 0 : 24 }}
      transition={reduce ? { duration: 0.01 } : MOTION.pageIn}
      data-testid="detail-page"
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
          className="space-y-3 px-4 pt-3"
          style={{ paddingBottom: `${actionBarHeight + 24}px` }}
          data-testid="detail-scroll"
        >
          {/* 2. 当前 / 当日主力重量状态卡 */}
          <section
            aria-label="当前重量"
            data-testid="hero-card"
            data-hint={showHint ? 'true' : 'false'}
            data-status={statusKind}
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
                {trainedToday && todaySummary && !todaySummary.isLegacy ? '当日主力工作重量' : '当前重量'}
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
                <span className="bg-subtle text-secondary rounded-full px-2 py-1 text-[11px] font-medium leading-none">
                  {CALC_TYPE_LABELS[currentCalcType]}
                </span>
              </div>
            </div>

            {hasLogs && currentStage && lastLog ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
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
                </p>

                {todaySummary?.peakHardAttempt ? (
                  <p
                    className="text-secondary mt-1 text-[12px] tabular-nums"
                    data-testid="detail-peak-hard"
                  >
                    摸高试探：
                    <span className="text-danger font-medium">
                      {formatWeightMilli(todaySummary.peakHardAttempt.totalMilli)}{' '}
                      {todaySummary.peakHardAttempt.unit}（吃力）
                    </span>
                  </p>
                ) : null}

                {/* 状态提示条：区分 回归适应 / 加重建议 / 连续吃力 */}
                {isReturning ? (
                  <div
                    className="text-primary bg-subtle mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-returning"
                  >
                    <RefreshCw size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                    中断 {returnGapDays ?? 0} 天后回归适应中，先稳固动作不急着加重
                  </div>
                ) : showHint ? (
                  <div
                    className="text-amber bg-amber-soft mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-hint"
                  >
                    <ArrowUp size={13} strokeWidth={2.2} aria-hidden="true" />
                    {hintText}
                  </div>
                ) : statusKind === 'overload' ? (
                  <div
                    className="text-danger bg-danger-soft mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-overload"
                  >
                    <TriangleAlert size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                    近期偏吃力，注意动作变形与安全，可适当减重恢复
                  </div>
                ) : null}

                <div className="border-subtle mt-3 grid grid-cols-3 gap-2 border-t pt-3">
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
                        最高 {formatWeightMilli(prMilli)} {currentUnit}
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
                </div>
              </>
            ) : (
              <div className="py-3" data-testid="detail-unrecorded">
                <p className="text-primary text-[20px] font-semibold tracking-tight">未记录</p>
                <p className="text-secondary mt-1.5 text-[12px] leading-relaxed">
                  还没有任何训练日志。动作已保留，使用底部的「记录首次重量」录入第一条。
                </p>
                <p className="text-muted mt-2 text-[11px]">
                  默认类型与单位：{CALC_TYPE_LABELS[exercise.defaultCalcType]} · {exercise.defaultUnit}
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

          {/* 3. 今日明细（方案 B：严格逐组顺序展开） */}
          {trainedToday && todayLog ? (
            <section
              aria-labelledby="today-sets-heading"
              className="surface rounded-2xl border p-4"
              data-testid="today-sets-section"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h2 id="today-sets-heading" className="text-primary text-[13px] font-semibold tracking-tight">
                  今日明细
                </h2>
                <span className="text-secondary text-[11px] tabular-nums" data-testid="today-sets-summary">
                  {todaySummary && !todaySummary.isLegacy
                    ? `共 ${todaySummary.totalSets} 组 · 有效 ${todaySummary.effectiveSets} 组`
                    : '旧版记录（1 条）'}
                </span>
              </div>

              {todayLog.entries && todayLog.entries.length > 0 ? (
                <ol className="space-y-1.5">
                  {todayLog.entries.map((entry, idx) => {
                    const setNumber = idx + 1;
                    const entryMilli = weightToMilli(entry.totalWeight);
                    const isMain =
                      todaySummary !== null &&
                      entry.unit === todaySummary.representative.unit &&
                      entryMilli === repTotalMilli &&
                      (todaySummary.representative.feeling === null ||
                        entry.feeling === todaySummary.representative.feeling);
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
                          <span className="text-primary font-semibold">
                            {formatWeightMilli(entryMilli)} {entry.unit}
                          </span>
                          <span className={`font-medium ${feelingTextClass(entry.feeling)}`}>
                            {entry.feeling ? EFFORT_LABELS[entry.feeling] : '未标体感'}
                          </span>
                          {entry.reps !== undefined ? (
                            <span className="text-secondary">· {entry.reps}次</span>
                          ) : null}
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
                      {formatWeightMilli(weightToMilli(todayLog.totalWeight))} {todayLog.unit}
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
          ) : null}

          {/* 4. 进阶趋势 */}
          <section aria-labelledby="trend-heading" className="surface rounded-2xl border p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 id="trend-heading" className="text-primary shrink-0 text-[13px] font-semibold tracking-tight">
                进阶趋势
              </h2>
              {derived.stages.length > 1 ? (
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
            {hasLogs ? (
              <TrendChart stages={derived.stages} today={today} />
            ) : (
              <p className="text-muted rounded-xl border border-dashed border-subtle px-4 py-6 text-center text-[12px]">
                记录首次重量后，这里会按阶段展示进阶趋势
              </p>
            )}
          </section>

          {/* 5. 阶段历史时间线（含逐组顺序展开） */}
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
                                      ? 'bg-green-soft text-green'
                                      : 'bg-subtle text-secondary'
                                  }`}
                                >
                                  {delta}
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
                                    <li
                                      key={log.id}
                                      className="border-subtle border-b px-3 py-2 last:border-b-0"
                                      data-testid={`log-row-${log.date}`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                          <div className="text-primary text-[12px] font-medium tabular-nums">
                                            {log.date}
                                            {log.date === today ? (
                                              <span className="text-green ml-1.5 text-[11px] font-normal">今天</span>
                                            ) : null}
                                            {log.entries && log.entries.length > 0 ? (
                                              <span className="text-muted ml-1.5 text-[11px] font-normal">
                                                共 {log.entries.length} 组
                                              </span>
                                            ) : (
                                              <span className="text-muted ml-1.5 text-[10px] font-normal">旧版</span>
                                            )}
                                          </div>
                                          <div className="text-secondary mt-0.5 truncate text-[11px] tabular-nums">
                                            {formulaCompact(log)} · {formatWeightMilli(weightToMilli(log.totalWeight))}{' '}
                                            {log.unit}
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
                                            onClick={() => setPendingDeleteLog(log)}
                                            aria-label={`删除 ${log.date} 的记录`}
                                            data-testid={`delete-log-${log.date}`}
                                            className="text-danger card-press flex h-8 w-8 items-center justify-center rounded-full"
                                          >
                                            <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                                          </button>
                                        </div>
                                      </div>

                                      {/* 展开该日逐组顺序明细（方案 B） */}
                                      {log.entries && log.entries.length > 0 ? (
                                        <ol className="border-subtle/70 mt-1.5 space-y-1 border-t pt-1.5">
                                          {log.entries.map((entry, idx) => (
                                            <li
                                              key={entry.id}
                                              className="flex items-center justify-between gap-2 text-[11px] tabular-nums"
                                            >
                                              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                                                <span className="text-muted">第 {idx + 1} 组</span>
                                                <span className="text-primary font-medium">
                                                  {formatWeightMilli(weightToMilli(entry.totalWeight))} {entry.unit}
                                                </span>
                                                <span className={feelingTextClass(entry.feeling)}>
                                                  {entry.feeling ? EFFORT_LABELS[entry.feeling] : '未标体感'}
                                                </span>
                                                {entry.reps !== undefined ? (
                                                  <span className="text-secondary">· {entry.reps}次</span>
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
                                                  onClick={() => void handleRequestDeleteEntry(log, entry, idx + 1)}
                                                  aria-label={`删除 ${log.date} 第 ${idx + 1} 组`}
                                                  className="text-muted hover:text-danger flex h-6 w-6 items-center justify-center rounded-full"
                                                >
                                                  <Trash2 size={11} strokeWidth={1.8} aria-hidden="true" />
                                                </button>
                                              </div>
                                            </li>
                                          ))}
                                        </ol>
                                      ) : null}
                                    </li>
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
        </main>

        {/* 6. 底部固定操作栏（大拇指热区） */}
        <div
          ref={actionBarRef}
          className="bg-scrim border-subtle fixed bottom-0 left-0 right-0 z-30 mx-auto w-full max-w-[440px] border-t backdrop-blur-md"
          style={{ paddingBottom: 'calc(10px + env(safe-area-inset-bottom))' }}
          data-testid="detail-action-bar"
        >
          {!hasLogs ? (
            <div className="px-4 pt-3">
              <button
                type="button"
                onClick={onOpenUpdate}
                data-testid="update-weight-button"
                className="btn-primary flex h-12 w-full items-center justify-center gap-1.5 rounded-xl text-[14px] font-semibold"
              >
                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                记录首次重量
              </button>
            </div>
          ) : (
            <div className="space-y-2 px-3.5 pt-2.5">
              {/* 顶部轻量控制条：当前配重 + 换重量 + 可选组数/次数折叠 */}
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-secondary truncate tabular-nums">
                    记入 <strong className="text-primary font-semibold">{activeWeightLabel}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={onOpenUpdate}
                    data-testid="update-weight-button"
                    className="bg-subtle text-primary card-press inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none"
                  >
                    <Pencil size={11} strokeWidth={1.9} aria-hidden="true" />
                    换重量
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowQuickOptions((v) => !v)}
                  aria-expanded={showQuickOptions}
                  data-testid="toggle-quick-options"
                  className={`card-press inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none tabular-nums ${
                    showQuickOptions || quickSetCount > 1 || quickRepsText.trim() !== ''
                      ? 'bg-accent text-accent'
                      : 'bg-subtle text-secondary'
                  }`}
                >
                  <SlidersHorizontal size={11} strokeWidth={1.9} aria-hidden="true" />
                  ×{quickSetCount}
                  {quickRepsText.trim() !== '' ? ` · ${quickRepsText.trim()}次` : ''}
                </button>
              </div>

              {/* 可选快捷组数 & 单组次数展开条 */}
              <AnimatePresence initial={false}>
                {showQuickOptions ? (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={reduce ? { duration: 0.01 } : MOTION.snappy}
                    className="overflow-hidden"
                    data-testid="quick-options-panel"
                  >
                    <div className="bg-surface border-subtle space-y-2 rounded-xl border p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-secondary shrink-0 font-medium">一次记几组</span>
                        <div className="flex items-center gap-1">
                          {SET_COUNT_OPTIONS.map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setQuickSetCount(n)}
                              data-testid={`quick-set-count-${n}`}
                              className={`h-7 min-w-[34px] rounded-lg px-2 font-medium tabular-nums transition-colors ${
                                quickSetCount === n
                                  ? 'bg-accent text-accent'
                                  : 'bg-subtle text-secondary'
                              }`}
                            >
                              ×{n}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-secondary shrink-0 font-medium">单组次数(选填)</span>
                        <div className="flex min-w-0 items-center gap-1">
                          {REPS_PRESETS.map((preset) => (
                            <button
                              key={preset || 'none'}
                              type="button"
                              onClick={() => setQuickRepsText(preset)}
                              className={`h-7 rounded-lg px-2 font-medium tabular-nums transition-colors ${
                                quickRepsText === preset
                                  ? 'bg-accent text-accent'
                                  : 'bg-subtle text-secondary'
                              }`}
                            >
                              {preset === '' ? '不填' : `${preset}`}
                            </button>
                          ))}
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            value={quickRepsText}
                            onChange={(e) => setQuickRepsText(e.target.value)}
                            placeholder="自定义"
                            aria-label="单组次数"
                            className="bg-subtle text-primary h-7 w-14 rounded-lg px-1.5 text-center text-[16px] tabular-nums focus:outline-none sm:text-[12px]"
                          />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              {/* 轻松 / 合适 / 吃力 三个直记大拇指按钮 */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={loggingFeel !== null}
                  onClick={() => void handleQuickFeel('easy')}
                  data-testid="feel-btn-easy"
                  className="bg-surface border-subtle card-press flex h-12 flex-col items-center justify-center rounded-xl border leading-tight disabled:opacity-60"
                >
                  <span className="text-green text-[13px] font-semibold">轻松</span>
                  <span className="text-muted text-[10px]">有余力</span>
                </button>
                <button
                  type="button"
                  disabled={loggingFeel !== null}
                  onClick={() => void handleQuickFeel('good')}
                  data-testid="feel-btn-good"
                  className="btn-primary flex h-12 flex-col items-center justify-center rounded-xl leading-tight disabled:opacity-60"
                >
                  <span className="text-[13px] font-semibold">合适</span>
                  <span className="text-[10px] opacity-80">主力正好</span>
                </button>
                <button
                  type="button"
                  disabled={loggingFeel !== null}
                  onClick={() => void handleQuickFeel('hard')}
                  data-testid="feel-btn-hard"
                  className="bg-surface border-subtle card-press flex h-12 flex-col items-center justify-center rounded-xl border leading-tight disabled:opacity-60"
                >
                  <span className="text-danger text-[13px] font-semibold">吃力</span>
                  <span className="text-muted text-[10px]">近变形</span>
                </button>
              </div>
            </div>
          )}
        </div>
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
              将删除 {pendingDeleteLog.date} 的记录（{formulaCompact(pendingDeleteLog)} ·{' '}
              {formatWeightMilli(weightToMilli(pendingDeleteLog.totalWeight))} {pendingDeleteLog.unit}
              {pendingDeleteLog.entries ? `，共 ${pendingDeleteLog.entries.length} 组` : ''}），并重新计算阶段。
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

export { Plus, formatSignedWeight };
