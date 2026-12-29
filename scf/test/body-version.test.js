'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_LIMITS } = require('../lib/config');
const { createMemoryCos } = require('../lib/cos');
const { createApp } = require('../lib/app');
const { sha256Hex } = require('../lib/crypto');
const { createMemoryIpLimiter } = require('../lib/http');
const { inspectBackupJson, inspectV1BackupJson } = require('../lib/validation');

const ORIGIN = 'https://noxlb.github.io';

function makeHarness() {
  let currentNow = Date.parse('2026-12-21T10:00:00+08:00');
  const sentMails = [];
  const cos = createMemoryCos({ now: () => currentNow });
  const config = {
    cosBucket: 'iron-test-1250000000',
    cosRegion: 'ap-shanghai',
    allowedOrigins: [ORIGIN],
    invitedUsers: new Map([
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
    async sendMail({ to, text }) {
      const m = /(\d{6})/.exec(text);
      sentMails.push({ to, code: m ? m[1] : null });
      return { elapsedMs: 1 };
    },
  };
  const ipLimiter = createMemoryIpLimiter();
  const app = createApp({ config, cos, mailer, now: () => currentNow, ipLimiter });

  async function call(method, path, { body, cookie = '', csrf = '' } = {}) {
    const headers = { 'x-scf-remote-addr': '1.2.3.4', origin: ORIGIN };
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
    return {
      status: res.statusCode,
      headers: res.headers,
      body: res.body,
      json,
      cookiePair: setCookie ? setCookie.split(';')[0] : '',
    };
  }

  async function loginAs(email) {
    await call('POST', '/v1/auth/request-code', { body: { email } });
    const mail = sentMails[sentMails.length - 1];
    const ver = await call('POST', '/v1/auth/verify-code', { body: { email, code: mail.code } });
    assert.equal(ver.status, 200);
    return { cookie: ver.cookiePair, csrf: ver.json.csrfToken };
  }

  return {
    cos,
    call,
    loginAs,
    advance(ms) {
      currentNow += ms;
    },
  };
}

function v1Payload(tag = 'v1') {
  return {
    version: 1,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'light' },
    bodyParts: ['胸'],
    exercises: [
      {
        id: `ex_${tag}`,
        name: '卧推',
        bodyPart: '胸',
        defaultCalcType: 'barbell',
        defaultUnit: 'kg',
        createdAt: '2026-12-01',
        logs: [{ id: `log_${tag}`, date: '2026-12-21', calcType: 'barbell', unit: 'kg', baseWeight: 20, sideWeight: 10, totalWeight: 40 }],
      },
    ],
  };
}

test('inspectBackupJson accepts v1 and v2, preserves v1 shape and rejects v1 smuggling new fields', () => {
  assert.equal(typeof inspectV1BackupJson, 'function');
  const v1Text = JSON.stringify(v1Payload('a'));
  const v1 = inspectBackupJson(v1Text);
  assert.equal(v1.ok, true);
  assert.equal(v1.formatVersion, 1);
  assert.equal(v1.bodyRecordCount, 0);
  assert.equal(inspectV1BackupJson(v1Text).ok, true);

  const v2Obj = {
    ...v1Payload('b'),
    version: 2,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'fatLoss', theme: 'dark' },
    bodyRecords: [
      { date: '2026-12-10', weightKg: 75.2, waistCm: 84.1 },
      { date: '2026-12-15', waistCm: 83.0 },
    ],
  };
  const v2 = inspectBackupJson(JSON.stringify(v2Obj));
  assert.equal(v2.ok, true);
  assert.equal(v2.formatVersion, 2);
  assert.equal(v2.bodyRecordCount, 2);

  const smuggled = { ...v1Obj(), bodyRecords: [{ date: '2026-12-10', weightKg: 70 }] };
  assert.equal(inspectBackupJson(JSON.stringify(smuggled)).ok, false);
  function v1Obj() {
    return v1Payload('smuggle');
  }

  const badCases = [
    { ...v1Payload(), version: 3 },
    { ...v1Payload(), version: 1, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'muscleGain' } },
    { ...v2Obj, bodyRecords: [{ date: '2026-12-10', weightKg: 75 }, { date: '2026-12-10', waistCm: 80 }] },
    { ...v2Obj, bodyRecords: [{ date: '2026-02-30', weightKg: 75 }] },
    { ...v2Obj, bodyRecords: [{ date: '2026-12-10', weightKg: 74.25 }] },
    { ...v2Obj, bodyRecords: [{ date: '2026-12-10', weightKg: 20 }] },
    { ...v2Obj, bodyRecords: [{ date: '2026-12-10' }] },
    { ...v2Obj, settings: { ...v2Obj.settings, bodyGoal: 'unknown' } },
  ];
  for (const item of badCases) {
    assert.equal(inspectBackupJson(JSON.stringify(item)).ok, false, JSON.stringify(item));
  }
});

test('SCF upload/restore/list roundtrips v2 body records and keeps v1 snapshots readable for old clients', async () => {
  const h = makeHarness();
  const alice = await h.loginAs('alice@qq.com');

  const v1Raw = JSON.stringify(v1Payload('cloud_v1'));
  const up1 = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: {
      commitId: 'commit_v1_day1',
      contentSha256: sha256Hex(v1Raw),
      baseVersion: null,
      kind: 'manual',
      data: v1Raw,
    },
  });
  assert.equal(up1.status, 201);
  assert.equal(up1.json.receipt.formatVersion, 1);
  assert.equal(up1.json.receipt.bodyRecordCount, 0);

  // 同一用户次日上传 v2
  h.advance(24 * 60 * 60 * 1000 + 1000);
  const v2Obj = {
    ...v1Payload('cloud_v2'),
    version: 2,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'muscleGain', theme: 'dark' },
    bodyRecords: [{ date: '2026-12-22', weightKg: 76.4, waistCm: 83.8 }],
  };
  const v2Raw = JSON.stringify(v2Obj);
  const up2 = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: {
      commitId: 'commit_v2_day2',
      contentSha256: sha256Hex(v2Raw),
      baseVersion: up1.json.receipt.version,
      kind: 'manual',
      data: v2Raw,
    },
  });
  assert.equal(up2.status, 201);
  assert.equal(up2.json.receipt.formatVersion, 2);
  assert.equal(up2.json.receipt.bodyRecordCount, 1);

  const restored2 = await h.call(
    'GET',
    `/v1/backups/${up2.json.receipt.date}/${up2.json.receipt.slot}`,
    { cookie: alice.cookie },
  );
  assert.equal(restored2.status, 200);
  assert.deepEqual(JSON.parse(restored2.body), v2Obj);

  // 另一台 v1-only 旧客户端可正常恢复历史 v1 快照，且其 JSON 内不含新字段
  const restored1 = await h.call(
    'GET',
    `/v1/backups/${up1.json.receipt.date}/${up1.json.receipt.slot}`,
    { cookie: alice.cookie },
  );
  assert.equal(restored1.status, 200);
  const parsedOld = JSON.parse(restored1.body);
  assert.equal(parsedOld.version, 1);
  assert.equal(parsedOld.bodyRecords, undefined);

  // 不合法的 v2（重复日期）在云端落盘前拒绝，且不消耗备份额度
  const badRaw = JSON.stringify({
    ...v2Obj,
    bodyRecords: [
      { date: '2026-12-22', weightKg: 76 },
      { date: '2026-12-22', waistCm: 81 },
    ],
  });
  const bob = await h.loginAs('bob@qq.com');
  const badUp = await h.call('POST', '/v1/backups', {
    cookie: bob.cookie,
    csrf: bob.csrf,
    body: {
      commitId: 'commit_bad_v2_01',
      contentSha256: sha256Hex(badRaw),
      baseVersion: null,
      kind: 'manual',
      data: badRaw,
    },
  });
  assert.equal(badUp.status, 400);
  assert.equal(badUp.json.code, 'INVALID_BACKUP');
  const bobMeta = await h.call('GET', '/v1/backups/latest-meta', { cookie: bob.cookie });
  assert.equal(bobMeta.json.quota.dailyUsed, 0);

  // 历史列表回执带 bodyRecordCount / formatVersion 供新客户端预览展示，旧客户端忽略多余字段不受影响
  const list = await h.call('GET', '/v1/backups?limit=10', { cookie: alice.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.json.versions[0].bodyRecordCount, 1);
  assert.equal(list.json.versions[0].formatVersion, 2);
});
