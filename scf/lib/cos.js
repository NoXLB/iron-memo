'use strict';

const crypto = require('node:crypto');
const { md5Base64, md5Hex } = require('./crypto');

function cosEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectPath(key) {
  const trimmed = String(key || '').replace(/^\/+/, '');
  return `/${trimmed.split('/').map(cosEncode).join('/')}`;
}

function sha1Hex(input) {
  return crypto.createHash('sha1').update(input).digest('hex');
}

function hmacSha1Hex(key, msg) {
  return crypto.createHmac('sha1', key).update(msg).digest('hex');
}

/**
 * Official Tencent Cloud COS XML signature (q-sign-algorithm=sha1).
 */
function signCosRequest({ method, pathname, query = {}, headers = {}, secretId, secretKey, nowSec }) {
  if (!secretId || !secretKey) {
    throw new Error('Missing COS credentials (TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY)');
  }
  const start = Math.floor((nowSec ?? Date.now() / 1000) - 60);
  const end = start + 660;
  const keyTime = `${start};${end}`;
  const signKey = hmacSha1Hex(secretKey, keyTime);

  const paramEntries = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [cosEncode(k.toLowerCase()), cosEncode(String(v))])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));

  const urlParamList = paramEntries.map(([k]) => k).join(';');
  const httpParameters = paramEntries.map(([k, v]) => `${k}=${v}`).join('&');

  const headerEntries = Object.entries(headers)
    .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
    .map(([k, v]) => [cosEncode(k.toLowerCase()), cosEncode(String(v).trim())])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const headerList = headerEntries.map(([k]) => k).join(';');
  const httpHeaders = headerEntries.map(([k, v]) => `${k}=${v}`).join('&');

  const httpString = `${method.toLowerCase()}\n${pathname}\n${httpParameters}\n${httpHeaders}\n`;
  const stringToSign = `sha1\n${keyTime}\n${sha1Hex(httpString)}\n`;
  const signature = hmacSha1Hex(signKey, stringToSign);

  return (
    `q-sign-algorithm=sha1&q-ak=${secretId}` +
    `&q-sign-time=${keyTime}&q-key-time=${keyTime}` +
    `&q-header-list=${headerList}&q-url-param-list=${urlParamList}` +
    `&q-signature=${signature}`
  );
}

function unescapeXml(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTag(xml, tag) {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? unescapeXml(m[1]) : '';
}

function parseListBucketXml(xml) {
  const items = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const block = m[1];
    items.push({
      key: extractTag(block, 'Key'),
      lastModified: extractTag(block, 'LastModified'),
      size: Number(extractTag(block, 'Size') || 0),
      etag: extractTag(block, 'ETag').replace(/^"|"$/g, '').toLowerCase(),
    });
  }
  const isTruncated = extractTag(xml, 'IsTruncated').toLowerCase() === 'true';
  const nextMarker = extractTag(xml, 'NextMarker') || (isTruncated && items.length > 0 ? items[items.length - 1].key : null);
  return { items, isTruncated, nextMarker };
}

function extractUserMeta(headers) {
  const meta = {};
  if (!headers) return meta;
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      const lower = String(key).toLowerCase();
      if (lower.startsWith('x-cos-meta-')) {
        meta[lower.slice('x-cos-meta-'.length)] = String(value);
      }
    });
  } else {
    for (const [key, value] of Object.entries(headers)) {
      const lower = String(key).toLowerCase();
      if (lower.startsWith('x-cos-meta-')) {
        meta[lower.slice('x-cos-meta-'.length)] = String(value);
      }
    }
  }
  return meta;
}

/**
 * Zero-dependency COS REST client using Node's built-in fetch().
 * Intentionally omits deleteObject so the business function cannot delete history.
 */
function createCosClient({ bucket, region, getCredentials, fetchImpl = fetch, now = () => Date.now() }) {
  const host = `${bucket}.cos.${region}.myqcloud.com`;

  async function request({ method, key = '', query = {}, body = null, extraHeaders = {} }) {
    const creds = getCredentials();
    const pathname = key ? encodeObjectPath(key) : '/';
    const headersToSign = { host, ...extraHeaders };
    if (body !== null) {
      headersToSign['content-length'] = String(body.length);
    }
    if (creds.sessionToken) {
      headersToSign['x-cos-security-token'] = creds.sessionToken;
    }
    const authorization = signCosRequest({
      method,
      pathname,
      query,
      headers: headersToSign,
      secretId: creds.secretId,
      secretKey: creds.secretKey,
      nowSec: now() / 1000,
    });
    const reqHeaders = { ...headersToSign, authorization };
    delete reqHeaders.host;

    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${cosEncode(k)}=${cosEncode(String(v))}`)
      .join('&');
    const url = `https://${host}${pathname}${qs ? `?${qs}` : ''}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      return await fetchImpl(url, {
        method,
        headers: reqHeaders,
        body: body !== null ? body : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async putObject(key, content, options = {}) {
      const body = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
      const extraHeaders = {
        'content-type': options.contentType || 'application/json; charset=utf-8',
        'content-md5': options.contentMd5 || md5Base64(body),
      };
      if (options.forbidOverwrite) {
        extraHeaders['x-cos-forbid-overwrite'] = 'true';
      }
      if (options.meta && typeof options.meta === 'object') {
        for (const [mk, mv] of Object.entries(options.meta)) {
          const cleanKey = String(mk).toLowerCase().replace(/[^a-z0-9-]/g, '');
          if (cleanKey && mv !== undefined && mv !== null && String(mv) !== '') {
            extraHeaders[`x-cos-meta-${cleanKey}`] = String(mv);
          }
        }
      }
      const res = await request({ method: 'PUT', key, body, extraHeaders });
      if (res.status === 200 || res.status === 201) {
        return {
          ok: true,
          status: res.status,
          etag: (res.headers.get('etag') || '').replace(/^"|"$/g, '').toLowerCase(),
          bytes: body.length,
        };
      }
      if (res.status === 409) {
        return { ok: false, status: 409, code: 'FileAlreadyExists' };
      }
      throw new Error(`COS PUT failed with status ${res.status}`);
    },

    async getObject(key) {
      const res = await request({ method: 'GET', key });
      if (res.status === 404) return null;
      if (res.status !== 200) {
        throw new Error(`COS GET failed with status ${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        body: buf,
        text: buf.toString('utf8'),
        contentLength: buf.length,
        etag: (res.headers.get('etag') || '').replace(/^"|"$/g, '').toLowerCase(),
        lastModified: res.headers.get('last-modified') || '',
        meta: extractUserMeta(res.headers),
      };
    },

    async headObject(key) {
      const res = await request({ method: 'HEAD', key });
      if (res.status === 404) return { exists: false };
      if (res.status !== 200) {
        throw new Error(`COS HEAD failed with status ${res.status}`);
      }
      return {
        exists: true,
        contentLength: Number(res.headers.get('content-length') || 0),
        etag: (res.headers.get('etag') || '').replace(/^"|"$/g, '').toLowerCase(),
        lastModified: res.headers.get('last-modified') || '',
        meta: extractUserMeta(res.headers),
      };
    },

    async listObjects(prefix, options = {}) {
      const query = {
        prefix: String(prefix || ''),
        'max-keys': String(options.maxKeys || 1000),
      };
      if (options.marker) {
        query.marker = options.marker;
      }
      const res = await request({ method: 'GET', query });
      if (res.status !== 200) {
        throw new Error(`COS LIST failed with status ${res.status}`);
      }
      const xml = await res.text();
      return parseListBucketXml(xml);
    },
  };
}

/**
 * In-memory COS mock with exact x-cos-forbid-overwrite semantics for unit tests & local dev.
 */
function createMemoryCos({ now = () => Date.now() } = {}) {
  const objects = new Map();
  return {
    objects,
    async putObject(key, content, options = {}) {
      const body = Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(String(content), 'utf8');
      if (options.forbidOverwrite && objects.has(key)) {
        return { ok: false, status: 409, code: 'FileAlreadyExists' };
      }
      const etag = md5Hex(body);
      const meta = {};
      if (options.meta && typeof options.meta === 'object') {
        for (const [mk, mv] of Object.entries(options.meta)) {
          const cleanKey = String(mk).toLowerCase().replace(/[^a-z0-9-]/g, '');
          if (cleanKey && mv !== undefined && mv !== null && String(mv) !== '') {
            meta[cleanKey] = String(mv);
          }
        }
      }
      objects.set(key, {
        body,
        contentType: options.contentType || 'application/json; charset=utf-8',
        etag,
        lastModified: new Date(now()).toISOString(),
        meta,
      });
      return { ok: true, status: 200, etag, bytes: body.length };
    },
    async getObject(key) {
      const item = objects.get(key);
      if (!item) return null;
      return {
        body: Buffer.from(item.body),
        text: item.body.toString('utf8'),
        contentLength: item.body.length,
        etag: item.etag,
        lastModified: item.lastModified,
        meta: { ...(item.meta || {}) },
      };
    },
    async headObject(key) {
      const item = objects.get(key);
      if (!item) return { exists: false };
      return {
        exists: true,
        contentLength: item.body.length,
        etag: item.etag,
        lastModified: item.lastModified,
        meta: { ...(item.meta || {}) },
      };
    },
    async listObjects(prefix, options = {}) {
      const maxKeys = Math.max(1, Math.min(1000, Number(options.maxKeys || 1000)));
      const marker = options.marker || '';
      const all = [...objects.entries()]
        .filter(([k]) => k.startsWith(prefix || '') && (!marker || k > marker))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const slice = all.slice(0, maxKeys);
      const isTruncated = maxKeys < all.length;
      return {
        items: slice.map(([key, item]) => ({
          key,
          lastModified: item.lastModified,
          size: item.body.length,
          etag: item.etag,
        })),
        isTruncated,
        nextMarker: isTruncated && slice.length > 0 ? slice[slice.length - 1][0] : null,
      };
    },
  };
}

module.exports = {
  cosEncode,
  encodeObjectPath,
  signCosRequest,
  parseListBucketXml,
  createCosClient,
  createMemoryCos,
};
