'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCosClient, parseListBucketXml, signCosRequest } = require('../lib/cos');
const { createSmtpMailer, formatOtpEmail } = require('../lib/smtp');
const { md5Hex } = require('../lib/crypto');

test('signCosRequest produces valid q-sign-algorithm=sha1 header with sorted headers and params', () => {
  const auth = signCosRequest({
    method: 'PUT',
    pathname: '/backups/u_alice/snaps/2026-12-21/01.json',
    query: {},
    headers: {
      Host: 'demo-1250000000.cos.ap-shanghai.myqcloud.com',
      'X-Cos-Forbid-Overwrite': 'true',
      'x-cos-security-token': 'tok-123',
      'Content-Type': 'application/json; charset=utf-8',
    },
    secretId: 'AKIDTEST',
    secretKey: 'SECRETKEYTEST',
    nowSec: 1700000000,
  });
  assert.match(auth, /^q-sign-algorithm=sha1&/);
  assert.match(auth, /q-ak=AKIDTEST&/);
  assert.match(auth, /q-header-list=content-type;host;x-cos-forbid-overwrite;x-cos-security-token&/);
  assert.match(auth, /q-signature=[0-9a-f]{40}$/);
});

test('parseListBucketXml unescapes entities and reads COS marker pagination fields', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <ListBucketResult>
    <IsTruncated>true</IsTruncated>
    <NextMarker>backups/u_1/snaps/2026-12-21/01&amp;a.json</NextMarker>
    <Contents>
      <Key>backups/u_1/snaps/2026-12-21/01.json</Key>
      <LastModified>2026-12-21T10:00:00.000Z</LastModified>
      <ETag>&quot;abc123&quot;</ETag>
      <Size>42</Size>
    </Contents>
  </ListBucketResult>`;
  const res = parseListBucketXml(xml);
  assert.equal(res.isTruncated, true);
  assert.equal(res.nextMarker, 'backups/u_1/snaps/2026-12-21/01&a.json');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].etag, 'abc123');
  assert.equal(res.items[0].size, 42);
});

test('createCosClient omits deleteObject, forwards CAM session token, and maps 409', async () => {
  const calls = [];
  const cos = createCosClient({
    bucket: 'iron-1250000000',
    region: 'ap-shanghai',
    getCredentials: () => ({
      secretId: 'id-1',
      secretKey: 'key-1',
      sessionToken: 'cam-token-1',
    }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init.method === 'PUT') {
        return new Response('', { status: 409 });
      }
      if (init.method === 'HEAD') {
        return new Response('', {
          status: 200,
          headers: { 'content-length': '2', etag: `"${md5Hex('{}')}"` },
        });
      }
      return new Response('{}', { status: 200, headers: { etag: `"${md5Hex('{}')}"` } });
    },
  });

  assert.equal(cos.deleteObject, undefined);

  const put = await cos.putObject('backups/u_a/snaps/2026-12-21/01.json', '{}', {
    forbidOverwrite: true,
    meta: { 'commit-id': 'commit_12345', sha256: 'abc' },
  });
  assert.deepEqual(put, { ok: false, status: 409, code: 'FileAlreadyExists' });
  assert.equal(calls[0].init.headers['x-cos-forbid-overwrite'], 'true');
  assert.equal(calls[0].init.headers['x-cos-security-token'], 'cam-token-1');
  assert.equal(calls[0].init.headers['x-cos-meta-commit-id'], 'commit_12345');
  assert.equal(calls[0].init.headers['x-cos-meta-sha256'], 'abc');

  const head = await cos.headObject('backups/u_a/snaps/2026-12-21/01.json');
  assert.equal(head.exists, true);
  assert.equal(head.contentLength, 2);
});

function createFakeSmtpSocket({ rejectAuth = false } = {}) {
  const sock = new EventEmitter();
  const received = [];
  let inData = false;
  let step = 0;

  sock.destroy = () => {
    sock.destroyed = true;
  };
  sock.write = (chunk) => {
    const str = String(chunk);
    received.push(str);
    setImmediate(() => {
      if (inData) {
        if (str.includes('\r\n.\r\n')) {
          inData = false;
          sock.emit('data', Buffer.from('250 OK queued\r\n'));
        }
        return;
      }
      step += 1;
      if (step === 1) {
        sock.emit('data', Buffer.from('250-smtp.qq.com\r\n250 AUTH LOGIN\r\n'));
      } else if (step === 2) {
        sock.emit('data', Buffer.from('334 VXNlcm5hbWU6\r\n'));
      } else if (step === 3) {
        sock.emit('data', Buffer.from('334 UGFzc3dvcmQ6\r\n'));
      } else if (step === 4) {
        sock.emit('data', Buffer.from(rejectAuth ? '535 Login fail\r\n' : '235 Auth ok\r\n'));
      } else if (step === 5) {
        sock.emit('data', Buffer.from('250 Ok\r\n'));
      } else if (step === 6) {
        sock.emit('data', Buffer.from('250 Ok\r\n'));
      } else if (step === 7) {
        inData = true;
        sock.emit('data', Buffer.from('354 End data with <CR><LF>.<CR><LF>\r\n'));
      }
    });
  };
  setImmediate(() => sock.emit('data', Buffer.from('220 smtp.qq.com ESMTP ready\r\n')));
  return { sock, received };
}

test('createSmtpMailer completes SMTPS AUTH LOGIN flow and encodes UTF-8 content', async () => {
  const { sock, received } = createFakeSmtpSocket();
  const mailer = createSmtpMailer({
    user: 'sender@qq.com',
    pass: 'super-secret-auth-code',
    connectImpl: () => sock,
    timeoutMs: 2000,
  });
  const mail = formatOtpEmail('654321');
  const res = await mailer.sendMail({ to: 'alice@qq.com', subject: mail.subject, text: mail.text });
  assert.ok(res.elapsedMs >= 0);
  const full = received.join('');
  assert.ok(full.includes('AUTH LOGIN\r\n'));
  assert.ok(full.includes(Buffer.from('sender@qq.com').toString('base64')));
  assert.ok(full.includes(Buffer.from('super-secret-auth-code').toString('base64')));
  assert.ok(full.includes('=?UTF-8?B?'));
  assert.ok(full.includes('Content-Transfer-Encoding: base64'));
  assert.ok(sock.destroyed);
});

test('createSmtpMailer never leaks password or recipient on auth rejection', async () => {
  const { sock } = createFakeSmtpSocket({ rejectAuth: true });
  const mailer = createSmtpMailer({
    user: 'sender@qq.com',
    pass: 'TOP_SECRET_AUTH_CODE',
    connectImpl: () => sock,
    timeoutMs: 2000,
  });
  await assert.rejects(
    () => mailer.sendMail({ to: 'alice@qq.com', subject: 'hi', text: '123456' }),
    (err) => {
      assert.match(err.message, /535/);
      assert.ok(!err.message.includes('TOP_SECRET_AUTH_CODE'));
      assert.ok(!err.message.includes('alice@qq.com'));
      assert.ok(!err.message.includes('123456'));
      return true;
    },
  );
});
