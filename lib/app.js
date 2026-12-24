'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { URL } = require('node:url');

const { getTodayWib } = require('./time');
const {
  parseBoolean,
  validateTradeInput,
  validateCloseInput,
  validateConfigInput,
} = require('./validation');
const { checkDailyGuardrail } = require('./guardrail');
const { computeDashboardStats } = require('./stats');
const { generateTradesCsv } = require('./csv');
const {
  getConfiguredPin,
  isPinEnabled,
  verifyPin,
  createSessionToken,
  isRequestAuthenticated,
  isSecureRequest,
  buildSessionCookie,
  buildLogoutCookie,
} = require('./auth');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_BODY_BYTES = 1024 * 1024; // 1MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

const SPA_ROUTES = new Set(['/', '/catat', '/jurnal', '/pengaturan']);

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  // Vercel Serverless Functions may pre-parse req.body before invoking the handler
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return Promise.resolve(req.body);
    }
    const rawStr = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8').trim()
      : String(req.body).trim();
    if (!rawStr) return Promise.resolve({});
    try {
      return Promise.resolve(JSON.parse(rawStr));
    } catch {
      const err = new Error('Format JSON tidak valid.');
      err.statusCode = 400;
      return Promise.reject(err);
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Ukuran payload melebihi batas maksimum.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Format JSON tidak valid.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', reject);
  });
}

function resolvePathname(reqUrl) {
  // Support Vercel rewrite: /api/(.*) -> /api/index.js?__path=$1
  if (reqUrl.pathname === '/api/index.js' || reqUrl.pathname === '/api/index') {
    const subPath = reqUrl.searchParams.get('__path');
    if (typeof subPath === 'string') {
      const cleaned = subPath.replace(/^\/+/, '');
      return cleaned ? `/api/${cleaned}` : '/api';
    }
  }
  return reqUrl.pathname;
}

function serveStaticFile(res, filePath, isServiceWorker = false) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': isServiceWorker || ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    };
    if (isServiceWorker) {
      headers['Service-Worker-Allowed'] = '/';
    }
    res.writeHead(200, headers);
    res.end(content);
  });
}

function createRequestHandler(store, options = {}) {
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => new Date();

  return async function handleRequest(req, res) {
    const method = req.method || 'GET';
    const reqUrl = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
    const pathname = resolvePathname(reqUrl);

    try {
      // --- API Routes ---
      if (pathname.startsWith('/api/')) {
        const now = nowFn();
        const nowMs = now.getTime();
        const todayWib = getTodayWib(now);
        const pinEnabled = isPinEnabled(options);

        // Public Health Check
        if (method === 'GET' && pathname === '/api/health') {
          return sendJson(res, 200, {
            ok: true,
            app: 'TradeLab',
            backend: 'supabase-postgresql',
            timezone: 'Asia/Jakarta',
            today_wib: todayWib,
            pin_enabled: pinEnabled,
          });
        }

        // Public Auth Endpoints
        if (method === 'GET' && pathname === '/api/auth/status') {
          return sendJson(res, 200, {
            pin_enabled: pinEnabled,
            authenticated: isRequestAuthenticated(req, options, nowMs),
          });
        }

        if (method === 'POST' && pathname === '/api/auth/verify') {
          if (!pinEnabled) {
            return sendJson(res, 200, { ok: true, pin_enabled: false, authenticated: true });
          }
          const body = await readJsonBody(req);
          const candidate = typeof body.pin === 'string' || typeof body.pin === 'number'
            ? String(body.pin).trim()
            : '';
          const configuredPin = getConfiguredPin(options);

          if (!candidate || !verifyPin(candidate, configuredPin)) {
            return sendJson(res, 401, {
              error: 'PIN salah. Silakan coba lagi.',
              code: 'INVALID_PIN',
            });
          }

          const token = createSessionToken(configuredPin, nowMs, options.sessionSalt);
          const cookie = buildSessionCookie(token, isSecureRequest(req));
          return sendJson(
            res,
            200,
            { ok: true, pin_enabled: true, authenticated: true },
            { 'Set-Cookie': cookie }
          );
        }

        if (method === 'POST' && pathname === '/api/auth/logout') {
          const cookie = buildLogoutCookie(isSecureRequest(req));
          return sendJson(
            res,
            200,
            { ok: true, pin_enabled: pinEnabled, authenticated: !pinEnabled },
            { 'Set-Cookie': cookie }
          );
        }

        // Server-enforced PIN gate for all protected API endpoints
        if (pinEnabled && !isRequestAuthenticated(req, options, nowMs)) {
          return sendJson(res, 401, {
            error: 'PIN diperlukan untuk mengakses TradeLab.',
            code: 'PIN_REQUIRED',
          });
        }

        const activeConfig = await store.getActiveConfig();

        // GET /api/dashboard
        if (method === 'GET' && pathname === '/api/dashboard') {
          const [configs, guardrail, stats] = await Promise.all([
            store.getAllConfigs(),
            checkDailyGuardrail(store, activeConfig.id, todayWib),
            computeDashboardStats(store, activeConfig),
          ]);
          return sendJson(res, 200, {
            config: activeConfig,
            configs,
            guardrail,
            stats,
            today_wib: todayWib,
          });
        }

        // GET /api/config
        if (method === 'GET' && pathname === '/api/config') {
          return sendJson(res, 200, {
            active: activeConfig,
            configs: await store.getAllConfigs(),
          });
        }

        // PUT /api/config
        if (method === 'PUT' && pathname === '/api/config') {
          const body = await readJsonBody(req);
          const validated = validateConfigInput(body, activeConfig);
          if (!validated.valid) {
            return sendJson(res, 400, { error: validated.error });
          }
          const updated = await store.updateConfig(activeConfig.id, validated.data);
          const [configs, guardrail, stats] = await Promise.all([
            store.getAllConfigs(),
            checkDailyGuardrail(store, updated.id, todayWib),
            computeDashboardStats(store, updated),
          ]);
          return sendJson(res, 200, { active: updated, configs, guardrail, stats });
        }

        // POST /api/config/versions
        if (method === 'POST' && pathname === '/api/config/versions') {
          const body = await readJsonBody(req);
          const validated = validateConfigInput(body, {
            ...activeConfig,
            name: body.name || `${activeConfig.name} (Baru)`,
          });
          if (!validated.valid) {
            return sendJson(res, 400, { error: validated.error });
          }
          const created = await store.createConfigVersion(validated.data, now.toISOString());
          const [configs, guardrail, stats] = await Promise.all([
            store.getAllConfigs(),
            checkDailyGuardrail(store, created.id, todayWib),
            computeDashboardStats(store, created),
          ]);
          return sendJson(res, 201, { active: created, configs, guardrail, stats });
        }

        // POST /api/config/:id/activate
        const activateMatch = pathname.match(/^\/api\/config\/(\d+)\/activate$/);
        if (method === 'POST' && activateMatch) {
          const targetId = Number(activateMatch[1]);
          const targetConfig = await store.getConfigById(targetId);
          if (!targetConfig) {
            return sendJson(res, 404, { error: 'Konfigurasi strategi tidak ditemukan.' });
          }
          const switched = await store.activateConfig(targetId);
          const [configs, guardrail, stats] = await Promise.all([
            store.getAllConfigs(),
            checkDailyGuardrail(store, switched.id, todayWib),
            computeDashboardStats(store, switched),
          ]);
          return sendJson(res, 200, { active: switched, configs, guardrail, stats });
        }

        // GET /api/trades/export.csv
        if (method === 'GET' && pathname === '/api/trades/export.csv') {
          const rows = await store.getTradesForExport(activeConfig.id);
          const csvContent = generateTradesCsv(rows, activeConfig.name);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="tradelab-2027-export.csv"',
            'Cache-Control': 'no-store',
          });
          res.end(csvContent);
          return;
        }

        // GET /api/trades
        if (method === 'GET' && pathname === '/api/trades') {
          const statusFilter = String(reqUrl.searchParams.get('status') || 'all').toLowerCase();
          const [trades, guardrail] = await Promise.all([
            store.getTradesByConfig(activeConfig.id, statusFilter),
            checkDailyGuardrail(store, activeConfig.id, todayWib),
          ]);
          return sendJson(res, 200, {
            trades,
            guardrail,
            config: activeConfig,
          });
        }

        // POST /api/trades
        if (method === 'POST' && pathname === '/api/trades') {
          const body = await readJsonBody(req);
          const guardrail = await checkDailyGuardrail(store, activeConfig.id, todayWib);

          // 1. HARD LOCK check (strictly enforced server-side)
          if (guardrail.hard_lock) {
            return sendJson(res, 403, {
              error: guardrail.lock_message,
              code: guardrail.lock_reason,
              guardrail,
            });
          }

          // 2. SOFT WARNING check (require explicit confirmation override)
          const confirmOverride = body.confirm_override_daily_target === true;
          if (guardrail.soft_warning && !confirmOverride) {
            return sendJson(res, 409, {
              error: guardrail.soft_warning_message,
              code: 'SOFT_WARNING_DAILY_TARGET',
              requires_confirmation: true,
              guardrail,
            });
          }

          // 3. Price & input validation
          const validated = validateTradeInput(body, activeConfig.default_pair);
          if (!validated.valid) {
            return sendJson(res, 400, { error: validated.error });
          }

          const d = validated.data;
          const trade = await store.insertTrade({
            config_id: activeConfig.id,
            trade_date: todayWib,
            pair: d.pair,
            direction: d.direction,
            entry_price: d.entry_price,
            sl_price: d.sl_price,
            tp_price: d.tp_price,
            planned_rr: d.planned_rr,
            status: d.status,
            is_following_plan: d.is_following_plan,
            session: d.session,
            notes: d.notes,
            created_at: now.toISOString(),
          });

          const [nextGuardrail, stats] = await Promise.all([
            checkDailyGuardrail(store, activeConfig.id, todayWib),
            computeDashboardStats(store, activeConfig),
          ]);
          return sendJson(res, 201, { trade, guardrail: nextGuardrail, stats });
        }

        // PATCH /api/trades/:id
        const tradePatchMatch = pathname.match(/^\/api\/trades\/(\d+)$/);
        if (method === 'PATCH' && tradePatchMatch) {
          const tradeId = Number(tradePatchMatch[1]);
          const existing = await store.getTradeById(tradeId, activeConfig.id);
          if (!existing) {
            return sendJson(res, 404, { error: 'Trade tidak ditemukan.' });
          }
          const body = await readJsonBody(req);
          const targetStatus = body.status ? String(body.status).trim().toUpperCase() : existing.status;

          let riskWarning = null;
          let updatedTrade;

          if (targetStatus === 'CANCELLED') {
            if (existing.status !== 'PENDING') {
              return sendJson(res, 400, { error: 'Hanya order PENDING yang dapat dibatalkan.' });
            }
            const updatedNotes = body.notes !== undefined ? String(body.notes).trim().slice(0, 500) : existing.notes;
            updatedTrade = await store.updateTrade(tradeId, {
              status: 'CANCELLED',
              result: null,
              pnl_idr: 0,
              closed_at: null,
              notes: updatedNotes,
            });
          } else if (targetStatus === 'OPEN') {
            if (existing.status !== 'PENDING') {
              return sendJson(res, 400, { error: 'Hanya order PENDING yang dapat diubah menjadi OPEN.' });
            }
            const updatedNotes = body.notes !== undefined ? String(body.notes).trim().slice(0, 500) : existing.notes;
            const updatedPlan = body.is_following_plan !== undefined
              ? parseBoolean(body.is_following_plan, existing.is_following_plan)
              : existing.is_following_plan;
            updatedTrade = await store.updateTrade(tradeId, {
              status: 'OPEN',
              notes: updatedNotes,
              is_following_plan: updatedPlan,
            });
          } else if (targetStatus === 'CLOSED') {
            if (existing.status !== 'PENDING' && existing.status !== 'OPEN') {
              return sendJson(res, 400, { error: 'Hanya order PENDING atau OPEN yang dapat ditutup.' });
            }
            const validated = validateCloseInput(body, activeConfig);
            if (!validated.valid) {
              return sendJson(res, 400, { error: validated.error });
            }
            const d = validated.data;
            riskWarning = d.risk_warning;
            const nextPlan = d.is_following_plan !== undefined ? d.is_following_plan : existing.is_following_plan;
            const nextNotes = d.notes !== undefined ? d.notes : existing.notes;

            updatedTrade = await store.updateTrade(tradeId, {
              status: 'CLOSED',
              result: d.result,
              pnl_idr: d.pnl_idr,
              is_following_plan: nextPlan,
              notes: nextNotes,
              closed_at: now.toISOString(),
            });
          } else if (targetStatus === existing.status) {
            const nextPlan = body.is_following_plan !== undefined
              ? parseBoolean(body.is_following_plan, existing.is_following_plan)
              : existing.is_following_plan;
            const nextNotes = body.notes !== undefined ? String(body.notes).trim().slice(0, 500) : existing.notes;
            updatedTrade = await store.updateTrade(tradeId, {
              is_following_plan: nextPlan,
              notes: nextNotes,
            });
          } else {
            return sendJson(res, 400, { error: `Perubahan status dari ${existing.status} ke ${targetStatus} tidak diizinkan.` });
          }

          const [guardrail, stats] = await Promise.all([
            checkDailyGuardrail(store, activeConfig.id, todayWib),
            computeDashboardStats(store, activeConfig),
          ]);
          return sendJson(res, 200, {
            trade: updatedTrade,
            risk_warning: riskWarning,
            guardrail,
            stats,
          });
        }

        // DELETE /api/trades (reset active config trades and locks)
        if (method === 'DELETE' && pathname === '/api/trades') {
          const body = await readJsonBody(req);
          if (body.confirm !== true) {
            return sendJson(res, 400, { error: 'Konfirmasi diperlukan untuk mereset data eksperimen.' });
          }
          await store.resetConfigData(activeConfig.id);
          const [guardrail, stats] = await Promise.all([
            checkDailyGuardrail(store, activeConfig.id, todayWib),
            computeDashboardStats(store, activeConfig),
          ]);
          return sendJson(res, 200, { ok: true, guardrail, stats });
        }

        // POST /api/daily-locks (manual lock "Selesai Trading Hari Ini")
        if (method === 'POST' && pathname === '/api/daily-locks') {
          const body = await readJsonBody(req);
          const lockDate = typeof body.lock_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.lock_date)
            ? body.lock_date
            : todayWib;
          const lock = await store.upsertManualLock(activeConfig.id, lockDate, 'MANUAL_LOCK', now.toISOString());
          const guardrail = await checkDailyGuardrail(store, activeConfig.id, todayWib);
          return sendJson(res, 201, { lock, guardrail });
        }

        return sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
      }

      // --- Static & SPA Routes (for local server.js) ---
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      if (SPA_ROUTES.has(pathname)) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      const safePath = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(PUBLIC_DIR, safePath);
      if (!fullPath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return serveStaticFile(res, fullPath, pathname === '/sw.js');
      }

      if (!path.extname(pathname)) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    } catch (err) {
      const status = err && Number.isInteger(err.statusCode) ? err.statusCode : 500;
      console.error('[TradeLab Error]', err);
      sendJson(res, status, {
        error: status === 500 ? 'Terjadi kesalahan pada server.' : err.message,
      });
    }
  };
}

function createApp(store, options = {}) {
  const handler = createRequestHandler(store, options);
  return http.createServer(handler);
}

module.exports = {
  createRequestHandler,
  createApp,
};
