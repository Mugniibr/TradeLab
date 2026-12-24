'use strict';

const WIB_TIMEZONE = 'Asia/Jakarta';

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: WIB_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const SHORT_MONTHS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

/**
 * Returns the date string YYYY-MM-DD in Asia/Jakarta (WIB, UTC+7).
 */
function getTodayWib(date = new Date()) {
  const parts = WIB_DATE_FORMATTER.formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Formats an integer/numeric value as Indonesian Rupiah with dot separators.
 * Example: 200000 -> "Rp200.000", signed +10304 -> "+Rp10.304", signed -5152 -> "-Rp5.152".
 */
function formatIdr(value, options = {}) {
  const { signed = false } = options;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return 'Rp0';
  }
  const rounded = Math.round(num);
  const absFormatted = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  if (rounded < 0) {
    return `-Rp${absFormatted}`;
  }
  if (signed && rounded > 0) {
    return `+Rp${absFormatted}`;
  }
  return `Rp${absFormatted}`;
}

/**
 * Converts YYYY-MM-DD to short Indonesian display date, e.g. "02 Jan 2027".
 */
function formatShortDateId(ymd) {
  if (!ymd || typeof ymd !== 'string') return '';
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return ymd;
  const year = match[1];
  const monthIdx = parseInt(match[2], 10) - 1;
  const day = match[3];
  const monthName = SHORT_MONTHS_ID[monthIdx] || match[2];
  return `${day} ${monthName} ${year}`;
}

module.exports = {
  WIB_TIMEZONE,
  getTodayWib,
  formatIdr,
  formatShortDateId,
};
