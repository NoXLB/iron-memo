'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { parseAllowedOrigins, parseInvitedUsers, DEFAULT_LIMITS } = require('./lib/config');
const { createMemoryCos } = require('./lib/cos');
const { createApp } = require('./lib/app');

const port = Number(process.env.DEV_PORT || 8787);
const allowedOrigins = parseAllowedOrigins(
  process.env.ALLOWED_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173',
);
const invitedUsers = parseInvitedUsers(
  process.env.INVITED_USERS_JSON || JSON.stringify({ 'test@qq.com': 'u_test' }),
);

const config = {
  cosBucket: 'local-memory-000000',
  cosRegion: 'ap-shanghai',
  allowedOrigins,
  invitedUsers,
  authSecret: process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex'),
  cookieName: 'im_session',
  cookieSecure: false,
  cookiePartitioned: false,
  limits: { ...DEFAULT_LIMITS },
};

const cos = createMemoryCos();
const mailer = {
  async sendMail({ to, subject, text }) {
    console.log('\n[DEV MOCK MAIL]', { to, subject });
    console.log(text);
    return { elapsedMs: 1 };
  },
};

const app = createApp({ config, cos, mailer });

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const bodyBuffer = Buffer.concat(chunks);
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const queryString = {};
    for (const [k, v] of urlObj.searchParams.entries()) {
      queryString[k] = v;
    }
    const event = {
      httpMethod: req.method,
      path: urlObj.pathname,
      queryString,
      headers: { ...req.headers, 'x-scf-remote-addr': req.socket.remoteAddress || '127.0.0.1' },
      body: bodyBuffer.toString('utf8'),
      isBase64Encoded: false,
    };
    const result = await app.handleRequest(event);
    res.writeHead(result.statusCode, result.headers || {});
    res.end(result.body || '');
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Iron Memo SCF local dev server listening on http://127.0.0.1:${port}`);
  console.log('Allowed origins:', allowedOrigins.join(', '));
  console.log('Invited users:', [...invitedUsers.entries()].map(([e, u]) => `${e} -> ${u}`).join(', '));
  console.log('NOTE: Uses in-memory COS + mock console mailer. For local testing only.');
});
