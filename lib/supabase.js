'use strict';

const { createClient } = require('@supabase/supabase-js');

const DEFAULT_STRATEGY_CONFIG = {
  name: 'Limit Order XAU 2027 v1.0',
  initial_capital: 200000,
  risk_per_trade: 5152,
  daily_target: 5000,
  max_daily_sl: 2,
  max_daily_entry: 3,
  target_samples: 100,
  default_pair: 'XAUUSD',
};

function createSupabaseClient(url, anonKey) {
  if (!url || !anonKey) {
    throw new Error('SUPABASE_URL dan SUPABASE_ANON_KEY wajib diisi.');
  }
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function assertNoError(error, context) {
  if (error) {
    const err = new Error(`Supabase error (${context}): ${error.message || String(error)}`);
    err.statusCode = 500;
    err.cause = error;
    throw err;
  }
}

function normalizeConfigRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    initial_capital: Number(row.initial_capital),
    risk_per_trade: Number(row.risk_per_trade),
    daily_target: Number(row.daily_target),
    max_daily_sl: Number(row.max_daily_sl),
    max_daily_entry: Number(row.max_daily_entry),
    target_samples: Number(row.target_samples),
    default_pair: row.default_pair,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
  };
}

function normalizeTradeRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    config_id: Number(row.config_id),
    trade_date: typeof row.trade_date === 'string' ? row.trade_date.slice(0, 10) : row.trade_date,
    pair: row.pair,
    direction: row.direction,
    entry_price: Number(row.entry_price),
    sl_price: Number(row.sl_price),
    tp_price: Number(row.tp_price),
    planned_rr: Number(row.planned_rr),
    status: row.status,
    result: row.result || null,
    pnl_idr: Number(row.pnl_idr),
    is_following_plan: Boolean(row.is_following_plan),
    session: row.session,
    notes: row.notes || '',
    created_at: row.created_at,
    closed_at: row.closed_at || null,
  };
}

function normalizeLockRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    lock_date: typeof row.lock_date === 'string' ? row.lock_date.slice(0, 10) : row.lock_date,
    config_id: Number(row.config_id),
    reason: row.reason,
    created_at: row.created_at,
  };
}

function createSupabaseStore(supabase) {
  if (!supabase || typeof supabase.from !== 'function') {
    throw new Error('Supabase client instance tidak valid.');
  }

  async function ensureDefaultConfig() {
    const { data, error } = await supabase
      .from('strategy_configs')
      .insert({
        name: DEFAULT_STRATEGY_CONFIG.name,
        initial_capital: DEFAULT_STRATEGY_CONFIG.initial_capital,
        risk_per_trade: DEFAULT_STRATEGY_CONFIG.risk_per_trade,
        daily_target: DEFAULT_STRATEGY_CONFIG.daily_target,
        max_daily_sl: DEFAULT_STRATEGY_CONFIG.max_daily_sl,
        max_daily_entry: DEFAULT_STRATEGY_CONFIG.max_daily_entry,
        target_samples: DEFAULT_STRATEGY_CONFIG.target_samples,
        default_pair: DEFAULT_STRATEGY_CONFIG.default_pair,
        is_active: true,
        created_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    assertNoError(error, 'ensureDefaultConfig');
    return normalizeConfigRow(data);
  }

  async function getActiveConfig() {
    const { data: activeRow, error: activeErr } = await supabase
      .from('strategy_configs')
      .select('*')
      .eq('is_active', true)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    assertNoError(activeErr, 'getActiveConfig');
    if (activeRow) {
      return normalizeConfigRow(activeRow);
    }

    // Fallback: if rows exist without is_active = true, activate latest
    const { data: latestRow, error: latestErr } = await supabase
      .from('strategy_configs')
      .select('*')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    assertNoError(latestErr, 'getActiveConfig.latest');

    if (latestRow) {
      const { data: updated, error: updErr } = await supabase
        .from('strategy_configs')
        .update({ is_active: true })
        .eq('id', Number(latestRow.id))
        .select('*')
        .single();
      assertNoError(updErr, 'getActiveConfig.activateLatest');
      return normalizeConfigRow(updated);
    }

    // Empty database: seed ONLY the default strategy_configs row (0 trades)
    return ensureDefaultConfig();
  }

  async function getAllConfigs() {
    const { data, error } = await supabase
      .from('strategy_configs')
      .select('*')
      .order('id', { ascending: false });
    assertNoError(error, 'getAllConfigs');
    return (data || []).map(normalizeConfigRow);
  }

  async function getConfigById(configId) {
    const { data, error } = await supabase
      .from('strategy_configs')
      .select('*')
      .eq('id', Number(configId))
      .maybeSingle();
    assertNoError(error, 'getConfigById');
    return normalizeConfigRow(data);
  }

  async function updateConfig(configId, fields) {
    const { data, error } = await supabase
      .from('strategy_configs')
      .update({
        name: fields.name,
        initial_capital: fields.initial_capital,
        risk_per_trade: fields.risk_per_trade,
        daily_target: fields.daily_target,
        max_daily_sl: fields.max_daily_sl,
        max_daily_entry: fields.max_daily_entry,
        target_samples: fields.target_samples,
        default_pair: fields.default_pair,
      })
      .eq('id', Number(configId))
      .select('*')
      .single();
    assertNoError(error, 'updateConfig');
    return normalizeConfigRow(data);
  }

  async function createConfigVersion(fields, createdAtIso) {
    const { error: deactErr } = await supabase
      .from('strategy_configs')
      .update({ is_active: false })
      .eq('is_active', true);
    assertNoError(deactErr, 'createConfigVersion.deactivate');

    const { data, error } = await supabase
      .from('strategy_configs')
      .insert({
        name: fields.name,
        initial_capital: fields.initial_capital,
        risk_per_trade: fields.risk_per_trade,
        daily_target: fields.daily_target,
        max_daily_sl: fields.max_daily_sl,
        max_daily_entry: fields.max_daily_entry,
        target_samples: fields.target_samples,
        default_pair: fields.default_pair,
        is_active: true,
        created_at: createdAtIso || new Date().toISOString(),
      })
      .select('*')
      .single();
    assertNoError(error, 'createConfigVersion.insert');
    return normalizeConfigRow(data);
  }

  async function activateConfig(targetId) {
    const id = Number(targetId);
    const { error: deactErr } = await supabase
      .from('strategy_configs')
      .update({ is_active: false })
      .neq('id', id);
    assertNoError(deactErr, 'activateConfig.deactivate');

    const { data, error } = await supabase
      .from('strategy_configs')
      .update({ is_active: true })
      .eq('id', id)
      .select('*')
      .single();
    assertNoError(error, 'activateConfig.activate');
    return normalizeConfigRow(data);
  }

  async function getTradesByConfig(configId, statusFilter = 'all') {
    const filter = String(statusFilter || 'all').toLowerCase();
    let query = supabase
      .from('trades')
      .select('*')
      .eq('config_id', Number(configId));

    if (filter === 'pending') {
      query = query
        .in('status', ['PENDING', 'OPEN'])
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else if (filter === 'closed') {
      query = query
        .eq('status', 'CLOSED')
        .order('closed_at', { ascending: false })
        .order('id', { ascending: false });
    } else if (filter === 'cancelled') {
      query = query
        .eq('status', 'CANCELLED')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else {
      query = query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    }

    const { data, error } = await query;
    assertNoError(error, 'getTradesByConfig');
    return (data || []).map(normalizeTradeRow);
  }

  async function getTradesForExport(configId) {
    const { data, error } = await supabase
      .from('trades')
      .select('*')
      .eq('config_id', Number(configId))
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });
    assertNoError(error, 'getTradesForExport');
    return (data || []).map(normalizeTradeRow);
  }

  async function getClosedTradesOrdered(configId) {
    const { data, error } = await supabase
      .from('trades')
      .select('*')
      .eq('config_id', Number(configId))
      .eq('status', 'CLOSED')
      .order('closed_at', { ascending: true })
      .order('id', { ascending: true });
    assertNoError(error, 'getClosedTradesOrdered');
    return (data || []).map(normalizeTradeRow);
  }

  async function getTradesByDate(configId, tradeDate) {
    const { data, error } = await supabase
      .from('trades')
      .select('*')
      .eq('config_id', Number(configId))
      .eq('trade_date', tradeDate);
    assertNoError(error, 'getTradesByDate');
    return (data || []).map(normalizeTradeRow);
  }

  async function getTradeById(tradeId, configId) {
    const { data, error } = await supabase
      .from('trades')
      .select('*')
      .eq('id', Number(tradeId))
      .eq('config_id', Number(configId))
      .maybeSingle();
    assertNoError(error, 'getTradeById');
    return normalizeTradeRow(data);
  }

  async function insertTrade(tradeData) {
    const { data, error } = await supabase
      .from('trades')
      .insert({
        config_id: Number(tradeData.config_id),
        trade_date: tradeData.trade_date,
        pair: tradeData.pair,
        direction: tradeData.direction,
        entry_price: tradeData.entry_price,
        sl_price: tradeData.sl_price,
        tp_price: tradeData.tp_price,
        planned_rr: tradeData.planned_rr,
        status: tradeData.status,
        result: null,
        pnl_idr: 0,
        is_following_plan: Boolean(tradeData.is_following_plan),
        session: tradeData.session,
        notes: tradeData.notes || '',
        created_at: tradeData.created_at,
        closed_at: null,
      })
      .select('*')
      .single();
    assertNoError(error, 'insertTrade');
    return normalizeTradeRow(data);
  }

  async function updateTrade(tradeId, patch) {
    const { data, error } = await supabase
      .from('trades')
      .update(patch)
      .eq('id', Number(tradeId))
      .select('*')
      .single();
    assertNoError(error, 'updateTrade');
    return normalizeTradeRow(data);
  }

  async function resetConfigData(configId) {
    const id = Number(configId);
    const { error: trErr } = await supabase
      .from('trades')
      .delete()
      .eq('config_id', id);
    assertNoError(trErr, 'resetConfigData.trades');

    const { error: lkErr } = await supabase
      .from('daily_locks')
      .delete()
      .eq('config_id', id);
    assertNoError(lkErr, 'resetConfigData.daily_locks');
  }

  async function getDailyLock(configId, lockDate) {
    const { data, error } = await supabase
      .from('daily_locks')
      .select('*')
      .eq('config_id', Number(configId))
      .eq('lock_date', lockDate)
      .maybeSingle();
    assertNoError(error, 'getDailyLock');
    return normalizeLockRow(data);
  }

  async function upsertManualLock(configId, lockDate, reason, createdAtIso) {
    const id = Number(configId);
    const { error: upsertErr } = await supabase
      .from('daily_locks')
      .upsert(
        {
          lock_date: lockDate,
          config_id: id,
          reason: reason || 'MANUAL_LOCK',
          created_at: createdAtIso || new Date().toISOString(),
        },
        { onConflict: 'lock_date,config_id', ignoreDuplicates: true }
      );
    assertNoError(upsertErr, 'upsertManualLock');
    return getDailyLock(id, lockDate);
  }

  return {
    getActiveConfig,
    getAllConfigs,
    getConfigById,
    updateConfig,
    createConfigVersion,
    activateConfig,
    getTradesByConfig,
    getTradesForExport,
    getClosedTradesOrdered,
    getTradesByDate,
    getTradeById,
    insertTrade,
    updateTrade,
    resetConfigData,
    getDailyLock,
    upsertManualLock,
  };
}

module.exports = {
  DEFAULT_STRATEGY_CONFIG,
  createSupabaseClient,
  createSupabaseStore,
  normalizeConfigRow,
  normalizeTradeRow,
  normalizeLockRow,
};
