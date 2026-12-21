'use strict';

const { loadConfig } = require('./lib/config');
const { createCosClient } = require('./lib/cos');
const { createSmtpMailer } = require('./lib/smtp');
const { createApp } = require('./lib/app');
const { createMemoryIpLimiter } = require('./lib/http');

const ipLimiter = createMemoryIpLimiter();
let cachedApp = null;

function getApp() {
  if (cachedApp) return cachedApp;
  const config = loadConfig(process.env);
  const cos = createCosClient({
    bucket: config.cosBucket,
    region: config.cosRegion,
    getCredentials: config.getCredentials,
  });
  const mailer = createSmtpMailer({
    host: config.smtpHost,
    port: config.smtpPort,
    user: config.smtpUser,
    pass: config.smtpPass,
    timeoutMs: config.smtpTimeoutMs,
  });
  cachedApp = createApp({ config, cos, mailer, ipLimiter });
  return cachedApp;
}

/**
 * Tencent Cloud SCF Event Function URL entrypoint (Node.js 20.19 / 18.15).
 */
exports.main_handler = async (event) => {
  return getApp().handleRequest(event);
};
