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

test('SCF accepts v3 (training types / goals / rest timer), rejects v3 fields smuggled into v1/v2 and bare v3', () => {
  const goal = {
    id: 'goal_1',
    trainingType: 'weighted',
    calcType: 'machine',
    unit: 'kg',
    weight: 60,
    setCount: 3,
    minValue: 8,
    maxValue: 12,
    status: 'active',
    startDate: '2026-12-21',
  };
  const v3Timer = { ...v1Payload('timer'), version: 3, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, theme: 'dark', restTimerEnabled: true } };
  const v3Goal = { ...v1Payload('goal'), version: 3, exercises: [{ ...v1Payload('goal').exercises[0], goals: [goal] }] };
  const v3Bodyweight = {
    ...v1Payload('bw'),
    version: 3,
    exercises: [{
      id: 'ex_bw', name: '俯卧撑', bodyPart: '胸', defaultCalcType: 'machine', defaultUnit: '次', createdAt: '2026-12-01', trainingType: 'bodyweight',
      logs: [{ id: 'l_bw', date: '2026-12-21', trainingType: 'bodyweight', entries: [{ id: 'e_bw', trainingType: 'bodyweight', reps: 15, feeling: 'good' }] }],
    }],
  };
  const v3Assisted = {
    ...v1Payload('as'),
    version: 3,
    exercises: [{
      id: 'ex_as', name: '辅助引体', bodyPart: '背', defaultCalcType: 'machine', defaultUnit: 'kg', createdAt: '2026-12-01', trainingType: 'assisted',
      logs: [{ id: 'l_as', date: '2026-12-21', trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 25, entries: [{ id: 'e_as', trainingType: 'assisted', calcType: 'machine', unit: 'kg', totalWeight: 25, reps: 8, feeling: 'good' }] }],
    }],
  };
  const v3Timed = {
    ...v1Payload('td'),
    version: 3,
    exercises: [{
      id: 'ex_td', name: '平板支撑', bodyPart: '腹', defaultCalcType: 'machine', defaultUnit: '秒', createdAt: '2026-12-01', trainingType: 'timed',
      logs: [{ id: 'l_td', date: '2026-12-21', trainingType: 'timed', entries: [{ id: 'e_td', trainingType: 'timed', durationSec: 65, feeling: 'good' }] }],
    }],
  };
  const v3BodyAndGoal = { ...v3Goal, bodyRecords: [{ date: '2026-12-21', weightKg: 75 }], settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, bodyGoal: 'fatLoss' } };

  for (const [name, obj] of Object.entries({ v3Timer, v3Goal, v3Bodyweight, v3Assisted, v3Timed, v3BodyAndGoal })) {
    const res = inspectBackupJson(JSON.stringify(obj));
    assert.equal(res.ok, true, `${name} should be accepted: ${res.error || ''}`);
    assert.equal(res.formatVersion, 3, name);
  }
  assert.equal(inspectBackupJson(JSON.stringify(v3Timer)).restTimerEnabled, true);

  const badCases = [
    // 裸 version 3（没有任何 v3 字段）
    { ...v1Payload('bare3'), version: 3 },
    // v1 / v2 夹带 v3 字段
    { ...v1Payload('smug1'), version: 1, settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, restTimerEnabled: true } },
    { ...v1Payload('smug2'), version: 2, exercises: [{ ...v1Payload('smug2').exercises[0], goals: [goal] }] },
    { ...v1Payload('smug3'), version: 2, exercises: [{ ...v1Payload('smug3').exercises[0], trainingType: 'bodyweight' }] },
    { ...v1Payload('smug4'), version: 2, exercises: [{ ...v1Payload('smug4').exercises[0], logs: [{ ...v1Payload('smug4').exercises[0].logs[0], trainingType: 'assisted' }] }] },
    // 结构错误
    { ...v3Timer, settings: { ...v3Timer.settings, restTimerEnabled: 'yes' } },
    { ...v3Goal, exercises: [{ ...v3Goal.exercises[0], goals: [{ ...goal, status: 'unknown' }] }] },
    { ...v3Goal, exercises: [{ ...v3Goal.exercises[0], goals: [{ ...goal, minValue: 0 }] }] },
    { ...v3DeclaredInvalid(), version: 4 },
  ];
  for (const item of badCases) {
    assert.equal(inspectBackupJson(JSON.stringify(item)).ok, false, JSON.stringify(item));
  }
  function v3DeclaredInvalid() {
    return v3Timer;
  }
});

test('SCF upload/restore/list roundtrips v3 goals + rest timer + training type and keeps v1 readable', async () => {
  const h = makeHarness();
  const alice = await h.loginAs('alice@qq.com');
  const goal = {
    id: 'goal_cloud_1', trainingType: 'weighted', calcType: 'machine', unit: 'kg', weight: 60,
    setCount: 3, minValue: 8, maxValue: 12, status: 'active', startDate: '2026-12-21',
  };
  const v3Obj = {
    ...v1Payload('cloud_v3'),
    version: 3,
    settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30, restTimerEnabled: true, theme: 'dark' },
    exercises: [{ ...v1Payload('cloud_v3').exercises[0], goals: [goal] }],
  };
  const v3Raw = JSON.stringify(v3Obj);
  const up = await h.call('POST', '/v1/backups', {
    cookie: alice.cookie,
    csrf: alice.csrf,
    body: { commitId: 'commit_v3_day1', contentSha256: sha256Hex(v3Raw), baseVersion: null, kind: 'auto', data: v3Raw },
  });
  assert.equal(up.status, 201);
  assert.equal(up.json.receipt.formatVersion, 3);
  const restored = await h.call('GET', `/v1/backups/${up.json.receipt.date}/${up.json.receipt.slot}`, { cookie: alice.cookie });
  assert.equal(restored.status, 200);
  const parsed = JSON.parse(restored.body);
  assert.equal(parsed.version, 3);
  assert.equal(parsed.settings.restTimerEnabled, true);
  assert.deepEqual(parsed.exercises[0].goals, [goal]);

  // 老快照仍可读取
  const v1Raw = JSON.stringify(v1Payload('cloud_v1_old'));
  assert.equal(inspectBackupJson(v1Raw).ok, true);
});
