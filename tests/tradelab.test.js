'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createMockSupabase } = require('./mock-supabase');
const { createSupabaseStore } = require('../lib/supabase');
const { createApp, createRequestHandler } = require('../lib/app');
const { getTodayWib } = require('../lib/time');
const { checkDailyGuardrail } = require('../lib/guardrail');
const { computeDashboardStats } = require('../lib/stats');

function startTestServer(nowFn, appOptions = {}) {
  const mockSupabase = createMockSupabase();
  const store = createSupabaseStore(mockSupabase);
  const server = createApp(store, { nowFn, appPin: '', ...appOptions });
  let cookieJar = '';

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve({
        store,
        mockSupabase,
        server,
        baseUrl,
        clearCookies() {
          cookieJar = '';
        },
        getCookie() {
          return cookieJar;
        },
        async close() {
          await new Promise((r) => server.close(r));
        },
        async req(method, path, body, extraHeaders = {}) {
          return new Promise((resResolve, resReject) => {
            const payload = body !== undefined ? JSON.stringify(body) : null;
            const headers = { ...extraHeaders };
            if (payload) {
              headers['Content-Type'] = 'application/json';
              headers['Content-Length'] = Buffer.byteLength(payload);
            }
            if (cookieJar && !headers.Cookie) {
              headers.Cookie = cookieJar;
            }
            const req = http.request(`${baseUrl}${path}`, { method, headers }, (res) => {
              const setCookie = res.headers['set-cookie'];
              if (Array.isArray(setCookie) && setCookie.length > 0) {
                const pair = setCookie[0].split(';')[0];
                if (pair.endsWith('=')) {
                  cookieJar = '';
                } else {
                  cookieJar = pair;
                }
              }
              const chunks = [];
              res.on('data', (c) => chunks.push(c));
              res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try {
                  json = JSON.parse(text);
                } catch {
                  // non-JSON
                }
                resResolve({ status: res.statusCode, headers: res.headers, text, json });
              });
            });
            req.on('error', resReject);
            if (payload) req.write(payload);
            req.end();
          });
        },
      });
    });
  });
}

test('WIB timezone boundary (16:59Z vs 17:00Z)', () => {
  assert.equal(getTodayWib(new Date('2027-01-01T16:59:59Z')), '2027-01-01');
  assert.equal(getTodayWib(new Date('2027-01-01T17:00:00Z')), '2027-01-02');
  assert.equal(getTodayWib(new Date('2026-12-31T17:00:00Z')), '2027-01-01');
});

test('Clean initial state: 0 trades, Rp200.000, default strategy config', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-02T03:00:00Z'));
  try {
    const dash = await ctx.req('GET', '/api/dashboard');
    assert.equal(dash.status, 200);
    assert.equal(dash.json.config.name, 'Limit Order XAU 2027 v1.0');
    assert.equal(dash.json.config.initial_capital, 200000);
    assert.equal(dash.json.config.risk_per_trade, 5152);
    assert.equal(dash.json.config.daily_target, 5000);
    assert.equal(dash.json.config.max_daily_sl, 2);
    assert.equal(dash.json.config.max_daily_entry, 3);
    assert.equal(dash.json.config.target_samples, 100);
    assert.equal(dash.json.stats.closed_count, 0);
    assert.equal(dash.json.stats.current_balance, 200000);
    assert.equal(dash.json.stats.profit_factor_display, '0.00');
    assert.equal(dash.json.stats.phase_label, 'Fase Pengumpulan Data — Jangan ubah strategi');
    assert.deepEqual(dash.json.stats.equity_curve, [{ trade_no: 0, equity: 200000 }]);

    const trades = await ctx.req('GET', '/api/trades');
    assert.equal(trades.status, 200);
    assert.equal(trades.json.trades.length, 0);
  } finally {
    await ctx.close();
  }
});

test('Price validation, zero/empty rejection, and planned_rr 2-decimal rounding', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-02T03:00:00Z'));
  try {
    const r1 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'LONDON', entry_price: 0, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(r1.status, 400);

    const r2 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'LONDON', entry_price: 2640, sl_price: 2645, tp_price: 2655,
    });
    assert.equal(r2.status, 400);
    assert.match(r2.json.error, /SL < Entry < TP/);

    const r3 = await ctx.req('POST', '/api/trades', {
      direction: 'SELL', session: 'NY', entry_price: 2640, sl_price: 2650, tp_price: 2645,
    });
    assert.equal(r3.status, 400);
    assert.match(r3.json.error, /TP < Entry < SL/);

    const r4 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'LONDON', entry_price: 2643, sl_price: 2640, tp_price: 2650, notes: 'Sweep H1',
    });
    assert.equal(r4.status, 201);
    assert.equal(r4.json.trade.planned_rr, 2.33);
    assert.equal(r4.json.trade.trade_date, '2027-01-02');
    assert.equal(r4.json.trade.status, 'PENDING');
  } finally {
    await ctx.close();
  }
});

test('Trade lifecycle, CANCELLED exclusion, and excessive loss warning', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-02T03:00:00Z'));
  try {
    const c1 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'ASIA', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.json.guardrail.entry_count, 1);

    const cancelled = await ctx.req('PATCH', `/api/trades/${c1.json.trade.id}`, { status: 'CANCELLED' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.trade.status, 'CANCELLED');
    assert.equal(cancelled.json.guardrail.entry_count, 0);

    const t1 = await ctx.req('POST', '/api/trades', {
      direction: 'SELL', session: 'NY', entry_price: 2650, sl_price: 2655, tp_price: 2640,
    });
    assert.equal(t1.status, 201);

    const opened = await ctx.req('PATCH', `/api/trades/${t1.json.trade.id}`, { status: 'OPEN' });
    assert.equal(opened.status, 200);
    assert.equal(opened.json.trade.status, 'OPEN');

    const closed = await ctx.req('PATCH', `/api/trades/${t1.json.trade.id}`, {
      status: 'CLOSED', result: 'SL', pnl_idr: -6500, is_following_plan: false, notes: 'Slippage / widen SL',
    });
    assert.equal(closed.status, 200);
    assert.equal(closed.json.trade.status, 'CLOSED');
    assert.equal(closed.json.trade.is_following_plan, false);
    assert.ok(closed.json.risk_warning);
    assert.equal(closed.json.risk_warning.exceeds_risk, true);
  } finally {
    await ctx.close();
  }
});

test('Guardrail Hard Lock: Max 2 SL rejects new trades with 403', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-03T05:00:00Z'));
  try {
    for (let i = 0; i < 2; i++) {
      const created = await ctx.req('POST', '/api/trades', {
        direction: 'BUY', session: 'LONDON', entry_price: 2645, sl_price: 2640, tp_price: 2655,
      });
      assert.equal(created.status, 201);
      const closed = await ctx.req('PATCH', `/api/trades/${created.json.trade.id}`, {
        status: 'CLOSED', result: 'SL', pnl_idr: -5152,
      });
      assert.equal(closed.status, 200);
    }

    const blocked = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'NY', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, 'MAX_DAILY_SL');
    assert.match(blocked.json.error, /00:00 WIB besok/);
  } finally {
    await ctx.close();
  }
});

test('Guardrail Hard Lock: Max 3 Entry rejects 4th entry with 403', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-04T05:00:00Z'));
  try {
    for (let i = 0; i < 3; i++) {
      const created = await ctx.req('POST', '/api/trades', {
        direction: 'BUY', session: 'ASIA', entry_price: 2645, sl_price: 2640, tp_price: 2655,
      });
      assert.equal(created.status, 201);
    }

    const blocked = await ctx.req('POST', '/api/trades', {
      direction: 'SELL', session: 'LONDON', entry_price: 2645, sl_price: 2650, tp_price: 2635,
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.code, 'MAX_DAILY_ENTRY');
    assert.match(blocked.json.error, /00:00 WIB besok/);
  } finally {
    await ctx.close();
  }
});

test('Guardrail Hard Lock: Manual lock rejects new trades until next WIB day', async () => {
  let currentNow = new Date('2027-01-05T16:30:00Z'); // 23:30 WIB on Jan 5
  const ctx = await startTestServer(() => currentNow);
  try {
    const lock = await ctx.req('POST', '/api/daily-locks', { reason: 'MANUAL_LOCK' });
    assert.equal(lock.status, 201);
    assert.equal(lock.json.guardrail.hard_lock, true);
    assert.equal(lock.json.guardrail.lock_reason, 'MANUAL_LOCK');

    const blocked = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'NY', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(blocked.status, 403);
    assert.match(blocked.json.error, /00:00 WIB besok/);

    currentNow = new Date('2027-01-05T17:05:00Z'); // 00:05 WIB on Jan 6
    const nextDayTrade = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'ASIA', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(nextDayTrade.status, 201);
    assert.equal(nextDayTrade.json.trade.trade_date, '2027-01-06');
  } finally {
    await ctx.close();
  }
});

test('Guardrail Soft Warning: daily_pnl >= 5000 requires confirmation override', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-06T03:00:00Z'));
  try {
    const t1 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'LONDON', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    await ctx.req('PATCH', `/api/trades/${t1.json.trade.id}`, {
      status: 'CLOSED', result: 'TP', pnl_idr: 5500,
    });

    const dash = await ctx.req('GET', '/api/dashboard');
    assert.equal(dash.json.guardrail.soft_warning, true);
    assert.equal(
      dash.json.guardrail.soft_warning_message,
      'Target profit harian Rp5.000 tercapai! Disarankan berhenti.'
    );
    assert.equal(dash.json.stats.profit_factor_display, '∞');

    const denied = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'NY', entry_price: 2645, sl_price: 2640, tp_price: 2655,
    });
    assert.equal(denied.status, 409);
    assert.equal(denied.json.requires_confirmation, true);

    const allowed = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'NY', entry_price: 2645, sl_price: 2640, tp_price: 2655,
      confirm_override_daily_target: true,
    });
    assert.equal(allowed.status, 201);
  } finally {
    await ctx.close();
  }
});

test('Statistics Engine accuracy: Win Rate, PF, Expectancy, Peak-to-Trough DD, Discipline, Equity Curve', async () => {
  let step = 0;
  const timestamps = [
    '2027-01-02T01:00:00Z', '2027-01-02T02:00:00Z', '2027-01-02T03:00:00Z',
    '2027-01-02T04:00:00Z', '2027-01-02T05:00:00Z', '2027-01-02T06:00:00Z',
    '2027-01-02T07:00:00Z', '2027-01-02T08:00:00Z',
  ];
  const ctx = await startTestServer(() => new Date(timestamps[Math.min(step++, timestamps.length - 1)]));
  try {
    const t1 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'ASIA', entry_price: 2640, sl_price: 2635, tp_price: 2650,
    });
    await ctx.req('PATCH', `/api/trades/${t1.json.trade.id}`, {
      status: 'CLOSED', result: 'TP', pnl_idr: 10000, is_following_plan: true,
    });

    const t2 = await ctx.req('POST', '/api/trades', {
      direction: 'SELL', session: 'LONDON', entry_price: 2650, sl_price: 2655, tp_price: 2640,
      confirm_override_daily_target: true,
    });
    await ctx.req('PATCH', `/api/trades/${t2.json.trade.id}`, {
      status: 'CLOSED', result: 'SL', pnl_idr: -5000, is_following_plan: true,
    });

    const t3 = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'NY', entry_price: 2640, sl_price: 2635, tp_price: 2650,
      confirm_override_daily_target: true,
    });
    await ctx.req('PATCH', `/api/trades/${t3.json.trade.id}`, {
      status: 'CLOSED', result: 'SL', pnl_idr: -5500, is_following_plan: false,
    });

    const dash = await ctx.req('GET', '/api/dashboard');
    const s = dash.json.stats;
    assert.equal(s.closed_count, 3);
    assert.equal(s.current_balance, 199500);
    assert.equal(s.total_pnl_idr, -500);
    assert.equal(s.net_pnl_pct, -0.25);
    assert.equal(s.win_rate_pct, 33.33);
    assert.equal(s.gross_profit, 10000);
    assert.equal(s.gross_loss, -10500);
    assert.equal(s.profit_factor_display, '0.95');
    assert.equal(s.expectancy_idr, -167);
    assert.equal(s.max_drawdown_idr, 10500);
    assert.equal(s.max_drawdown_pct, 5);
    assert.equal(s.discipline_score_pct, 66.67);
    assert.deepEqual(
      s.equity_curve.map((p) => ({ trade_no: p.trade_no, equity: p.equity })),
      [
        { trade_no: 0, equity: 200000 },
        { trade_no: 1, equity: 210000 },
        { trade_no: 2, equity: 205000 },
        { trade_no: 3, equity: 199500 },
      ]
    );

    const csv = await ctx.req('GET', '/api/trades/export.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-disposition'], /tradelab-2027-export\.csv/);
    assert.match(csv.text, /XAUUSD/);
    assert.match(csv.text, /10000/);
  } finally {
    await ctx.close();
  }
});

test('Strategy config update, versioning, switching, and reset', async () => {
  const ctx = await startTestServer(() => new Date('2027-01-02T03:00:00Z'));
  try {
    const upd = await ctx.req('PUT', '/api/config', {
      initial_capital: 250000, risk_per_trade: 6000, daily_target: 7500,
      max_daily_entry: 4, max_daily_sl: 2, default_pair: 'eurusd',
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.active.initial_capital, 250000);
    assert.equal(upd.json.active.default_pair, 'EURUSD');

    const oldId = upd.json.active.id;
    const ver = await ctx.req('POST', '/api/config/versions', {
      name: 'Limit Order XAU 2027 v2.0', initial_capital: 300000, risk_per_trade: 5152,
      daily_target: 5000, max_daily_entry: 3, max_daily_sl: 2, default_pair: 'XAUUSD',
    });
    assert.equal(ver.status, 201);
    assert.equal(ver.json.active.name, 'Limit Order XAU 2027 v2.0');
    assert.equal(ver.json.configs.length, 2);

    const tr = await ctx.req('POST', '/api/trades', {
      direction: 'BUY', session: 'LONDON', entry_price: 2640, sl_price: 2635, tp_price: 2650,
    });
    assert.equal(tr.status, 201);

    const reset = await ctx.req('DELETE', '/api/trades', { confirm: true });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.guardrail.entry_count, 0);

    const sw = await ctx.req('POST', `/api/config/${oldId}/activate`);
    assert.equal(sw.status, 200);
    assert.equal(sw.json.active.id, oldId);

    const cfg = await ctx.store.getActiveConfig();
    assert.equal((await checkDailyGuardrail(ctx.store, cfg.id, '2027-01-02')).hard_lock, false);
    assert.equal((await computeDashboardStats(ctx.store, cfg)).current_balance, 250000);
  } finally {
    await ctx.close();
  }
});

test('PIN auth gate protects API endpoints with stateless HMAC-SHA256 cookie', async () => {
  const ctx = await startTestServer(
    () => new Date('2027-01-02T03:00:00Z'),
    { appPin: '2027', sessionSalt: 'unit-test-salt' }
  );
  try {
    const statusBefore = await ctx.req('GET', '/api/auth/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.json.pin_enabled, true);
    assert.equal(statusBefore.json.authenticated, false);

    // Public health endpoint stays accessible
    const health = await ctx.req('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.pin_enabled, true);

    // Protected endpoints reject without PIN cookie
    const unauthDash = await ctx.req('GET', '/api/dashboard');
    assert.equal(unauthDash.status, 401);
    assert.equal(unauthDash.json.code, 'PIN_REQUIRED');

    const unauthTrades = await ctx.req('GET', '/api/trades');
    assert.equal(unauthTrades.status, 401);

    // Wrong PIN returns 401
    const badPin = await ctx.req('POST', '/api/auth/verify', { pin: '9999' });
    assert.equal(badPin.status, 401);
    assert.equal(badPin.json.code, 'INVALID_PIN');

    // Correct PIN sets HttpOnly cookie and grants full access
    const goodPin = await ctx.req('POST', '/api/auth/verify', { pin: '2027' });
    assert.equal(goodPin.status, 200);
    assert.equal(goodPin.json.authenticated, true);
    assert.match(goodPin.headers['set-cookie'][0], /tradelab_session=/);
    assert.match(goodPin.headers['set-cookie'][0], /HttpOnly/);

    const authDash = await ctx.req('GET', '/api/dashboard');
    assert.equal(authDash.status, 200);
    assert.equal(authDash.json.stats.current_balance, 200000);

    // Logout clears cookie and locks again
    const logout = await ctx.req('POST', '/api/auth/logout');
    assert.equal(logout.status, 200);
    assert.equal(logout.json.authenticated, false);

    const afterLogout = await ctx.req('GET', '/api/dashboard');
    assert.equal(afterLogout.status, 401);
  } finally {
    await ctx.close();
  }
});

test('Vercel Serverless rewrite URL (/api/index.js?__path=...) and pre-parsed req.body', async () => {
  const mockSupabase = createMockSupabase();
  const store = createSupabaseStore(mockSupabase);
  const handler = createRequestHandler(store, {
    nowFn: () => new Date('2027-01-02T03:00:00Z'),
    appPin: '',
  });

  function invokeMock(req) {
    return new Promise((resolve) => {
      let statusCode = 200;
      let headers = {};
      const chunks = [];
      const res = {
        writeHead(code, hdrs = {}) {
          statusCode = code;
          headers = hdrs;
        },
        end(data) {
          if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
          const body = Buffer.concat(chunks).toString('utf8');
          resolve({ statusCode, headers, body, json: JSON.parse(body) });
        },
      };
      handler(req, res);
    });
  }

  // Simulate Vercel POST rewrite with pre-parsed object req.body
  const postRes = await invokeMock({
    method: 'POST',
    url: '/api/index.js?__path=trades',
    headers: { host: 'tradelab.vercel.app', 'x-forwarded-proto': 'https' },
    body: {
      direction: 'BUY',
      session: 'LONDON',
      entry_price: 2645,
      sl_price: 2640,
      tp_price: 2655,
      notes: 'From Vercel',
    },
  });
  assert.equal(postRes.statusCode, 201);
  assert.equal(postRes.json.trade.planned_rr, 2);
  assert.equal(postRes.json.trade.notes, 'From Vercel');

  // Simulate Vercel GET rewrite
  const getRes = await invokeMock({
    method: 'GET',
    url: '/api/index.js?__path=trades&status=pending',
    headers: { host: 'tradelab.vercel.app' },
  });
  assert.equal(getRes.statusCode, 200);
  assert.equal(getRes.json.trades.length, 1);
});
