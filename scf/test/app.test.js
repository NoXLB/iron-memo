'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_LIMITS } = require('../lib/config');
const { createMemoryCos } = require('../lib/cos');
const { createApp } = require('../lib/app');
const { sha256Hex } = require('../lib/crypto');
const { createMemoryIpLimiter } = require('../lib/http');

const ORIGIN = 'https://noxlb.github.io';

function makeHarness({ initialNow = Date.parse('2026-12-21T10:00:00+08:00'), invited } = {}) {
  let currentNow = initialNow;
  const sentMails = [];
  const cos = createMemoryCos({ now: () => currentNow });
  const config = {
    cosBucket: 'iron-test-1250000000',
    cosRegion: 'ap-shanghai',
    allowedOrigins: [ORIGIN],
    invitedUsers:
      invited ||
      new Map([
        ['alice@qq.com', 'u_alice'],
        ['bob@qq.com', 'u_bob'],
      ]),
    authSecret: '0123456789abcdef0123456789abcdef0123456789abcdef',
    cookieName: 'im_session',
    cookieSecure: true,
    cookiePartitioned: true,
    limits: { ...DEFAULT_LIMITS },
  };
  const mailer = {
    async sendMail({ to, subject, text }) {
      const m = /(\d{6})/.exec(text);
      sentMails.push({ to, subject, text, code: m ? m[1] : null, at: currentNow });
      return { elapsedMs: 1 };
    },
  };
  const ipLimiter = createMemoryIpLimiter();
  const app = createApp({ config, cos, mailer, now: () => currentNow, ipLimiter });

  async function call(method, path, { body, origin = ORIGIN, cookie = '', csrf = '', ip = '1.2.3.4' } = {}) {
    const headers = { 'x-scf-remote-addr': ip };
    if (origin) headers.origin = origin;
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.handleRequest({
      httpMethod: method,
      path,
      headers,
      body: body !== undefined ? JSON.stringify(body) : '',
      isBase64Encoded: false,
    });
    let json = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    const setCookie = res.headers['Set-Cookie'] || '';
    const cookiePair = setCookie ? setCookie.split(';')[0] : '';
    return { status: res.statusCode, headers: res.headers, body: res.body, json, setCookie, cookiePair };
  }

  async function loginAs(email) {
    const reqRes = await call('POST', '/v1/auth/request-code', { body: { email } });
    assert.equal(reqRes.status, 200);
    const mail = sentMails[sentMails.length - 1];
    assert.equal(mail.to, email);
    const verRes = await call('POST', '/v1/auth/verify-code', { body: { email, code: mail.code } });
    assert.equal(verRes.status, 200);
    return {
      cookie: verRes.cookiePair,
      csrf: verRes.json.csrfToken,
      userId: verRes.json.userId,
      absoluteExpiresAt: verRes.json.absoluteExpiresAt,
    };
  }

  return {
    app,
    cos,
    config,
    sentMails,
    call,
    loginAs,
    advance(ms) {
      currentNow += ms;
    },
    setNow(ms) {
      currentNow = ms;
    },
  };
}

function makeSampleV1(tag = '1') {
  return JSON.stringify({
    version: 1,
    exportedAt: '2026-12-21T02:00:00.000Z',
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'light' },
    bodyParts: ['胸'],
    exercises: [
      {
        id: 'ex_1',
        name: `卧推-${tag}`,
        bodyPart: '胸',
        defaultCalcType: 'barbell',
        defaultUnit: 'kg',
        createdAt: '2026-12-01',
        logs: [{ id: 'log_1', date: '2026-12-21', calcType: 'barbell', unit: 'kg', baseWeight: 20, sideWeight: 15, totalWeight: 50 }],
      },
    ],
  });
}

test('CORS preflight allows exact origin and rejects unknown origins', async () => {
  const h = makeHarness();
  const ok = await h.call('OPTIONS', '/v1/probe', { origin: ORIGIN });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['Access-Control-Allow-Origin'], ORIGIN);
  assert.equal(ok.headers['Access-Control-Allow-Credentials'], 'true');

  const bad = await h.call('OPTIONS', '/v1/probe', { origin: 'https://evil.example.com' });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers['Access-Control-Allow-Origin'], undefined);

  const postBad = await h.call('POST', '/v1/auth/request-code', {
    origin: 'https://evil.example.com',
    body: { email: 'alice@qq.com' },
  });
  assert.equal(postBad.status, 403);
});

test('probe cookie sets HttpOnly; Secure; SameSite=None; Partitioned and echoes back', async () => {
  const h = makeHarness();
  const setRes = await h.call('POST', '/v1/probe/cookie');
  assert.equal(setRes.status, 200);
  assert.match(setRes.setCookie, /HttpOnly/);
  assert.match(setRes.setCookie, /Secure/);
  assert.match(setRes.setCookie, /SameSite=None/);
  assert.match(setRes.setCookie, /Partitioned/);

  const echo = await h.call('GET', '/v1/probe', { cookie: setRes.cookiePair });
  assert.equal(echo.status, 200);
  assert.equal(echo.json.hasProbeCookie, true);
  assert.equal(echo.json.originMatched, true);
});

test('OTP rejects non-invited email silently, enforces cooldown, daily limit, resend invalidation, and lock', async () => {
  const h = makeHarness();

  // Unknown email returns same generic message without sending mail.
  const unknown = await h.call('POST', '/v1/auth/request-code', { body: { email: 'stranger@qq.com' } });
  assert.equal(unknown.status, 200);
  assert.equal(h.sentMails.length, 0);

  // First send succeeds; immediate second send is suppressed by 60s cooldown.
  const s1 = await h.call('POST', '/v1/auth/request-code', { body: { email: 'alice@qq.com' } });
  assert.equal(s1.status, 200);
  assert.equal(s1.json.message, unknown.json.message);
  assert.equal(h.sentMails.length, 1);
  const firstCode = h.sentMails[0].code;

  const sCooldown = await h.call('POST', '/v1/auth/request-code', { body: { email: 'alice@qq.com' } });
  assert.equal(sCooldown.status, 200);
  assert.equal(h.sentMails.length, 1);

  // After 61s, resend succeeds and invalidates old code.
  h.advance(61_000);
  await h.call('POST', '/v1/auth/request-code', { body: { email: 'alice@qq.com' } });
  assert.equal(h.sentMails.length, 2);
  const secondCode = h.sentMails[1].code;

  if (firstCode !== secondCode) {
    const oldTry = await h.call('POST', '/v1/auth/verify-code', {
      body: { email: 'alice@qq.com', code: firstCode },
    });
    assert.equal(oldTry.status, 401);
  }

  // Wrong code 5 times locks out even the correct code afterward.
  const wrongCode = secondCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) {
    const bad = await h.call('POST', '/v1/auth/verify-code', {
      body: { email: 'alice@qq.com', code: wrongCode },
    });
    assert.equal(bad.status, 401);
  }
  const locked = await h.call('POST', '/v1/auth/verify-code', {
    body: { email: 'alice@qq.com', code: secondCode },
  });
  assert.equal(locked.status, 401);

  // Daily send cap: 5 sends max per email per Beijing day.
  for (let i = 0; i < 5; i += 1) {
    h.advance(61_000);
    await h.call('POST', '/v1/auth/request-code', { body: { email: 'alice@qq.com' } });
  }
  assert.equal(h.sentMails.length, 5);
});

test('concurrent OTP verify guarantees strictly one session', async () => {
  const h = makeHarness();
  await h.call('POST', '/v1/auth/request-code', { body: { email: 'alice@qq.com' } });
  const code = h.sentMails[0].code;

  const [r1, r2] = await Promise.all([
    h.call('POST', '/v1/auth/verify-code', { body: { email: 'alice@qq.com', code } }),
    h.call('POST', '/v1/auth/verify-code', { body: { email: 'alice@qq.com', code } }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 401]);
});

test('session rotation, 90d cap, logout-all isolation, CSRF, and email removal revocation', async () => {
  const h = makeHarness();
  const alice1 = await h.loginAs('alice@qq.com');
  h.advance(61_000);
  const alice2 = await h.loginAs('alice@qq.com');
  const bob = await h.loginAs('bob@qq.com');

  // Missing CSRF fails on mutations.
  const noCsrf = await h.call('POST', '/v1/auth/refresh', { cookie: alice1.cookie });
  assert.equal(noCsrf.status, 403);

  // Refresh rotates session and revokes old one, keeping original 90d absolute cap.
  h.advance(25 * 24 * 60 * 60 * 1000);
  const ref = await h.call('POST', '/v1/auth/refresh', { cookie: alice1.cookie, csrf: alice1.csrf });
  assert.equal(ref.status, 200);
  assert.equal(ref.json.absoluteExpiresAt, alice1.absoluteExpiresAt);
  const oldCheck = await h.call('GET', '/v1/auth/session', { cookie: alice1.cookie });
  assert.equal(oldCheck.status, 401);

  // Even after refreshing at day 25, Bob's session still expires after original 90d absolute cap.
  const bobRef = await h.call('POST', '/v1/auth/refresh', { cookie: bob.cookie, csrf: bob.csrf });
  assert.equal(bobRef.status, 200);
  assert.equal(bobRef.json.absoluteExpiresAt, bob.absoluteExpiresAt);
  h.advance(66 * 24 * 60 * 60 * 1000);
  assert.equal((await h.call('GET', '/v1/auth/session', { cookie: bobRef.cookiePair })).status, 401);

  // Reset Bob by logging in again before checking logout-all isolation and allowlist removal.
  const bob2 = await h.loginAs('bob@qq.com');
  const alice3 = await h.loginAs('alice@qq.com');
  h.advance(61_000);
  const alice4 = await h.loginAs('alice@qq.com');

  // logout-all revokes all Alice sessions without affecting Bob.
  const outAll = await h.call('POST', '/v1/auth/logout-all', { cookie: alice3.cookie, csrf: alice3.csrf });
  assert.equal(outAll.status, 200);
  assert.equal((await h.call('GET', '/v1/auth/session', { cookie: alice3.cookie })).status, 401);
  assert.equal((await h.call('GET', '/v1/auth/session', { cookie: alice4.cookie })).status, 401);
  assert.equal((await h.call('GET', '/v1/auth/session', { cookie: bob2.cookie })).status, 200);

  // Removing Bob's email from allowlist immediately kills Bob's session.
  h.config.invitedUsers.delete('bob@qq.com');
  assert.equal((await h.call('GET', '/v1/auth/session', { cookie: bob2.cookie })).status, 401);
});

test('daily split quotas: concurrent race, idempotency across midnight, two-user isolation, zero attempt writes on over-quota, and 5/day restore cap', async () => {
  const h = makeHarness({ initialNow: Date.parse('2026-12-21T23:50:40+08:00') });
  const alice1 = await h.loginAs('alice@qq.com');
  h.advance(61_000);
  const alice2 = await h.loginAs('alice@qq.com');
  const bob = await h.loginAs('bob@qq.com');

  const upload = async (session, tag, commitId, baseVersion = null, kind = 'auto') => {
    const data = makeSampleV1(tag);
    return h.call('POST', '/v1/backups', {
      cookie: session.cookie,
      csrf: session.csrf,
      body: { commitId, contentSha256: sha256Hex(data), baseVersion, kind, data },
    });
  };

  // Two sessions of same account racing on 2026-12-21/01 -> strictly 1 wins, 1 conflicts/429.
  const [race1, race2] = await Promise.all([
    upload(alice1, 'raceA', 'commit_race_a'),
    upload(alice2, 'raceB', 'commit_race_b'),
  ]);
  const raceStatuses = [race1.status, race2.status].sort();
  assert.equal(raceStatuses[0], 201);
  assert.ok([409, 429].includes(raceStatuses[1]));
  const winner = race1.status === 201 ? race1 : race2;
  const winTag = race1.status === 201 ? 'raceA' : 'raceB';
  const winCommit = race1.status === 201 ? 'commit_race_a' : 'commit_race_b';
  const v1 = winner.json.receipt.version;
  assert.equal(v1, '2026-12-21/01');

  let latest = v1;
  for (const [idx, kind] of ['manual', 'manual', 'protect', 'auto', 'auto', 'auto'].entries()) {
    h.advance(31_000);
    if (idx === 2) {
      const extra = await upload(alice2, 'extra', 'commit_extra_manual', latest, 'manual');
      assert.equal(extra.json.code, 'DAILY_LIMIT');
    }
    const saved = await upload(alice2, 'item' + idx, 'commit_item_' + idx, latest, kind);
    assert.equal(saved.status, 201);
    latest = saved.json.receipt.version;
  }
  assert.equal(latest, '2026-12-21/07');
  const summary = await h.call('GET', '/v1/backups/latest-meta', { cookie: alice1.cookie });
  assert.equal(summary.json.quota.autoUsed, 5);
  assert.equal(summary.json.quota.manualUsed, 2);

  // Count attempt markers after race, then verify over-quota rejects write ZERO new attempt markers!
  const attemptsBefore = (await h.cos.listObjects('auth/upload-attempts/u_alice/')).items.length;
  for (const kind of ['auto', 'manual', 'protect']) {
    const over = await upload(alice1, `over_${kind}`, `commit_over_${kind}`, v1, kind);
    assert.equal(over.status, 429);
    assert.equal(over.json.code, 'DAILY_LIMIT');
    assert.ok(Number(over.headers['Retry-After']) >= 1);
  }
  const fakeKind = await upload(alice1, 'badkind', 'commit_bad_kind', null, 'conflict');
  assert.equal(fakeKind.status, 400);
  const attemptsAfter = (await h.cos.listObjects('auth/upload-attempts/u_alice/')).items.length;
  assert.equal(attemptsAfter, attemptsBefore);

  // Bob's quota is independent on 2026-12-21.
  const bobDay1 = await upload(bob, 'bob1', 'commit_bob_01');
  assert.equal(bobDay1.status, 201);
  assert.equal(bobDay1.json.receipt.version, '2026-12-21/01');

  // Cross Beijing midnight (00:01 on 2026-12-22): idempotent retry of yesterday's commit returns 200 without using today's quota!
  h.setNow(Date.parse('2026-12-22T00:01:00+08:00'));
  const retryYesterday = await upload(alice1, winTag, winCommit);
  assert.equal(retryYesterday.status, 200);
  assert.equal(retryYesterday.json.idempotent, true);
  assert.equal(retryYesterday.json.receipt.version, v1);

  // Stale baseVersion on new day is rejected with 409 VERSION_CONFLICT.
  const stale = await upload(alice1, 'stale', 'commit_stale_01', null);
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'VERSION_CONFLICT');

  // Valid upload on 2026-12-22 succeeds as 2026-12-22/01.
  const aliceDay2 = await upload(alice1, 'day2', 'commit_day2_01', latest);
  assert.equal(aliceDay2.status, 201);
  assert.equal(aliceDay2.json.receipt.version, '2026-12-22/01');

  // Metadata-only listing does not inline snapshot content and is isolated per user.
  const aliceList = await h.call('GET', '/v1/backups', { cookie: alice1.cookie });
  assert.equal(aliceList.status, 200);
  assert.equal(aliceList.json.versions.length, 8);
  assert.equal(aliceList.json.versions[0].exercises, undefined);
  assert.equal(aliceList.json.quota.dailyLimit, 7);
  assert.equal(aliceList.json.quota.dailyUsed, 1);

  const bobList = await h.call('GET', '/v1/backups', { cookie: bob.cookie });
  assert.equal(bobList.json.versions.length, 1);
  assert.equal((await h.call('GET', '/v1/backups/2026-12-22/01', { cookie: bob.cookie })).status, 404);

  // Daily full restore cap: 5 allowed, 6th returns 429.
  for (let i = 0; i < 5; i += 1) {
    const r = await h.call('GET', '/v1/backups/2026-12-22/01', { cookie: alice1.cookie });
    assert.equal(r.status, 200);
    assert.equal(r.headers['X-Backup-Version'], '2026-12-22/01');
    assert.equal(JSON.parse(r.body).version, 1);
  }
  assert.equal((await h.call('GET', '/v1/backups/2026-12-22/01', { cookie: alice1.cookie })).status, 429);
});

test('migration day with legacy 02.json allows new writes while keeping legacy files readable', async () => {
  const h = makeHarness();
  const alice = await h.loginAs('alice@qq.com');
  await h.cos.putObject('backups/u_alice/snaps/2026-12-21/02.json', makeSampleV1('legacy02'), {
    forbidOverwrite: true,
  });
  const data = makeSampleV1('new');
  const migrated = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_mig_01', contentSha256: sha256Hex(data), baseVersion: '2026-12-21/02', data },
  });
  assert.equal(migrated.status, 201);
  assert.equal(migrated.json.receipt.version, '2026-12-21/03');
  assert.equal((await h.call('GET', '/v1/backups/2026-12-21/02', { cookie: alice.cookie })).status, 200);
});

test('reconcile repairs missing receipts via HEAD custom metadata and falls back for legacy snapshots', async () => {
  const h = makeHarness();
  const alice = await h.loginAs('alice@qq.com');
  const payload = makeSampleV1('healed');
  const sha = sha256Hex(payload);

  // Snapshot exists with x-cos-meta-* headers, but meta/ and commits/ failed earlier.
  await h.cos.putObject('backups/u_alice/snaps/2026-12-21/01.json', payload, {
    forbidOverwrite: true,
    meta: { 'commit-id': 'commit_heal_01', sha256: sha },
  });

  // Track whether GET on snaps/ was avoided (HEAD custom metadata fast path).
  const origGet = h.cos.getObject.bind(h.cos);
  let snapDownloads = 0;
  h.cos.getObject = async (key) => {
    if (key.includes('/snaps/')) snapDownloads += 1;
    return origGet(key);
  };

  const rec = await h.call('POST', '/v1/backups/reconcile', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_heal_01', contentSha256: sha, targetDate: '2026-12-21' },
  });
  assert.equal(rec.status, 200);
  assert.equal(rec.json.found, true);
  assert.equal(rec.json.repaired, true);
  assert.equal(rec.json.receipt.version, '2026-12-21/01');
  assert.equal(snapDownloads, 0);
  assert.equal((await h.cos.headObject('backups/u_alice/commits/commit_heal_01.json')).exists, true);

  // Retry of upload also returns idempotent 200 without creating a second file.
  const retry = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_heal_01', contentSha256: sha, baseVersion: null, data: payload },
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.json.idempotent, true);

  // Legacy snapshot lacking custom metadata: falls back to GET + SHA-256 verify.
  const legacyPayload = makeSampleV1('legacy');
  const legacySha = sha256Hex(legacyPayload);
  await h.cos.putObject('backups/u_alice/snaps/2026-12-20/01.json', legacyPayload, {
    forbidOverwrite: true,
  });
  const legacyRec = await h.call('POST', '/v1/backups/reconcile', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_legacy_01', contentSha256: legacySha, targetDate: '2026-12-20' },
  });
  assert.equal(legacyRec.status, 200);
  assert.equal(legacyRec.json.found, true);
  assert.equal(legacyRec.json.repaired, true);
  assert.equal(snapDownloads, 1);
});

test('rolling 30s 3-attempt limit applies across midnight when quota remains and rejects >3 MiB payloads', async () => {
  const h = makeHarness({ initialNow: Date.parse('2026-12-21T23:59:43+08:00') });
  const alice = await h.loginAs('alice@qq.com');

  const big = JSON.stringify({
    version: 1,
    bodyParts: ['胸'],
    exercises: [{ id: 'e1', name: 'x'.repeat(3 * 1024 * 1024 + 10), bodyPart: '胸', logs: [] }],
  });
  const tooBig = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_big_01', contentSha256: sha256Hex(big), baseVersion: null, data: big },
  });
  assert.equal(tooBig.status, 413);

  // Seed one snapshot from 2026-12-20 so stale baseVersion fails BEFORE claiming today's slot.
  await h.cos.putObject('backups/u_alice/snaps/2026-12-20/01.json', makeSampleV1('base'), {
    forbidOverwrite: true,
  });
  const badAttempt = async (id) => {
    const data = makeSampleV1(id);
    return h.call('POST', '/v1/backups', {
      cookie: alice.cookie,
      csrf: alice.csrf,
      body: { commitId: `commit_try_${id}`, contentSha256: sha256Hex(data), baseVersion: null, data },
    });
  };
  assert.equal((await badAttempt('01')).status, 409);
  h.advance(6_000);
  assert.equal((await badAttempt('02')).status, 409);
  h.advance(6_000);
  assert.equal((await badAttempt('03')).status, 409);
  h.advance(6_000); // 2026-12-22T00:00:01+08:00
  const limited = await badAttempt('04');
  assert.equal(limited.status, 429);
  assert.equal(limited.json.code, 'RATE_LIMITED');
  assert.ok(Number(limited.headers['Retry-After']) >= 1);

  // Earlier failed attempts did NOT consume daily quota; once window clears, valid save succeeds!
  h.advance(13_000);
  const okData = makeSampleV1('good');
  const ok = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_good_01', contentSha256: sha256Hex(okData), baseVersion: '2026-12-20/01', data: okData },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.receipt.version, '2026-12-22/01');
});

test('metadata listing falls back safely when sidecar meta object is missing', async () => {
  const h = makeHarness();
  const alice = await h.loginAs('alice@qq.com');
  await h.cos.putObject('backups/u_alice/snaps/2026-12-21/01.json', makeSampleV1('only-snap'), {
    forbidOverwrite: true,
  });
  const list = await h.call('GET', '/v1/backups', { cookie: alice.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.json.versions[0].version, '2026-12-21/01');
  assert.equal(list.json.versions[0].metaMissing, true);
});
