/** Locale-aware formatting. Pure functions, unit-tested without a browser. */

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const formatMoney = (value) =>
  '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

/** Compact money for chart labels: ₹2.5Cr, ₹2.5L, ₹45k, ₹3.5k, ₹800. */
export function formatMoneyShort(value) {
  const amount = Math.abs(Number(value) || 0);
  const oneDecimal = (n) => {
    const rounded = Math.round(n * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  };
  if (amount >= 1e7) return '₹' + oneDecimal(amount / 1e7) + 'Cr';
  if (amount >= 1e5) return '₹' + oneDecimal(amount / 1e5) + 'L';
  if (amount >= 1000) return '₹' + oneDecimal(amount / 1000) + 'k';
  return '₹' + Math.round(amount);
}

/** Local `YYYY-MM-DD` key for a Date (never UTC-shifted). */
export const dayKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** `2026-04-02` → `2 Apr 2026`. */
export function formatDate(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return String(value);
  return `${day} ${MONTH_SHORT[month - 1]} ${year}`;
}

/** `2026-04-02` → `2 Apr` (the month/year come from the group heading on phones). */
export function formatShortDate(value) {
  if (!value) return '—';
  const [, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!month || !day) return String(value);
  return `${day} ${MONTH_SHORT[month - 1]}`;
}

/** `2026-12-30` → `30 Dec 2026 (Wed)` using UTC day math so the weekday never shifts. */
export function formatLongDateWithDay(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return String(value);
  const weekday = DAY_SHORT[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${day} ${MONTH_SHORT[month - 1]} ${year} (${weekday})`;
}

/** `2026-12-30` → `30/12 (Wed)` using UTC day math so the weekday never shifts. */
export function formatDayMonthWithDay(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return String(value);
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const weekday = DAY_SHORT[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${dd}/${mm} (${weekday})`;
}

/** `2026-12-19` → `19-12-26 (Sat)` using UTC day math so the weekday never shifts. */
export function formatDateWithDay(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return String(value);
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const yy = String(year).slice(-2);
  const weekday = DAY_SHORT[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${dd}-${mm}-${yy} (${weekday})`;
}

/** `14:30:00` → `2:30 pm`. */
export function formatTime(value) {
  if (!value) return '';
  const [hours, minutes] = String(value).split(':');
  const suffix = Number(hours) >= 12 ? 'pm' : 'am';
  const hour12 = Number(hours) % 12 || 12;
  return `${hour12}:${minutes} ${suffix}`;
}

/** `2026-04` → `Apr 2026`. */
export function formatMonth(yearMonth) {
  const [year, month] = String(yearMonth).split('-').map(Number);
  return `${MONTH_SHORT[month - 1]} ${year}`;
}

/** Inclusive day count of a (possibly multi-day) shoot. */
export function daySpan(startDate, endDate) {
  if (!endDate || endDate === startDate) return 1;
  const days = Math.round((new Date(endDate) - new Date(startDate)) / 86400000) + 1;
  return Math.max(1, days);
}
