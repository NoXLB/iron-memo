'use strict';

function normalizeHeaders(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null) continue;
    out[String(k).toLowerCase()] = Array.isArray(v) ? String(v[0] ?? '') : String(v);
  }
  return out;
}

function parseQuery(rawQuery) {
  if (!rawQuery) return {};
  if (typeof rawQuery === 'string') {
    const out = {};
    const params = new URLSearchParams(rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery);
    for (const [k, v] of params.entries()) out[k] = v;
    return out;
  }
  if (typeof rawQuery === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(rawQuery)) {
      out[k] = Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
    }
    return out;
  }
  return {};
}

function parseScfEvent(event) {
  const headers = normalizeHeaders(event && event.headers);
  const method = String(
    (event && event.httpMethod) ||
      (event && event.requestContext && event.requestContext.http && event.requestContext.http.method) ||
      'GET',
  ).toUpperCase();
  const rawPath = String(
    (event && event.path) ||
      (event && event.requestContext && event.requestContext.http && event.requestContext.http.path) ||
      '/',
  );
  const qIdx = rawPath.indexOf('?');
  const path = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath).replace(/\/{2,}/g, '/') || '/';
  const query = {
    ...(qIdx >= 0 ? parseQuery(rawPath.slice(qIdx + 1)) : {}),
    ...parseQuery(event && (event.queryString || event.queryStringParameters)),
  };
  let bodyBuffer = Buffer.alloc(0);
  if (event && event.body !== undefined && event.body !== null) {
    bodyBuffer = event.isBase64Encoded
      ? Buffer.from(String(event.body), 'base64')
      : Buffer.from(String(event.body), 'utf8');
  }
  const ip = String(headers['x-scf-remote-addr'] || headers['x-real-ip'] || 'unknown').trim() || 'unknown';
  return { method, path, query, headers, bodyBuffer, ip };
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function buildCookieHeader(name, value, options = {}) {
  const attrs = [`${name}=${value}`, `Path=${options.path || '/'}`, 'HttpOnly'];
  if (options.maxAgeSeconds !== undefined) {
    attrs.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  if (options.secure !== false) {
    attrs.push('Secure');
    attrs.push(`SameSite=${options.sameSite || 'None'}`);
    if (options.partitioned !== false) {
      attrs.push('Partitioned');
    }
  } else {
    attrs.push(`SameSite=${options.sameSite || 'Lax'}`);
  }
  return attrs.join('; ');
}

function buildCorsHeaders(origin, allowedOrigins) {
  if (!origin || !allowedOrigins.includes(origin)) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token',
    'Access-Control-Expose-Headers': 'Retry-After, X-Backup-Version, X-Backup-Sha256, X-Backup-Created-At',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

/**
 * Bounded in-memory burst rate limiter (per warm SCF instance).
 * Never stores long-term bans; avoids blocking shared mobile NAT IPs persistently.
 */
function createMemoryIpLimiter(maxEntries = 1000) {
  const buckets = new Map();
  return {
    check(key, limit, windowMs, nowMs) {
      const existing = buckets.get(key);
      const active = existing ? existing.filter((ts) => nowMs - ts < windowMs) : [];
      if (active.length >= limit) {
        const retryAfter = Math.max(1, Math.ceil((windowMs - (nowMs - active[0])) / 1000));
        buckets.set(key, active);
        return { allowed: false, retryAfter };
      }
      active.push(nowMs);
      if (!buckets.has(key) && buckets.size >= maxEntries) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      buckets.set(key, active);
      return { allowed: true, retryAfter: 0 };
    },
  };
}

module.exports = {
  normalizeHeaders,
  parseQuery,
  parseScfEvent,
  parseCookies,
  buildCookieHeader,
  buildCorsHeaders,
  jsonResponse,
  createMemoryIpLimiter,
};
