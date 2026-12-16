import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { DerivedExercise, Exercise, WorkoutLog } from '../types';
import {
  CALC_TYPE_LABELS,
  formatSignedWeight,
  formatWeightMilli,
  formulaCompact,
  formulaLong,
} from '../utils/weight';
import {
  countLogs,
  formatMonthDay,
  formatRelativeTrainingTime,
  formatStageDelta,
} from '../utils/workout';
import { TrendChart } from '../components/TrendChart';
import { ConfirmDialog } from '../components/Sheet';
import { MOTION, TOAST_DURATION_MS } from '../constants/motion';

interface DetailPageProps {
  exercise: Exercise | null;
  derived: DerivedExercise | null;
  today: string;
  onBack: () => void;
  onEditAction: () => void;
  onDeleteAction: () => void;
  onMaintain: () => Promise<{ ok: boolean; message: string }>;
  onOpenUpdate: () => void;
  onEditLog: (log: WorkoutLog) => void;
  onDeleteLog: (log: WorkoutLog) => Promise<{ ok: boolean; message: string }>;
}

/**
 * 动作详情页：四个内容区 + 底部固定操作栏。
 * 1) 顶部导航与动作信息头；2) 当前重量状态卡（含“跨度 M 天”位于阶段起始日期下）；
 * 3) 进阶趋势；4) 阶段历史时间线（倒序，可展开查看每条日志并编辑/删除）。
 */
export function DetailPage({
  exercise,
  derived,
  today,
  onBack,
  onEditAction,
  onDeleteAction,
  onMaintain,
  onOpenUpdate,
  onEditLog,
  onDeleteLog,
}: DetailPageProps) {
  const reduce = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [todayMenuOpen, setTodayMenuOpen] = useState(false);
  const [maintaining, setMaintaining] = useState(false);
  const [countPulse, setCountPulse] = useState(0);
  const [successBounceKey, setSuccessBounceKey] = useState(0);
  const [actionError, setActionError] = useState('');
  const [pendingDeleteAction, setPendingDeleteAction] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState(false);
  const [pendingDeleteLog, setPendingDeleteLog] = useState<WorkoutLog | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const maintainingRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const todayMenuRef = useRef<HTMLDivElement>(null);
  const countBumpTimer = useRef<number | null>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const [actionBarHeight, setActionBarHeight] = useState(88);

  // 菜单点击外部关闭
  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
      if (todayMenuRef.current && !todayMenuRef.current.contains(event.target as Node)) setTodayMenuOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  useEffect(
    () => () => {
      if (countBumpTimer.current) window.clearTimeout(countBumpTimer.current);
    },
    [],
  );

  // 底部栏实际高度（含安全区）变化时，更新滚动区留白
  useEffect(() => {
    const el = actionBarRef.current;
    if (!el) return;
    const measure = () => setActionBarHeight(el.getBoundingClientRect().height || 88);
    measure();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    return () => {
      vv?.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
    };
  }, [exercise?.id]);

  // 切换动作时重置展开状态，默认展开当前（最新）阶段
  useEffect(() => {
    const stages = derived?.stages ?? [];
    setExpanded(new Set(stages.length > 0 ? [stages[stages.length - 1].index] : []));
    setMenuOpen(false);
    setTodayMenuOpen(false);
    setActionError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id]);

  // 阶段数量变化（例如更新重量开启新阶段）时，把新的当前阶段加入展开集合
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

  // 软键盘展开时确保底部操作按钮仍可触达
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

  const { currentStage, showHint, hasLogs, lastLog, trainedToday, currentCalcType, currentUnit } = derived;
  const todayLog = exercise.logs.find((log) => log.date === today) ?? null;

  function toggleStage(index: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  async function handleMaintain() {
    if (maintainingRef.current) return;
    maintainingRef.current = true;
    setMaintaining(true);
    setActionError('');
    try {
      const result = await onMaintain();
      if (!result.ok) {
        setActionError(result.message);
        return;
      }
      // 打卡反馈：对勾图标 scale 0.7 → 1.05 → 1 弹出一次，次数数字纵向淡入
      setSuccessBounceKey((n) => n + 1);
      setCountPulse((n) => n + 1);
      if (countBumpTimer.current) window.clearTimeout(countBumpTimer.current);
      countBumpTimer.current = window.setTimeout(() => setCountPulse(0), TOAST_DURATION_MS);
    } finally {
      maintainingRef.current = false;
      setMaintaining(false);
    }
  }

  async function handleRevokeToday() {
    if (!todayLog || busyDelete) return;
    setBusyDelete(true);
    try {
      const result = await onDeleteLog(todayLog);
      if (!result.ok) setActionError(result.message);
      setPendingRevoke(false);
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

  const primaryLabel = !hasLogs
    ? '今日维持'
    : trainedToday
      ? '今日已记录'
      : maintaining
        ? '保存中…'
        : '今日维持';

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
          {/* 2. 当前重量状态卡 */}
          <section
            aria-label="当前重量"
            data-testid="hero-card"
            data-hint={showHint ? 'true' : 'false'}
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
              <span className="text-secondary text-[12px] font-medium">当前重量</span>
              <span className="bg-subtle text-secondary rounded-full px-2 py-1 text-[11px] font-medium leading-none">
                {CALC_TYPE_LABELS[currentCalcType]}
              </span>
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
                {showHint ? (
                  <div
                    className="text-amber bg-amber-soft mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                    data-testid="detail-hint"
                  >
                    <ArrowUp size={13} strokeWidth={2.2} aria-hidden="true" />
                    需要增加重量
                  </div>
                ) : null}

                <div className="border-subtle mt-3 grid grid-cols-3 gap-2 border-t pt-3">
                  <div className="min-w-0">
                    <div className="text-muted text-[11px] leading-none">维持次数</div>
                    <motion.div
                      key={`${currentStage.count}-${countPulse}`}
                      className="text-primary mt-1.5 text-[15px] font-semibold tabular-nums"
                      initial={reduce ? false : { opacity: 0, y: countPulse ? 4 : 0 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={reduce ? { duration: 0.01 } : MOTION.snappy}
                      data-testid="detail-count"
                    >
                      {currentStage.count} 次
                    </motion.div>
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
                      {formatRelativeTrainingTime(derived.daysSinceLast)}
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
            <div role="alert" data-testid="detail-error" className="text-danger bg-danger-soft rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
              {actionError}
            </div>
          ) : null}

          {/* 3. 进阶趋势 */}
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

          {/* 4. 阶段历史时间线 */}
          <section aria-labelledby="history-heading" data-testid="history-section">
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <h2 id="history-heading" className="text-primary text-[13px] font-semibold tracking-tight">
                阶段历史
              </h2>
              {hasLogs ? (
                <span className="text-muted text-[11px] tabular-nums" data-testid="history-count">
                  共 {countLogs({ exercises: [exercise] })} 条记录 · {derived.stages.length} 个阶段
                </span>
              ) : null}
            </div>

            {hasLogs ? (
              <div className="relative pl-5">
                <span
                  aria-hidden="true"
                  className="bg-subtle absolute bottom-3 left-[5px] top-3 w-px"
                />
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
                                      className="border-subtle flex items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0"
                                      data-testid={`log-row-${log.date}`}
                                    >
                                      <div className="min-w-0 flex-1">
                                        <div className="text-primary text-[12px] font-medium tabular-nums">
                                          {log.date}
                                          {log.date === today ? (
                                            <span className="text-green ml-1.5 text-[11px] font-normal">今天</span>
                                          ) : null}
                                        </div>
                                        <div className="text-secondary mt-0.5 truncate text-[11px] tabular-nums">
                                          {formulaCompact(log)} · {formatWeightMilli(Math.round(log.totalWeight * 1000))}{' '}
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

        {/* 5. 底部固定操作栏（大拇指热区） */}
        <div
          ref={actionBarRef}
          className="bg-scrim border-subtle fixed bottom-0 left-0 right-0 z-30 mx-auto w-full max-w-[440px] border-t backdrop-blur-md"
          style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }}
          data-testid="detail-action-bar"
        >
          <div className="grid grid-cols-5 gap-2.5 px-4 pt-3">
            <button
              type="button"
              onClick={onOpenUpdate}
              data-testid="update-weight-button"
              className="btn-secondary col-span-2 flex h-12 items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium"
            >
              <Pencil size={14} strokeWidth={1.9} aria-hidden="true" />
              {hasLogs ? '更新重量' : '记录首次重量'}
            </button>
            <div className="relative col-span-3" ref={todayMenuRef}>
              {hasLogs && trainedToday ? (
                <button
                  type="button"
                  onClick={() => setTodayMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={todayMenuOpen}
                  data-testid="today-recorded-button"
                  className="text-green bg-green-soft border-green-soft card-press flex h-12 w-full items-center justify-center gap-1.5 rounded-xl border text-[14px] font-semibold"
                >
                  <motion.span
                    key={`check-${successBounceKey}`}
                    className="flex items-center"
                    initial={reduce || successBounceKey === 0 ? false : { scale: 0.7 }}
                    animate={reduce || successBounceKey === 0 ? { scale: 1 } : { scale: [0.7, 1.05, 1] }}
                    transition={
                      reduce || successBounceKey === 0
                        ? { duration: 0.01 }
                        : { duration: 0.24, times: [0, 0.6, 1], ease: 'easeOut' }
                    }
                    aria-hidden="true"
                  >
                    <Check size={16} strokeWidth={2.2} />
                  </motion.span>
                  今日已记录
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!hasLogs) return; // 未记录态：今日维持禁用，左侧提供「记录首次重量」
                    void handleMaintain();
                  }}
                  disabled={!hasLogs || maintaining}
                  aria-disabled={!hasLogs || maintaining ? 'true' : undefined}
                  data-testid="maintain-button"
                  data-disabled-unrecorded={!hasLogs ? 'true' : undefined}
                  className="btn-primary flex h-12 w-full items-center justify-center gap-1.5 rounded-xl text-[14px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check size={16} strokeWidth={2.2} aria-hidden="true" />
                  {primaryLabel}
                </button>
              )}

              <AnimatePresence>
                {todayMenuOpen && trainedToday ? (
                  <motion.div
                    role="menu"
                    aria-label="今日已记录操作"
                    className="bg-surface border-subtle absolute bottom-14 right-0 z-40 w-56 rounded-xl border p-1.5 shadow-none"
                    initial={{ opacity: 0, y: reduce ? 0 : 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: reduce ? 0 : 6 }}
                    transition={reduce ? { duration: 0.01 } : MOTION.snappy}
                  >
                    <p className="text-muted px-2.5 pb-1 pt-1 text-[11px] tabular-nums">
                      今天已有记录（{today}）
                    </p>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="menu-modify-today"
                      onClick={() => {
                        setTodayMenuOpen(false);
                        if (todayLog) onEditLog(todayLog);
                      }}
                      className="text-primary flex h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] hover:bg-subtle"
                    >
                      <Pencil size={14} strokeWidth={1.8} aria-hidden="true" />
                      修改今日记录
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="menu-revoke-today"
                      onClick={() => {
                        setTodayMenuOpen(false);
                        setPendingRevoke(true);
                      }}
                      className="text-danger flex h-10 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] hover:bg-subtle"
                    >
                      <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                      撤销今日记录
                    </button>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>

      {/* 删除整个动作确认：显示动作名与将删除的日志数 */}
      <ConfirmDialog
        open={pendingDeleteAction}
        title="删除整个动作？"
        description={
          <div data-testid="delete-action-description">
            将删除动作「<strong className="text-primary">{exercise.name}</strong>」及其全部{' '}
            <strong className="text-primary tabular-nums">{exercise.logs.length}</strong> 条训练日志。此操作无法撤销。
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

      {/* 撤销今日记录确认 */}
      <ConfirmDialog
        open={pendingRevoke}
        title="撤销今日记录？"
        description={
          <div>
            将只删除今天（<span className="tabular-nums">{today}</span>）的记录；如果这是最后一条日志，动作会保留并进入「未记录」态。
          </div>
        }
        confirmLabel={busyDelete ? '撤销中…' : '确认撤销'}
        cancelLabel="取消"
        busy={busyDelete}
        onCancel={() => setPendingRevoke(false)}
        onConfirm={() => void handleRevokeToday()}
      />

      {/* 删除单条历史记录确认 */}
      <ConfirmDialog
        open={pendingDeleteLog !== null}
        title="删除这条记录？"
        description={
          pendingDeleteLog ? (
            <div className="tabular-nums" data-testid="delete-log-description">
              将删除 {pendingDeleteLog.date} 的记录（{formulaCompact(pendingDeleteLog)} ·{' '}
              {formatWeightMilli(Math.round(pendingDeleteLog.totalWeight * 1000))} {pendingDeleteLog.unit}），
              并重新计算阶段。
            </div>
          ) : null
        }
        confirmLabel={busyDelete ? '删除中…' : '确认删除'}
        cancelLabel="取消"
        busy={busyDelete}
        onCancel={() => setPendingDeleteLog(null)}
        onConfirm={() => void handleDeleteConfirmedLog()}
      />
    </motion.div>
  );
}

export { Plus, formatSignedWeight };
