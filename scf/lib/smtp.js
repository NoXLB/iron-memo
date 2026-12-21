'use strict';

const tls = require('node:tls');
const crypto = require('node:crypto');

function encodeMimeHeaderUtf8(text) {
  return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`;
}

function wrapBase64(base64Str, lineLen = 76) {
  const out = [];
  for (let i = 0; i < base64Str.length; i += lineLen) {
    out.push(base64Str.slice(i, i + lineLen));
  }
  return out.join('\r\n');
}

function buildMimeMessage({ from, to, subject, textBody, date = new Date() }) {
  const domain = String(from).split('@')[1] || 'iron-memo.local';
  const messageId = `<${crypto.randomBytes(12).toString('hex')}@${domain}>`;
  const encodedBody = wrapBase64(Buffer.from(String(textBody), 'utf8').toString('base64'));
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeMimeHeaderUtf8(subject)}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
    '',
  ].join('\r\n');
}

/**
 * Minimal strict SMTPS client (TLS implicit, port 465) compatible with smtp.qq.com:465.
 * Never includes credentials, recipient addresses, or email body in thrown errors.
 */
function createSmtpMailer({
  host = 'smtp.qq.com',
  port = 465,
  user,
  pass,
  timeoutMs = 4000,
  connectImpl = tls.connect,
}) {
  async function sendMail({ to, subject, text }) {
    const startMs = Date.now();
    const message = buildMimeMessage({ from: user, to, subject, textBody: text });

    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      let waiting = null;
      let timer = null;
      let socket = null;

      const finish = (err, result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (socket) socket.destroy();
        if (err) reject(err);
        else resolve(result);
      };

      const failIfBufferComplete = () => {
        if (!waiting) return;
        let idx;
        while ((idx = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          waiting.lines.push(line);
          if (/^\d{3} /.test(line)) {
            const code = Number(line.slice(0, 3));
            const current = waiting;
            waiting = null;
            current.resolve({ code, lastLine: line });
            return;
          }
        }
      };

      const readReply = () =>
        new Promise((res, rej) => {
          waiting = { lines: [], resolve: res, reject: rej };
          failIfBufferComplete();
        });

      const sendCommand = async (cmd, expectedCodes) => {
        socket.write(`${cmd}\r\n`);
        const reply = await readReply();
        if (!expectedCodes.includes(reply.code)) {
          throw new Error(`SMTP command rejected with code ${reply.code}`);
        }
        return reply;
      };

      timer = setTimeout(() => {
        finish(new Error('SMTP connection timed out'));
      }, timeoutMs);

      try {
        socket = connectImpl({ host, port, servername: host });
      } catch {
        finish(new Error('SMTP socket init failed'));
        return;
      }

      socket.on('error', () => {
        finish(new Error('SMTP socket error'));
      });
      socket.on('close', () => {
        if (!settled) {
          finish(new Error('SMTP connection closed unexpectedly'));
        }
      });
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        failIfBufferComplete();
      });

      (async () => {
        const greet = await readReply();
        if (greet.code !== 220) {
          throw new Error(`SMTP greeting rejected with code ${greet.code}`);
        }
        await sendCommand('EHLO iron-memo.local', [250]);
        await sendCommand('AUTH LOGIN', [334]);
        await sendCommand(Buffer.from(user, 'utf8').toString('base64'), [334]);
        await sendCommand(Buffer.from(pass, 'utf8').toString('base64'), [235]);
        await sendCommand(`MAIL FROM:<${user}>`, [250]);
        await sendCommand(`RCPT TO:<${to}>`, [250, 251]);
        await sendCommand('DATA', [354]);
        // Base64 lines contain no leading dots; still terminate strictly with CRLF.CRLF.
        socket.write(`${message}.\r\n`);
        const dataReply = await readReply();
        if (dataReply.code !== 250) {
          throw new Error(`SMTP DATA rejected with code ${dataReply.code}`);
        }
        try {
          socket.write('QUIT\r\n');
        } catch {
          // Ignore QUIT write error after accepted DATA.
        }
        finish(null, { elapsedMs: Date.now() - startMs });
      })().catch((err) => finish(err));
    });
  }

  return { sendMail };
}

function formatOtpEmail(code) {
  return {
    subject: 'Iron Memo 登录验证码',
    text: [
      `你的 Iron Memo 备份登录验证码是：${code}`,
      '',
      '验证码 5 分钟内有效，仅可使用一次。',
      '若非本人操作，请忽略本邮件。',
    ].join('\n'),
  };
}

module.exports = {
  encodeMimeHeaderUtf8,
  buildMimeMessage,
  createSmtpMailer,
  formatOtpEmail,
};
