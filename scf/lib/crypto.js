'use strict';

const crypto = require('node:crypto');

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function randomOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hmacHex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

function md5Base64(input) {
  return crypto.createHash('md5').update(input).digest('base64');
}

function md5Hex(input) {
  return crypto.createHash('md5').update(input).digest('hex');
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashEmail(secret, email) {
  return hmacHex(secret, `email:${email}`).slice(0, 32);
}

function hashSessionId(secret, sessionId) {
  return hmacHex(secret, `session:${sessionId}`);
}

function hashOtp(secret, challengeId, email, code) {
  return hmacHex(secret, `otp:${challengeId}:${email}:${code}`);
}

function deriveCsrfToken(secret, sessionId) {
  return hmacHex(secret, `csrf:${sessionId}`).slice(0, 32);
}

function beijingDate(nowMs) {
  return new Date(nowMs + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateStr, deltaDays) {
  const base = Date.parse(`${dateStr}T00:00:00Z`);
  return new Date(base + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

function secondsUntilNextBeijingMidnight(nowMs) {
  const shifted = nowMs + BEIJING_OFFSET_MS;
  const elapsed = ((shifted % DAY_MS) + DAY_MS) % DAY_MS;
  return Math.max(1, Math.ceil((DAY_MS - elapsed) / 1000));
}

module.exports = {
  DAY_MS,
  randomOtp,
  randomToken,
  sha256Hex,
  hmacHex,
  md5Base64,
  md5Hex,
  timingSafeEqualStr,
  hashEmail,
  hashSessionId,
  hashOtp,
  deriveCsrfToken,
  beijingDate,
  addDays,
  secondsUntilNextBeijingMidnight,
};
