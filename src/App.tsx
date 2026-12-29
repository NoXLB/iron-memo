import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import type { AppData, DerivedExercise, SetEntry, Settings, Theme, WorkoutLog } from './types';
import {
  DATA_KEY,
  THEME_KEY,
  applyImport,
  browserStorage,
  buildSnapshotFallback,
  loadActivePartRaw,
  loadData,
  loadTheme,
  saveActivePart,
  saveTheme,
  triggerDownload,
  type NormalizedBackup,
  type SnapshotFallback,
  type SnapshotStorage,
} from './utils/storage';
import {
  OVERVIEW_TAB,
  appendSetsToDay,
  countLogs,
  deleteExercise as deleteExercisePure,
  deleteLog as deleteLogPure,
  deleteSetEntries as deleteSetEntriesPure,
  deriveExercise,
  resolveActivePart,
  simulateLogDraft,
  updateSettings,
} from './utils/workout';
import { deriveTrainingOverview } from './utils/status';
import { deriveMetabolism } from './utils/metabolism';
import { localToday, msUntilNextLocalMidnight } from './utils/date';
import { applyThemeToDocument, prefersDarkScheme, subscribeStorageSync } from './utils/theme';
import { HOME_HASH, exerciseHash, parseHash, type Route } from './utils/route';
import { HomePage } from './pages/HomePage';
import { DetailPage } from './pages/DetailPage';
import type { QuickLogSetDraft } from './components/QuickLogBar';
import { ExerciseReview, TrainingReview } from './components/Review';
import { Sheet } from './components/Sheet';
import { Toast, type ToastAction, type ToastState } from './components/Toast';
import { BackupPanel } from './components/BackupPanel';
import { EditActionForm, LogForm, type LogCommitInfo, type PartChangeInfo } from './components/LogForm';
import { CALC_TYPE_LABELS, weightToInputs } from './utils/weight';
import { useCloudBackup } from './hooks/useCloudBackup';

type SheetState =
  | { type: 'training-review' | 'exercise-review' }
  | { type: 'settings' }
  | { type: 'create'; presetPart?: string }
  | { type: 'edit-log'; logId: string }
  | { type: 'edit-entry'; logId: string; entryId: string; setNumber: number }
  | { type: 'edit-action' }
  | null;

const storage: SnapshotStorage = browserStorage();

export default function App() {
  const [boot] = useState(() => {
    const loaded = loadData(storage);
    const theme = loadTheme(storage, prefersDarkScheme());
    const initialRoute = parseHash(window.location.hash);
    const activePart =
      initialRoute.name === 'exercise'
        ? resolveActivePart(loadActivePartRaw(storage), loaded.data.bodyParts)
        : OVERVIEW_TAB;
    return { loaded, theme, activePart };
  });

  const [data, setData] = useState<AppData>(boot.loaded.data);
  const [theme, setTheme] = useState<Theme>(boot.theme);
  const [activePart, setActivePart] = useState<string>(boot.activePart);
  const [today, setToday] = useState<string>(() => localToday());
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  const [sheet, setSheet] = useState<SheetState>(null);
  const [sheetSeq, setSheetSeq] = useState(0);
  const [storageIssue, setStorageIssue] = useState<string | null>(boot.loaded.error ?? null);
  // 本地原始数据校验失败时启用写入保护：禁止任何持久化覆盖原值，直到导入恢复成功
  const [storageCorrupted, setStorageCorrupted] = useState(boot.loaded.corrupted);
  const [rawCorruptedData, setRawCorruptedData] = useState<string | null>(boot.loaded.rawText ?? null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [lastFallback, setLastFallback] = useState<SnapshotFallback | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const storageCorruptedRef = useRef(storageCorrupted);
  storageCorruptedRef.current = storageCorrupted;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const activePartRef = useRef(activePart);
  activePartRef.current = activePart;
  const todayRef = useRef(today);
  todayRef.current = today;

  const notify = useCallback((message: string, action?: ToastAction, durationMs?: number) => {
    setToast({ message, action, durationMs });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const cloud = useCloudBackup({
    data,
    theme,
    storageCorrupted,
    onNotify: notify,
  });
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;

  // 应用主题到 <html>
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  // 跨午夜重算：应用打开时取本地今天；定时器在本地午夜触发并重新安排
  const refreshToday = useCallback(() => {
    const next = localToday();
    if (next !== todayRef.current) {
      todayRef.current = next;
      setToday(next);
    }
    return next;
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        refreshToday();
        schedule();
      }, msUntilNextLocalMidnight(new Date()) + 40);
    };
    schedule();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshToday();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refreshToday]);

  // Hash 路由
  useEffect(() => {
    const onHash = () => {
      setSheet(current => current?.type === 'training-review' || current?.type === 'exercise-review' ? null : current);
      setRoute(parseHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // 系统主题变化：仅在用户尚未手动选择（无有效本地偏好）时跟随
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      let stored: string | null = null;
      try {
        stored = storage.getItem(THEME_KEY);
      } catch {
        stored = null;
      }
      if (stored !== 'light' && stored !== 'dark') {
        const next = loadTheme(storage, mq.matches);
        applyThemeToDocument(next);
        setTheme(next);
      }
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // 跨标签页同步
  useEffect(() => {
    return subscribeStorageSync((key) => {
      if (key === DATA_KEY || key === null) {
        const loaded = loadData(storage);
        if (!loaded.corrupted) {
          storageCorruptedRef.current = false;
          setStorageCorrupted(false);
          setRawCorruptedData(null);
          setStorageIssue(null);
          dataRef.current = loaded.data;
          setData(loaded.data);
          const part = resolveActivePart(activePartRef.current, loaded.data.bodyParts);
          activePartRef.current = part;
          setActivePart(part);
          refreshToday();
        } else {
          storageCorruptedRef.current = true;
          setStorageCorrupted(true);
          setRawCorruptedData(loaded.rawText ?? null);
          setStorageIssue(loaded.error ?? '本地训练数据校验失败，写入保护已启用');
        }
      }
      if (key === THEME_KEY || key === null) {
        const next = loadTheme(storage, prefersDarkScheme());
        applyThemeToDocument(next);
        themeRef.current = next;
        setTheme(next);
      }
    });
  }, [refreshToday]);

  const derivedMap = useMemo(() => {
    const map: Record<string, DerivedExercise> = {};
    for (const exercise of data.exercises) {
      map[exercise.id] = deriveExercise(exercise, today, data.settings);
    }
    return map;
  }, [data, today]);

  const overview = useMemo(
    () => deriveTrainingOverview(data, derivedMap, today),
    [data, derivedMap, today],
  );
  const metabolism = useMemo(() => deriveMetabolism(data, today), [data, today]);

  // 写入核心数据：只有持久化成功才更新内存状态（调用方决定是否提示成功）。
  // 本地原始数据损坏时启用写入保护，任何写入都不会覆盖原值；仅成功导入或存储恢复正常后解除。
  const persistData = useCallback(
    (next: AppData): boolean => {
      if (storageCorruptedRef.current) {
        notify('本地原始数据校验异常，已启用写入保护：本次操作未保存，原始数据未被覆盖。请先导出原始数据或导入备份恢复');
        return false;
      }
      try {
        storage.setItem(DATA_KEY, JSON.stringify(next));
      } catch {
        return false;
      }
      dataRef.current = next;
      setData(next);
      void cloudRef.current.notifyLocalSaved(next, themeRef.current);
      return true;
    },
    [notify],
  );

  const navigate = useCallback((hash: string) => {
    if (window.location.hash !== hash) window.location.hash = hash;
    setRoute(parseHash(hash));
  }, []);

  const closeSheet = useCallback(() => setSheet(null), []);

  const openSheet = useCallback((next: NonNullable<SheetState>) => {
    setSheetSeq((n) => n + 1);
    setSheet(next);
  }, []);

  const openSettings = useCallback(() => openSheet({ type: 'settings' }), [openSheet]);
  const openCreate = useCallback(
    (presetPart?: string) => openSheet({ type: 'create', presetPart }),
    [openSheet],
  );
  const openExercise = useCallback(
    (id: string) => {
      refreshToday();
      navigate(exerciseHash(id));
    },
    [navigate, refreshToday],
  );

  const goHome = useCallback(() => {
    refreshToday();
    navigate(HOME_HASH);
  }, [navigate, refreshToday]);

  // 主题切换：手动选择后写入本地偏好，优先于系统主题
  const toggleTheme = useCallback(() => {
    const next: Theme = themeRef.current === 'dark' ? 'light' : 'dark';
    themeRef.current = next;
    applyThemeToDocument(next);
    setTheme(next);
    if (!saveTheme(storage, next)) {
      notify('主题已切换，但本地偏好保存失败');
    } else {
      void cloudRef.current.notifyLocalSaved(dataRef.current, next);
    }
  }, [notify]);

  // 筛选：保留原部位筛选状态，写入本地 active_part
  const selectPart = useCallback((part: string) => {
    const next = resolveActivePart(part, dataRef.current.bodyParts);
    activePartRef.current = next;
    setActivePart(next);
    saveActivePart(storage, next);
  }, []);

  // 撤销刚才新增的一批逐组记录（Toast 快捷撤销）
  const handleUndoAddedEntries = useCallback(
    (exerciseId: string, logId: string, entryIds: readonly string[]) => {
      const res = deleteSetEntriesPure(dataRef.current, exerciseId, logId, entryIds);
      if (!res.ok) {
        notify(res.error);
        return;
      }
      if (!persistData(res.data)) {
        notify('撤销失败：无法写入本地存储');
        return;
      }
      notify('已撤销刚才的记录');
    },
    [notify, persistData],
  );

  // 底部 3 体感按钮直记：支持批量组数与可选次数，写入后弹出带「撤销」的智能提示 Toast
  const handleQuickLogSet = useCallback(
    async (draft: QuickLogSetDraft): Promise<{ ok: boolean; message: string }> => {
      const currentRoute = parseHash(window.location.hash);
      if (currentRoute.name !== 'exercise') return { ok: false, message: '动作不存在' };
      const todayNow = localToday();
      if (todayNow !== todayRef.current) {
        todayRef.current = todayNow;
        setToday(todayNow);
      }
      if (currentRoute.id !== draft.exerciseId) return { ok: false, message: '动作已切换，请重新选择' };
      const result = appendSetsToDay(dataRef.current, {
        exerciseId: draft.exerciseId,
        date: draft.date ?? todayNow,
        calcType: draft.calcType,
        unit: draft.unit,
        values: draft.values,
        feeling: draft.feeling,
        reps: draft.reps,
        count: draft.count,
        today: todayNow,
      });
      if (result.status === 'error') {
        return { ok: false, message: result.errors[0] ?? '保存失败' };
      }
      if (!persistData(result.data)) {
        return { ok: false, message: '保存失败：无法写入本地存储，本次未记录' };
      }
      notify(result.feedbackMessage, {
        label: '撤销',
        onClick: () => handleUndoAddedEntries(currentRoute.id, result.log.id, result.addedEntryIds),
      });
      return { ok: true, message: result.feedbackMessage };
    },
    [handleUndoAddedEntries, notify, persistData],
  );

  const handleDeleteEntry = useCallback(
    async (log: WorkoutLog, entry: SetEntry): Promise<{ ok: boolean; message: string }> => {
      const currentRoute = parseHash(window.location.hash);
      if (currentRoute.name !== 'exercise') return { ok: false, message: '动作不存在' };
      const result = deleteSetEntriesPure(dataRef.current, currentRoute.id, log.id, [entry.id]);
      if (!result.ok) return { ok: false, message: result.error };
      const exerciseAfter = result.data.exercises.find((ex) => ex.id === currentRoute.id);
      if (!persistData(result.data)) {
        return { ok: false, message: '删除失败：无法写入本地存储，记录未删除' };
      }
      notify(
        result.removedLog && exerciseAfter && exerciseAfter.logs.length === 0
          ? '已删除最后一条记录，动作已保留'
          : '已删除该组记录',
      );
      return { ok: true, message: '已删除' };
    },
    [notify, persistData],
  );

  const handleDeleteLog = useCallback(
    async (log: WorkoutLog): Promise<{ ok: boolean; message: string }> => {
      const currentRoute = parseHash(window.location.hash);
      if (currentRoute.name !== 'exercise') return { ok: false, message: '动作不存在' };
      const result = deleteLogPure(dataRef.current, currentRoute.id, log.id);
      if (!result.ok) return { ok: false, message: result.error };
      const exerciseAfter = result.data.exercises.find((ex) => ex.id === currentRoute.id);
      if (!persistData(result.data)) {
        return { ok: false, message: '删除失败：无法写入本地存储，记录未删除' };
      }
      notify(
        exerciseAfter && exerciseAfter.logs.length === 0
          ? '已删除最后一条记录，动作已保留'
          : cloudRef.current.hasUnbackedChanges
            ? '记录已删除（提醒：有未备份修改，重要操作前建议先导出 JSON）'
            : '记录已删除',
      );
      return { ok: true, message: '已删除' };
    },
    [notify, persistData],
  );

  const handleLogCommit = useCallback(
    (nextData: AppData, info: LogCommitInfo): boolean => {
      const todayNow = localToday();
      if (todayNow !== todayRef.current) {
        todayRef.current = todayNow;
        setToday(todayNow);
      }
      if (!persistData(nextData)) return false;

      const exercise = nextData.exercises.find((ex) => ex.id === info.exerciseId);
      if (info.mode === 'create-exercise') {
        const currentPart = activePartRef.current;
        if (currentPart !== OVERVIEW_TAB && currentPart !== info.bodyPart) {
          activePartRef.current = info.bodyPart;
          setActivePart(info.bodyPart);
          saveActivePart(storage, info.bodyPart);
        }
        notify(`已添加动作「${exercise?.name ?? ''}」`);
      } else if (exercise) {
        const derived = deriveExercise(exercise, todayNow, nextData.settings);
        const stage = derived.currentStage;
        if (info.outcome === 'overwritten') {
          notify(`已覆盖该日记录 · 当前 ${stage?.count ?? 0} 次`);
        } else if (info.outcome === 'updated') {
          notify(
            info.mode === 'edit-entry'
              ? '该组记录已更新，主力重量已重算'
              : `记录已更新 · 当前 ${stage?.count ?? 0} 次`,
          );
        } else if (stage) {
          notify(`已记录 · ${stage.totalWeight} ${stage.unit} · 累计 ${stage.count} 次`);
        }
      }
      setSheet(null);
      return true;
    },
    [notify, persistData],
  );

  const handlePartsChange = useCallback(
    (nextData: AppData, change: PartChangeInfo): boolean => {
      if (!persistData(nextData)) return false;
      let nextActive = activePartRef.current;
      if (change.type === 'rename' && nextActive === change.from && change.to) {
        nextActive = change.to;
      } else if (change.type === 'delete' && nextActive === change.from) {
        nextActive = OVERVIEW_TAB;
      }
      nextActive = resolveActivePart(nextActive, nextData.bodyParts);
      if (nextActive !== activePartRef.current) {
        activePartRef.current = nextActive;
        setActivePart(nextActive);
        saveActivePart(storage, nextActive);
      }
      if (sheet?.type === 'create' && sheet.presetPart && change.type === 'rename' && sheet.presetPart === change.from && change.to) {
        setSheet({ type: 'create', presetPart: change.to });
      }
      return true;
    },
    [persistData, sheet],
  );

  const handleEditActionCommit = useCallback(
    (nextData: AppData): boolean => {
      if (!persistData(nextData)) return false;
      notify('动作已更新');
      setSheet(null);
      return true;
    },
    [notify, persistData],
  );

  const handleDeleteExercise = useCallback(() => {
    const currentRoute = parseHash(window.location.hash);
    if (currentRoute.name !== 'exercise') return;
    const target = dataRef.current.exercises.find((ex) => ex.id === currentRoute.id);
    if (!target) return;
    const result = deleteExercisePure(dataRef.current, target.id);
    if (!result.ok) {
      notify(result.error);
      return;
    }
    if (!persistData(result.data)) {
      notify('删除失败：无法写入本地存储，动作未删除');
      return;
    }
    const nextActive = resolveActivePart(activePartRef.current, result.data.bodyParts);
    if (nextActive !== activePartRef.current) {
      activePartRef.current = nextActive;
      setActivePart(nextActive);
      saveActivePart(storage, nextActive);
    }
    notify(
      cloudRef.current.hasUnbackedChanges
        ? `已删除动作「${target.name}」及其 ${target.logs.length} 条日志（提醒：有未备份修改，建议必要时导出 JSON）`
        : `已删除动作「${target.name}」及其 ${target.logs.length} 条日志`,
    );
    // 返回原筛选页：保留当前 activePart
    navigate(HOME_HASH);
  }, [navigate, notify, persistData]);

  const handleSaveSettings = useCallback(
    (settings: Settings): boolean => {
      let next: AppData;
      try {
        next = updateSettings(dataRef.current, settings);
      } catch {
        return false;
      }
      if (!persistData(next)) return false;
      refreshToday();
      return true;
    },
    [persistData, refreshToday],
  );

  const handleApplyImport = useCallback(
    (
      backup: NormalizedBackup,
      cloudSource?: { version: string; createdAt: string } | null,
    ): { ok: boolean; error?: string; fallback?: SnapshotFallback } => {
      const outcome = applyImport(storage, backup, {
        currentTheme: themeRef.current,
        currentActivePart: activePartRef.current,
        now: new Date(),
        onSnapshot: (snapshot) => {
          // 在写入前就保留可导出的旧快照兜底
          setLastFallback(buildSnapshotFallback(snapshot, new Date()));
        },
      });
      if (outcome.ok) {
        dataRef.current = outcome.data;
        setData(outcome.data);
        themeRef.current = outcome.theme;
        applyThemeToDocument(outcome.theme);
        setTheme(outcome.theme);
        activePartRef.current = outcome.activePart;
        setActivePart(outcome.activePart);
        refreshToday();
        setStorageIssue(null);
        storageCorruptedRef.current = false;
        setStorageCorrupted(false);
        setRawCorruptedData(null);
        setLastFallback(null);
        if (cloudSource) {
          void cloudRef.current.notifyRestoredFromCloud(
            cloudSource.version,
            cloudSource.createdAt,
            outcome.data,
            outcome.theme,
          );
        } else {
          void cloudRef.current.notifyLocalSaved(outcome.data, outcome.theme);
        }
        return { ok: true };
      }
      if (outcome.rolledBack) {
        // 以回滚后的存储为准恢复内存状态
        const loaded = loadData(storage);
        const restoredTheme = loadTheme(storage, prefersDarkScheme());
        if (!loaded.corrupted) {
          dataRef.current = loaded.data;
          setData(loaded.data);
          themeRef.current = restoredTheme;
          applyThemeToDocument(restoredTheme);
          setTheme(restoredTheme);
          const restoredPart = resolveActivePart(loadActivePartRaw(storage), loaded.data.bodyParts);
          activePartRef.current = restoredPart;
          setActivePart(restoredPart);
        }
      }
      return { ok: false, error: outcome.error, fallback: outcome.fallback };
    },
    [refreshToday],
  );

  const handleExportFallback = useCallback(
    (fallback: SnapshotFallback) => {
      triggerDownload(fallback.fileName, fallback.content);
      notify('旧快照已导出');
    },
    [notify],
  );

  const handleExportLastFallback = useCallback(() => {
    if (lastFallback) {
      triggerDownload(lastFallback.fileName, lastFallback.content);
      notify('旧快照已导出');
    }
  }, [lastFallback, notify]);

  // 损坏本地原始数据兜底导出：输出 localStorage 中原始字符串，便于修复或人工排查
  const handleExportRawData = useCallback(() => {
    if (rawCorruptedData === null) return;
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const payload = {
      version: 1,
      kind: 'iron-memo-corrupted-local-data',
      exportedAt: now.toISOString(),
      note: '本地训练数据校验失败时的原始字符串（未经修改），导出后将原始 JSON 保存或发送给排查者',
      raw: rawCorruptedData,
    };
    triggerDownload(`fitness-log-corrupted-${stamp}.json`, `${JSON.stringify(payload, null, 2)}\n`);
    notify('原始本地数据已导出');
  }, [notify, rawCorruptedData]);

  const currentExercise =
    route.name === 'exercise' ? data.exercises.find((ex) => ex.id === route.id) ?? null : null;
  const currentDerived = currentExercise ? derivedMap[currentExercise.id] ?? null : null;

  // 抽屉内容
  let sheetTitle = '';
  let sheetContent: ReactNode = null;
  if (sheet?.type === 'training-review') {
    sheetTitle = '训练复盘';
    sheetContent = <TrainingReview exercises={data.exercises} today={today} />;
  } else if (sheet?.type === 'exercise-review' && currentExercise) {
    sheetTitle = '动作复盘';
    sheetContent = <ExerciseReview exercise={currentExercise} today={today} />;
  } else if (sheet?.type === 'settings') {
    sheetTitle = '设置与备份';
    sheetContent = (
      <BackupPanel
        data={data}
        theme={theme}
        getToday={() => localToday()}
        onSaveSettings={handleSaveSettings}
        onApplyImport={handleApplyImport}
        onExportFallback={handleExportFallback}
        onNotify={notify}
        cloud={cloud}
      />
    );
  } else if (sheet?.type === 'create') {
    sheetTitle = '添加动作';
    const preset = sheet.presetPart && data.bodyParts.includes(sheet.presetPart) ? sheet.presetPart : undefined;
    const initialPart = preset ?? (activePart !== OVERVIEW_TAB ? activePart : data.bodyParts[0] ?? '');
    sheetContent = (
      <LogForm
        key={`create-${sheetSeq}`}
        data={data}
        mode="create-exercise"
        exerciseId={null}
        logId={null}
        initial={{ bodyPart: initialPart, calcType: 'machine', unit: 'kg', date: localToday() }}
        getToday={() => localToday()}
        onCommit={handleLogCommit}
        onPartsChange={handlePartsChange}
        onDone={() => undefined}
      />
    );
  } else if (sheet?.type === 'edit-log' && currentExercise) {
    const editingLog = currentExercise.logs.find((log) => log.id === sheet.logId) ?? null;
    sheetTitle = '编辑训练记录';
    sheetContent = editingLog ? (
      <LogForm
        key={`edit-log-${sheetSeq}-${editingLog.id}`}
        data={data}
        mode="edit-log"
        exerciseId={currentExercise.id}
        logId={editingLog.id}
        getToday={() => localToday()}
        onCommit={handleLogCommit}
        onDone={() => undefined}
      />
    ) : (
      <p className="text-secondary py-4 text-[13px]">这条记录已不存在。</p>
    );
  } else if (sheet?.type === 'edit-entry' && currentExercise) {
    const editingLog = currentExercise.logs.find((log) => log.id === sheet.logId) ?? null;
    const editingEntry = editingLog?.entries?.find((entry) => entry.id === sheet.entryId) ?? null;
    sheetTitle = `编辑第 ${sheet.setNumber} 组`;
    sheetContent = editingLog && editingEntry ? (
      <LogForm
        key={`edit-entry-${sheetSeq}-${editingEntry.id}`}
        data={data}
        mode="edit-entry"
        exerciseId={currentExercise.id}
        logId={editingLog.id}
        entryId={editingEntry.id}
        getToday={() => localToday()}
        onCommit={handleLogCommit}
        onDone={() => undefined}
      />
    ) : (
      <p className="text-secondary py-4 text-[13px]">这条组记录已不存在。</p>
    );
  } else if (sheet?.type === 'edit-action' && currentExercise) {
    sheetTitle = '编辑动作';
    sheetContent = (
      <EditActionForm
        key={`edit-action-${sheetSeq}-${currentExercise.id}`}
        data={data}
        exercise={currentExercise}
        onCommit={handleEditActionCommit}
        onDone={() => undefined}
      />
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="bg-app text-primary min-h-[100dvh] transition-colors duration-200" data-testid="app-root" data-theme={theme}>
        <AnimatePresence mode="wait" initial={false}>
          {route.name === 'home' ? (
            <HomePage
              key="home"
              data={data}
              derivedMap={derivedMap}
              overview={overview}
              metabolism={metabolism}
              activePart={activePart}
              theme={theme}
              storageIssue={storageIssue}
              storageCorrupted={storageCorrupted}
              canExportRaw={rawCorruptedData !== null}
              onExportRawData={handleExportRawData}
              onDismissStorageIssue={() => {
                if (!storageCorruptedRef.current) setStorageIssue(null);
              }}
              onSelectPart={selectPart}
              onToggleTheme={toggleTheme}
              onOpenSettings={openSettings}
              onReview={() => openSheet({ type: 'training-review' })}
              onOpenCreate={openCreate}
              onOpenExercise={openExercise}
              cloudStatus={cloud.statusBadge}
            />
          ) : (
            <DetailPage
              key={`detail-${route.id}`}
              exercise={currentExercise}
              derived={currentDerived}
              today={today}
              onBack={goHome}
              onReview={() => openSheet({ type: 'exercise-review' })}
              onEditAction={() => openSheet({ type: 'edit-action' })}
              onDeleteAction={handleDeleteExercise}
              onQuickLogSet={handleQuickLogSet}
              previewDate={(date, weight) => simulateLogDraft(data, {
                exerciseId: route.id,
                date,
                today,
                calcType: weight.calcType,
                unit: weight.unit,
                values: weightToInputs(weight),
              }).summary}
              onEditLog={(log) => openSheet({ type: 'edit-log', logId: log.id })}
              onEditEntry={(log, entry, setNumber) =>
                openSheet({ type: 'edit-entry', logId: log.id, entryId: entry.id, setNumber })
              }
              onDeleteLog={handleDeleteLog}
              onDeleteEntry={handleDeleteEntry}
            />
          )}
        </AnimatePresence>

        {sheet ? (
          <Sheet
            key={`sheet-${sheetSeq}`}
            open
            title={sheetTitle}
            onClose={closeSheet}
          >
            {sheetContent}
          </Sheet>
        ) : null}

        <Toast toast={toast} onDismiss={dismissToast} />

        {lastFallback && sheet?.type === 'settings' ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-3 z-[70] flex justify-center px-4">
            <button
              type="button"
              onClick={handleExportLastFallback}
              className="btn-secondary pointer-events-auto h-8 rounded-full px-3 text-[11px] font-medium"
            >
              导出上次导入前的旧快照
            </button>
          </div>
        ) : null}

        {/* 供测试/调试读取最近快照，不在界面显示 */}
        <span hidden data-testid="derived-summary">
          {Object.entries(derivedMap)
            .map(
              ([id, d]) =>
                `${id}:${d.currentStage?.count ?? 0}:${d.showHint ? 'hint' : 'nohint'}:${d.trainedToday ? 'today' : 'notoday'}`,
            )
            .join('|')}
        </span>
        <span hidden data-testid="log-count">
          {countLogs(data)}
        </span>
        <span hidden data-testid="calc-type-count">
          {Object.values(CALC_TYPE_LABELS).length}
        </span>
      </div>
    </MotionConfig>
  );
}
