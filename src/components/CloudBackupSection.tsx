import { useEffect, useState } from 'react';
import { AlertTriangle, Cloud, CloudOff, History, LogOut, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import type { CloudBackupController } from '../hooks/useCloudBackup';
import type { CloudVersionSummary } from '../utils/cloudBackup';
import { formatBackupTime } from '../utils/backupSync';
import { countBackup } from '../utils/storage';
import type { AppData } from '../types';

interface CloudBackupSectionProps {
  cloud: CloudBackupController;
  data: AppData;
  onPreviewCloudFile: (fileName: string, bodyText: string, cloudMeta: { version: string; createdAt: string }) => void;
  onExportLocalNow: () => void;
}

export function CloudBackupSection({
  cloud,
  data,
  onPreviewCloudFile,
  onExportLocalNow,
}: CloudBackupSectionProps) {
  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeHint, setCodeHint] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [downloadingVersion, setDownloadingVersion] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  if (!cloud.configured) {
    return (
      <section aria-labelledby="cloud-heading" className="space-y-2" data-testid="cloud-backup-unconfigured">
        <div className="flex items-center justify-between">
          <h3 id="cloud-heading" className="text-primary text-[13px] font-semibold tracking-tight">
            云端自动备份
          </h3>
          <span className="text-muted text-[11px]">仅本机</span>
        </div>
        <p className="text-secondary bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
          当前构建未配置云备份地址（<code className="text-primary text-[11px]">VITE_BACKUP_API_URL</code>），所有记录仅保存在本机。可继续使用下方手动 JSON 导出与恢复。
        </p>
      </section>
    );
  }

  const localCounts = countBackup(data);
  const needLoginForm = !cloud.authenticated && (showLogin || cloud.state.enabled);

  async function handleSendCode() {
    if (sendingCode || cooldown > 0 || !email.trim()) return;
    setSendingCode(true);
    setCodeHint('');
    try {
      const res = await cloud.requestLoginCode(email);
      setCodeHint(res.message);
      if (res.ok) setCooldown(60);
    } finally {
      setSendingCode(false);
    }
  }

  async function handleVerify() {
    if (verifying || !email.trim() || !/^\d{6}$/.test(code.trim())) return;
    setVerifying(true);
    try {
      const res = await cloud.verifyLoginCode(email, code);
      if (res.ok) {
        setCode('');
        setCodeHint('');
        setShowLogin(false);
      }
    } finally {
      setVerifying(false);
    }
  }

  async function handleToggleHistory() {
    const next = !historyOpen;
    setHistoryOpen(next);
    setRestoreError('');
    if (next) {
      await cloud.refreshHistory();
    }
  }

  async function handleSelectVersion(version: CloudVersionSummary) {
    if (downloadingVersion) return;
    setDownloadingVersion(version.version);
    setRestoreError('');
    try {
      const res = await cloud.downloadVersionForPreview(version);
      if (!res.ok) {
        setRestoreError(res.message);
        return;
      }
      onPreviewCloudFile(res.fileName, res.bodyText, {
        version: res.version,
        createdAt: res.createdAt,
      });
    } finally {
      setDownloadingVersion(null);
    }
  }

  return (
    <section aria-labelledby="cloud-heading" className="space-y-2.5" data-testid="cloud-backup-section">
      <div className="flex items-center justify-between gap-2">
        <h3 id="cloud-heading" className="text-primary flex items-center gap-1.5 text-[13px] font-semibold tracking-tight">
          {cloud.state.enabled ? (
            <Cloud size={14} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <CloudOff size={14} strokeWidth={1.8} aria-hidden="true" />
          )}
          云端自动备份
        </h3>
        <span
          className={`text-[11px] font-medium ${cloud.statusBadge.urgent ? 'text-danger' : 'text-secondary'}`}
          data-testid="cloud-status-label"
        >
          {cloud.statusBadge.label}
        </span>
      </div>

      {/* 未开启状态说明 */}
      {!cloud.state.enabled && !cloud.pendingBind && !needLoginForm ? (
        <div className="space-y-2.5">
          <p className="text-secondary bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
            存储于腾讯云上海私有 COS，仅受邀邮箱可登录。按北京时间<strong>每人每天最多新增 1 份</strong>完整备份（今日新增在停止修改 10 分钟后自动上传，也可手动点击立即备份）。目前长期保留历史版本；清理浏览器前请先留意有无未备份数据。
          </p>
          <button
            type="button"
            onClick={() => setShowLogin(true)}
            className="btn-secondary flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium"
            data-testid="open-cloud-login"
          >
            <Mail size={15} strokeWidth={1.8} aria-hidden="true" />
            开启自动备份（邮箱验证）
          </button>
        </div>
      ) : null}

      {/* 首次绑定：本地有数据、云端为空 */}
      {cloud.pendingBind ? (
        <div className="bg-subtle space-y-2 rounded-xl p-3 text-[12px]" data-testid="cloud-initial-bind">
          <p className="text-primary font-semibold">确认绑定并备份已有记录？</p>
          <p className="text-secondary leading-relaxed">
            本机现有 {localCounts.exerciseCount} 个动作、{localCounts.logCount} 条记录，该账号云端为空。确认后将立即上传首份完整备份。
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void cloud.confirmInitialUpload()}
              disabled={cloud.inFlight}
              className="btn-primary h-9 flex-1 rounded-lg text-[12px] font-semibold disabled:opacity-60"
            >
              确认绑定并备份
            </button>
            <button
              type="button"
              onClick={cloud.dismissPendingBind}
              className="btn-secondary h-9 rounded-lg px-3 text-[12px]"
            >
              暂不开启
            </button>
          </div>
        </div>
      ) : null}

      {/* 邮箱验证码登录表单 */}
      {needLoginForm ? (
        <div className="bg-subtle space-y-2.5 rounded-xl p-3 text-[12px]" data-testid="cloud-login-form">
          {cloud.state.enabled ? (
            <p className="text-danger flex items-center gap-1.5 font-medium">
              <ShieldAlert size={14} strokeWidth={1.9} aria-hidden="true" />
              登录已失效或需重新授权，本机修改已保留待传
            </p>
          ) : (
            <p className="text-secondary">输入获授权的 QQ 邮箱接收 6 位验证码（不会保存你的邮箱密码）。</p>
          )}
          <div className="flex gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="受邀 QQ 邮箱"
              autoComplete="email"
              className="input-base h-10 flex-1 text-[13px]"
              data-testid="cloud-email-input"
            />
            <button
              type="button"
              onClick={() => void handleSendCode()}
              disabled={sendingCode || cooldown > 0 || !email.trim()}
              className="btn-secondary h-10 shrink-0 rounded-xl px-3 text-[12px] font-medium disabled:opacity-50"
              data-testid="cloud-send-code"
            >
              {cooldown > 0 ? `${cooldown}s` : sendingCode ? '发送中…' : '获取验证码'}
            </button>
          </div>
          {codeHint ? <p className="text-secondary text-[11px]">{codeHint}</p> : null}
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6 位验证码"
              autoComplete="one-time-code"
              className="input-base h-10 flex-1 tabular-nums text-[13px]"
              data-testid="cloud-otp-input"
            />
            <button
              type="button"
              onClick={() => void handleVerify()}
              disabled={verifying || !email.trim() || code.length !== 6}
              className="btn-primary h-10 shrink-0 rounded-xl px-4 text-[12px] font-semibold disabled:opacity-50"
              data-testid="cloud-verify-code"
            >
              {verifying ? '验证中…' : '验证登录'}
            </button>
          </div>
          {cloud.authError ? (
            <p role="alert" className="text-danger text-[11px]">
              {cloud.authError}
            </p>
          ) : null}
          {!cloud.state.enabled ? (
            <button
              type="button"
              onClick={() => setShowLogin(false)}
              className="text-secondary text-[11px] underline underline-offset-2"
            >
              取消
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 已开启后的状态与操作 */}
      {cloud.state.enabled ? (
        <div className="space-y-2.5">
          <div className="bg-subtle space-y-1.5 rounded-xl px-3 py-2.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">上次成功备份</span>
              <span className="text-primary tabular-nums font-medium">
                {formatBackupTime(cloud.state.confirmedAt)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">今日备份额度</span>
              <span className="text-primary tabular-nums font-medium">
                {cloud.quotaUsedToday ? '今日已备份（1/1）' : '今日可用（0/1）'}
              </span>
            </div>
            {cloud.state.lastMessage ? (
              <p className="text-secondary border-subtle border-t pt-1.5 text-[11px] leading-relaxed">
                {cloud.state.lastMessage}
              </p>
            ) : null}
          </div>

          {/* 超过 24 小时待传醒目提醒 */}
          {cloud.overdue24h ? (
            <div
              role="alert"
              data-testid="cloud-overdue-warning"
              className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-3 py-2.5 text-[12px] leading-relaxed"
            >
              <AlertTriangle size={15} strokeWidth={1.9} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                最早未备份修改已超过 <strong>24 小时</strong>（仍在当前浏览器中）。清理浏览器数据前请先备份或导出 JSON。
              </span>
            </div>
          ) : null}

          {/* 冲突 / 空档案首次登录提示 */}
          {cloud.state.conflict ? (
            <div
              role="alert"
              data-testid="cloud-conflict-card"
              className="bg-danger-soft space-y-2 rounded-xl p-3 text-[12px] leading-relaxed"
            >
              <p className="text-danger font-semibold">
                {cloud.state.conflict.reason === 'local-empty-remote-exists'
                  ? '发现云端已有备份（已阻止用空档案覆盖）'
                  : '另一台设备有新备份，请先核对版本'}
              </p>
              <p className="text-primary tabular-nums text-[11px]">
                本机：{localCounts.exerciseCount} 动作 / {localCounts.logCount} 记录
                <br />
                云端：{cloud.state.conflict.remoteVersion}（{formatBackupTime(cloud.state.conflict.remoteCreatedAt)}
                {cloud.state.conflict.remoteExerciseCount !== undefined
                  ? `，${cloud.state.conflict.remoteExerciseCount} 动作 / ${cloud.state.conflict.remoteLogCount ?? 0} 记录`
                  : ''}
                ）
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleHistory()}
                  className="btn-primary h-8 rounded-lg px-3 text-[11px] font-semibold"
                >
                  查看并恢复云端版本
                </button>
                <button
                  type="button"
                  onClick={onExportLocalNow}
                  className="btn-secondary h-8 rounded-lg px-3 text-[11px]"
                >
                  导出本机 JSON
                </button>
                {cloud.state.conflict.reason !== 'local-empty-remote-exists' ? (
                  <button
                    type="button"
                    onClick={() => void cloud.useLocalOverConflict()}
                    disabled={cloud.inFlight || cloud.quotaUsedToday}
                    className="btn-secondary h-8 rounded-lg px-3 text-[11px] disabled:opacity-50"
                  >
                    {cloud.quotaUsedToday ? '明日可用本机覆盖' : '确认用本机覆盖'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {cloud.actionMessage ? (
            <p className="text-secondary text-[11px]" role="status">
              {cloud.actionMessage}
            </p>
          ) : null}

          {cloud.authenticated ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void cloud.triggerManualBackup()}
                disabled={cloud.inFlight || cloud.quotaUsedToday || Boolean(cloud.state.conflict)}
                className="btn-primary flex h-10 items-center justify-center gap-1.5 rounded-xl text-[12px] font-semibold disabled:opacity-50"
                data-testid="cloud-manual-backup"
              >
                <RefreshCw size={14} strokeWidth={1.9} className={cloud.inFlight ? 'animate-spin' : ''} aria-hidden="true" />
                {cloud.inFlight
                  ? '同步中…'
                  : cloud.quotaUsedToday
                    ? '今日已备份'
                    : '立即备份'}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleHistory()}
                className="btn-secondary flex h-10 items-center justify-center gap-1.5 rounded-xl text-[12px] font-medium"
                data-testid="cloud-toggle-history"
              >
                <History size={14} strokeWidth={1.8} aria-hidden="true" />
                {historyOpen ? '收起历史' : '历史与恢复'}
              </button>
            </div>
          ) : null}

          {historyOpen && cloud.authenticated ? (
            <div className="bg-subtle space-y-2 rounded-xl p-3 text-[12px]" data-testid="cloud-history-list">
              <div className="flex items-center justify-between">
                <span className="text-primary font-semibold">云端历史版本</span>
                <button
                  type="button"
                  onClick={() => void cloud.refreshHistory()}
                  disabled={cloud.historyLoading}
                  className="text-secondary text-[11px] underline underline-offset-2"
                >
                  {cloud.historyLoading ? '加载中…' : '刷新'}
                </button>
              </div>
              {cloud.historyError ? <p className="text-danger text-[11px]">{cloud.historyError}</p> : null}
              {restoreError ? <p className="text-danger text-[11px]">{restoreError}</p> : null}
              {!cloud.historyLoading && cloud.history.length === 0 ? (
                <p className="text-secondary text-[11px]">云端暂无备份文件。</p>
              ) : (
                <ul className="max-h-52 space-y-1.5 overflow-y-auto">
                  {cloud.history.map((item) => (
                    <li
                      key={item.version}
                      className="bg-surface border-subtle flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-primary tabular-nums truncate text-[12px] font-medium">
                          {item.version}
                        </p>
                        <p className="text-muted tabular-nums text-[11px]">
                          {formatBackupTime(item.createdAt)}
                          {item.exerciseCount !== undefined ? ` · ${item.exerciseCount}动作/${item.logCount ?? 0}条` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSelectVersion(item)}
                        disabled={downloadingVersion !== null}
                        className="btn-secondary h-7 shrink-0 rounded-md px-2.5 text-[11px] font-medium disabled:opacity-50"
                      >
                        {downloadingVersion === item.version ? '下载中…' : '预览恢复'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-muted text-[11px]">
                每日最多完整恢复 5 次；选择版本后会复用下方导入预览与二次确认。
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
            {cloud.authenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => void cloud.logoutCurrent()}
                  className="text-secondary flex items-center gap-1 underline-offset-2 hover:underline"
                >
                  <LogOut size={12} strokeWidth={1.8} aria-hidden="true" />
                  退出登录
                </button>
                <button
                  type="button"
                  onClick={() => void cloud.logoutAllDevices()}
                  className="text-secondary underline-offset-2 hover:underline"
                >
                  退出所有设备
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => void cloud.disableAndUnbind()}
              className="text-danger underline-offset-2 hover:underline"
              data-testid="cloud-disable-unbind"
            >
              停用并解绑
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
