import { ArrowUp } from 'lucide-react';
import type { DerivedExercise, Exercise } from '../types';
import { EFFORT_LABELS, formatFrequencySummary, formatRelativeTrainingTime } from '../utils/workout';
import { formatWeightMilli, formulaCompact } from '../utils/weight';
import {
  TRAINING_TYPE_LABELS,
  formatAchievement,
  formatDurationClock,
  getTrainingType,
  usesWeight,
} from '../utils/trainingTypes';
import { goalShortLabel, goalValueText } from '../utils/goals';

interface ExerciseCardProps {
  exercise: Exercise;
  derived: DerivedExercise;
  onOpen: (id: string) => void;
}

/**
 * 部位列表高密度动作卡片（严格两行，64–68px）：
 * - 第一行：动作名 + 今日已练绿点 | 当前训练类型的主数值 + 单位
 * - 第二行：公式/类型（+ 今日组数） | 目标进度 / 统一提醒 / 状态与距上次训练时间
 * - 加重提示生效时同时出现：3px 琥珀竖条、琥珀高亮、ArrowUp 与提示文字；
 *   有进行中的目标时用目标进度替代通用「需要增加重量」提示。
 */
export function ExerciseCard({ exercise, derived, onOpen }: ExerciseCardProps) {
  const {
    currentStage,
    showHint,
    trainedToday,
    lastLog,
    daysSinceLast,
    todaySummary,
    lastDaySummary,
    isReturning,
    statusKind,
    activeGoal,
    goalProgress,
    typeState,
    reminderKind,
    reminderText,
  } = derived;

  const type = getTrainingType(exercise);
  const weightBased = usesWeight(type);
  const timed = type === 'timed';
  const goalLabel = activeGoal && goalProgress ? goalShortLabel(goalProgress) : null;
  const goalDone = Boolean(goalProgress?.done);
  const hintText =
    reminderText ??
    (derived.hintReason === 'consecutive-easy'
      ? type === 'assisted'
        ? '连续轻松，可尝试减少辅助'
        : type === 'bodyweight'
          ? '连续轻松，可尝试多做几次'
          : type === 'timed'
            ? '连续轻松，可尝试延长时长'
            : '连续轻松，可尝试加重'
      : `同重已练 ${currentStage?.count ?? 0} 天，查看表现`);
  const lastFeeling = lastDaySummary?.representative.feeling ?? null;
  const todaySetsLabel =
    todaySummary && !todaySummary.isLegacy && todaySummary.totalSets !== null
      ? ` · 今日${todaySummary.totalSets}组`
      : typeState.lastSetCount !== null && trainedToday
        ? ` · 今日${typeState.lastSetCount}组`
        : '';

  const rightValue = (() => {
    if (weightBased) {
      if (!currentStage) return null;
      return (
        <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap">
          {type === 'assisted' ? <span className="text-secondary text-[10px] font-normal">辅助</span> : null}
          <span className="text-primary text-[17px] font-semibold leading-snug tabular-nums">
            {formatWeightMilli(currentStage.totalMilli)}
          </span>
          <span className="text-secondary text-xs font-normal tabular-nums">{currentStage.unit}</span>
        </div>
      );
    }
    if (!lastLog) return null;
    if (typeState.lastBest !== null) {
      return (
        <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap">
          <span className="text-primary text-[17px] font-semibold leading-snug tabular-nums">
            {timed ? formatDurationClock(typeState.lastBest) : typeState.lastBest}
          </span>
          <span className="text-secondary text-xs font-normal tabular-nums">{timed ? '分:秒' : '次'}</span>
        </div>
      );
    }
    return (
      <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap">
        <span className="text-primary text-[15px] font-semibold leading-snug">{TRAINING_TYPE_LABELS[type]}</span>
      </div>
    );
  })();

  const leftMeta = (() => {
    if (!lastLog) return exercise.defaultCalcType === 'machine' ? '固定器械' : '';
    if (type === 'assisted') return `辅助 · ${formulaCompact(lastLog)}${todaySetsLabel}`;
    if (type === 'weighted') return `${formulaCompact(lastLog)}${todaySetsLabel}`;
    if (type === 'bodyweight') {
      return `自重${typeState.lastFirst3 !== null ? ` · 前三组最少 ${typeState.lastFirst3} 次` : ''}${todaySetsLabel}`;
    }
    return `计时${typeState.lastFirst3 !== null ? ` · 前三组最短 ${formatAchievement(typeState.lastFirst3, type)}` : ''}${todaySetsLabel}`;
  })();

  return (
    <div
      className={`surface card-press relative cursor-pointer overflow-hidden rounded-xl border px-3.5 py-2.5 ${
        showHint ? 'border-l-amber' : ''
      }`}
      data-testid={`exercise-card-${exercise.id}`}
      data-hint={showHint ? 'true' : 'false'}
      data-today={trainedToday ? 'true' : 'false'}
      data-status={statusKind}
      data-training-type={type}
      data-goal={goalLabel ? (goalDone ? 'done' : 'progress') : 'none'}
      data-weight={currentStage ? formatWeightMilli(currentStage.totalMilli) : ''}
      onClick={() => onOpen(exercise.id)}
    >
      {showHint ? (
        <span
          aria-hidden="true"
          data-testid="hint-bar"
          className="bg-amber absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full"
        />
      ) : null}
      <button
        type="button"
        aria-label={`${exercise.name}${goalLabel ? `，${goalLabel}` : showHint ? `，${hintText}` : isReturning ? '，回归适应中' : ''}`}
        className="block w-full min-w-0 text-left"
      >
        {/* 第一行 */}
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="text-primary truncate text-[15px] font-medium leading-snug">
              {exercise.name}
            </span>
            {trainedToday ? (
              <span
                aria-label="今日已练"
                role="img"
                data-testid="today-dot"
                className="bg-green h-1.5 w-1.5 shrink-0 rounded-full"
              />
            ) : null}
          </div>
          {rightValue ?? <span className="text-muted shrink-0 text-[13px]">未记录</span>}
        </div>

        {/* 第二行 */}
        <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-xs leading-tight">
          <span className="text-secondary min-w-0 flex-1 truncate tabular-nums">{leftMeta}</span>
          {lastLog ? (
            <span className="flex min-w-0 shrink-0 items-center gap-1 whitespace-nowrap">
              {isReturning || reminderKind === 'returning' ? (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                  <span className="text-primary font-medium">回归适应中</span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              ) : statusKind === 'overload' || reminderKind === 'overload' ? (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                  <span className="text-danger font-medium">
                    {reminderText ?? (lastFeeling === 'hard' ? '今日偏吃力' : '连续吃力')}
                  </span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              ) : activeGoal && goalProgress ? (
                <span data-testid="goal-summary" className="text-secondary font-normal tabular-nums">
                  <span className={goalDone ? 'text-green font-medium' : 'text-primary font-medium'}>
                    {goalLabel}
                  </span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              ) : showHint ? (
                <>
                  <span
                    className="text-amber flex shrink-0 items-center"
                    aria-label={hintText}
                    role="img"
                    data-testid="hint-icon"
                    title={hintText}
                  >
                    <ArrowUp size={12} strokeWidth={2.2} aria-hidden="true" />
                    <span className="sr-only">{hintText}</span>
                  </span>
                  <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                    <span className="text-amber font-medium">
                      {derived.hintReason === 'consecutive-easy'
                        ? '连续轻松'
                        : currentStage
                          ? currentStage.count === 1
                            ? '1 次'
                            : `维持 ${currentStage.count} 次`
                          : `${typeState.dayCount} 天`}
                    </span>
                    <span className="text-secondary font-normal">
                      {' · '}
                      {formatRelativeTrainingTime(daysSinceLast)}
                    </span>
                  </span>
                  <span
                    data-testid="hint-text"
                    className="text-amber hidden font-medium min-[370px]:inline"
                  >
                    {hintText}
                  </span>
                </>
              ) : (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                  {weightBased ? (
                    <>
                      {lastFeeling ? (
                        <>
                          <span
                            className={
                              lastFeeling === 'easy'
                                ? 'text-green font-medium'
                                : lastFeeling === 'hard'
                                  ? 'text-danger font-medium'
                                  : 'text-primary font-medium'
                            }
                          >
                            {EFFORT_LABELS[lastFeeling]}
                          </span>
                          {' · '}
                        </>
                      ) : null}
                      <span>{currentStage ? (currentStage.count === 1 ? '1 次' : `维持 ${currentStage.count} 次`) : typeState.dayCount}</span>
                      {' · '}
                      {formatRelativeTrainingTime(daysSinceLast)}
                    </>
                  ) : (
                    <>
                      <span>{typeState.dayCount} 天</span>
                      {' · '}
                      {formatRelativeTrainingTime(daysSinceLast)}
                    </>
                  )}
                </span>
              )}
            </span>
          ) : null}
        </div>
      </button>
      {/* 卡片只跳转详情，不放置写入按钮 */}
    </div>
  );
}

export { formatFrequencySummary, goalValueText };