import type { AppData, Theme } from '../types';
import { buildExportBackup } from './storage';

export interface CloudQuota {
  todayDate: string;
  dailyUsed: number;
  dailyLimit: number;
  autoUsed?: number;
  autoLimit?: number;
  manualUsed?: number;
  manualLimit?: number;
  windowUsed?: number;
  windowLimit?: number;
  restoresUsed: number;
  restoresLimit: number;
}

export interface CloudVersionSummary {
  version: string;
  date: string;
  slot: string;
  createdAt: string;
  commitId?: string;
  contentSha256?: string;
  bytes: number;
  baseVersion?: string | null;
  kind?: string;
  exerciseCount?: number;
  logCount?: number;
  bodyPartCount?: number;
  bodyRecordCount?: number;
  formatVersion?: 1 | 2 | 3;
  metaMissing?: boolean;
  repaired?: boolean;
}

export interface CloudSessionInfo {
  authenticated: true;
  userId: string;
  csrfToken: string;
  idleExpiresAt: number;
  absoluteExpiresAt: number;
  needsRefresh: boolean;
}

export type CloudErrorCode =
  | 'NOT_CONFIGURED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'UNAUTHORIZED'
  | 'CSRF_INVALID'
  | 'RATE_LIMITED'
  | 'DAILY_LIMIT'
  | 'RESTORE_DAILY_LIMIT'
  | 'VERSION_CONFLICT'
  | 'SLOT_CONFLICT'
  | 'COMMIT_MISMATCH'
  | 'TOO_LARGE'
  | 'INVALID'
  | 'SERVER'
  | 'INTEGRITY';

export interface CloudError {
  ok: false;
  code: CloudErrorCode;
  status: number;
  message: string;
  retryAfterSeconds?: number;
  latest?: CloudVersionSummary | null;
}

export type CloudResult<T> = ({ ok: true } & T) | CloudError;

export function normalizeBackupApiUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function getBackupApiBaseUrl(): string | null {
  return normalizeBackupApiUrl(import.meta.env.VITE_BACKUP_API_URL);
}

export function isCloudBackupConfigured(): boolean {
  return getBackupApiBaseUrl() !== null;
}

/** 构造紧凑备份 JSON（含 exportedAt；按内容使用 v1、v2 或 v3，含训练类型/目标/组间计时时为 v3） */
export function serializeCompactBackup(data: AppData, theme: Theme, now: Date = new Date()): string {
  return JSON.stringify(buildExportBackup(data, theme, now));
}

/**
 * 构造用于内容变更比对的规范化文本：排除 exportedAt 与本地筛选状态，
 * 修改重量/次数/阈值/主题即使总条数不变也会产生不同摘要。
 */
export function canonicalContentText(data: AppData, theme: Theme): string {
  const backup = buildExportBackup(data, theme, new Date(0));
  const { exportedAt: _ignored, ...rest } = backup;
  return JSON.stringify(rest);
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const encoded = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('当前浏览器不支持 SHA-256 校验（crypto.subtle 不可用）');
}

export async function computeContentHash(data: AppData, theme: Theme): Promise<string> {
  return sha256Hex(canonicalContentText(data, theme));
}

export function generateCommitId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `c_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `c_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function mapHttpError(status: number, body: Record<string, unknown> | null, retryAfterHeader: string | null): CloudError {
  const serverCode = typeof body?.code === 'string' ? body.code : '';
  const serverMessage = typeof body?.message === 'string' ? body.message : '';
  const retryAfterNum = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfterSeconds = Number.isFinite(retryAfterNum) && retryAfterNum > 0 ? Math.ceil(retryAfterNum) : undefined;
  const latest =
    body && typeof body.latest === 'object' && body.latest !== null
      ? (body.latest as CloudVersionSummary)
      : body?.latest === null
        ? null
        : undefined;

  let code: CloudErrorCode = 'SERVER';
  if (status === 401 || serverCode === 'UNAUTHORIZED' || serverCode === 'OTP_INVALID') {
    code = 'UNAUTHORIZED';
  } else if (serverCode === 'CSRF_INVALID') {
    code = 'CSRF_INVALID';
  } else if (serverCode === 'DAILY_LIMIT') {
    code = 'DAILY_LIMIT';
  } else if (serverCode === 'RESTORE_DAILY_LIMIT') {
    code = 'RESTORE_DAILY_LIMIT';
  } else if (status === 429 || serverCode === 'RATE_LIMITED') {
    code = 'RATE_LIMITED';
  } else if (serverCode === 'VERSION_CONFLICT') {
    code = 'VERSION_CONFLICT';
  } else if (serverCode === 'SLOT_CONFLICT') {
    code = 'SLOT_CONFLICT';
  } else if (serverCode === 'COMMIT_MISMATCH') {
    code = 'COMMIT_MISMATCH';
  } else if (status === 413 || serverCode === 'BACKUP_TOO_LARGE' || serverCode === 'PAYLOAD_TOO_LARGE') {
    code = 'TOO_LARGE';
  } else if (status >= 400 && status < 500) {
    code = 'INVALID';
  }

  return {
    ok: false,
    code,
    status,
    message: serverMessage || `云端请求失败（HTTP ${status}）`,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(latest !== undefined ? { latest } : {}),
  };
}

export interface CloudBackupClient {
  readonly baseUrl: string;
  getCsrfToken(): string;
  clearCsrfToken(): void;
  requestCode(email: string): Promise<CloudResult<{ message: string }>>;
  verifyCode(email: string, code: string): Promise<CloudResult<CloudSessionInfo>>;
  getSession(): Promise<CloudResult<CloudSessionInfo>>;
  refreshSession(): Promise<CloudResult<CloudSessionInfo>>;
  logout(): Promise<CloudResult<Record<string, never>>>;
  logoutAll(): Promise<CloudResult<Record<string, never>>>;
  getLatestMeta(): Promise<CloudResult<{ latest: CloudVersionSummary | null; quota: CloudQuota }>>;
  listBackups(limit?: number): Promise<CloudResult<{ latestVersion: string | null; versions: CloudVersionSummary[]; totalFound: number; quota: CloudQuota }>>;
  reconcileCommit(params: { commitId: string; contentSha256: string; targetDate: string }): Promise<CloudResult<{ found: boolean; repaired?: boolean; dateHasBackup?: boolean; receipt?: CloudVersionSummary }>>;
  uploadBackup(params: { commitId: string; contentSha256: string; baseVersion: string | null; kind: 'auto' | 'manual' | 'protect'; data: string }): Promise<CloudResult<{ idempotent: boolean; repaired?: boolean; receipt: CloudVersionSummary }>>;
  restoreBackup(date: string, slot: string): Promise<CloudResult<{ version: string; sha256: string; createdAt: string; bodyText: string }>>;
}

export function createCloudBackupClient(
  baseUrl: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): CloudBackupClient {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const defaultTimeoutMs = options.timeoutMs ?? 12_000;
  // CSRF 令牌仅存内存，绝不写入 localStorage / IndexedDB。
  let csrfToken = '';

  async function requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; csrf?: boolean; timeoutMs?: number } = {},
  ): Promise<CloudResult<T>> {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), opts.timeoutMs ?? defaultTimeoutMs);
    try {
      const headers: Record<string, string> = {};
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (opts.csrf && csrfToken) {
        headers['X-CSRF-Token'] = csrfToken;
      }
      const res = await fetchFn(`${cleanBase}${path}`, {
        method,
        credentials: 'include',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        const raw = JSON.parse(text);
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
      if (!res.ok) {
        return mapHttpError(res.status, parsed, res.headers.get('Retry-After'));
      }
      if (!parsed) {
        return { ok: false, code: 'SERVER', status: res.status, message: '云端返回了无法识别的响应' };
      }
      if (typeof parsed.csrfToken === 'string') {
        csrfToken = parsed.csrfToken;
      }
      return { ok: true, ...(parsed as T) };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, code: 'TIMEOUT', status: 0, message: '云端请求超时，正在确认结果' };
      }
      return { ok: false, code: 'NETWORK', status: 0, message: '网络连接失败，请稍后重试' };
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return {
    baseUrl: cleanBase,
    getCsrfToken: () => csrfToken,
    clearCsrfToken: () => {
      csrfToken = '';
    },
    requestCode(email) {
      return requestJson<{ message: string }>('POST', '/v1/auth/request-code', {
        body: { email },
        timeoutMs: 12_000,
      });
    },
    verifyCode(email, code) {
      return requestJson<CloudSessionInfo>('POST', '/v1/auth/verify-code', {
        body: { email, code },
      });
    },
    async getSession() {
      const res = await requestJson<CloudSessionInfo>('GET', '/v1/auth/session');
      if (!res.ok && res.code === 'UNAUTHORIZED') {
        csrfToken = '';
      }
      return res;
    },
    refreshSession() {
      return requestJson<CloudSessionInfo>('POST', '/v1/auth/refresh', { csrf: true });
    },
    async logout() {
      const res = await requestJson<Record<string, never>>('POST', '/v1/auth/logout', { csrf: true });
      csrfToken = '';
      return res;
    },
    async logoutAll() {
      const res = await requestJson<Record<string, never>>('POST', '/v1/auth/logout-all', { csrf: true });
      if (res.ok) csrfToken = '';
      return res;
    },
    getLatestMeta() {
      return requestJson<{ latest: CloudVersionSummary | null; quota: CloudQuota }>(
        'GET',
        '/v1/backups/latest-meta',
      );
    },
    listBackups(limit = 50) {
      return requestJson<{
        latestVersion: string | null;
        versions: CloudVersionSummary[];
        totalFound: number;
        quota: CloudQuota;
      }>('GET', `/v1/backups?limit=${encodeURIComponent(String(limit))}`);
    },
    reconcileCommit(params) {
      return requestJson<{
        found: boolean;
        repaired?: boolean;
        dateHasBackup?: boolean;
        receipt?: CloudVersionSummary;
      }>('POST', '/v1/backups/reconcile', { body: params, csrf: true });
    },
    uploadBackup(params) {
      return requestJson<{
        idempotent: boolean;
        repaired?: boolean;
        receipt: CloudVersionSummary;
      }>('POST', '/v1/backups', {
        body: params,
        csrf: true,
        timeoutMs: 18_000,
      });
    },
    async restoreBackup(date, slot) {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 18_000);
      try {
        const res = await fetchFn(`${cleanBase}/v1/backups/${encodeURIComponent(date)}/${encodeURIComponent(slot)}`, {
          method: 'GET',
          credentials: 'include',
          signal: controller.signal,
        });
        const bodyText = await res.text();
        if (!res.ok) {
          let parsed: Record<string, unknown> | null = null;
          try {
            parsed = JSON.parse(bodyText) as Record<string, unknown>;
          } catch {
            parsed = null;
          }
          return mapHttpError(res.status, parsed, res.headers.get('Retry-After'));
        }
        const expectedSha = res.headers.get('X-Backup-Sha256') || '';
        const actualSha = await sha256Hex(bodyText);
        if (expectedSha && expectedSha !== actualSha) {
          return {
            ok: false,
            code: 'INTEGRITY',
            status: res.status,
            message: '云端文件完整性校验失败，未修改本地数据',
          };
        }
        return {
          ok: true,
          version: res.headers.get('X-Backup-Version') || `${date}/${slot}`,
          sha256: actualSha,
          createdAt: res.headers.get('X-Backup-Created-At') || '',
          bodyText,
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return { ok: false, code: 'TIMEOUT', status: 0, message: '下载备份超时，请稍后重试' };
        }
        return { ok: false, code: 'NETWORK', status: 0, message: '网络连接失败，无法下载备份' };
      } finally {
        globalThis.clearTimeout(timer);
      }
    },
  };
}
