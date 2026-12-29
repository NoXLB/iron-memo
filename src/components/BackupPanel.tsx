import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, FileJson, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { AppData, Gender, Settings, Theme, UserProfile } from '../types';
import type { CloudBackupController } from '../hooks/useCloudBackup';
import { CloudBackupSection } from './CloudBackupSection';
import {
  backupFileName,
  countBackup,
  prepareImport,
  serializeExport,
  triggerDownload,
  type ImportPreview,
  type NormalizedBackup,
  type SnapshotFallback,
  type ValidationIssue,
} from '../utils/storage';
import {
  DEFAULT_SETTINGS,
  validateInactivityThreshold,
  validateMaintainThreshold,
} from '../utils/workout';
import {
  PROFILE_NUMERIC_RULES,
  cleanUserProfile,
  validateProfileNumeric,
  type ProfileNumericKey,
} from '../utils/metabolism';
import { ConfirmDialog } from './Sheet';

interface BackupPanelProps {
  data: AppData;
  theme: Theme;
  getToday: () => string;
  /** 保存设置：持久化成功返回 true */
  onSaveSettings: (settings: Settings) => boolean;
  /** 确认导入：由 App 负责快照、写入、回滚与重算；返回结果供界面展示 */
  onApplyImport: (
    backup: NormalizedBackup,
    cloudSource?: { version: string; createdAt: string } | null,
  ) => {
    ok: boolean;
    error?: string;
    fallback?: SnapshotFallback;
  };
  onExportFallback: (fallback: SnapshotFallback) => void;
  onNotify: (message: string) => void;
  cloud?: CloudBackupController;
}

type PendingImport =
  | { kind: 'valid'; preview: ImportPreview }
  | { kind: 'invalid'; fileName: string; errors: ValidationIssue[] };

interface ProfileInputTexts {
  gender: '' | Gender;
  heightCm: string;
  weightKg: string;
  age: string;
  bodyFatPercent: string;
  referenceBmr: string;
}

function profileToTexts(profile?: UserProfile): ProfileInputTexts {
  const toStr = (v?: number) => (v === undefined ? '' : String(v));
  return {
    gender: profile?.gender ?? '',
    heightCm: toStr(profile?.heightCm),
    weightKg: toStr(profile?.weightKg),
    age: toStr(profile?.age),
    bodyFatPercent: toStr(profile?.bodyFatPercent),
    referenceBmr: toStr(profile?.referenceBmr),
  };
}

/**
 * 设置与备份面板（顶栏“设置与备份”入口）：
 * - 两个加重提示阈值（默认 4 / 30），保存后立即重算并持久化；
 * - 导出 JSON（写入当前主题，文件 fitness-log-YYYYMMDD.json）；
 * - 导入前全量内存校验并展示本地/待导入对比预览；空备份明确警告会清空数据；
 *   二次确认后才写入；写入失败时提示回滚结果并保留旧快照导出兜底。
 */
export function BackupPanel({
  data,
  theme,
  getToday,
  onSaveSettings,
  onApplyImport,
  onExportFallback,
  onNotify,
  cloud,
}: BackupPanelProps) {
  const [maintainText, setMaintainText] = useState(String(data.settings.maintainAlertThreshold));
  const [inactiveText, setInactiveText] = useState(String(data.settings.inactivityThresholdDays));
  const [profileTexts, setProfileTexts] = useState<ProfileInputTexts>(() => profileToTexts(data.settings.profile));
  const [settingsError, setSettingsError] = useState('');
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [pendingCloudMeta, setPendingCloudMeta] = useState<{ version: string; createdAt: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [rollbackInfo, setRollbackInfo] = useState<{
    rolledBack: boolean;
    error: string;
    fallback: SnapshotFallback;
  } | null>(null);
  const [importedSummary, setImportedSummary] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);

  // 外部数据变化（导入成功 / 设置保存）时同步输入框
  useEffect(() => {
    setMaintainText(String(data.settings.maintainAlertThreshold));
    setInactiveText(String(data.settings.inactivityThresholdDays));
    setProfileTexts(profileToTexts(data.settings.profile));
  }, [
    data.settings.maintainAlertThreshold,
    data.settings.inactivityThresholdDays,
    data.settings.profile,
  ]);

  const localCounts = useMemo(() => countBackup(data), [data]);

  function parseIntegerInput(raw: string): number | null {
    const text = raw.trim();
    if (!/^\d+$/.test(text)) return null;
    const value = Number(text);
    return Number.isSafeInteger(value) ? value : null;
  }

  function saveSettings() {
    setSettingsError('');
    const maintain = parseIntegerInput(maintainText);
    const inactive = parseIntegerInput(inactiveText);
    if (maintain === null) {
      setSettingsError(`提示所需维持次数必须填写大于等于 ${DEFAULT_SETTINGS.maintainAlertThreshold - 2} 的整数`);
      return;
    }
    const mCheck = validateMaintainThreshold(maintain);
    if (!mCheck.ok) {
      setSettingsError(mCheck.error);
      return;
    }
    if (inactive === null) {
      setSettingsError(`搁置隐藏天数必须填写大于等于 1 的整数`);
      return;
    }
    const iCheck = validateInactivityThreshold(inactive);
    if (!iCheck.ok) {
      setSettingsError(iCheck.error);
      return;
    }

    const parseOptionalNumber = (
      raw: string,
      key: ProfileNumericKey,
    ): { ok: true; value: number | undefined } | { ok: false; error: string } => {
      const trimmed = raw.trim();
      if (trimmed === '') return { ok: true, value: undefined };
      if (!/^\d+(\.\d+)?$/.test(trimmed)) {
        return { ok: false, error: `${PROFILE_NUMERIC_RULES[key].label}必须是有效数字` };
      }
      const check = validateProfileNumeric(key, Number(trimmed));
      if (!check.ok) return { ok: false, error: check.error };
      return { ok: true, value: check.value };
    };

    const numericEntries: Array<[keyof Omit<ProfileInputTexts, 'gender'>, number | undefined]> = [];
    for (const key of ['heightCm', 'weightKg', 'age', 'bodyFatPercent', 'referenceBmr'] as const) {
      const parsed = parseOptionalNumber(profileTexts[key], key);
      if (!parsed.ok) {
        setSettingsError(parsed.error);
        return;
      }
      numericEntries.push([key, parsed.value]);
    }

    const profile = cleanUserProfile({
      gender: profileTexts.gender === '' ? undefined : profileTexts.gender,
      ...Object.fromEntries(numericEntries),
    });
    const nextSettings: Settings = {
      maintainAlertThreshold: maintain,
      inactivityThresholdDays: inactive,
    };
    if (profile) nextSettings.profile = profile;

    if (onSaveSettings(nextSettings)) {
      onNotify(`设置已保存 · 维持 ${maintain} 次 / 搁置 ${inactive} 天`);
    } else {
      setSettingsError('保存设置失败：无法写入本地存储，或本地原始数据校验异常触发了写入保护（原值未被覆盖）；请先导出原始数据或导入有效备份恢复');
    }
  }

  function updateProfileText(key: keyof ProfileInputTexts, value: string) {
    setProfileTexts((prev) => ({ ...prev, [key]: value }));
  }

  function handleExport() {
    const now = new Date();
    const content = serializeExport(data, theme, now);
    triggerDownload(backupFileName(now), content);
    onNotify('备份已导出');
  }

  async function handleFileChosen(file: File | null) {
    if (!file) return;
    setImportError('');
    setRollbackInfo(null);
    setImportedSummary('');
    setConfirmOpen(false);
    setPendingCloudMeta(null);
    let text = '';
    try {
      text = await file.text();
    } catch {
      setPending({
        kind: 'invalid',
        fileName: file.name,
        errors: [{ path: '$', message: '无法读取所选文件，请确认文件可访问后重试' }],
      });
      return;
    }
    const today = getToday();
    const result = prepareImport(text, data, { today, fileName: file.name });
    if (result.ok) {
      setPending({ kind: 'valid', preview: result.preview });
    } else {
      setPending({ kind: 'invalid', fileName: file.name, errors: result.errors });
    }
  }

  function handleCloudPreview(
    fileName: string,
    bodyText: string,
    cloudMeta: { version: string; createdAt: string },
  ) {
    setImportError('');
    setRollbackInfo(null);
    setImportedSummary('');
    setConfirmOpen(false);
    setPendingCloudMeta(cloudMeta);
    const today = getToday();
    const result = prepareImport(bodyText, data, { today, fileName });
    if (result.ok) {
      setPending({ kind: 'valid', preview: result.preview });
      onNotify(`已载入云端版本 ${cloudMeta.version}，请在下方核对并确认`);
    } else {
      setPending({ kind: 'invalid', fileName, errors: result.errors });
    }
  }

  function confirmImport() {
    if (!pending || pending.kind !== 'valid' || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      // 在确认时以最新本地数据与本地今天再校验一次，避免预览后状态已变化
      const recheck = prepareImport(
        JSON.stringify({
          version: 1,
          ...(pending.preview.backup.exportedAt ? { exportedAt: pending.preview.backup.exportedAt } : {}),
          settings: {
            ...pending.preview.backup.settings,
            ...(pending.preview.backup.theme ? { theme: pending.preview.backup.theme } : {}),
          },
          bodyParts: pending.preview.backup.bodyParts,
          exercises: pending.preview.backup.exercises,
        }),
        data,
        { today: getToday(), fileName: pending.preview.fileName },
      );
      if (!recheck.ok) {
        setConfirmOpen(false);
        setPending({ kind: 'invalid', fileName: pending.preview.fileName, errors: recheck.errors });
        return;
      }
      const outcome = onApplyImport(pending.preview.backup, pendingCloudMeta);
      setConfirmOpen(false);
      if (outcome.ok) {
        setPending(null);
        setPendingCloudMeta(null);
        setRollbackInfo(null);
        const counts = countBackup(pending.preview.backup);
        setImportedSummary(`导入成功：已恢复 ${counts.exerciseCount} 个动作、${counts.logCount} 条记录`);
        onNotify('备份已导入');
      } else {
        setImportError(outcome.error ?? '导入失败');
        if (outcome.fallback) {
          setRollbackInfo({
            rolledBack: outcome.error?.includes('已回滚') ?? false,
            error: outcome.error ?? '导入失败',
            fallback: outcome.fallback,
          });
        }
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function resetImportState() {
    setPending(null);
    setPendingCloudMeta(null);
    setImportError('');
    setRollbackInfo(null);
    setConfirmOpen(false);
  }

  return (
    <div className="space-y-5 pb-2">
      {/* 设置 */}
      <section aria-labelledby="settings-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 id="settings-heading" className="text-primary text-[13px] font-semibold tracking-tight">
            加重提示设置
          </h3>
          <span className="text-muted text-[11px]">默认 {DEFAULT_SETTINGS.maintainAlertThreshold} 次 / {DEFAULT_SETTINGS.inactivityThresholdDays} 天</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="threshold-maintain" className="text-secondary mb-1.5 block text-[12px] font-medium">
              提示所需维持次数
            </label>
            <input
              id="threshold-maintain"
              type="number"
              inputMode="numeric"
              step="1"
              min={2}
              value={maintainText}
              onChange={(event) => setMaintainText(event.target.value)}
              className="input-base h-11"
            />
          </div>
          <div>
            <label htmlFor="threshold-inactive" className="text-secondary mb-1.5 block text-[12px] font-medium">
              超过多少天未练后隐藏
            </label>
            <input
              id="threshold-inactive"
              type="number"
              inputMode="numeric"
              step="1"
              min={1}
              value={inactiveText}
              onChange={(event) => setInactiveText(event.target.value)}
              className="input-base h-11"
            />
          </div>
        </div>
        <p className="text-secondary bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
          阶段首次记录计 1 次。超过设定天数只隐藏提示，继续使用相同重量和单位时保留次数。提示所需维持次数须为大于等于 2 的整数，搁置天数须为大于等于 1 的整数。
        </p>
      </section>

      <div className="border-subtle border-t" />

      {/* 身体数据与代谢 */}
      <section aria-labelledby="profile-heading" className="space-y-3" data-testid="profile-section">
        <div className="flex items-center justify-between gap-2">
          <h3 id="profile-heading" className="text-primary text-[13px] font-semibold tracking-tight">
            身体数据与代谢
          </h3>
          <span className="text-muted text-[11px]">用于总览「当前基础代谢」</span>
        </div>

        <div>
          <label htmlFor="profile-gender" className="text-secondary mb-1.5 block text-[12px] font-medium">
            性别
          </label>
          <select
            id="profile-gender"
            value={profileTexts.gender}
            onChange={(event) => updateProfileText('gender', event.target.value)}
            className="input-base h-11"
            data-testid="profile-gender"
          >
            <option value="">未填写</option>
            <option value="male">男</option>
            <option value="female">女</option>
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label htmlFor="profile-height" className="text-secondary mb-1.5 block text-[12px] font-medium">
              身高（cm）
            </label>
            <input
              id="profile-height"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={100}
              max={230}
              placeholder="选填"
              value={profileTexts.heightCm}
              onChange={(event) => updateProfileText('heightCm', event.target.value)}
              className="input-base h-11"
            />
          </div>
          <div>
            <label htmlFor="profile-weight" className="text-secondary mb-1.5 block text-[12px] font-medium">
              体重（kg）
            </label>
            <input
              id="profile-weight"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={30}
              max={250}
              placeholder="选填"
              value={profileTexts.weightKg}
              onChange={(event) => updateProfileText('weightKg', event.target.value)}
              className="input-base h-11"
            />
          </div>
          <div>
            <label htmlFor="profile-age" className="text-secondary mb-1.5 block text-[12px] font-medium">
              年龄（周岁）
            </label>
            <input
              id="profile-age"
              type="number"
              inputMode="numeric"
              step="1"
              min={14}
              max={100}
              placeholder="选填"
              value={profileTexts.age}
              onChange={(event) => updateProfileText('age', event.target.value)}
              className="input-base h-11"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="profile-bf" className="text-secondary mb-1.5 block text-[12px] font-medium">
              体脂率（%）
            </label>
            <input
              id="profile-bf"
              type="number"
              inputMode="decimal"
              step="0.1"
              min={4}
              max={60}
              placeholder="选填"
              value={profileTexts.bodyFatPercent}
              onChange={(event) => updateProfileText('bodyFatPercent', event.target.value)}
              className="input-base h-11"
            />
          </div>
          <div>
            <label htmlFor="profile-ref-bmr" className="text-secondary mb-1.5 block text-[12px] font-medium">
              参考代谢（kcal/天）
            </label>
            <input
              id="profile-ref-bmr"
              type="number"
              inputMode="numeric"
              step="1"
              min={600}
              max={4000}
              placeholder="选填"
              value={profileTexts.referenceBmr}
              onChange={(event) => updateProfileText('referenceBmr', event.target.value)}
              className="input-base h-11"
            />
          </div>
        </div>

        <p className="text-secondary bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
          标准公式需<strong className="text-primary">性别 + 身高 + 体重 + 年龄</strong>；若额外填写体脂率，将优先按瘦体重（Katch–McArdle）估算，更贴合肌肉量差异。「参考代谢」可填体脂秤或报告的数值用于对照，不会覆盖公式结果。全部与上方阈值一起保存，随 JSON 和云备份导出。
        </p>
      </section>

      {settingsError ? (
        <p role="alert" className="text-danger text-[12px]">
          {settingsError}
        </p>
      ) : null}
      <button
        type="button"
        onClick={saveSettings}
        className="btn-primary h-10 w-full rounded-xl text-[13px] font-semibold"
        data-testid="save-settings"
      >
        保存全部设置
      </button>

      {cloud ? (
        <>
          <div className="border-subtle border-t" />
          <CloudBackupSection
            cloud={cloud}
            data={data}
            onPreviewCloudFile={handleCloudPreview}
            onExportLocalNow={handleExport}
          />
        </>
      ) : null}

      <div className="border-subtle border-t" />

      {/* 导出 */}
      <section aria-labelledby="export-heading" className="space-y-2.5">
        <h3 id="export-heading" className="text-primary text-[13px] font-semibold tracking-tight">
          导出备份
        </h3>
        <p className="text-secondary text-[12px] leading-relaxed">
          导出全部部位、动作、训练日志与当前主题（<span className="tabular-nums">{theme === 'dark' ? '深色' : '浅色'}</span>）为标准 JSON 文件。本地筛选值不会导出。
        </p>
        <button
          type="button"
          onClick={handleExport}
          className="btn-secondary flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-medium"
          data-testid="export-backup"
        >
          <Download size={16} strokeWidth={1.8} aria-hidden="true" />
          导出 JSON 备份
        </button>
      </section>

      <div className="border-subtle border-t" />

      {/* 导入 */}
      <section aria-labelledby="import-heading" className="space-y-2.5">
        <h3 id="import-heading" className="text-primary text-[13px] font-semibold tracking-tight">
          导入恢复
        </h3>
        <p className="text-secondary text-[12px] leading-relaxed">
          从本地选择 <span className="tabular-nums">.json</span> 备份。先完成全量校验并展示本地与待导入对比，确认后才会覆盖本地数据（不合并）。
        </p>
        <input
          ref={fileInputRef}
          id="import-file"
          type="file"
          accept=".json,application/json"
          className="sr-only"
          data-testid="import-file-input"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            void handleFileChosen(file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="btn-secondary flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-medium"
          data-testid="choose-import-file"
        >
          <Upload size={16} strokeWidth={1.8} aria-hidden="true" />
          选择 JSON 备份文件
        </button>

        {importedSummary ? (
          <p
            role="status"
            data-testid="import-success"
            className="text-green bg-green-soft flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-[12px] font-medium"
          >
            <Check size={14} strokeWidth={2} aria-hidden="true" />
            {importedSummary}
          </p>
        ) : null}

        {pending?.kind === 'invalid' ? (
          <div
            role="alert"
            data-testid="import-errors"
            className="text-danger bg-danger-soft rounded-xl p-3 text-[12px] leading-relaxed"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle size={14} strokeWidth={1.9} aria-hidden="true" />
                无法导入「{pending.fileName}」
              </span>
              <button type="button" onClick={resetImportState} className="text-secondary text-[11px]">
                关闭
              </button>
            </div>
            <ul className="mt-2 space-y-1" data-testid="import-error-list">
              {pending.errors.slice(0, 12).map((issue, index) => (
                <li key={`${issue.path}-${index}`}>
                  <code className="text-primary break-all text-[11px]">{issue.path}</code>：{issue.message}
                </li>
              ))}
            </ul>
            {pending.errors.length > 12 ? (
              <p className="mt-1 opacity-80">另有 {pending.errors.length - 12} 项错误未列出</p>
            ) : null}
            <p className="text-secondary mt-2">整份文件未写入，本地数据保持原值。</p>
          </div>
        ) : null}

        {pending?.kind === 'valid' ? (
          <div className="bg-subtle rounded-xl p-3 text-[12px]" data-testid="import-preview">
            <div className="flex items-center justify-between gap-2">
              <span className="text-primary flex items-center gap-1.5 font-semibold">
                <FileJson size={14} strokeWidth={1.8} aria-hidden="true" />
                导入预览
              </span>
              <button type="button" onClick={resetImportState} className="text-secondary text-[11px]">
                取消
              </button>
            </div>
            <p className="text-secondary mt-1 break-all text-[11px]">{pending.preview.fileName}</p>
            <table className="mt-2 w-full text-left tabular-nums">
              <thead className="text-muted text-[11px]">
                <tr>
                  <th className="py-1 font-normal">项目</th>
                  <th className="py-1 font-normal">本地当前</th>
                  <th className="py-1 font-normal">待导入</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-subtle border-t">
                  <td className="py-1.5">动作数</td>
                  <td className="py-1.5" data-testid="local-exercises">{pending.preview.local.exerciseCount}</td>
                  <td className="text-primary py-1.5 font-semibold" data-testid="incoming-exercises">
                    {pending.preview.incoming.exerciseCount}
                  </td>
                </tr>
                <tr className="border-subtle border-t">
                  <td className="py-1.5">日志数</td>
                  <td className="py-1.5" data-testid="local-logs">{pending.preview.local.logCount}</td>
                  <td className="text-primary py-1.5 font-semibold" data-testid="incoming-logs">
                    {pending.preview.incoming.logCount}
                  </td>
                </tr>
                <tr className="border-subtle border-t">
                  <td className="py-1.5">部位数</td>
                  <td className="py-1.5">{pending.preview.local.bodyPartCount}</td>
                  <td className="py-1.5">{pending.preview.incoming.bodyPartCount}</td>
                </tr>
                <tr className="border-subtle border-t">
                  <td className="py-1.5">提示阈值</td>
                  <td className="py-1.5">
                    {data.settings.maintainAlertThreshold} 次 / {data.settings.inactivityThresholdDays} 天
                  </td>
                  <td className="py-1.5">
                    {pending.preview.incoming.settings.maintainAlertThreshold} 次 /{' '}
                    {pending.preview.incoming.settings.inactivityThresholdDays} 天
                  </td>
                </tr>
                <tr className="border-subtle border-t">
                  <td className="py-1.5">主题</td>
                  <td className="py-1.5">{theme === 'dark' ? '深色' : '浅色'}</td>
                  <td className="py-1.5">
                    {pending.preview.incoming.theme
                      ? pending.preview.incoming.theme === 'dark'
                        ? '深色'
                        : '浅色'
                      : '保留当前'}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="text-secondary mt-2 leading-relaxed">
              导入将<strong className="text-primary">覆盖</strong>而非合并本地数据；确认后先保留旧快照再写入。
            </p>
            {pending.preview.warnings.length > 0 ? (
              <ul
                className={`mt-2 space-y-1 rounded-lg px-2.5 py-2 leading-relaxed ${
                  pending.preview.willClearLocal ? 'bg-danger-soft text-danger' : 'text-secondary'
                }`}
                data-testid="import-warnings"
              >
                {pending.preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
                {cloud?.hasUnbackedChanges ? (
                  <li className="text-danger font-medium">
                    提醒：当前仍有未同步到云端的修改，覆盖前建议先导出本机 JSON。
                  </li>
                ) : null}
              </ul>
            ) : null}
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={busy}
              className="btn-primary mt-3 h-10 w-full rounded-xl text-[13px] font-semibold disabled:opacity-60"
              data-testid="confirm-import-button"
            >
              {pending.preview.willClearLocal ? '继续：确认清空并导入' : '确认覆盖并导入'}
            </button>
          </div>
        ) : null}

        {importError ? (
          <div role="alert" className="text-danger bg-danger-soft rounded-xl p-3 text-[12px] leading-relaxed" data-testid="import-write-error">
            <p className="font-semibold">{importError}</p>
            {rollbackInfo ? (
              <p className="mt-1.5">
                回滚结果：{rollbackInfo.rolledBack ? '已回滚到导入前的数据' : '回滚失败，恢复异常，请立即导出旧快照兜底'}
              </p>
            ) : null}
            {rollbackInfo ? (
              <button
                type="button"
                onClick={() => onExportFallback(rollbackInfo.fallback)}
                className="text-primary bg-surface mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium"
                data-testid="export-fallback"
              >
                <Download size={14} strokeWidth={1.8} aria-hidden="true" />
                导出旧快照兜底
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      <ConfirmDialog
        open={confirmOpen && pending?.kind === 'valid'}
        title={pending?.kind === 'valid' && pending.preview.willClearLocal ? '空备份将清空现有数据' : '确认用备份覆盖本地数据？'}
        description={
          pending?.kind === 'valid' ? (
            <div className="space-y-2" data-testid="import-confirm-dialog">
              {pending.preview.willClearLocal ? (
                <p className="text-danger font-medium">
                  待导入备份为空：导入后将清空本地 {pending.preview.local.exerciseCount} 个动作、{pending.preview.local.logCount} 条日志。
                </p>
              ) : null}
              <p>
                本地：{pending.preview.local.exerciseCount} 个动作 / {pending.preview.local.logCount} 条日志
                <br />
                待导入：{pending.preview.incoming.exerciseCount} 个动作 / {pending.preview.incoming.logCount} 条日志
              </p>
              <p>
                此操作将覆盖而非合并本地数据；确认后先保留旧快照再写入，任一步失败会尝试回滚。
              </p>
            </div>
          ) : null
        }
        confirmLabel={busy ? '写入中…' : pending?.kind === 'valid' && pending.preview.willClearLocal ? '确认清空并导入' : '确认覆盖'}
        cancelLabel="取消"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={confirmImport}
      />
      <span className="sr-only" data-testid="local-count-summary">
        本地 {localCounts.exerciseCount} 动作 {localCounts.logCount} 日志
      </span>
    </div>
  );
}

export { Trash2, RefreshCw };
