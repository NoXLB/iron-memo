import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import type {
  AppData,
  BodyGoal,
  BodyRecord,
  DerivedExercise,
  SetEntry,
  Settings,
  Theme,
  TrainingGoal,
  WorkoutLog,
} from './types';
import { Check } from 'lucide-react';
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
  replaceSetEntry,
  resolveActivePart,
  simulateLogDraft,
  updateSettings,
} from './utils/workout';
import { deriveTrainingOverview } from './utils/status';
import { localToday, addCalendarDays, msUntilNextLocalMidnight } from './utils/date';
import { applyThemeToDocument, prefersDarkScheme, subscribeStorageSync } from './utils/theme';
import { BODY_HASH, HOME_HASH, exerciseHash, parseHash, type Route } from './utils/route';
import { HomePage } from './pages/HomePage';
import { DetailPage } from './pages/DetailPage';
import { BodyChangesPage } from './pages/BodyChangesPage';
import type { QuickLogSetDraft } from './components/QuickLogBar';
import { ExerciseReview, TrainingReview } from './components/Review';
import { Sheet } from './components/Sheet';
import { Toast, type ToastAction, type ToastState } from './components/Toast';
import { BackupPanel } from './components/BackupPanel';
import {
  BodyRecordForm,
  type BodyRecordSaveInput,
  type BodyWriteResult,
} from './components/BodyRecordForm';
import { BodyHistoryPanel } from './components/BodyHistoryPanel';
import { BodyMethodPanel } from './components/BodyMethodPanel';
import { EditActionForm, LogForm, type LogCommitInfo, type PartChangeInfo } from './components/LogForm';
import { CALC_TYPE_LABELS, weightToInputs } from './utils/weight';
import { useCloudBackup } from './hooks/useCloudBackup';
import {
  BODY_GOAL_LABELS,
  BODY_GOAL_OPTIONS,
  deleteBodyRecord,
  canonicalizeAppData,
  getBodyGoal,
  getBodyRecords,
  saveBodyRecord,
  setBodyGoal,
  type BodyMetricField,
} from './utils/bodyRecords';
import { deriveBodyChanges, formatShortDate, type BodyPeriod, type MetricKey } from './utils/bodyChanges';
import { GoalDetail, GoalEditor } from './components/GoalSheets';
import {
  describeGoalRule,
  endGoal,
  pauseGoal,
  resumeGoal,
  saveGoal,
  type GoalProgressInput,
} from './utils/goals';

type SheetState =
  | { type: 'training-review' | 'exercise-review' }
  | { type: 'settings' }
  | { type: 'body-record'; mode: 'create' | 'edit'; date: string; focusField?: BodyMetricField; prefillWeightKg?: number; returnToHistory?: { metric?: MetricKey } }
  | { type: 'body-history'; metric?: MetricKey }
  | { type: 'body-goal' }
  | { type: 'body-method' }
  | { type: 'create'; presetPart?: string }
  | { type: 'edit-log'; logId: string }
  | { type: 'edit-entry'; logId: string; entryId: string; setNumber: number }
  | { type: 'edit-action' }
  | { type: 'goal-edit'; exerciseId: string }
  | { type: 'goal-detail'; exerciseId: string }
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
  const [bodyPeriod, setBodyPeriod] = useState<BodyPeriod>(28);
  const bodyPeriodRef = useRef(bodyPeriod);
  bodyPeriodRef.current = bodyPeriod;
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
      setSheet((current) =>
        current &&
        (current.type === 'training-review' ||
          current.type === 'exercise-review' ||
          current.type.startsWith('body-'))
          ? null
          : current,
      );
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
  const bodyGoal = getBodyGoal(data.settings);
  const bodyOverviewReport = useMemo(
    () =>
      deriveBodyChanges({
        exercises: data.exercises,
        bodyRecords: data.bodyRecords,
        today,
        period: 28,
        goal: bodyGoal,
        settings: data.settings,
      }),
    [data.exercises, data.bodyRecords, data.settings, today, bodyGoal],
  );
  const bodyDetailReport = useMemo(
    () =>
      deriveBodyChanges({
        exercises: data.exercises,
        bodyRecords: data.bodyRecords,
        today,
        period: bodyPeriod,
        goal: bodyGoal,
        settings: data.settings,
      }),
    [data.exercises, data.bodyRecords, data.settings, today, bodyPeriod, bodyGoal],
  );
  const hasTodayBodyRecord = useMemo(
    () => getBodyRecords(data).some((record) => record.date === today),
    [data.bodyRecords, today],
  );

  // 写入核心数据：只有持久化成功才更新内存状态（调用方决定是否提示成功）。
  // 写入前统一规范化身体记录/关注点与 version（1/2/3），杜绝旧版本夹带新字段被旧客户端覆盖丢失。
  // 本地原始数据损坏时启用写入保护，任何写入都不会覆盖原值；仅成功导入或存储恢复正常后解除。
  const persistData = useCallback(
    (next: AppData): boolean => {
      if (storageCorruptedRef.current) {
        notify('本地原始数据校验异常，已启用写入保护：本次操作未保存，原始数据未被覆盖。请先导出原始数据或导入备份恢复');
        return false;
      }
      const canonical = canonicalizeAppData(next);
      try {
        storage.setItem(DATA_KEY, JSON.stringify(canonical));
      } catch {
        return false;
      }
      dataRef.current = canonical;
      setData(canonical);
      void cloudRef.current.notifyLocalSaved(canonical, themeRef.current);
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

  // 抽屉内部流程切换（如历史 → 编辑、补记冲突 → 打开原记录）：不重新播放抽屉弹出动画
  const replaceSheet = useCallback((next: NonNullable<SheetState>) => {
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

  const backFromBodyChanges = useCallback(() => {
    bodyPeriodRef.current = 28;
    setBodyPeriod(28);
    setSheet(null);
    goHome();
  }, [goHome]);

  const openBodyChangesPage = useCallback(() => {
    refreshToday();
    navigate(BODY_HASH);
  }, [navigate, refreshToday]);

  /** 直接读取最新持久化 AppData（跨标签页 storage 事件到达前也以 localStorage 为准） */
  const readLatestPersistedData = useCallback((): AppData => {
    try {
      const loaded = loadData(storage, { today: todayRef.current });
      if (!loaded.corrupted) return loaded.data;
    } catch {
      // 读取异常时退回内存值；persistData 仍会拦截损坏保护或写入失败
    }
    return dataRef.current;
  }, []);

  const getLatestBodyRecordForDate = useCallback(
    (date: string) => {
      return getBodyRecords(readLatestPersistedData()).find((r) => r.date === date);
    },
    [readLatestPersistedData],
  );

  const getLatestLocalSnapshot = useCallback(() => {
    let raw: string | null = null;
    try {
      raw = storage.getItem(DATA_KEY);
    } catch {
      raw = null;
    }
    return { data: readLatestPersistedData(), raw };
  }, [readLatestPersistedData]);

  const openBodyRecordSmart = useCallback(
    (date: string, focusField?: BodyMetricField, returnToHistory?: { metric?: MetricKey }) => {
      refreshToday();
      const exists = getBodyRecords(readLatestPersistedData()).some((r) => r.date === date);
      const next: NonNullable<SheetState> = {
        type: 'body-record',
        mode: exists ? 'edit' : 'create',
        date,
        focusField,
        returnToHistory,
      };
      if (sheet?.type.startsWith('body-')) replaceSheet(next);
      else openSheet(next);
    },
    [openSheet, readLatestPersistedData, refreshToday, replaceSheet, sheet],
  );

  const openBodyRecordCreate = useCallback(
    (opts?: {
      defaultDate?: string;
      focusField?: BodyMetricField;
      prefillWeightKg?: number;
      returnToHistory?: { metric?: MetricKey };
    }) => {
      const nowToday = refreshToday();
      const records = getBodyRecords(readLatestPersistedData());
      let defaultDate = opts?.defaultDate ?? nowToday;
      if (!opts?.defaultDate && records.some((r) => r.date === defaultDate)) {
        // 鸽巢原理：records.length + 1 个连续本地日内必有至少一天未记录，不受固定 60 天上限限制
        for (let i = 1; i <= records.length + 1; i += 1) {
          const d = addCalendarDays(nowToday, -i);
          if (!records.some((r) => r.date === d)) {
            defaultDate = d;
            break;
          }
        }
      }
      const next: NonNullable<SheetState> = {
        type: 'body-record',
        mode: 'create',
        date: defaultDate,
        focusField: opts?.focusField,
        prefillWeightKg: opts?.prefillWeightKg,
        returnToHistory: opts?.returnToHistory,
      };
      if (sheet?.type.startsWith('body-')) replaceSheet(next);
      else openSheet(next);
    },
    [openSheet, readLatestPersistedData, refreshToday, replaceSheet, sheet],
  );

  const handleHomeRecordToday = useCallback(() => {
    const nowToday = refreshToday();
    openBodyRecordSmart(nowToday);
  }, [openBodyRecordSmart, refreshToday]);

  const handleConfirmProfileWeight = useCallback(() => {
    const weightKg = dataRef.current.settings.profile?.weightKg;
    openBodyRecordCreate({
      defaultDate: refreshToday(),
      focusField: 'weightKg',
      prefillWeightKg: weightKg,
    });
  }, [openBodyRecordCreate, refreshToday]);

  const handleSubmitBodyRecord = useCallback(
    (input: BodyRecordSaveInput): BodyWriteResult => {
      const nowToday = localToday();
      refreshToday();
      // 始终以最新持久化数据为基础做修改，避免旧内存快照回滚其他页面刚保存的训练或身体记录
      const latestData = readLatestPersistedData();
      if (input.mode === 'edit' && input.baseRecord !== undefined) {
        const latestRec = getBodyRecords(latestData).find(
          (r) => r.date === (input.originalDate ?? input.date),
        );
        if (
          !latestRec ||
          latestRec.weightKg !== input.baseRecord.weightKg ||
          latestRec.waistCm !== input.baseRecord.waistCm
        ) {
          return {
            ok: false,
            stale: true,
            error: '这条记录在其他页面刚有变化，已撤回本次保存，请按最新差异重新确认',
          };
        }
      }
      const result = saveBodyRecord(latestData, input, nowToday);
      if (!result.ok) return { ok: false, error: result.error };
      if (!persistData(result.data)) {
        return {
          ok: false,
          error: '保存失败：无法写入本地存储，或本地数据写入保护已启用（原值未被覆盖）',
        };
      }
      const isDetail = parseHash(window.location.hash).name === 'body';
      const activePeriod = isDetail ? bodyPeriodRef.current : 28;
      const windowStart = addCalendarDays(nowToday, 1 - activePeriod);
      const outside = result.record.date < windowStart || result.record.date > nowToday;
      if (result.outcome === 'created') {
        notify(
          outside
            ? `${formatShortDate(result.record.date, nowToday)} 已补记，可在历史中查看`
            : '记录已保存',
        );
      } else {
        notify(outside ? '已修改；该日期在所选区间外，可在历史中查看' : '身体记录已更新');
      }
      setSheet(null);
      return { ok: true };
    },
    [notify, persistData, readLatestPersistedData, refreshToday],
  );

  const handleDeleteBodyRecord = useCallback(
    (date: string, baseRecord?: BodyRecord): BodyWriteResult => {
      const latestData = readLatestPersistedData();
      if (baseRecord) {
        const latestRec = getBodyRecords(latestData).find((r) => r.date === date);
        if (
          !latestRec ||
          latestRec.weightKg !== baseRecord.weightKg ||
          latestRec.waistCm !== baseRecord.waistCm
        ) {
          return {
            ok: false,
            stale: true,
            error: '这条记录在其他页面刚有变化，已撤回本次删除，请核对最新内容',
          };
        }
      }
      const result = deleteBodyRecord(latestData, date);
      if (!result.ok) return { ok: false, error: result.error };
      if (!persistData(result.data)) {
        return { ok: false, error: '删除失败：无法写入本地存储，原记录仍保留' };
      }
      notify('当天身体记录已删除，训练日志不变');
      setSheet(null);
      return { ok: true };
    },
    [notify, persistData, readLatestPersistedData],
  );

  const handleSelectBodyGoal = useCallback(
    (goal: BodyGoal) => {
      const result = setBodyGoal(dataRef.current, goal);
      if (!result.ok) {
        notify(result.error);
        return;
      }
      if (!persistData(result.data)) {
        notify('关注点保存失败：无法写入本地存储，原偏好未改变');
        return;
      }
      setSheet(null);
      notify(`关注点已切换为「${BODY_GOAL_LABELS[goal]}」`);
    },
    [notify, persistData],
  );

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
        trainingType: draft.trainingType,
        calcType: draft.calcType,
        unit: draft.unit,
        values: draft.values,
        feeling: draft.feeling,
        reps: draft.reps,
        durationSec: draft.durationSec,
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
      // 编辑单组前的原始值：成功后提供「撤销」，恢复原值（含未填次数）并保留组号与体感
      const prevExercise = dataRef.current.exercises.find((ex) => ex.id === info.exerciseId);
      const prevEntry =
        info.mode === 'edit-entry' && info.entryId
          ? prevExercise?.logs.find((log) => log.id === info.logId)?.entries?.find((entry) => entry.id === info.entryId) ?? null
          : null;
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
        } else if (info.rescheduled) {
          const moved = exercise.logs.find((log) => log.id === info.logId);
          notify(`已改期至 ${moved?.date ?? ''} · 保留 ${moved?.entries?.length ?? 1} 组并整体重算`);
        } else if (info.outcome === 'updated') {
          if (info.mode === 'edit-entry') {
            notify('该组记录已更新，主力重量已重算', prevEntry ? {
              label: '撤销',
              onClick: () => {
                const restored = replaceSetEntry(dataRef.current, info.exerciseId, info.logId, prevEntry);
                if (!restored.ok) {
                  notify(restored.error);
                  return;
                }
                if (!persistData(restored.data)) {
                  notify('撤销失败：无法写入本地存储');
                  return;
                }
                notify('已撤销刚才的编辑，恢复为修改前的内容');
              },
            } : undefined);
          } else {
            notify(`记录已更新 · 当前 ${stage?.count ?? 0} 次`);
          }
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

  // ---- 个人训练目标：每个动作最多一个进行中 / 暂停的目标，随数据一起持久化与备份 ----
  const applyExerciseMutation = useCallback(
    (
      exerciseId: string,
      mutate: (
        exercise: AppData['exercises'][number],
        todayNow: string,
      ) =>
        | { ok: true; exercise: AppData['exercises'][number]; goal?: TrainingGoal }
        | { ok: false; message: string },
    ): { ok: boolean; message?: string } => {
      const todayNow = localToday();
      refreshToday();
      const latest = readLatestPersistedData();
      const exercise = latest.exercises.find((ex) => ex.id === exerciseId);
      if (!exercise) return { ok: false, message: '动作不存在' };
      const result = mutate(exercise, todayNow);
      if (!result.ok) return { ok: false, message: result.message };
      const next: AppData = {
        ...latest,
        exercises: latest.exercises.map((ex) => (ex.id === exerciseId ? result.exercise : ex)),
      };
      if (!persistData(next)) return { ok: false, message: '保存失败：无法写入本地存储，原目标未改变' };
      return { ok: true };
    },
    [persistData, readLatestPersistedData, refreshToday],
  );

  const handleSaveGoal = useCallback(
    (exerciseId: string, input: GoalProgressInput): { ok: boolean; message?: string } => {
      const res = applyExerciseMutation(exerciseId, (exercise, todayNow) => {
        const saved = saveGoal(exercise, input, todayNow);
        if (!saved.ok) return { ok: false as const, message: saved.errors[0] ?? '目标无效' };
        return { ok: true as const, exercise: saved.exercise, goal: saved.goal };
      });
      if (res.ok) {
        const savedExercise = dataRef.current.exercises.find((ex) => ex.id === exerciseId);
        const goal = savedExercise?.goals?.at(-1);
        if (goal) notify(`目标已保存 · ${describeGoalRule(goal)}`);
      }
      return res;
    },
    [applyExerciseMutation, notify],
  );

  const handlePauseGoal = useCallback(
    (exerciseId: string): boolean =>
      applyExerciseMutation(exerciseId, (exercise, todayNow) => {
        const goal = exercise.goals?.find((g) => g.status === 'active');
        if (!goal) return { ok: false as const, message: '没有进行中的目标' };
        const next = pauseGoal(exercise, goal.id, todayNow);
        return next ? { ok: true as const, exercise: next } : { ok: false as const, message: '暂停失败' };
      }).ok,
    [applyExerciseMutation],
  );

  const handleResumeGoal = useCallback(
    (exerciseId: string): boolean =>
      applyExerciseMutation(exerciseId, (exercise, todayNow) => {
        const goal = exercise.goals?.find((g) => g.status === 'paused');
        if (!goal) return { ok: false as const, message: '没有暂停中的目标' };
        const next = resumeGoal(exercise, goal.id, todayNow);
        return next ? { ok: true as const, exercise: next } : { ok: false as const, message: '恢复失败' };
      }).ok,
    [applyExerciseMutation],
  );

  const handleEndGoal = useCallback(
    (exerciseId: string): boolean =>
      applyExerciseMutation(exerciseId, (exercise, todayNow) => {
        const goal = exercise.goals?.find((g) => g.status === 'active' || g.status === 'paused');
        if (!goal) return { ok: false as const, message: '没有可结束的目标' };
        const next = endGoal(exercise, goal.id, todayNow);
        return next ? { ok: true as const, exercise: next } : { ok: false as const, message: '结束失败' };
      }).ok,
    [applyExerciseMutation],
  );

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
      expectedLocalDataRaw?: string | null,
    ): { ok: boolean; error?: string; fallback?: SnapshotFallback; staleLocal?: boolean } => {
      const outcome = applyImport(storage, backup, {
        currentTheme: themeRef.current,
        currentActivePart: activePartRef.current,
        now: new Date(),
        ...(expectedLocalDataRaw !== undefined ? { expectedDataRaw: expectedLocalDataRaw } : {}),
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
      if ('staleLocal' in outcome && outcome.staleLocal) {
        return { ok: false, error: outcome.error, staleLocal: true };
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
    sheetContent = <TrainingReview exercises={data.exercises} today={today} settings={data.settings} />;
  } else if (sheet?.type === 'exercise-review' && currentExercise) {
    sheetTitle = '动作复盘';
    sheetContent = <ExerciseReview exercise={currentExercise} today={today} settings={data.settings} />;
  } else if (sheet?.type === 'goal-edit' && currentExercise && currentDerived) {
    sheetTitle = '训练目标';
    const goalExerciseId = sheet.exerciseId;
    sheetContent = (
      <GoalEditor
        key={`goal-editor-${sheetSeq}`}
        exercise={currentExercise}
        derived={currentDerived}
        today={today}
        onSave={(input) => handleSaveGoal(goalExerciseId, input)}
        onPause={() => handlePauseGoal(goalExerciseId)}
        onResume={() => handleResumeGoal(goalExerciseId)}
        onEnd={() => handleEndGoal(goalExerciseId)}
      />
    );
  } else if (sheet?.type === 'goal-detail' && currentExercise) {
    sheetTitle = '目标详情';
    sheetContent = <GoalDetail key={`goal-detail-${sheetSeq}`} exercise={currentExercise} today={today} />;
  } else if (sheet?.type === 'body-record') {
    sheetTitle = sheet.mode === 'edit' ? '编辑身体记录' : '记录身体数据';
    const returnToHistory = sheet.returnToHistory;
    sheetContent = (
      <BodyRecordForm
        key={`body-form-${sheet.mode}-${sheet.date}-${sheet.prefillWeightKg ?? ''}`}
        records={getBodyRecords(data)}
        today={today}
        mode={sheet.mode}
        initialDate={sheet.date}
        focusField={sheet.focusField}
        prefillWeightKg={sheet.prefillWeightKg}
        getLatestRecord={getLatestBodyRecordForDate}
        onSwitchToEdit={(date) =>
          replaceSheet({ type: 'body-record', mode: 'edit', date, returnToHistory })
        }
        onSubmitSave={handleSubmitBodyRecord}
        onSubmitDelete={handleDeleteBodyRecord}
        onCancel={() => {
          if (returnToHistory) replaceSheet({ type: 'body-history', metric: returnToHistory.metric });
          else closeSheet();
        }}
        onNoChange={() => {
          if (returnToHistory) replaceSheet({ type: 'body-history', metric: returnToHistory.metric });
          else closeSheet();
        }}
      />
    );
  } else if (sheet?.type === 'body-history') {
    const historyMetric = sheet.metric;
    sheetTitle =
      historyMetric === 'weight'
        ? '体重记录'
        : historyMetric === 'waist'
          ? '腰围记录'
          : '身体记录';
    sheetContent = (
      <BodyHistoryPanel
        key={`body-history-${historyMetric ?? 'all'}`}
        records={getBodyRecords(data)}
        report={bodyDetailReport}
        metricFilter={historyMetric}
        today={today}
        onSwitchMetric={(m) => replaceSheet({ type: 'body-history', metric: m })}
        onEditRecord={(date) =>
          replaceSheet({
            type: 'body-record',
            mode: 'edit',
            date,
            returnToHistory: { metric: historyMetric },
          })
        }
        onCreateRecord={({ defaultDate, focusField }) =>
          replaceSheet({
            type: 'body-record',
            mode: 'create',
            date: defaultDate,
            focusField,
            returnToHistory: { metric: historyMetric },
          })
        }
      />
    );
  } else if (sheet?.type === 'body-goal') {
    sheetTitle = '关注什么';
    sheetContent = (
      <div className="space-y-1.5 pb-2" data-testid="body-goal-sheet">
        {BODY_GOAL_OPTIONS.map((option) => {
          const active = option.value === bodyGoal;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => handleSelectBodyGoal(option.value)}
              className={`flex min-h-[54px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                active ? 'border-subtle bg-subtle' : 'border-subtle bg-surface'
              }`}
              data-testid={`body-goal-option-${option.value}`}
            >
              <span>
                <span className="text-primary block text-[13px] font-semibold">{option.label}</span>
                <span className="text-secondary mt-0.5 block text-[11px]">{option.description}</span>
              </span>
              {active ? (
                <Check size={18} className="text-primary shrink-0" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
        <p className="text-secondary border-subtle border-t pt-3 text-[12px] leading-relaxed">
          只调整查看顺序和摘要关注点。切换目标不会改写历史、事实标签、日期或分母，也不会给身体打分或宣判过去某阶段达标。
        </p>
      </div>
    );
  } else if (sheet?.type === 'body-method') {
    sheetTitle = '比较依据';
    sheetContent = <BodyMethodPanel timeline={bodyDetailReport.timeline} />;
  } else if (sheet?.type === 'settings') {
    sheetTitle = '设置与备份';
    sheetContent = (
      <BackupPanel
        data={data}
        theme={theme}
        getToday={() => localToday()}
        onSaveSettings={handleSaveSettings}
        onApplyImport={handleApplyImport}
        getLatestLocalSnapshot={getLatestLocalSnapshot}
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
        today={today}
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
              bodyReport={bodyOverviewReport}
              hasTodayBodyRecord={hasTodayBodyRecord}
              onOpenBodyChanges={openBodyChangesPage}
              onOpenBodyRecord={handleHomeRecordToday}
              onConfirmProfileWeight={handleConfirmProfileWeight}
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
          ) : route.name === 'body' ? (
            <BodyChangesPage
              key="body"
              report={bodyDetailReport}
              period={bodyPeriod}
              onPeriodChange={(nextPeriod) => {
                bodyPeriodRef.current = nextPeriod;
                setBodyPeriod(nextPeriod);
              }}
              theme={theme}
              onToggleTheme={toggleTheme}
              onBack={backFromBodyChanges}
              onOpenGoalPicker={() => openSheet({ type: 'body-goal' })}
              onOpenMethod={() => openSheet({ type: 'body-method' })}
              onOpenHistory={(metric) => openSheet({ type: 'body-history', metric })}
              onOpenRecord={(date, focusField) => openBodyRecordSmart(date, focusField)}
              onOpenExercise={openExercise}
            />
          ) : (
            <DetailPage
              key={`detail-${route.id}`}
              exercise={currentExercise}
              derived={currentDerived}
              today={today}
              settings={data.settings}
              onBack={goHome}
              onReview={() => openSheet({ type: 'exercise-review' })}
              onEditAction={() => openSheet({ type: 'edit-action' })}
              onDeleteAction={handleDeleteExercise}
              onOpenGoalEditor={() => openSheet({ type: 'goal-edit', exerciseId: route.id })}
              onOpenGoalDetail={() => openSheet({ type: 'goal-detail', exerciseId: route.id })}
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
