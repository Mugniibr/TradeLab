'use strict';

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function generateTradesCsv(trades, configName = '') {
  const headers = [
    'ID',
    'Strategi',
    'Tanggal (WIB)',
    'Pair',
    'Arah',
    'Sesi',
    'Entry Price',
    'Stop Loss',
    'Take Profit',
    'Planned R:R',
    'Status',
    'Hasil',
    'PnL (IDR)',
    'Sesuai Plan',
    'Catatan',
    'Dibuat Pada',
    'Ditutup Pada',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const t of trades) {
    lines.push([
      t.id,
      configName,
      t.trade_date,
      t.pair,
      t.direction,
      t.session,
      t.entry_price,
      t.sl_price,
      t.tp_price,
      t.planned_rr,
      t.status,
      t.result || '',
      t.pnl_idr,
      t.is_following_plan ? 'Ya' : 'Tidak',
      t.notes || '',
      t.created_at,
      t.closed_at || '',
    ].map(escapeCsvCell).join(','));
  }

  // Include UTF-8 BOM for Excel compatibility
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

module.exports = {
  escapeCsvCell,
  generateTradesCsv,
};
