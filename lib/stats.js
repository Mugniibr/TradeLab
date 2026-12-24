'use strict';

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Real-Time Statistics Engine.
 * Evaluates CLOSED trades ONLY, strictly ordered by closed_at ASC, id ASC.
 * Async version backed by Supabase store.
 */
async function computeDashboardStats(store, config) {
  const closedTrades = await store.getClosedTradesOrdered(config.id);

  const initialCapital = Number(config.initial_capital);
  const targetSamples = Number(config.target_samples || 100);
  const closedCount = closedTrades.length;

  let totalPnl = 0;
  let tpCount = 0;
  let slCount = 0;
  let bepCount = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winTradeCount = 0;
  let lossTradeCount = 0;
  let followingPlanCount = 0;

  let runningEquity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownIdr = 0;
  let maxDrawdownPct = 0;

  const equityCurve = [{ trade_no: 0, equity: initialCapital }];

  closedTrades.forEach((trade, idx) => {
    const pnl = Number(trade.pnl_idr || 0);
    totalPnl += pnl;
    runningEquity += pnl;

    if (trade.result === 'TP') tpCount += 1;
    else if (trade.result === 'SL') slCount += 1;
    else if (trade.result === 'BEP') bepCount += 1;

    if (pnl > 0) {
      grossProfit += pnl;
      winTradeCount += 1;
    } else if (pnl < 0) {
      grossLoss += pnl;
      lossTradeCount += 1;
    }

    if (trade.is_following_plan) {
      followingPlanCount += 1;
    }

    if (runningEquity > peakEquity) {
      peakEquity = runningEquity;
    }
    const drawdownIdr = peakEquity - runningEquity;
    if (drawdownIdr > maxDrawdownIdr) {
      maxDrawdownIdr = drawdownIdr;
    }
    if (peakEquity > 0) {
      const ddPct = (drawdownIdr / peakEquity) * 100;
      if (ddPct > maxDrawdownPct) {
        maxDrawdownPct = ddPct;
      }
    }

    equityCurve.push({
      trade_no: idx + 1,
      equity: Math.round(runningEquity),
      pnl_idr: Math.round(pnl),
      trade_date: trade.trade_date,
      result: trade.result,
    });
  });

  const currentBalance = Math.round(initialCapital + totalPnl);
  const netPnlPct = initialCapital > 0 ? round2((totalPnl / initialCapital) * 100) : 0;
  const sampleProgressPct = targetSamples > 0 ? Math.min(100, round2((closedCount / targetSamples) * 100)) : 0;

  let phaseLabel;
  if (closedCount < 50) {
    phaseLabel = 'Fase Pengumpulan Data — Jangan ubah strategi';
  } else if (closedCount < targetSamples) {
    phaseLabel = 'Fase Validasi Sampel — Pertahankan konsistensi';
  } else {
    phaseLabel = 'Target Sampel Tercapai — Evaluasi Strategi';
  }

  const winRatePct = closedCount > 0 ? round2((tpCount / closedCount) * 100) : 0;

  let profitFactor = 0;
  let profitFactorDisplay = '0.00';
  if (grossLoss === 0) {
    if (grossProfit > 0) {
      profitFactor = null;
      profitFactorDisplay = '∞';
    } else {
      profitFactor = 0;
      profitFactorDisplay = '0.00';
    }
  } else {
    profitFactor = round2(grossProfit / Math.abs(grossLoss));
    profitFactorDisplay = profitFactor.toFixed(2);
  }

  let expectancyIdr = 0;
  if (closedCount > 0) {
    const winRate = winTradeCount / closedCount;
    const lossRate = lossTradeCount / closedCount;
    const avgWin = winTradeCount > 0 ? grossProfit / winTradeCount : 0;
    const avgLoss = lossTradeCount > 0 ? grossLoss / lossTradeCount : 0;
    expectancyIdr = Math.round((winRate * avgWin) - (lossRate * Math.abs(avgLoss)));
  }

  const disciplineScorePct = closedCount > 0 ? round2((followingPlanCount / closedCount) * 100) : 0;

  const avgWinIdr = winTradeCount > 0 ? Math.round(grossProfit / winTradeCount) : 0;
  const avgLossIdr = lossTradeCount > 0 ? Math.round(Math.abs(grossLoss) / lossTradeCount) : 0;

  return {
    initial_capital: initialCapital,
    current_balance: currentBalance,
    total_pnl_idr: Math.round(totalPnl),
    net_pnl_pct: netPnlPct,
    closed_count: closedCount,
    target_samples: targetSamples,
    sample_progress_pct: sampleProgressPct,
    phase_label: phaseLabel,
    tp_count: tpCount,
    sl_count: slCount,
    bep_count: bepCount,
    win_rate_pct: winRatePct,
    gross_profit: Math.round(grossProfit),
    gross_loss: Math.round(grossLoss),
    profit_factor: profitFactor,
    profit_factor_display: profitFactorDisplay,
    avg_win_idr: avgWinIdr,
    avg_loss_idr: avgLossIdr,
    expectancy_idr: expectancyIdr,
    max_drawdown_idr: Math.round(maxDrawdownIdr),
    max_drawdown_pct: round2(maxDrawdownPct),
    following_plan_count: followingPlanCount,
    discipline_score_pct: disciplineScorePct,
    equity_curve: equityCurve,
  };
}

module.exports = {
  computeDashboardStats,
};
