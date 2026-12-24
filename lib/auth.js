'use strict';

const crypto = require('node:crypto');

const SESSION_COOKIE_NAME = 'tradelab_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getConfiguredPin(options = {}) {
  const raw = options.appPin !== undefined ? options.appPin : process.env.APP_PIN;
  if (raw === undefined || raw === null) return '';
  return String(raw).trim();
}

function isPinEnabled(options = {}) {
  return getConfiguredPin(options).length > 0;
}

function getSigningSecret(configuredPin, salt) {
  const envSalt = salt !== undefined
    ? salt
    : (process.env.SESSION_SECRET || process.env.SUPABASE_ANON_KEY || 'tradelab-session-v1');
  return crypto
    .createHash('sha256')
    .update(`tradelab:${envSalt}:${configuredPin}`)
    .digest();
}

function sha256Digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function verifyPin(candidatePin, configuredPin) {
  if (!configuredPin || typeof candidatePin !== 'string') return false;
  const a = sha256Digest(candidatePin.trim());
  const b = sha256Digest(configuredPin.trim());
  return crypto.timingSafeEqual(a, b);
}

function signPayload(payloadB64, configuredPin, salt) {
  const secret = getSigningSecret(configuredPin, salt);
  return crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
}

function createSessionToken(configuredPin, nowMs = Date.now(), salt) {
  const payload = {
    v: 1,
    exp: nowMs + SESSION_MAX_AGE_SECONDS * 1000,
    iat: nowMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, configuredPin, salt);
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token, configuredPin, nowMs = Date.now(), salt) {
  if (!token || typeof token !== 'string' || !configuredPin) return false;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!payloadB64 || !sig) return false;

  const expectedSig = signPayload(payloadB64, configuredPin, salt);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number') return false;
    return payload.exp > nowMs;
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function extractSessionToken(req) {
  const cookies = parseCookies(req.headers?.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const headerToken = req.headers?.['x-tradelab-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return '';
}

function isRequestAuthenticated(req, options = {}, nowMs = Date.now()) {
  const pin = getConfiguredPin(options);
  if (!pin) return true;
  const token = extractSessionToken(req);
  if (!token) return false;
  return verifySessionToken(token, pin, nowMs, options.sessionSalt);
}

function isSecureRequest(req) {
  const proto = req.headers?.['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return Boolean(req.socket?.encrypted || process.env.VERCEL);
}

function buildSessionCookie(token, isSecure = false) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function buildLogoutCookie(isSecure = false) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

module.exports = {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  getConfiguredPin,
  isPinEnabled,
  verifyPin,
  createSessionToken,
  verifySessionToken,
  parseCookies,
  extractSessionToken,
  isRequestAuthenticated,
  isSecureRequest,
  buildSessionCookie,
  buildLogoutCookie,
};
