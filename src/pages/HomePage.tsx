import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, ArrowUpDown, Cloud, Dumbbell, Moon, Plus, Sun } from 'lucide-react';
import type { AppData, DerivedExercise, Theme } from '../types';
import type { TrainingOverview } from '../utils/status';
import type { BodyChangesReport } from '../utils/bodyChanges';
import type { CloudStatusBadge } from '../hooks/useCloudBackup';
import { OVERVIEW_TAB, filterExercises } from '../utils/workout';
import { formatWeightMilli, formulaCompact } from '../utils/weight';
import { ExerciseCard } from '../components/ExerciseCard';
import { OverviewPanel } from '../components/OverviewPanel';
import { BodyChangesCard } from '../components/BodyChangesCard';
import { MOTION } from '../constants/motion';

interface HomePageProps {
  data: AppData;
  derivedMap: Record<string, DerivedExercise>;
  overview: TrainingOverview;
  bodyReport: BodyChangesReport;
  hasTodayBodyRecord: boolean;
  onOpenBodyChanges: () => void;
  onOpenBodyRecord: () => void;
  onConfirmProfileWeight: () => void;
  activePart: string;
  theme: Theme;
  storageIssue: string | null;
  storageCorrupted?: boolean;
  canExportRaw?: boolean;
  onExportRawData?: () => void;
  onDismissStorageIssue: () => void;
  onSelectPart: (part: string) => void;
  onToggleTheme: () => void;
  onReview: () => void;
  onOpenSettings: () => void;
  onOpenCreate: (part?: string) => void;
  onOpenExercise: (id: string) => void;
  cloudStatus?: CloudStatusBadge;
}

/**
 * 首页：顶栏（主题、设置与备份、新增动作）+ 导航栏（总览 + 各部位）+ 内容区。
 * 「总览」直接展示训练状态面板；各部位展示高密度两行动作列表及末尾快捷新增入口。
 */
export function HomePage({
  data,
  derivedMap,
  overview,
  bodyReport,
  hasTodayBodyRecord,
  onOpenBodyChanges,
  onOpenBodyRecord,
  onConfirmProfileWeight,
  activePart,
  theme,
  storageIssue,
  storageCorrupted = false,
  canExportRaw = false,
  onExportRawData,
  onDismissStorageIssue,
  onSelectPart,
  onToggleTheme,
  onReview,
  onOpenSettings,
  onOpenCreate,
  onOpenExercise,
  cloudStatus,
}: HomePageProps) {
  const reduce = useReducedMotion();
  const isOverview = activePart === OVERVIEW_TAB;
  const visible = filterExercises(data.exercises, activePart);
  const isGlobalEmpty = data.exercises.length === 0 && isOverview;
  const isPartEmpty = !isOverview && visible.length === 0;
  const bodyChangesCard = (
    <BodyChangesCard
      report={bodyReport}
      hasTodayRecord={hasTodayBodyRecord}
      profileWeightKg={data.settings.profile?.weightKg}
      hasAnyBodyRecords={(data.bodyRecords?.length ?? 0) > 0}
      onOpenDetail={onOpenBodyChanges}
      onRecordToday={onOpenBodyRecord}
      onConfirmProfileWeight={onConfirmProfileWeight}
    />
  );

  return (
    <div className="app-outer bg-app min-h-[100dvh]">
      <div className="bg-app relative mx-auto min-h-[100dvh] w-full max-w-[440px] sm:border-x sm:border-subtle">
        {/* 顶栏 + 部位筛选栏共同吸顶 */}
        <header className="bg-scrim border-subtle sticky top-0 z-20 border-b backdrop-blur-md">
          <div className="flex h-14 items-center justify-between px-4">
            <h1 className="text-primary text-[17px] font-semibold tracking-tight">训练记录</h1>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
                title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
                className="text-primary bg-subtle card-press flex h-9 w-9 items-center justify-center rounded-full"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={theme}
                    className="flex items-center justify-center"
                    initial={{ opacity: 0, rotate: reduce ? 0 : -45 }}
                    animate={{ opacity: 1, rotate: 0 }}
                    exit={{ opacity: 0, rotate: reduce ? 0 : 45 }}
                    transition={reduce ? { duration: 0.01 } : MOTION.themeIcon}
                  >
                    {theme === 'dark' ? (
                      <Sun size={18} strokeWidth={1.8} aria-hidden="true" />
                    ) : (
                      <Moon size={18} strokeWidth={1.8} aria-hidden="true" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="设置与备份"
                title="设置与备份"
                className="text-primary bg-subtle card-press flex h-9 w-9 items-center justify-center rounded-full"
              >
                <ArrowUpDown size={18} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onOpenCreate(isOverview ? undefined : activePart)}
                aria-label="新增动作"
                title="新增动作"
                className="btn-primary flex h-9 w-9 items-center justify-center rounded-full"
              >
                <Plus size={18} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 部位筛选栏：单行横向滚动，隐藏滚动条 */}
          <nav
            aria-label="按部位筛选"
            className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 py-2.5"
          >
            {[OVERVIEW_TAB, ...data.bodyParts].map((part) => {
              const selected = activePart === part;
              return (
                <button
                  key={part}
                  type="button"
                  onClick={() => onSelectPart(part)}
                  aria-pressed={selected}
                  data-testid={`part-pill-${part}`}
                  className={`relative shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium leading-none transition-colors duration-150 ${
                    selected ? 'text-accent' : 'bg-subtle text-secondary'
                  }`}
                >
                  {selected ? (
                    <motion.span
                      layoutId="activePartPill"
                      className="bg-accent absolute inset-0 rounded-full"
                      transition={reduce ? { duration: 0 } : MOTION.pillSpring}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="relative z-10">{part}</span>
                </button>
              );
            })}
          </nav>
        </header>

        {cloudStatus && cloudStatus.kind !== 'off' ? (
          <div className="px-3.5 pt-2">
            <button
              type="button"
              onClick={onOpenSettings}
              data-testid="cloud-status-banner"
              data-status={cloudStatus.kind}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-[11px] font-medium transition-colors ${
                cloudStatus.urgent
                  ? 'bg-danger-soft text-danger'
                  : 'bg-subtle text-secondary'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                {cloudStatus.urgent ? (
                  <AlertTriangle size={13} strokeWidth={1.9} className="shrink-0" aria-hidden="true" />
                ) : (
                  <Cloud size={13} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{cloudStatus.label}</span>
              </span>
              <span className="shrink-0 underline-offset-2 opacity-80">查看</span>
            </button>
          </div>
        ) : null}

        {storageIssue ? (
          <div
            role="alert"
            data-testid="storage-issue"
            data-corrupted={storageCorrupted ? 'true' : 'false'}
            className="bg-danger-soft text-danger mx-3.5 mt-2 rounded-xl px-3 py-2 text-[12px] leading-relaxed"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                {storageCorrupted ? <strong className="font-semibold">写入保护已启用 · </strong> : null}
                {storageIssue}
              </span>
              {!storageCorrupted ? (
                <button
                  type="button"
                  onClick={onDismissStorageIssue}
                  className="shrink-0 text-[11px] underline underline-offset-2"
                >
                  知道了
                </button>
              ) : null}
            </div>
            {storageCorrupted && canExportRaw && onExportRawData ? (
              <button
                type="button"
                onClick={onExportRawData}
                data-testid="export-raw-data"
                className="text-primary bg-surface mt-2 flex h-8 w-full items-center justify-center rounded-lg text-[12px] font-medium"
              >
                导出原始本地数据（未修改）
              </button>
            ) : null}
            {storageCorrupted ? (
              <p className="text-secondary mt-1.5 text-[11px] leading-relaxed">
                为避免覆盖原始数据，当前已禁止写入训练数据。请通过顶栏「设置与备份」导入有效备份恢复；导入成功后将解除写入保护。
              </p>
            ) : null}
          </div>
        ) : null}

        {isGlobalEmpty ? (
          <main className="space-y-3 px-3.5 pb-8 pt-2" data-testid="global-empty-home">
            <section
              aria-label="全局空状态"
              data-testid="global-empty"
              className="surface flex flex-col items-center rounded-2xl border px-5 py-4 text-center"
            >
              <div className="bg-app border-subtle text-secondary mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl border">
                <Dumbbell size={20} strokeWidth={1.7} aria-hidden="true" />
              </div>
              <h2 className="text-primary text-[15px] font-medium">还没有训练动作</h2>
              <p className="text-secondary mt-1 text-xs leading-relaxed">
                添加你的第一个动作，开始追踪重量与维持进度；也可以先记录体重或腰围
              </p>
              <button
                type="button"
                onClick={() => onOpenCreate(undefined)}
                className="btn-primary mt-3.5 flex h-10 items-center justify-center gap-1.5 rounded-full px-5 text-[13px] font-medium"
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
                添加第一个动作
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-secondary mt-2.5 py-1 text-xs underline-offset-2 hover:underline"
              >
                已有备份？导入 JSON 数据
              </button>
              <button type="button" onClick={onReview} className="text-secondary py-1.5 text-xs">训练复盘</button>
            </section>
            {bodyChangesCard}
          </main>
        ) : isOverview ? (
          <motion.main
            key={OVERVIEW_TAB}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={reduce ? { duration: 0 } : MOTION.fast}
          >
            <OverviewPanel
              onReview={onReview}
              overview={overview}
              bodyReport={bodyReport}
              hasTodayBodyRecord={hasTodayBodyRecord}
              profileWeightKg={data.settings.profile?.weightKg}
              hasAnyBodyRecords={(data.bodyRecords?.length ?? 0) > 0}
              onOpenBodyChanges={onOpenBodyChanges}
              onOpenBodyRecord={onOpenBodyRecord}
              onConfirmProfileWeight={onConfirmProfileWeight}
              onSelectPart={onSelectPart}
              onOpenExercise={onOpenExercise}
            />
          </motion.main>
        ) : isPartEmpty ? (
          data.exercises.length === 0 ? (
            <main className="space-y-3 px-3.5 pb-8 pt-2">
              {bodyChangesCard}
              <section
                aria-label="部位空状态"
                data-testid="part-empty"
                className="surface flex flex-col items-center rounded-2xl border px-6 py-5 text-center"
              >
                <p className="text-secondary text-[13px] leading-relaxed">
                  「<span className="text-primary font-medium">{activePart}</span>」还没有记录动作
                </p>
                <button
                  type="button"
                  onClick={() => onOpenCreate(activePart)}
                  data-testid="add-to-part"
                  className="btn-secondary mt-3 flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-medium"
                >
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  添加到「{activePart}」
                </button>
              </section>
            </main>
          ) : (
            <section
              aria-label="部位空状态"
              data-testid="part-empty"
              className="flex min-h-[52dvh] flex-col items-center justify-center px-6 text-center"
            >
              <p className="text-secondary text-[13px] leading-relaxed">
                「<span className="text-primary font-medium">{activePart}</span>」还没有记录动作
              </p>
              <button
                type="button"
                onClick={() => onOpenCreate(activePart)}
                data-testid="add-to-part"
                className="btn-secondary mt-3 flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-medium"
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                添加到「{activePart}」
              </button>
            </section>
          )
        ) : (
          <motion.main
            key={activePart}
            className="space-y-2 px-3.5 pb-8 pt-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={reduce ? { duration: 0 } : MOTION.fast}
            data-testid="exercise-list"
          >
            {visible.map((exercise) => (
              <ExerciseCard
                key={exercise.id}
                exercise={exercise}
                derived={derivedMap[exercise.id]}
                onOpen={onOpenExercise}
              />
            ))}
            <button
              type="button"
              onClick={() => onOpenCreate(activePart)}
              data-testid="add-to-part-footer"
              className="text-secondary border-subtle card-press mt-1 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed text-[12px] font-medium"
            >
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              添加「{activePart}」动作
            </button>
          </motion.main>
        )}
      </div>
    </div>
  );
}

export { formatWeightMilli, formulaCompact };
