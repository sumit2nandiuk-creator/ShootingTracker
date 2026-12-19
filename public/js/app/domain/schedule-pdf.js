import { DAY_SHORT, MONTH_NAMES, MONTH_SHORT } from '../core/format.js';
import { appStatus } from './shoot-status.js';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 36;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 523.28 pt
const FOOTER_Y = 804;
const MAX_CONTENT_Y = 786;
const GRID_GAP = 12;
const HALF_CARD_W = (CONTENT_W - GRID_GAP) / 2;

const FULL_COLS = Object.freeze({
  date: { x: MARGIN_X, w: 76 },
  title: { x: MARGIN_X + 76, w: 186 },
  coord: { x: MARGIN_X + 262, w: 78 },
  fee: { x: MARGIN_X + 340, w: 60 },
  paid: { x: MARGIN_X + 400, w: 55 },
  status: { x: MARGIN_X + 455, w: 68 }
});

const PALETTE = Object.freeze({
  primary: '#7c3aed',
  primaryDark: '#5b21b6',
  primaryGlow: '#8b5cf6',
  primarySoft: '#f3f1fb',
  primaryBorder: '#c4b5fd',
  slateHero: '#1e1b4b',
  slateRing: '#312e81',
  slateRingSoft: '#3730a3',
  todayBg: '#f5f2ff',
  zebraBg: '#faf9fd',
  surface: '#ffffff',
  surfaceSoft: '#f8fafc',
  ink: '#0f172a',
  inkSoft: '#334155',
  muted: '#64748b',
  line: '#e2e8f0',
  lineSoft: '#eceaf5',
  dividerSoft: '#eef2f7',
  green: '#15803d',
  greenSoft: '#ecfdf5',
  greenBorder: '#bbf7d0',
  greenBg: '#dcfce7',
  greenText: '#166534',
  amber: '#b45309',
  amberBg: '#fef3c7',
  amberText: '#92400e',
  red: '#be123c',
  redBg: '#ffe4e6',
  redText: '#9f1239',
  indigo: '#4338ca',
  indigoBg: '#e0e7ff',
  indigoText: '#3730a3',
  violetSoft: '#f5f3ff',
  violetBorder: '#ddd6fe',
  violetBg: '#ede9fe',
  violetText: '#6d28d9'
});

/**
 * Available schedule PDF report modes on the Home tab.
 */
export const PDF_PERIODS = Object.freeze([
  'week',
  'next-week',
  'month',
  'year',
  'range',
  'upcoming',
  'all'
]);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;
const ISO_YEAR = /^\d{4}$/;

/**
 * Parse a `YYYY-MM-DD` string as a UTC Date so weekday/range math never shifts
 * across local timezones or DST boundaries.
 */
function parseUtcDate(key) {
  const [y, m, d] = String(key).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcKey(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(key, delta) {
  const date = parseUtcDate(key);
  date.setUTCDate(date.getUTCDate() + delta);
  return formatUtcKey(date);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatDisplayDate(key) {
  if (!key) return '';
  const [y, m, d] = String(key).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(key);
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT[m - 1]} ${y}`;
}

function formatShortDateWithDay(key) {
  if (!key) return '-';
  const [y, m, d] = String(key).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(key);
  const weekday = DAY_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}-${String(y).slice(-2)} (${weekday})`;
}

function formatShortDayMonth(key) {
  const [y, m, d] = String(key).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(key);
  return `${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}-${String(y).slice(-2)}`;
}

function dateTileParts(key) {
  const [y, m, d] = String(key || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return { dow: '', day: '--', mon: '' };
  const dow = DAY_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()].toUpperCase();
  return {
    dow,
    day: String(d).padStart(2, '0'),
    mon: MONTH_SHORT[m - 1].toUpperCase()
  };
}

function formatTime12(value) {
  if (!value) return '';
  const [hoursRaw, minutesRaw] = String(value).split(':');
  const hours = Number(hoursRaw);
  const minutes = minutesRaw || '00';
  if (Number.isNaN(hours)) return '';
  const suffix = hours >= 12 ? 'pm' : 'am';
  const hour12 = hours % 12 || 12;
  return `${hour12}:${minutes.slice(0, 2)} ${suffix}`;
}

function formatPdfMoney(value) {
  const n = Math.round(Number(value) || 0);
  const sign = n < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(n).toLocaleString('en-IN')}`;
}

function monthHeading(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  if (!y || !m) return 'UNDATED';
  return `${MONTH_NAMES[m - 1].toUpperCase()} ${y}`;
}

function withFilenameSuffix(baseName, excludePrivate) {
  return excludePrivate ? `${baseName}-Schedule.pdf` : `${baseName}.pdf`;
}

/**
 * Resolve a schedule report mode and optional user selection into inclusive
 * `from`/`to` bounds, display title, badge text, date range label, and filename.
 *
 * @param {'week'|'next-week'|'month'|'year'|'range'|'upcoming'|'all'} period
 * @param {{
 *   today: string,
 *   weekDate?: string,
 *   selectedMonth?: string,
 *   selectedYear?: string|number,
 *   fromDate?: string,
 *   toDate?: string,
 *   excludePrivate?: boolean
 * }} options
 */
export function resolveScheduleRange(
  period,
  {
    today,
    weekDate = '',
    selectedMonth = '',
    selectedYear = '',
    fromDate = '',
    toDate = '',
    excludePrivate = false
  }
) {
  const validMonth = ISO_MONTH.test(selectedMonth) ? selectedMonth : '';
  const validYear = ISO_YEAR.test(String(selectedYear || '')) ? Number(selectedYear) : 0;
  const [ty, tm] = today.split('-').map(Number);

  if (period === 'week' || period === 'next-week') {
    const anchor = period === 'week' && ISO_DATE.test(weekDate) ? weekDate : today;
    const anchorDate = parseUtcDate(anchor);
    const mondayOffset = (anchorDate.getUTCDay() + 6) % 7;
    const from = period === 'week' ? addDays(anchor, -mondayOffset) : addDays(today, 7 - mondayOffset);
    const to = addDays(from, 6);
    const isNextWeek = period === 'next-week';
    return {
      period,
      from,
      to,
      title: isNextWeek ? 'Next Week Schedule' : 'Weekly Schedule',
      badge: isNextWeek ? 'NEXT WEEK' : 'WEEKLY',
      rangeLabel: `${formatDisplayDate(from)} - ${formatDisplayDate(to)}`,
      shortLabel: `${formatShortDayMonth(from)} to ${formatShortDayMonth(to)}`,
      filename: withFilenameSuffix(`Income-Tracker-${isNextWeek ? 'Next-Week' : 'Weekly'}-${from}`, excludePrivate)
    };
  }

  if (period === 'month') {
    const [y, m] = validMonth ? validMonth.split('-').map(Number) : [ty, tm];
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const from = `${ym}-01`;
    const to = `${ym}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
    return {
      period,
      from,
      to,
      title: 'Monthly Schedule',
      badge: `${MONTH_SHORT[m - 1].toUpperCase()} ${y}`,
      rangeLabel: `${formatDisplayDate(from)} - ${formatDisplayDate(to)}`,
      shortLabel: `${MONTH_SHORT[m - 1]} ${y}`,
      filename: withFilenameSuffix(`Income-Tracker-Monthly-${ym}`, excludePrivate)
    };
  }

  if (period === 'year') {
    const y = validYear || (validMonth ? Number(validMonth.slice(0, 4)) : ty);
    const from = `${y}-01-01`;
    const to = `${y}-12-31`;
    return {
      period,
      from,
      to,
      title: 'Yearly Schedule',
      badge: `YEAR ${y}`,
      rangeLabel: `${formatDisplayDate(from)} - ${formatDisplayDate(to)}`,
      shortLabel: String(y),
      filename: withFilenameSuffix(`Income-Tracker-Yearly-${y}`, excludePrivate)
    };
  }

  if (period === 'range') {
    if (!ISO_DATE.test(fromDate) || !ISO_DATE.test(toDate)) {
      throw new Error('Select both start and end dates for the custom range');
    }
    if (fromDate > toDate) {
      throw new Error('Start date cannot be after end date');
    }
    return {
      period,
      from: fromDate,
      to: toDate,
      title: 'Custom Range Schedule',
      badge: 'CUSTOM RANGE',
      rangeLabel: `${formatDisplayDate(fromDate)} - ${formatDisplayDate(toDate)}`,
      shortLabel: `${formatShortDayMonth(fromDate)} to ${formatShortDayMonth(toDate)}`,
      filename: withFilenameSuffix(`Income-Tracker-Range-${fromDate}-to-${toDate}`, excludePrivate)
    };
  }

  if (period === 'upcoming') {
    const from = today;
    const to = addDays(today, 29);
    return {
      period,
      from,
      to,
      title: '30-Day Upcoming Schedule',
      badge: 'NEXT 30 DAYS',
      rangeLabel: `${formatDisplayDate(from)} - ${formatDisplayDate(to)}`,
      shortLabel: 'Next 30 days',
      filename: withFilenameSuffix(`Income-Tracker-Upcoming-30d-${from}`, excludePrivate)
    };
  }

  return {
    period: 'all',
    from: null,
    to: null,
    title: 'Complete Schedule',
    badge: 'ALL TIME',
    rangeLabel: 'All Recorded Entries',
    shortLabel: 'All time',
    filename: withFilenameSuffix(`Income-Tracker-All-Time-${today}`, excludePrivate)
  };
}

/**
 * Normalize text to printable ASCII safe for built-in PDF WinAnsi Helvetica
 * fonts (converting smart quotes, dashes, arrows and the rupee sign cleanly).
 */
export function sanitizePdfText(value) {
  return String(value ?? '')
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2026/g, '...')
    .replace(/[\u00B7\u2022]/g, '|')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function escapePdfString(value) {
  return sanitizePdfText(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function charWidthFactor(ch, bold) {
  if (ch === ' ' || ch === 'i' || ch === 'l' || ch === 'I' || ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === '!' || ch === '|' || ch === "'") {
    return bold ? 0.30 : 0.27;
  }
  if (ch === 'f' || ch === 'j' || ch === 'r' || ch === 't' || ch === '(' || ch === ')' || ch === '-') {
    return bold ? 0.38 : 0.34;
  }
  if (ch === 'W' || ch === 'M' || ch === 'm' || ch === 'w' || ch === '%' || ch === '@') {
    return bold ? 0.88 : 0.84;
  }
  if (ch >= 'A' && ch <= 'Z') return bold ? 0.72 : 0.68;
  if (ch >= '0' && ch <= '9') return 0.56;
  return bold ? 0.57 : 0.53;
}

function estimateTextWidth(text, size, bold = false) {
  const clean = sanitizePdfText(text);
  let sum = 0;
  for (let i = 0; i < clean.length; i += 1) sum += charWidthFactor(clean[i], bold);
  return sum * size;
}

function truncateText(text, maxWidth, size, bold = false) {
  const clean = sanitizePdfText(text);
  if (estimateTextWidth(clean, size, bold) <= maxWidth) return clean;
  const ellipsis = '...';
  let result = clean;
  while (result.length > 0 && estimateTextWidth(result + ellipsis, size, bold) > maxWidth) {
    result = result.slice(0, -1).trimEnd();
  }
  return result ? result + ellipsis : '';
}

function wrapText(text, maxWidth, size, bold = false, maxLines = 2) {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, size, bold) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    if (lines.length === maxLines - 1) {
      const remaining = words.slice(i).join(' ');
      lines.push(truncateText(remaining, maxWidth, size, bold));
      return lines;
    }
    current = truncateText(word, maxWidth, size, bold);
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function hexToRgb(hex) {
  const raw = hex.replace('#', '');
  const r = (parseInt(raw.slice(0, 2), 16) / 255).toFixed(3);
  const g = (parseInt(raw.slice(2, 4), 16) / 255).toFixed(3);
  const b = (parseInt(raw.slice(4, 6), 16) / 255).toFixed(3);
  return `${r} ${g} ${b}`;
}

function yPdf(top) {
  return (PAGE_H - top).toFixed(2);
}

function f(num) {
  return Number(num).toFixed(2);
}

/** Tiny fluent canvas producing PDF 1.4 vector + text commands. */
class PageCanvas {
  constructor() {
    this.ops = [];
  }

  fillColor(hex) {
    this.ops.push(`${hexToRgb(hex)} rg`);
  }

  strokeColor(hex, width = 0.6) {
    this.ops.push(`${hexToRgb(hex)} RG ${f(width)} w`);
  }

  rect(x, top, w, h, { fill, stroke, lineWidth = 0.6 } = {}) {
    const y = PAGE_H - top - h;
    if (fill) this.fillColor(fill);
    if (stroke) this.strokeColor(stroke, lineWidth);
    const mode = fill && stroke ? 'B' : fill ? 'f' : 'S';
    this.ops.push(`${f(x)} ${f(y)} ${f(w)} ${f(h)} re ${mode}`);
  }

  roundedRect(x, top, w, h, r, { fill, stroke, lineWidth = 0.6 } = {}) {
    const radius = Math.min(r, w / 2, h / 2);
    const k = radius * 0.55228475;
    const x0 = x;
    const x1 = x + w;
    const y0 = PAGE_H - top - h;
    const y1 = PAGE_H - top;
    if (fill) this.fillColor(fill);
    if (stroke) this.strokeColor(stroke, lineWidth);
    const mode = fill && stroke ? 'B' : fill ? 'f' : 'S';
    this.ops.push([
      `${f(x0 + radius)} ${f(y0)} m`,
      `${f(x1 - radius)} ${f(y0)} l`,
      `${f(x1 - radius + k)} ${f(y0)} ${f(x1)} ${f(y0 + radius - k)} ${f(x1)} ${f(y0 + radius)} c`,
      `${f(x1)} ${f(y1 - radius)} l`,
      `${f(x1)} ${f(y1 - radius + k)} ${f(x1 - radius + k)} ${f(y1)} ${f(x1 - radius)} ${f(y1)} c`,
      `${f(x0 + radius)} ${f(y1)} l`,
      `${f(x0 + radius - k)} ${f(y1)} ${f(x0)} ${f(y1 - radius + k)} ${f(x0)} ${f(y1 - radius)} c`,
      `${f(x0)} ${f(y0 + radius)} l`,
      `${f(x0)} ${f(y0 + radius - k)} ${f(x0 + radius - k)} ${f(y0)} ${f(x0 + radius)} ${f(y0)} c`,
      mode
    ].join(' '));
  }

  circle(cx, cTop, r, { fill, stroke, lineWidth = 0.6 } = {}) {
    const cy = PAGE_H - cTop;
    const k = r * 0.55228475;
    if (fill) this.fillColor(fill);
    if (stroke) this.strokeColor(stroke, lineWidth);
    const mode = fill && stroke ? 'B' : fill ? 'f' : 'S';
    this.ops.push([
      `${f(cx + r)} ${f(cy)} m`,
      `${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c`,
      `${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)} c`,
      `${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c`,
      `${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)} c`,
      mode
    ].join(' '));
  }

  line(x1, top1, x2, top2, color, width = 0.6) {
    this.strokeColor(color, width);
    this.ops.push(`${f(x1)} ${yPdf(top1)} m ${f(x2)} ${yPdf(top2)} l S`);
  }

  text(str, x, baselineTop, { size = 9, bold = false, color = PALETTE.ink, align = 'left' } = {}) {
    const clean = sanitizePdfText(str);
    if (!clean) return;
    let drawX = x;
    if (align === 'right') drawX = x - estimateTextWidth(clean, size, bold);
    else if (align === 'center') drawX = x - estimateTextWidth(clean, size, bold) / 2;
    const font = bold ? '/F2' : '/F1';
    this.fillColor(color);
    this.ops.push(`BT ${font} ${f(size)} Tf 1 0 0 1 ${f(drawX)} ${yPdf(baselineTop)} Tm (${escapePdfString(clean)}) Tj ET`);
  }

  pill(label, x, top, w, h, { bg, color }) {
    this.roundedRect(x, top, w, h, h / 2, { fill: bg });
    this.text(label, x + w / 2, top + h * 0.72, { size: 5.8, bold: true, color, align: 'center' });
  }

  /** Minimal crisp vector wallet icon echoing the Income Tracker app mark. */
  walletBadge(x, top, size) {
    this.roundedRect(x, top, size, size, size * 0.28, { fill: '#ffffff' });
    const p = size * 0.26;
    const wx = x + p;
    const wy = top + p + 1;
    const ww = size - p * 2;
    const wh = size - p * 2 - 2;
    this.roundedRect(wx, wy, ww, wh, 2.2, { stroke: PALETTE.primaryDark, lineWidth: 1.4 });
    this.line(wx, wy + wh * 0.34, wx + ww, wy + wh * 0.34, PALETTE.primaryDark, 1.1);
    this.circle(wx + ww * 0.73, wy + wh * 0.67, 1.3, { fill: PALETTE.primary });
  }

  /** Clean vector calendar mark for the shareable schedule itinerary layout. */
  calendarBadge(x, top, size) {
    this.roundedRect(x, top, size, size, size * 0.28, { fill: '#ffffff' });
    const p = size * 0.25;
    const cx = x + p;
    const cy = top + p + 2;
    const cw = size - p * 2;
    const ch = size - p * 2 - 2;
    this.roundedRect(cx, cy, cw, ch, 2.2, { stroke: PALETTE.slateHero, lineWidth: 1.35 });
    this.rect(cx, cy, cw, ch * 0.34, { fill: PALETTE.primary });
    this.line(cx + cw * 0.28, cy - 2.3, cx + cw * 0.28, cy + 1.6, PALETTE.slateHero, 1.3);
    this.line(cx + cw * 0.72, cy - 2.3, cx + cw * 0.72, cy + 1.6, PALETTE.slateHero, 1.3);
    this.circle(cx + cw * 0.32, cy + ch * 0.62, 1.15, { fill: PALETTE.slateHero });
    this.circle(cx + cw * 0.68, cy + ch * 0.62, 1.15, { fill: PALETTE.primary });
    this.circle(cx + cw * 0.32, cy + ch * 0.82, 1.15, { fill: PALETTE.primary });
    this.circle(cx + cw * 0.68, cy + ch * 0.82, 1.15, { fill: PALETTE.slateHero });
  }

  toStream() {
    return this.ops.join('\n');
  }
}

function summarize(rows) {
  let totalFee = 0;
  let totalPaid = 0;
  let balanceDue = 0;
  let completed = 0;
  let planned = 0;
  let unpaidOrPartial = 0;

  for (const row of rows) {
    const fee = Math.max(0, Number(row.fee) || 0);
    const paid = Math.max(0, Number(row.paid_amount) || 0);
    totalFee += fee;
    totalPaid += paid;
    if (fee > paid) {
      balanceDue += fee - paid;
      unpaidOrPartial += 1;
    }
    if (appStatus(row.status) === 'completed') completed += 1;
    else planned += 1;
  }

  return {
    count: rows.length,
    totalFee,
    totalPaid,
    balanceDue,
    completed,
    planned,
    unpaidOrPartial,
    collectionPct: totalFee > 0 ? Math.round((totalPaid / totalFee) * 100) : 0,
    completedPct: rows.length > 0 ? Math.round((completed / rows.length) * 100) : 0,
    avgFee: rows.length > 0 ? Math.round(totalFee / rows.length) : 0
  };
}

function sortChronologically(rows) {
  return [...rows].sort((a, b) => {
    const da = String(a.shoot_date || '');
    const db = String(b.shoot_date || '');
    if (da !== db) return da < db ? -1 : 1;
    const ta = String(a.start_time || '');
    const tb = String(b.start_time || '');
    if (ta !== tb) return ta < tb ? -1 : 1;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
}

function groupByYearMonth(rows) {
  const groups = new Map();
  for (const row of rows) {
    const ym = String(row.shoot_date || '').slice(0, 7) || 'undated';
    if (!groups.has(ym)) groups.set(ym, []);
    groups.get(ym).push(row);
  }
  return groups;
}

function isRowOnToday(row, today) {
  if (!today) return false;
  const dateKey = String(row.shoot_date || '').slice(0, 10);
  const endKey = row.end_date ? String(row.end_date).slice(0, 10) : dateKey;
  return dateKey <= today && today <= (endKey >= dateKey ? endKey : dateKey);
}

/* ========================================================================== */
/* FULL FINANCIAL LEDGER LAYOUT (default)                                     */
/* ========================================================================== */

function drawHeroBanner(canvas, range, { generatedOn, filterSummary, accountHolder }) {
  const top = 28;
  const h = filterSummary ? 98 : 86;
  const headline = accountHolder || range.title;

  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 10, { fill: PALETTE.primaryDark });
  canvas.roundedRect(MARGIN_X + 286, top, CONTENT_W - 286, h, 10, { fill: PALETTE.primary });
  canvas.rect(MARGIN_X + 282, top, 18, h, { fill: PALETTE.primary });
  canvas.circle(MARGIN_X + CONTENT_W - 96, top + h * 0.52, 26, { fill: PALETTE.primaryGlow });
  canvas.circle(MARGIN_X + CONTENT_W - 148, top + h * 0.25, 11, { fill: PALETTE.primaryGlow });

  canvas.walletBadge(MARGIN_X + 18, top + 20, 34);
  canvas.text('INCOME TRACKER', MARGIN_X + 62, top + 31, { size: 7.5, bold: true, color: '#ddd6fe' });
  canvas.text(truncateText(headline, 245, 17, true), MARGIN_X + 62, top + 51, {
    size: 17,
    bold: true,
    color: '#ffffff'
  });

  const badgeText = range.badge;
  const badgeW = Math.max(66, estimateTextWidth(badgeText, 7.2, true) + 18);
  const badgeX = MARGIN_X + CONTENT_W - 18 - badgeW;
  canvas.roundedRect(badgeX, top + 18, badgeW, 18, 9, { fill: '#ffffff' });
  canvas.text(badgeText, badgeX + badgeW / 2, top + 30, {
    size: 7.2,
    bold: true,
    color: PALETTE.primaryDark,
    align: 'center'
  });

  canvas.text(range.rangeLabel, MARGIN_X + CONTENT_W - 18, top + 52, {
    size: 9,
    bold: true,
    color: '#ffffff',
    align: 'right'
  });
  canvas.text(`Generated ${formatDisplayDate(generatedOn)}`, MARGIN_X + CONTENT_W - 18, top + 65, {
    size: 7.2,
    color: '#ede9fe',
    align: 'right'
  });

  if (filterSummary) {
    const cleanFilter = truncateText(`Filtered by: ${filterSummary}`, CONTENT_W - 36, 7.5, false);
    canvas.line(MARGIN_X + 18, top + 75, MARGIN_X + CONTENT_W - 18, top + 75, '#a78bfa', 0.5);
    canvas.text(cleanFilter, MARGIN_X + 18, top + 88, { size: 7.5, color: '#f5f3ff' });
  }

  return top + h;
}

function drawKpiRow(canvas, stats, top) {
  const gap = 10;
  const cards = [
    {
      label: 'ENTRIES',
      value: String(stats.count),
      sub: `${stats.completed} done | ${stats.planned} planned`,
      accent: PALETTE.indigo
    },
    {
      label: 'TOTAL FEE',
      value: formatPdfMoney(stats.totalFee),
      sub: `Avg ${formatPdfMoney(stats.avgFee)} / entry`,
      accent: PALETTE.primary
    },
    {
      label: 'RECEIVED',
      value: formatPdfMoney(stats.totalPaid),
      sub: `${stats.collectionPct}% collected`,
      accent: PALETTE.green
    },
    {
      label: 'BALANCE DUE',
      value: formatPdfMoney(stats.balanceDue),
      sub: stats.unpaidOrPartial > 0 ? `${stats.unpaidOrPartial} unpaid / partial` : 'All settled',
      accent: stats.balanceDue > 0 ? PALETTE.red : PALETTE.green
    }
  ];

  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 54;

  cards.forEach((card, index) => {
    const x = MARGIN_X + index * (cardW + gap);
    canvas.roundedRect(x, top, cardW, cardH, 6, { fill: PALETTE.surface, stroke: PALETTE.line, lineWidth: 0.65 });
    canvas.rect(x + 8, top, cardW - 16, 2.4, { fill: card.accent });
    canvas.text(card.label, x + 10, top + 16, { size: 6.4, bold: true, color: PALETTE.muted });
    canvas.text(truncateText(card.value, cardW - 20, 12.5, true), x + 10, top + 34, {
      size: 12.5,
      bold: true,
      color: card.accent === PALETTE.indigo ? PALETTE.ink : card.accent
    });
    canvas.text(truncateText(card.sub, cardW - 20, 6.6, false), x + 10, top + 46, {
      size: 6.6,
      color: PALETTE.muted
    });
  });

  return top + cardH;
}

function drawContinuationHeader(canvas, range, accountHolder) {
  const title = accountHolder || 'Income Tracker';
  canvas.rect(MARGIN_X, 28, 3, 20, { fill: PALETTE.primary });
  canvas.text(truncateText(title, 260, 9.8, true), MARGIN_X + 9, 41, {
    size: 9.8,
    bold: true,
    color: PALETTE.ink
  });
  canvas.text(truncateText(range.rangeLabel, 240, 7.6, false), MARGIN_X + CONTENT_W, 41, {
    size: 7.6,
    color: PALETTE.muted,
    align: 'right'
  });
  canvas.line(MARGIN_X, 53, MARGIN_X + CONTENT_W, 53, PALETTE.line, 0.7);
  return 64;
}

function drawTableHeader(canvas, top) {
  const h = 21;
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: PALETTE.primarySoft, stroke: PALETTE.primaryBorder, lineWidth: 0.5 });
  canvas.text('DATE', FULL_COLS.date.x + 7, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
  canvas.text('ENTRY & DETAILS', FULL_COLS.title.x + 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
  canvas.text('COORDINATOR', FULL_COLS.coord.x + 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
  canvas.text('FEE', FULL_COLS.fee.x + FULL_COLS.fee.w - 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'right' });
  canvas.text('PAID', FULL_COLS.paid.x + FULL_COLS.paid.w - 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'right' });
  canvas.text('STATUS', FULL_COLS.status.x + FULL_COLS.status.w / 2, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'center' });
  return top + h;
}

function drawMonthBar(canvas, ym, monthRows, top) {
  const h = 19;
  const stats = summarize(monthRows);
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: PALETTE.violetBg, stroke: PALETTE.primaryBorder, lineWidth: 0.4 });
  canvas.text(monthHeading(ym), MARGIN_X + 7, top + 12.6, { size: 7.2, bold: true, color: PALETTE.primaryDark });
  const countText = `${stats.count} ${stats.count === 1 ? 'entry' : 'entries'}`;
  const rightMeta = `${countText}  |  Fee ${formatPdfMoney(stats.totalFee)}  |  Paid ${formatPdfMoney(stats.totalPaid)}`;
  canvas.text(rightMeta, MARGIN_X + CONTENT_W - 7, top + 12.6, {
    size: 6.8,
    bold: true,
    color: PALETTE.inkSoft,
    align: 'right'
  });
  return top + h;
}

function measureFullRow(row) {
  const titleLines = wrapText(row.title || 'Untitled Entry', FULL_COLS.title.w - 12, 8.2, true, 2);
  const detailsParts = [row.client_name, row.shoot_type, row.venue, row.location].filter((v) => String(v || '').trim());
  const detailLines = detailsParts.length
    ? wrapText(detailsParts.join(' | '), FULL_COLS.title.w - 12, 6.7, false, 2)
    : [];
  const timeText = [formatTime12(row.start_time), formatTime12(row.end_time)].filter(Boolean).join(' - ');
  const multiDay = row.end_date && String(row.end_date).slice(0, 10) !== String(row.shoot_date).slice(0, 10);
  const dateLines = 1 + (multiDay ? 1 : 0) + (timeText ? 1 : 0);
  const contentLinesHeight = titleLines.length * 10.5 + (detailLines.length ? detailLines.length * 8.6 + 1 : 0);
  const dateHeight = dateLines * 9.5;
  const h = Math.max(33, Math.max(contentLinesHeight, dateHeight) + 12);
  return { titleLines, detailLines, timeText, multiDay, h };
}

function drawFullRow(canvas, row, metrics, top, { zebra, isToday }) {
  const { titleLines, detailLines, timeText, multiDay, h } = metrics;
  const bg = isToday ? PALETTE.todayBg : zebra ? PALETTE.zebraBg : PALETTE.surface;
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: bg });
  if (isToday) canvas.rect(MARGIN_X, top, 2.8, h, { fill: PALETTE.primary });
  canvas.line(MARGIN_X, top + h, MARGIN_X + CONTENT_W, top + h, PALETTE.lineSoft, 0.55);

  const dateKey = String(row.shoot_date || '').slice(0, 10);
  let dy = top + 12.5;
  canvas.text(formatShortDateWithDay(dateKey), FULL_COLS.date.x + 7, dy, {
    size: 7.2,
    bold: true,
    color: isToday ? PALETTE.primaryDark : PALETTE.ink
  });
  if (multiDay) {
    dy += 9.5;
    canvas.text(`to ${formatShortDayMonth(row.end_date)}`, FULL_COLS.date.x + 7, dy, { size: 6.4, color: PALETTE.muted });
  }
  if (timeText) {
    dy += 9.5;
    canvas.text(truncateText(timeText, FULL_COLS.date.w - 10, 6.2, false), FULL_COLS.date.x + 7, dy, {
      size: 6.2,
      color: PALETTE.muted
    });
  }

  let ty = top + 12.5;
  for (const line of titleLines) {
    canvas.text(line, FULL_COLS.title.x + 6, ty, { size: 8.2, bold: true, color: PALETTE.ink });
    ty += 10.5;
  }
  if (detailLines.length) {
    ty += 0.5;
    for (const line of detailLines) {
      canvas.text(line, FULL_COLS.title.x + 6, ty, { size: 6.7, color: PALETTE.muted });
      ty += 8.6;
    }
  }

  canvas.text(truncateText(row.coordinator || '-', FULL_COLS.coord.w - 10, 7.2, false), FULL_COLS.coord.x + 6, top + 13, {
    size: 7.2,
    color: PALETTE.inkSoft
  });

  const fee = Math.max(0, Number(row.fee) || 0);
  const paid = Math.max(0, Number(row.paid_amount) || 0);
  const balance = Math.max(0, fee - paid);
  canvas.text(formatPdfMoney(fee), FULL_COLS.fee.x + FULL_COLS.fee.w - 6, top + 13, {
    size: 7.5,
    bold: true,
    color: PALETTE.ink,
    align: 'right'
  });
  canvas.text(formatPdfMoney(paid), FULL_COLS.paid.x + FULL_COLS.paid.w - 6, top + 13, {
    size: 7.3,
    color: paid > 0 ? PALETTE.green : PALETTE.muted,
    align: 'right'
  });
  if (balance > 0) {
    canvas.text(`Due ${formatPdfMoney(balance)}`, FULL_COLS.paid.x + FULL_COLS.paid.w - 6, top + 22.5, {
      size: 5.8,
      color: PALETTE.red,
      align: 'right'
    });
  }

  const payStyle =
    row.payment_status === 'paid'
      ? { label: 'PAID', bg: PALETTE.greenBg, color: PALETTE.greenText }
      : row.payment_status === 'partial'
        ? { label: 'PARTIAL', bg: PALETTE.amberBg, color: PALETTE.amberText }
        : { label: 'UNPAID', bg: PALETTE.redBg, color: PALETTE.redText };
  const statusStyle =
    appStatus(row.status) === 'completed'
      ? { label: 'DONE', bg: PALETTE.indigoBg, color: PALETTE.indigoText }
      : { label: 'PLANNED', bg: PALETTE.violetBg, color: PALETTE.violetText };

  const pillW = 50;
  const pillH = 11.5;
  const pillX = FULL_COLS.status.x + (FULL_COLS.status.w - pillW) / 2;
  canvas.pill(payStyle.label, pillX, top + 5.5, pillW, pillH, payStyle);
  canvas.pill(statusStyle.label, pillX, top + 19, pillW, pillH, statusStyle);

  return top + h;
}

function drawTotalsBar(canvas, stats, top) {
  const h = 28;
  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 5, {
    fill: PALETTE.primarySoft,
    stroke: PALETTE.primaryBorder,
    lineWidth: 0.7
  });
  canvas.text(`TOTAL SCHEDULE  (${stats.count} ${stats.count === 1 ? 'entry' : 'entries'})`, MARGIN_X + 10, top + 17.5, {
    size: 8,
    bold: true,
    color: PALETTE.primaryDark
  });
  canvas.text(formatPdfMoney(stats.totalFee), FULL_COLS.fee.x + FULL_COLS.fee.w - 6, top + 17.5, {
    size: 8.2,
    bold: true,
    color: PALETTE.ink,
    align: 'right'
  });
  canvas.text(formatPdfMoney(stats.totalPaid), FULL_COLS.paid.x + FULL_COLS.paid.w - 6, top + 17.5, {
    size: 8.2,
    bold: true,
    color: PALETTE.green,
    align: 'right'
  });
  const dueText = stats.balanceDue > 0 ? `Due ${formatPdfMoney(stats.balanceDue)}` : 'All Paid';
  canvas.text(dueText, FULL_COLS.status.x + FULL_COLS.status.w / 2, top + 17.5, {
    size: 7.2,
    bold: true,
    color: stats.balanceDue > 0 ? PALETTE.red : PALETTE.green,
    align: 'center'
  });
  return top + h;
}

function drawFooter(canvas, range, accountHolder, fallbackBrand, pageNum, totalPages) {
  canvas.line(MARGIN_X, FOOTER_Y, MARGIN_X + CONTENT_W, FOOTER_Y, PALETTE.line, 0.55);
  const left = `${accountHolder || fallbackBrand}  |  ${range.rangeLabel}`;
  canvas.text(truncateText(left, 420, 6.8, false), MARGIN_X, FOOTER_Y + 13, {
    size: 6.8,
    color: PALETTE.muted
  });
  canvas.text(`Page ${pageNum} of ${totalPages}`, MARGIN_X + CONTENT_W, FOOTER_Y + 13, {
    size: 6.8,
    bold: true,
    color: PALETTE.muted,
    align: 'right'
  });
}

function buildFullSchedulePages(sorted, stats, groups, { range, today, accountHolder, filterSummary }) {
  const showMonthHeaders = range.period === 'year' || range.period === 'all' || groups.size > 1;
  const pages = [];
  let canvas = new PageCanvas();
  pages.push(canvas);

  let y = drawHeroBanner(canvas, range, { generatedOn: today, filterSummary, accountHolder });
  y = drawKpiRow(canvas, stats, y + 12) + 14;
  y = drawTableHeader(canvas, y);

  const newPage = () => {
    canvas = new PageCanvas();
    pages.push(canvas);
    y = drawContinuationHeader(canvas, range, accountHolder);
    y = drawTableHeader(canvas, y);
  };

  let rowIndex = 0;
  for (const [ym, monthRows] of groups.entries()) {
    if (showMonthHeaders) {
      const firstRowH = measureFullRow(monthRows[0]).h;
      if (y + 19 + firstRowH > MAX_CONTENT_Y) newPage();
      y = drawMonthBar(canvas, ym, monthRows, y);
    }
    for (const row of monthRows) {
      const metrics = measureFullRow(row);
      if (y + metrics.h > MAX_CONTENT_Y) newPage();
      y = drawFullRow(canvas, row, metrics, y, { zebra: rowIndex % 2 === 1, isToday: isRowOnToday(row, today) });
      rowIndex += 1;
    }
  }

  if (y + 38 > MAX_CONTENT_Y) newPage();
  drawTotalsBar(canvas, stats, y + 10);

  const totalPages = pages.length;
  pages.forEach((page, i) => drawFooter(page, range, accountHolder, 'Income Tracker', i + 1, totalPages));
  return pages;
}

/* ========================================================================== */
/* EDITORIAL EVENT-CARD ITINERARY LAYOUT (excludePrivate: true)               */
/* Completely distinct from the financial ledger table so no blank gaps show. */
/* ========================================================================== */

function drawScheduleHeroBanner(canvas, range, { generatedOn, filterSummary, accountHolder }) {
  const top = 28;
  const h = filterSummary ? 96 : 84;
  const headline = accountHolder || range.title;

  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 10, { fill: PALETTE.slateHero });
  canvas.circle(MARGIN_X + CONTENT_W - 72, top + h * 0.45, 34, { fill: PALETTE.slateRing });
  canvas.circle(MARGIN_X + CONTENT_W - 142, top + h * 0.85, 22, { fill: PALETTE.slateRingSoft });
  canvas.roundedRect(MARGIN_X + 12, top + 16, 3.2, h - 32 - (filterSummary ? 18 : 0), 1.6, { fill: PALETTE.primaryGlow });

  canvas.calendarBadge(MARGIN_X + 24, top + 20, 34);
  canvas.text('SCHEDULE', MARGIN_X + 68, top + 31, { size: 7.5, bold: true, color: '#c4b5fd' });
  canvas.text(truncateText(headline, 240, 17, true), MARGIN_X + 68, top + 51, {
    size: 17,
    bold: true,
    color: '#ffffff'
  });

  const badgeText = range.badge;
  const badgeW = Math.max(66, estimateTextWidth(badgeText, 7.2, true) + 18);
  const badgeX = MARGIN_X + CONTENT_W - 18 - badgeW;
  canvas.roundedRect(badgeX, top + 18, badgeW, 18, 9, { fill: '#ffffff' });
  canvas.text(badgeText, badgeX + badgeW / 2, top + 30, {
    size: 7.2,
    bold: true,
    color: PALETTE.slateHero,
    align: 'center'
  });

  canvas.text(range.rangeLabel, MARGIN_X + CONTENT_W - 18, top + 52, {
    size: 9,
    bold: true,
    color: '#f8fafc',
    align: 'right'
  });
  canvas.text(`Updated ${formatDisplayDate(generatedOn)}`, MARGIN_X + CONTENT_W - 18, top + 65, {
    size: 7.2,
    color: '#cbd5e1',
    align: 'right'
  });

  if (filterSummary) {
    const cleanFilter = truncateText(`Filtered by: ${filterSummary}`, CONTENT_W - 36, 7.4, false);
    canvas.line(MARGIN_X + 18, top + 74, MARGIN_X + CONTENT_W - 18, top + 74, '#475569', 0.5);
    canvas.text(cleanFilter, MARGIN_X + 18, top + 87, { size: 7.4, color: '#e2e8f0' });
  }

  return top + h;
}

function drawScheduleSummaryStrip(canvas, stats, top) {
  const h = 30;
  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 8, {
    fill: PALETTE.surfaceSoft,
    stroke: PALETTE.line,
    lineWidth: 0.65
  });

  const items = [
    { dot: '#475569', text: `${stats.count} ${stats.count === 1 ? 'Event' : 'Events'}` },
    { dot: PALETTE.green, text: `${stats.completed} Completed` },
    { dot: PALETTE.primary, text: `${stats.planned} Planned` }
  ];

  let cursorX = MARGIN_X + 14;
  items.forEach((item, index) => {
    canvas.circle(cursorX + 3, top + h / 2, 2.8, { fill: item.dot });
    cursorX += 10;
    canvas.text(item.text, cursorX, top + 18.2, {
      size: 7.6,
      bold: index === 0,
      color: index === 0 ? PALETTE.ink : PALETTE.inkSoft
    });
    cursorX += estimateTextWidth(item.text, 7.6, index === 0) + 18;
  });

  const pctLabel = `${stats.completedPct}% done`;
  const pctW = estimateTextWidth(pctLabel, 7.2, true);
  const barW = 112;
  const barH = 5.5;
  const barX = MARGIN_X + CONTENT_W - 14 - pctW - 10 - barW;
  const barY = top + (h - barH) / 2;

  canvas.roundedRect(barX, barY, barW, barH, barH / 2, { fill: '#e2e8f0' });
  if (stats.count > 0 && stats.completedPct > 0) {
    const fillW = Math.max(barH, (barW * stats.completedPct) / 100);
    canvas.roundedRect(barX, barY, Math.min(barW, fillW), barH, barH / 2, { fill: PALETTE.green });
  }
  canvas.text(pctLabel, MARGIN_X + CONTENT_W - 14, top + 18, {
    size: 7.2,
    bold: true,
    color: PALETTE.inkSoft,
    align: 'right'
  });

  return top + h;
}

function drawScheduleContinuationHeader(canvas, range, accountHolder) {
  const title = accountHolder || 'Schedule';
  canvas.rect(MARGIN_X, 28, 3, 20, { fill: PALETTE.slateHero });
  canvas.text(truncateText(title, 220, 9.8, true), MARGIN_X + 9, 41, {
    size: 9.8,
    bold: true,
    color: PALETTE.ink
  });
  const tagX = MARGIN_X + 9 + Math.min(220, estimateTextWidth(title, 9.8, true)) + 8;
  canvas.pill('SCHEDULE', tagX, 32, 46, 11.5, { bg: PALETTE.violetBg, color: PALETTE.primaryDark });
  canvas.text(truncateText(range.rangeLabel, 210, 7.6, false), MARGIN_X + CONTENT_W, 41, {
    size: 7.6,
    color: PALETTE.muted,
    align: 'right'
  });
  canvas.line(MARGIN_X, 53, MARGIN_X + CONTENT_W, 53, PALETTE.line, 0.7);
  return 66;
}

function drawScheduleMonthHeader(canvas, ym, count, top) {
  const heading = monthHeading(ym);
  const pillLabel = `${count} ${count === 1 ? 'event' : 'events'}`;
  const pillW = Math.max(46, estimateTextWidth(pillLabel, 6.2, true) + 14);
  const pillX = MARGIN_X + CONTENT_W - pillW;

  canvas.text(heading, MARGIN_X, top + 12.5, {
    size: 8.2,
    bold: true,
    color: PALETTE.slateHero
  });
  const ruleStart = MARGIN_X + estimateTextWidth(heading, 8.2, true) + 10;
  if (ruleStart < pillX - 8) {
    canvas.line(ruleStart, top + 9.5, pillX - 8, top + 9.5, '#cbd5e1', 0.6);
  }
  canvas.roundedRect(pillX, top + 3.5, pillW, 12.5, 6.25, { fill: PALETTE.violetBg });
  canvas.text(pillLabel, pillX + pillW / 2, top + 12, {
    size: 6.2,
    bold: true,
    color: PALETTE.primaryDark,
    align: 'center'
  });
  return top + 22;
}

function measureScheduleCard(row, cardW) {
  const isWide = cardW > HALF_CARD_W + 40;
  const timeText = [formatTime12(row.start_time), formatTime12(row.end_time)].filter(Boolean).join(' - ') || 'All day';
  const multiDay = row.end_date && String(row.end_date).slice(0, 10) !== String(row.shoot_date).slice(0, 10);
  const whoText = [row.client_name, row.shoot_type].filter((v) => String(v || '').trim()).join(' | ');
  const whereText = [row.venue, row.location].filter((v) => String(v || '').trim()).join(', ');

  if (isWide) {
    const titleLines = wrapText(row.title || 'Untitled Entry', 246, 9.4, true, 2);
    const whoLines = whoText ? wrapText(whoText, 246, 7.0, false, 1) : [];
    const whereLines = whereText ? wrapText(`Venue: ${whereText}`, 170, 6.9, false, 2) : [];
    const leftH = titleLines.length * 11.8 + (multiDay ? 10 : 0) + (whoLines.length ? 10 : 0);
    const rightH = 15 + (whereLines.length ? whereLines.length * 9.5 + 3 : 10);
    const h = Math.max(60, Math.max(40, leftH, rightH) + 20);
    return { isWide, timeText, multiDay, titleLines, whoLines, whereLines, metaLines: [], h };
  }

  const contentW = cardW - 72;
  const titleLines = wrapText(row.title || 'Untitled Entry', contentW, 8.6, true, 2);
  const metaLines = [];
  if (whoText) metaLines.push(...wrapText(whoText, cardW - 24, 6.7, false, 1));
  if (whereText) metaLines.push(...wrapText(`Venue: ${whereText}`, cardW - 24, 6.6, false, 2));

  const upperH = Math.max(38, 17 + titleLines.length * 10.6 + (multiDay ? 9 : 0));
  const lowerH = metaLines.length ? 8 + metaLines.length * 8.5 : 0;
  const h = Math.max(56, 8.5 + upperH + lowerH + 7);
  return { isWide, timeText, multiDay, titleLines, whoLines: [], whereLines: [], metaLines, h };
}

function drawDateTearOffTile(canvas, dateKey, x, top, w, h, { isToday, isDone }) {
  const { dow, day, mon } = dateTileParts(dateKey);
  const style = isToday
    ? { fill: PALETTE.primary, stroke: PALETTE.primary, topColor: '#ede9fe', dayColor: '#ffffff', monColor: '#ddd6fe' }
    : isDone
      ? { fill: PALETTE.greenSoft, stroke: PALETTE.greenBorder, topColor: PALETTE.greenText, dayColor: PALETTE.greenText, monColor: PALETTE.greenText }
      : { fill: PALETTE.violetSoft, stroke: PALETTE.violetBorder, topColor: PALETTE.primaryDark, dayColor: PALETTE.slateHero, monColor: PALETTE.primaryDark };

  canvas.roundedRect(x, top, w, h, 7, { fill: style.fill, stroke: style.stroke, lineWidth: 0.6 });
  canvas.text(dow, x + w / 2, top + 9.6, { size: 5.5, bold: true, color: style.topColor, align: 'center' });
  canvas.text(day, x + w / 2, top + 24.4, { size: 13.6, bold: true, color: style.dayColor, align: 'center' });
  canvas.text(mon, x + w / 2, top + 33.2, { size: 5.5, bold: true, color: style.monColor, align: 'center' });
}

function drawScheduleCard(canvas, row, metrics, x, top, cardW, cardH, { isToday }) {
  const isDone = appStatus(row.status) === 'completed';
  const accent = isToday ? PALETTE.primary : isDone ? PALETTE.green : PALETTE.primaryGlow;
  const cardBg = isToday ? PALETTE.todayBg : PALETTE.surface;
  const cardBorder = isToday ? PALETTE.primaryBorder : PALETTE.line;
  const statusStyle = isDone
    ? { label: 'DONE', bg: PALETTE.greenBg, color: PALETTE.greenText }
    : { label: 'PLANNED', bg: PALETTE.violetBg, color: PALETTE.violetText };

  canvas.roundedRect(x, top, cardW, cardH, 8, { fill: cardBg, stroke: cardBorder, lineWidth: 0.65 });
  canvas.roundedRect(x + 2, top + 7, 2.8, cardH - 14, 1.4, { fill: accent });

  const dateKey = String(row.shoot_date || '').slice(0, 10);
  drawDateTearOffTile(canvas, dateKey, x + 12, top + 8.5, 38, 38, { isToday, isDone });

  if (metrics.isWide) {
    const lx = x + 62;
    let ly = top + 19.5;
    for (const line of metrics.titleLines) {
      canvas.text(line, lx, ly, { size: 9.4, bold: true, color: PALETTE.ink });
      ly += 11.8;
    }
    if (metrics.multiDay) {
      canvas.text(`Through ${formatDisplayDate(row.end_date)}`, lx, ly - 1, {
        size: 6.7,
        bold: true,
        color: PALETTE.violetText
      });
      ly += 10;
    }
    for (const line of metrics.whoLines) {
      canvas.text(line, lx, ly, { size: 7.0, color: PALETTE.inkSoft });
      ly += 9.5;
    }

    const dividerX = x + 324;
    canvas.line(dividerX, top + 11, dividerX, top + cardH - 11, PALETTE.dividerSoft, 0.7);

    const rx = dividerX + 14;
    const pillW = 48;
    const pillX = x + cardW - 12 - pillW;
    canvas.text(truncateText(metrics.timeText, pillX - rx - 6, 7.2, true), rx, top + 20, {
      size: 7.2,
      bold: true,
      color: PALETTE.inkSoft
    });
    canvas.pill(statusStyle.label, pillX, top + 11, pillW, 11.5, statusStyle);

    let ry = top + 34;
    if (metrics.whereLines.length) {
      for (const line of metrics.whereLines) {
        canvas.text(line, rx, ry, { size: 6.9, color: PALETTE.muted });
        ry += 9.5;
      }
    } else {
      canvas.text(formatShortDateWithDay(dateKey), rx, ry, { size: 6.9, color: PALETTE.muted });
    }
    return;
  }

  const cx = x + 60;
  const pillW = 44;
  const pillX = x + cardW - 12 - pillW;
  canvas.text(truncateText(metrics.timeText, pillX - cx - 5, 6.5, true), cx, top + 16, {
    size: 6.5,
    bold: true,
    color: PALETTE.muted
  });
  canvas.pill(statusStyle.label, pillX, top + 8.5, pillW, 10.5, statusStyle);

  let ty = top + 29;
  for (const line of metrics.titleLines) {
    canvas.text(line, cx, ty, { size: 8.6, bold: true, color: PALETTE.ink });
    ty += 10.6;
  }
  if (metrics.multiDay) {
    canvas.text(`Through ${formatDisplayDate(row.end_date)}`, cx, ty - 1, {
      size: 6.4,
      bold: true,
      color: PALETTE.violetText
    });
  }

  if (metrics.metaLines.length) {
    const metaTop = top + Math.max(46.5, 8.5 + 17 + metrics.titleLines.length * 10.6 + (metrics.multiDay ? 9 : 0)) + 4.5;
    canvas.line(x + 12, metaTop, x + cardW - 12, metaTop, PALETTE.dividerSoft, 0.6);
    let my = metaTop + 8.5;
    for (const line of metrics.metaLines) {
      canvas.text(line, x + 12, my, { size: 6.6, color: PALETTE.muted });
      my += 8.5;
    }
  }
}

function drawScheduleClosingBar(canvas, stats, today, top) {
  canvas.line(MARGIN_X, top, MARGIN_X + CONTENT_W, top, PALETTE.line, 0.6);
  const summary = `End of schedule  |  ${stats.count} ${stats.count === 1 ? 'event' : 'events'} (${stats.completed} completed, ${stats.planned} planned)  |  Updated ${formatDisplayDate(today)}`;
  canvas.text(summary, MARGIN_X + CONTENT_W / 2, top + 15, {
    size: 7.0,
    color: PALETTE.muted,
    align: 'center'
  });
}

function buildCleanSchedulePages(sorted, stats, groups, { range, today, accountHolder, filterSummary }) {
  const pages = [];
  let canvas = new PageCanvas();
  pages.push(canvas);

  let y = drawScheduleHeroBanner(canvas, range, { generatedOn: today, filterSummary, accountHolder });
  y = drawScheduleSummaryStrip(canvas, stats, y + 12) + 16;

  const newPage = () => {
    canvas = new PageCanvas();
    pages.push(canvas);
    y = drawScheduleContinuationHeader(canvas, range, accountHolder);
  };

  if (!sorted.length) {
    canvas.roundedRect(MARGIN_X, y, CONTENT_W, 64, 8, {
      fill: PALETTE.surfaceSoft,
      stroke: PALETTE.line,
      lineWidth: 0.65
    });
    canvas.text('No events scheduled in this period.', MARGIN_X + CONTENT_W / 2, y + 35, {
      size: 9,
      color: PALETTE.muted,
      align: 'center'
    });
    y += 74;
  } else {
    for (const [ym, monthRows] of groups.entries()) {
      const pairs = [];
      for (let i = 0; i < monthRows.length; i += 2) {
        pairs.push(monthRows.slice(i, i + 2));
      }

      const firstPair = pairs[0];
      const firstRowH =
        firstPair.length === 1
          ? measureScheduleCard(firstPair[0], CONTENT_W).h
          : Math.max(
              measureScheduleCard(firstPair[0], HALF_CARD_W).h,
              measureScheduleCard(firstPair[1], HALF_CARD_W).h
            );

      if (y + 22 + firstRowH > MAX_CONTENT_Y) newPage();
      y = drawScheduleMonthHeader(canvas, ym, monthRows.length, y);

      for (const pair of pairs) {
        if (pair.length === 1) {
          const metrics = measureScheduleCard(pair[0], CONTENT_W);
          if (y + metrics.h > MAX_CONTENT_Y) newPage();
          drawScheduleCard(canvas, pair[0], metrics, MARGIN_X, y, CONTENT_W, metrics.h, {
            isToday: isRowOnToday(pair[0], today)
          });
          y += metrics.h + 8;
        } else {
          const leftMetrics = measureScheduleCard(pair[0], HALF_CARD_W);
          const rightMetrics = measureScheduleCard(pair[1], HALF_CARD_W);
          const rowH = Math.max(leftMetrics.h, rightMetrics.h);
          if (y + rowH > MAX_CONTENT_Y) newPage();
          drawScheduleCard(canvas, pair[0], leftMetrics, MARGIN_X, y, HALF_CARD_W, rowH, {
            isToday: isRowOnToday(pair[0], today)
          });
          drawScheduleCard(canvas, pair[1], rightMetrics, MARGIN_X + HALF_CARD_W + GRID_GAP, y, HALF_CARD_W, rowH, {
            isToday: isRowOnToday(pair[1], today)
          });
          y += rowH + 8;
        }
      }
      y += 6;
    }
  }

  if (y + 24 > MAX_CONTENT_Y) newPage();
  drawScheduleClosingBar(canvas, stats, today, y + 4);

  const totalPages = pages.length;
  pages.forEach((page, i) => drawFooter(page, range, accountHolder, 'Schedule', i + 1, totalPages));
  return pages;
}

/* ========================================================================== */
/* PDF 1.4 ASSEMBLY & DOWNLOAD                                                */
/* ========================================================================== */

function toLatin1Bytes(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i) & 0xff;
  return bytes;
}

function assemblePdf(streams) {
  const pageCount = streams.length;
  const objects = [];
  const kids = [];

  for (let i = 0; i < pageCount; i += 1) kids.push(`${5 + i * 2} 0 R`);
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [ ${kids.join(' ')} ] /Count ${pageCount} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjNum = 5 + i * 2;
    const contentObjNum = pageObjNum + 1;
    const stream = streams[i];
    objects.push(
      `${pageObjNum} 0 obj\n` +
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PAGE_W)} ${f(PAGE_H)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjNum} 0 R >>\n` +
      `endobj\n`
    );
    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  let body = header;
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }

  const xrefOffset = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return toLatin1Bytes(body + xref + trailer);
}

/**
 * Generate a formatted A4 PDF schedule report as a `Uint8Array`.
 *
 * Uses two distinct layouts:
 * - Default (`excludePrivate: false`): violet financial ledger table with fee, paid, balance & coordinator columns.
 * - Shareable schedule (`excludePrivate: true`): slate-indigo editorial event-card itinerary grid (zero blank columns).
 *
 * @param {object[]} rows shoots in the schedule window
 * @param {{
 *   range: ReturnType<typeof resolveScheduleRange>,
 *   today: string,
 *   accountHolder?: string,
 *   filterSummary?: string,
 *   excludePrivate?: boolean
 * }} options
 * @returns {Uint8Array} valid PDF 1.4 bytes
 */
export function buildSchedulePdf(
  rows,
  { range, today, accountHolder = '', filterSummary = '', excludePrivate = false }
) {
  const sorted = sortChronologically(rows || []);
  const stats = summarize(sorted);
  const groups = groupByYearMonth(sorted);
  const context = { range, today, accountHolder, filterSummary };
  const pages = excludePrivate
    ? buildCleanSchedulePages(sorted, stats, groups, context)
    : buildFullSchedulePages(sorted, stats, groups, context);

  return assemblePdf(pages.map((page) => page.toStream()));
}

/**
 * Trigger a binary file download without navigating the current app tab away.
 * Keeps the object URL alive for 60s so mobile download sheets/viewers can
 * open the file reliably, and avoids `target="_blank"` on Safari where an
 * async callback after `fetch()` may be popup-blocked.
 */
export function downloadBytes(filename, bytes, mimeType = 'application/pdf') {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/.test(ua);
  if (!isSafari) link.target = '_blank';
  link.style.position = 'fixed';
  link.style.top = '0';
  link.style.left = '0';
  link.style.width = '1px';
  link.style.height = '1px';
  link.style.opacity = '0';
  link.style.pointerEvents = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => link.remove(), 1000);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
