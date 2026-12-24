'use strict';

const { getTodayWib, formatIdr } = require('./time');

/**
 * Core Daily Guardrail Engine (WIB / Asia/Jakarta UTC+7).
 * Async version backed by Supabase store.
 */
async function checkDailyGuardrail(store, configId, todayWib = getTodayWib()) {
  const config = await store.getConfigById(configId);
  if (!config) {
    throw new Error(`Strategy config ${configId} not found`);
  }

  const [todayTrades, manualLock] = await Promise.all([
    store.getTradesByDate(config.id, todayWib),
    store.getDailyLock(config.id, todayWib),
  ]);

  let entryCount = 0;
  let slCount = 0;
  let dailyPnl = 0;

  for (const t of todayTrades) {
    if (t.status !== 'CANCELLED') {
      entryCount += 1;
      if (t.result === 'SL') {
        slCount += 1;
      }
    }
    if (t.status === 'CLOSED') {
      dailyPnl += Number(t.pnl_idr || 0);
    }
  }

  const maxDailyEntry = config.max_daily_entry;
  const maxDailySl = config.max_daily_sl;
  const dailyTarget = config.daily_target;

  const isManualLocked = Boolean(manualLock);
  const isSlLimitReached = slCount >= maxDailySl;
  const isEntryLimitReached = entryCount >= maxDailyEntry;

  const hardLock = isManualLocked || isSlLimitReached || isEntryLimitReached;

  let lockReason = null;
  let lockMessage = null;
  if (isManualLocked) {
    lockReason = 'MANUAL_LOCK';
    lockMessage = 'Sesi trading hari ini dikunci manual (Selesai Trading). Pencatatan dibuka kembali pukul 00:00 WIB besok.';
  } else if (isSlLimitReached) {
    lockReason = 'MAX_DAILY_SL';
    lockMessage = `Batas maksimal SL harian (${slCount}/${maxDailySl}) telah tercapai. Sistem terkunci hingga 00:00 WIB besok.`;
  } else if (isEntryLimitReached) {
    lockReason = 'MAX_DAILY_ENTRY';
    lockMessage = `Batas maksimal entry harian (${entryCount}/${maxDailyEntry}) telah tercapai. Sistem terkunci hingga 00:00 WIB besok.`;
  }

  const dailyTargetReached = dailyPnl >= dailyTarget;
  const softWarning = !hardLock && dailyTargetReached;
  const softWarningMessage = `Target profit harian ${formatIdr(dailyTarget)} tercapai! Disarankan berhenti.`;

  return {
    config_id: config.id,
    today_wib: todayWib,
    entry_count: entryCount,
    sl_count: slCount,
    max_daily_entry: maxDailyEntry,
    max_daily_sl: maxDailySl,
    remaining_entry: Math.max(0, maxDailyEntry - entryCount),
    remaining_sl: Math.max(0, maxDailySl - slCount),
    daily_pnl: Math.round(dailyPnl),
    daily_target: dailyTarget,
    daily_target_reached: dailyTargetReached,
    manual_locked: isManualLocked,
    manual_lock: manualLock || null,
    hard_lock: hardLock,
    lock_reason: lockReason,
    lock_message: lockMessage,
    soft_warning: softWarning,
    soft_warning_message: dailyTargetReached ? softWarningMessage : null,
  };
}

module.exports = {
  checkDailyGuardrail,
};
