import { ArrowUp } from 'lucide-react';
import type { DerivedExercise, Exercise } from '../types';
import { EFFORT_LABELS, formatFrequencySummary, formatRelativeTrainingTime } from '../utils/workout';
import { formatWeightMilli, formulaCompact } from '../utils/weight';

interface ExerciseCardProps {
  exercise: Exercise;
  derived: DerivedExercise;
  onOpen: (id: string) => void;
}

/**
 * 部位列表高密度动作卡片（严格两行，64–68px）：
 * - 第一行：动作名 + 今日已练绿点 | 当日/当前主力总重 + 单位
 * - 第二行：公式/器械类型（+ 今日组数） | 状态/体感与距上次训练时间
 * - 加重提示生效时同时出现：3px 琥珀竖条、琥珀高亮、ArrowUp 与提示文字；
 *   长休回归时展示「回归适应中」；连续吃力展示红色「连续吃力」。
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
    hintReason,
  } = derived;

  const hintText = hintReason === 'consecutive-easy' ? '可尝试加重' : '需要增加重量';
  const lastFeeling = lastDaySummary?.representative.feeling ?? null;
  const todaySetsLabel =
    todaySummary && !todaySummary.isLegacy && todaySummary.totalSets !== null
      ? ` · 今日${todaySummary.totalSets}组`
      : '';

  return (
    <div
      className={`surface card-press relative cursor-pointer overflow-hidden rounded-xl border px-3.5 py-2.5 ${
        showHint ? 'border-l-amber' : ''
      }`}
      data-testid={`exercise-card-${exercise.id}`}
      data-hint={showHint ? 'true' : 'false'}
      data-today={trainedToday ? 'true' : 'false'}
      data-status={statusKind}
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
        aria-label={`${exercise.name}${showHint ? `，${hintText}` : isReturning ? '，回归适应中' : ''}`}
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
          {currentStage ? (
            <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap">
              <span className="text-primary text-[17px] font-semibold leading-snug tabular-nums">
                {formatWeightMilli(currentStage.totalMilli)}
              </span>
              <span className="text-secondary text-xs font-normal tabular-nums">
                {currentStage.unit}
              </span>
            </div>
          ) : (
            <span className="text-muted shrink-0 text-[13px]">未记录</span>
          )}
        </div>

        {/* 第二行 */}
        <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-xs leading-tight">
          <span className="text-secondary min-w-0 flex-1 truncate tabular-nums">
            {lastLog ? `${formulaCompact(lastLog)}${todaySetsLabel}` : exercise.defaultCalcType === 'machine' ? '固定器械' : ''}
          </span>
          {currentStage && lastLog ? (
            <span className="flex min-w-0 shrink-0 items-center gap-1 whitespace-nowrap">
              {showHint ? (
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
                      {hintReason === 'consecutive-easy'
                        ? '连续轻松'
                        : currentStage.count === 1
                          ? '1 次'
                          : `维持 ${currentStage.count} 次`}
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
              ) : isReturning ? (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                  <span className="text-primary font-medium">回归适应中</span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              ) : statusKind === 'overload' ? (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
                  <span className="text-danger font-medium">
                    {todaySummary?.representative.feeling === 'hard' ? '今日偏吃力' : '连续吃力'}
                  </span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              ) : (
                <span data-testid="summary" className="text-secondary font-normal tabular-nums">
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
                  <span>{currentStage.count === 1 ? '1 次' : `维持 ${currentStage.count} 次`}</span>
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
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

export { formatFrequencySummary };
