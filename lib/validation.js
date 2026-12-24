'use strict';

const { formatIdr } = require('./time');

const ALLOWED_DIRECTIONS = new Set(['BUY', 'SELL']);
const ALLOWED_SESSIONS = new Set(['ASIA', 'LONDON', 'NY']);
const ALLOWED_OPEN_STATUSES = new Set(['PENDING', 'OPEN']);
const ALLOWED_RESULTS = new Set(['TP', 'SL', 'BEP']);

function parseDecimal(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : NaN;
  }
  if (typeof val !== 'string') {
    return NaN;
  }
  const cleaned = val.trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function parseIdrNumber(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : NaN;
  }
  if (typeof val !== 'string') {
    return NaN;
  }
  const trimmed = val.trim();
  if (!trimmed) return NaN;
  // Support "-Rp5.152", "+Rp10.304", "Rp200.000", "5152", "-5152"
  const isNegative = trimmed.startsWith('-');
  const stripped = trimmed
    .replace(/^[+-]/, '')
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!stripped) return NaN;
  const num = Number(stripped);
  if (!Number.isFinite(num)) return NaN;
  return isNegative ? -num : num;
}

function parseBoolean(val, defaultVal = true) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes' || low === 'ya') return true;
    if (low === 'false' || low === '0' || low === 'no' || low === 'tidak') return false;
  }
  return defaultVal;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function validateTradeInput(body, defaultPair = 'XAUUSD') {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Data order tidak valid.' };
  }

  const direction = String(body.direction || '').trim().toUpperCase();
  if (!ALLOWED_DIRECTIONS.has(direction)) {
    return { valid: false, error: 'Arah transaksi wajib BUY atau SELL.' };
  }

  const session = String(body.session || '').trim().toUpperCase();
  if (!ALLOWED_SESSIONS.has(session)) {
    return { valid: false, error: 'Sesi trading wajib ASIA, LONDON, atau NY.' };
  }

  const statusRaw = body.status ? String(body.status).trim().toUpperCase() : 'PENDING';
  if (!ALLOWED_OPEN_STATUSES.has(statusRaw)) {
    return { valid: false, error: 'Status awal order hanya boleh PENDING atau OPEN.' };
  }

  const entryPrice = parseDecimal(body.entry_price);
  const slPrice = parseDecimal(body.sl_price);
  const tpPrice = parseDecimal(body.tp_price);

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { valid: false, error: 'Entry Price wajib diisi dan lebih besar dari 0.' };
  }
  if (!Number.isFinite(slPrice) || slPrice <= 0) {
    return { valid: false, error: 'Stop Loss (SL) wajib diisi dan lebih besar dari 0.' };
  }
  if (!Number.isFinite(tpPrice) || tpPrice <= 0) {
    return { valid: false, error: 'Take Profit (TP) wajib diisi dan lebih besar dari 0.' };
  }

  if (direction === 'BUY') {
    if (!(slPrice < entryPrice && entryPrice < tpPrice)) {
      return {
        valid: false,
        error: 'Untuk posisi BUY, harga wajib memenuhi SL < Entry < TP.',
      };
    }
  } else if (direction === 'SELL') {
    if (!(tpPrice < entryPrice && entryPrice < slPrice)) {
      return {
        valid: false,
        error: 'Untuk posisi SELL, harga wajib memenuhi TP < Entry < SL.',
      };
    }
  }

  const riskDist = Math.abs(entryPrice - slPrice);
  const rewardDist = Math.abs(tpPrice - entryPrice);
  if (riskDist === 0) {
    return { valid: false, error: 'Jarak Entry dan Stop Loss tidak boleh 0.' };
  }

  const plannedRr = round2(rewardDist / riskDist);
  const rawPair = typeof body.pair === 'string' && body.pair.trim() ? body.pair.trim() : defaultPair;
  const pair = rawPair.toUpperCase().slice(0, 20);
  const isFollowingPlan = parseBoolean(body.is_following_plan, true);
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

  return {
    valid: true,
    data: {
      pair,
      direction,
      entry_price: entryPrice,
      sl_price: slPrice,
      tp_price: tpPrice,
      planned_rr: plannedRr,
      status: statusRaw,
      is_following_plan: isFollowingPlan,
      session,
      notes,
    },
  };
}

function validateCloseInput(body, config) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Data penutupan trade tidak valid.' };
  }

  const result = String(body.result || '').trim().toUpperCase();
  if (!ALLOWED_RESULTS.has(result)) {
    return { valid: false, error: 'Hasil trade wajib TP, SL, atau BEP.' };
  }

  const pnlRaw = body.pnl_idr === undefined || body.pnl_idr === null || body.pnl_idr === ''
    ? (result === 'BEP' ? 0 : NaN)
    : parseIdrNumber(body.pnl_idr);

  if (!Number.isFinite(pnlRaw)) {
    return { valid: false, error: 'Nominal PnL (IDR) wajib berupa angka yang valid.' };
  }

  const pnlIdr = Math.round(pnlRaw);
  const riskLimit = Math.abs(Number(config?.risk_per_trade ?? 5152));
  const exceedsRisk = pnlIdr < -riskLimit;
  const riskWarning = exceedsRisk
    ? {
        exceeds_risk: true,
        risk_limit: riskLimit,
        actual_loss: Math.abs(pnlIdr),
        message: `Peringatan: Kerugian (${formatIdr(Math.abs(pnlIdr))}) melebihi batas risk per trade (${formatIdr(riskLimit)})!`,
      }
    : null;

  return {
    valid: true,
    data: {
      result,
      pnl_idr: pnlIdr,
      is_following_plan: body.is_following_plan !== undefined ? parseBoolean(body.is_following_plan, true) : undefined,
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : undefined,
      risk_warning: riskWarning,
    },
  };
}

function validateConfigInput(body, fallback = {}) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Data konfigurasi tidak valid.' };
  }

  const name = body.name !== undefined
    ? String(body.name).trim()
    : String(fallback.name || 'Limit Order XAU 2027 v1.0').trim();
  if (!name) {
    return { valid: false, error: 'Nama strategi wajib diisi.' };
  }

  const initialCapital = body.initial_capital !== undefined
    ? parseIdrNumber(body.initial_capital)
    : Number(fallback.initial_capital);
  const riskPerTrade = body.risk_per_trade !== undefined
    ? parseIdrNumber(body.risk_per_trade)
    : Number(fallback.risk_per_trade);
  const dailyTarget = body.daily_target !== undefined
    ? parseIdrNumber(body.daily_target)
    : Number(fallback.daily_target);
  const maxDailySl = body.max_daily_sl !== undefined
    ? Number(body.max_daily_sl)
    : Number(fallback.max_daily_sl);
  const maxDailyEntry = body.max_daily_entry !== undefined
    ? Number(body.max_daily_entry)
    : Number(fallback.max_daily_entry);
  const targetSamples = body.target_samples !== undefined
    ? Number(body.target_samples)
    : Number(fallback.target_samples ?? 100);
  const defaultPair = (body.default_pair !== undefined
    ? String(body.default_pair)
    : String(fallback.default_pair || 'XAUUSD')).trim().toUpperCase().slice(0, 20);

  if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
    return { valid: false, error: 'Modal awal wajib lebih besar dari 0.' };
  }
  if (!Number.isFinite(riskPerTrade) || riskPerTrade <= 0) {
    return { valid: false, error: 'Risk per trade wajib lebih besar dari 0.' };
  }
  if (!Number.isFinite(dailyTarget) || dailyTarget <= 0) {
    return { valid: false, error: 'Target profit harian wajib lebih besar dari 0.' };
  }
  if (!Number.isInteger(maxDailySl) || maxDailySl < 1 || maxDailySl > 20) {
    return { valid: false, error: 'Maksimal SL harian wajib bilangan bulat 1 sampai 20.' };
  }
  if (!Number.isInteger(maxDailyEntry) || maxDailyEntry < 1 || maxDailyEntry > 50) {
    return { valid: false, error: 'Maksimal entry harian wajib bilangan bulat 1 sampai 50.' };
  }
  if (!Number.isInteger(targetSamples) || targetSamples < 1 || targetSamples > 10000) {
    return { valid: false, error: 'Target sampel wajib bilangan bulat 1 sampai 10000.' };
  }
  if (!defaultPair) {
    return { valid: false, error: 'Default pair wajib diisi.' };
  }

  return {
    valid: true,
    data: {
      name: name.slice(0, 80),
      initial_capital: Math.round(initialCapital),
      risk_per_trade: Math.round(riskPerTrade),
      daily_target: Math.round(dailyTarget),
      max_daily_sl: maxDailySl,
      max_daily_entry: maxDailyEntry,
      target_samples: targetSamples,
      default_pair: defaultPair,
    },
  };
}

module.exports = {
  parseDecimal,
  parseIdrNumber,
  parseBoolean,
  round2,
  validateTradeInput,
  validateCloseInput,
  validateConfigInput,
};
