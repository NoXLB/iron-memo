import { ArrowUp } from 'lucide-react';
import type { DerivedExercise, Exercise } from '../types';
import { formatFrequencySummary, formatRelativeTrainingTime } from '../utils/workout';
import { formatWeightMilli, formulaCompact } from '../utils/weight';

interface ExerciseCardProps {
  exercise: Exercise;
  derived: DerivedExercise;
  onOpen: (id: string) => void;
}

/**
 * 首页高密度动作卡片（严格两行，64–68px）：
 * - 第一行：动作名 + 今日已练绿点 | 当前总重 + 单位
 * - 第二行：公式/器械类型 | 次数与距上次训练时间
 * - 加重提示生效时同时出现：3px 琥珀竖条、琥珀次数、ArrowUp 与“需要增加重量”；
 *   空间不足时收折文字仅保留图标与同名 aria-label；隐藏时全部移除。
 */
export function ExerciseCard({ exercise, derived, onOpen }: ExerciseCardProps) {
  const { currentStage, showHint, trainedToday, lastLog, daysSinceLast } = derived;

  return (
    <div
      className={`surface card-press relative cursor-pointer overflow-hidden rounded-xl border px-3.5 py-2.5 ${
        showHint ? 'border-l-amber' : ''
      }`}
      data-testid={`exercise-card-${exercise.id}`}
      data-hint={showHint ? 'true' : 'false'}
      data-today={trainedToday ? 'true' : 'false'}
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
        aria-label={`${exercise.name}${showHint ? '，需要增加重量' : ''}`}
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
            {lastLog ? formulaCompact(lastLog) : exercise.defaultCalcType === 'machine' ? '固定器械' : ''}
          </span>
          {currentStage && lastLog ? (
            <span className="flex min-w-0 shrink-0 items-center gap-1 whitespace-nowrap">
              {showHint ? (
                <span
                  className="text-amber flex shrink-0 items-center"
                  aria-label="需要增加重量"
                  role="img"
                  data-testid="hint-icon"
                  title="需要增加重量"
                >
                  <ArrowUp size={12} strokeWidth={2.2} aria-hidden="true" />
                  <span className="sr-only">需要增加重量</span>
                </span>
              ) : null}
              <span
                data-testid="summary"
                className="text-secondary font-normal tabular-nums"
              >
                <span className={showHint ? 'text-amber font-medium' : undefined}>
                  {currentStage.count === 1 ? '1 次' : `维持 ${currentStage.count} 次`}
                </span>
                <span className="text-secondary font-normal">
                  {' · '}
                  {formatRelativeTrainingTime(daysSinceLast)}
                </span>
              </span>
              {showHint ? (
                <span
                  data-testid="hint-text"
                  className="text-amber hidden font-medium min-[370px]:inline"
                >
                  需要增加重量
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      </button>
      {/* 卡片只跳转详情，不放置写入按钮 */}
    </div>
  );
}

export { formatFrequencySummary };
