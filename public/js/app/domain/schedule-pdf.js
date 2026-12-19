import { DAY_SHORT, MONTH_NAMES, MONTH_SHORT } from '../core/format.js';
import { appStatus } from './shoot-status.js';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 36;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 523.28 pt
const FOOTER_Y = 804;
const MAX_CONTENT_Y = 786;

const FULL_COLS = Object.freeze({
  date: { x: MARGIN_X, w: 76 },
  title: { x: MARGIN_X + 76, w: 186 },
  coord: { x: MARGIN_X + 262, w: 78 },
  fee: { x: MARGIN_X + 340, w: 60 },
  paid: { x: MARGIN_X + 400, w: 55 },
  status: { x: MARGIN_X + 455, w: 68 }
});

const CLEAN_COLS = Object.freeze({
  date: { x: MARGIN_X, w: 92 },
  title: { x: MARGIN_X + 92, w: 353 },
  status: { x: MARGIN_X + 445, w: 78 }
});

const PALETTE = Object.freeze({
  primary: '#7c3aed',
  primaryDark: '#5b21b6',
  primaryGlow: '#8b5cf6',
  primarySoft: '#f3f1fb',
  primaryBorder: '#c4b5fd',
  todayBg: '#f5f2ff',
  zebraBg: '#faf9fd',
  surface: '#ffffff',
  ink: '#0f172a',
  inkSoft: '#334155',
  muted: '#64748b',
  line: '#e2e8f0',
  lineSoft: '#eceaf5',
  green: '#15803d',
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

function drawHeroBanner(canvas, range, { generatedOn, filterSummary, accountHolder }) {
  const top = 28;
  const h = filterSummary ? 100 : 88;
  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 10, { fill: PALETTE.primaryDark });
  canvas.roundedRect(MARGIN_X + 286, top, CONTENT_W - 286, h, 10, { fill: PALETTE.primary });
  canvas.rect(MARGIN_X + 282, top, 18, h, { fill: PALETTE.primary });
  canvas.circle(MARGIN_X + CONTENT_W - 96, top + h * 0.52, 26, { fill: PALETTE.primaryGlow });
  canvas.circle(MARGIN_X + CONTENT_W - 148, top + h * 0.25, 11, { fill: PALETTE.primaryGlow });

  canvas.walletBadge(MARGIN_X + 18, top + 20, 34);
  canvas.text('INCOME TRACKER', MARGIN_X + 62, top + 30, { size: 7.5, bold: true, color: '#ddd6fe' });
  canvas.text(range.title, MARGIN_X + 62, top + 49, { size: 17, bold: true, color: '#ffffff' });
  if (accountHolder) {
    const holderText = truncateText(`Account: ${accountHolder}`, 225, 8.2, false);
    canvas.text(holderText, MARGIN_X + 62, top + 63, { size: 8.2, bold: true, color: '#f5f3ff' });
  }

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
    canvas.line(MARGIN_X + 18, top + 77, MARGIN_X + CONTENT_W - 18, top + 77, '#a78bfa', 0.5);
    canvas.text(cleanFilter, MARGIN_X + 18, top + 90, { size: 7.5, color: '#f5f3ff' });
  }

  return top + h;
}

function drawKpiRow(canvas, stats, top, excludePrivate) {
  const gap = 10;
  const cards = excludePrivate
    ? [
        {
          label: 'ENTRIES',
          value: String(stats.count),
          sub: 'Scheduled in this report',
          accent: PALETTE.indigo
        },
        {
          label: 'COMPLETED',
          value: String(stats.completed),
          sub: stats.count > 0 ? `${Math.round((stats.completed / stats.count) * 100)}% finished` : 'No entries',
          accent: PALETTE.green
        },
        {
          label: 'PLANNED',
          value: String(stats.planned),
          sub: 'Upcoming / pending',
          accent: PALETTE.primary
        }
      ]
    : [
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
  canvas.rect(MARGIN_X, 28, 3, 20, { fill: PALETTE.primary });
  canvas.text('Income Tracker', MARGIN_X + 9, 38, { size: 9.5, bold: true, color: PALETTE.ink });
  canvas.text(`|  ${range.title}`, MARGIN_X + 82, 38, { size: 9, color: PALETTE.primaryDark, bold: true });
  const right = accountHolder ? `${accountHolder}  |  ${range.rangeLabel}` : range.rangeLabel;
  canvas.text(truncateText(right, 260, 7.6, false), MARGIN_X + CONTENT_W, 38, {
    size: 7.6,
    color: PALETTE.muted,
    align: 'right'
  });
  canvas.line(MARGIN_X, 53, MARGIN_X + CONTENT_W, 53, PALETTE.line, 0.7);
  return 64;
}

function drawTableHeader(canvas, top, cols, excludePrivate) {
  const h = 21;
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: PALETTE.primarySoft, stroke: PALETTE.primaryBorder, lineWidth: 0.5 });
  canvas.text('DATE', cols.date.x + 7, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
  canvas.text('ENTRY & DETAILS', cols.title.x + 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
  if (!excludePrivate) {
    canvas.text('COORDINATOR', cols.coord.x + 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark });
    canvas.text('FEE', cols.fee.x + cols.fee.w - 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'right' });
    canvas.text('PAID', cols.paid.x + cols.paid.w - 6, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'right' });
  }
  canvas.text('STATUS', cols.status.x + cols.status.w / 2, top + 13.5, { size: 6.5, bold: true, color: PALETTE.primaryDark, align: 'center' });
  return top + h;
}

function drawMonthBar(canvas, ym, monthRows, top, excludePrivate) {
  const h = 19;
  const stats = summarize(monthRows);
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: PALETTE.violetBg, stroke: PALETTE.primaryBorder, lineWidth: 0.4 });
  canvas.text(monthHeading(ym), MARGIN_X + 7, top + 12.6, { size: 7.2, bold: true, color: PALETTE.primaryDark });
  const countText = `${stats.count} ${stats.count === 1 ? 'entry' : 'entries'}`;
  const rightMeta = excludePrivate
    ? `${countText}  |  ${stats.completed} done  |  ${stats.planned} planned`
    : `${countText}  |  Fee ${formatPdfMoney(stats.totalFee)}  |  Paid ${formatPdfMoney(stats.totalPaid)}`;
  canvas.text(rightMeta, MARGIN_X + CONTENT_W - 7, top + 12.6, {
    size: 6.8,
    bold: true,
    color: PALETTE.inkSoft,
    align: 'right'
  });
  return top + h;
}

function measureRow(row, cols, excludePrivate) {
  const titleLines = wrapText(row.title || 'Untitled Entry', cols.title.w - 12, 8.2, true, 2);
  const detailsParts = [row.client_name, row.shoot_type, row.venue, row.location].filter((v) => String(v || '').trim());
  const detailLines = detailsParts.length
    ? wrapText(detailsParts.join(' | '), cols.title.w - 12, 6.7, false, 2)
    : [];
  const timeText = [formatTime12(row.start_time), formatTime12(row.end_time)].filter(Boolean).join(' - ');
  const multiDay = row.end_date && String(row.end_date).slice(0, 10) !== String(row.shoot_date).slice(0, 10);
  const dateLines = 1 + (multiDay ? 1 : 0) + (timeText ? 1 : 0);
  const contentLinesHeight = titleLines.length * 10.5 + (detailLines.length ? detailLines.length * 8.6 + 1 : 0);
  const dateHeight = dateLines * 9.5;
  const minH = excludePrivate ? 28 : 33;
  const h = Math.max(minH, Math.max(contentLinesHeight, dateHeight) + 12);
  return { titleLines, detailLines, timeText, multiDay, h };
}

function drawRow(canvas, row, metrics, top, cols, { zebra, isToday, excludePrivate }) {
  const { titleLines, detailLines, timeText, multiDay, h } = metrics;
  const bg = isToday ? PALETTE.todayBg : zebra ? PALETTE.zebraBg : PALETTE.surface;
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: bg });
  if (isToday) canvas.rect(MARGIN_X, top, 2.8, h, { fill: PALETTE.primary });
  canvas.line(MARGIN_X, top + h, MARGIN_X + CONTENT_W, top + h, PALETTE.lineSoft, 0.55);

  // Date column
  const dateKey = String(row.shoot_date || '').slice(0, 10);
  let dy = top + 12.5;
  canvas.text(formatShortDateWithDay(dateKey), cols.date.x + 7, dy, {
    size: 7.2,
    bold: true,
    color: isToday ? PALETTE.primaryDark : PALETTE.ink
  });
  if (multiDay) {
    dy += 9.5;
    canvas.text(`to ${formatShortDayMonth(row.end_date)}`, cols.date.x + 7, dy, { size: 6.4, color: PALETTE.muted });
  }
  if (timeText) {
    dy += 9.5;
    canvas.text(truncateText(timeText, cols.date.w - 10, 6.2, false), cols.date.x + 7, dy, {
      size: 6.2,
      color: PALETTE.muted
    });
  }

  // Title & details column
  let ty = top + 12.5;
  for (const line of titleLines) {
    canvas.text(line, cols.title.x + 6, ty, { size: 8.2, bold: true, color: PALETTE.ink });
    ty += 10.5;
  }
  if (detailLines.length) {
    ty += 0.5;
    for (const line of detailLines) {
      canvas.text(line, cols.title.x + 6, ty, { size: 6.7, color: PALETTE.muted });
      ty += 8.6;
    }
  }

  const statusStyle =
    appStatus(row.status) === 'completed'
      ? { label: 'DONE', bg: PALETTE.indigoBg, color: PALETTE.indigoText }
      : { label: 'PLANNED', bg: PALETTE.violetBg, color: PALETTE.violetText };

  const pillW = excludePrivate ? 56 : 50;
  const pillH = 11.5;
  const pillX = cols.status.x + (cols.status.w - pillW) / 2;

  if (excludePrivate) {
    canvas.pill(statusStyle.label, pillX, top + (h - pillH) / 2, pillW, pillH, statusStyle);
    return top + h;
  }

  // Coordinator
  canvas.text(truncateText(row.coordinator || '-', cols.coord.w - 10, 7.2, false), cols.coord.x + 6, top + 13, {
    size: 7.2,
    color: PALETTE.inkSoft
  });

  // Fee & Paid
  const fee = Math.max(0, Number(row.fee) || 0);
  const paid = Math.max(0, Number(row.paid_amount) || 0);
  const balance = Math.max(0, fee - paid);
  canvas.text(formatPdfMoney(fee), cols.fee.x + cols.fee.w - 6, top + 13, {
    size: 7.5,
    bold: true,
    color: PALETTE.ink,
    align: 'right'
  });
  canvas.text(formatPdfMoney(paid), cols.paid.x + cols.paid.w - 6, top + 13, {
    size: 7.3,
    color: paid > 0 ? PALETTE.green : PALETTE.muted,
    align: 'right'
  });
  if (balance > 0) {
    canvas.text(`Due ${formatPdfMoney(balance)}`, cols.paid.x + cols.paid.w - 6, top + 22.5, {
      size: 5.8,
      color: PALETTE.red,
      align: 'right'
    });
  }

  // Stacked Payment + Status pills
  const payStyle =
    row.payment_status === 'paid'
      ? { label: 'PAID', bg: PALETTE.greenBg, color: PALETTE.greenText }
      : row.payment_status === 'partial'
        ? { label: 'PARTIAL', bg: PALETTE.amberBg, color: PALETTE.amberText }
        : { label: 'UNPAID', bg: PALETTE.redBg, color: PALETTE.redText };

  canvas.pill(payStyle.label, pillX, top + 5.5, pillW, pillH, payStyle);
  canvas.pill(statusStyle.label, pillX, top + 19, pillW, pillH, statusStyle);

  return top + h;
}

function drawTotalsBar(canvas, stats, top, cols, excludePrivate) {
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

  if (excludePrivate) {
    canvas.text(`${stats.completed} done  |  ${stats.planned} planned`, MARGIN_X + CONTENT_W - 10, top + 17.5, {
      size: 8,
      bold: true,
      color: PALETTE.inkSoft,
      align: 'right'
    });
    return top + h;
  }

  canvas.text(formatPdfMoney(stats.totalFee), cols.fee.x + cols.fee.w - 6, top + 17.5, {
    size: 8.2,
    bold: true,
    color: PALETTE.ink,
    align: 'right'
  });
  canvas.text(formatPdfMoney(stats.totalPaid), cols.paid.x + cols.paid.w - 6, top + 17.5, {
    size: 8.2,
    bold: true,
    color: PALETTE.green,
    align: 'right'
  });
  const dueText = stats.balanceDue > 0 ? `Due ${formatPdfMoney(stats.balanceDue)}` : 'All Paid';
  canvas.text(dueText, cols.status.x + cols.status.w / 2, top + 17.5, {
    size: 7.2,
    bold: true,
    color: stats.balanceDue > 0 ? PALETTE.red : PALETTE.green,
    align: 'center'
  });
  return top + h;
}

function drawFooter(canvas, range, accountHolder, pageNum, totalPages) {
  canvas.line(MARGIN_X, FOOTER_Y, MARGIN_X + CONTENT_W, FOOTER_Y, PALETTE.line, 0.55);
  const left = accountHolder
    ? `Income Tracker  |  ${accountHolder}  |  ${range.rangeLabel}`
    : `Income Tracker  |  ${range.rangeLabel}`;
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
 * Pure and dependency-free: works identically in browsers and Node tests.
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
  const cols = excludePrivate ? CLEAN_COLS : FULL_COLS;
  const showMonthHeaders = range.period === 'year' || range.period === 'all' || groups.size > 1;

  const pages = [];
  let canvas = new PageCanvas();
  pages.push(canvas);

  let y = drawHeroBanner(canvas, range, { generatedOn: today, filterSummary, accountHolder });
  y = drawKpiRow(canvas, stats, y + 12, excludePrivate) + 14;
  y = drawTableHeader(canvas, y, cols, excludePrivate);

  const newPage = () => {
    canvas = new PageCanvas();
    pages.push(canvas);
    y = drawContinuationHeader(canvas, range, accountHolder);
    y = drawTableHeader(canvas, y, cols, excludePrivate);
  };

  let rowIndex = 0;
  for (const [ym, monthRows] of groups.entries()) {
    if (showMonthHeaders) {
      const firstRowH = measureRow(monthRows[0], cols, excludePrivate).h;
      if (y + 19 + firstRowH > MAX_CONTENT_Y) newPage();
      y = drawMonthBar(canvas, ym, monthRows, y, excludePrivate);
    }
    for (const row of monthRows) {
      const metrics = measureRow(row, cols, excludePrivate);
      if (y + metrics.h > MAX_CONTENT_Y) newPage();
      const dateKey = String(row.shoot_date || '').slice(0, 10);
      const endKey = row.end_date ? String(row.end_date).slice(0, 10) : dateKey;
      const isToday = Boolean(today) && dateKey <= today && today <= (endKey >= dateKey ? endKey : dateKey);
      y = drawRow(canvas, row, metrics, y, cols, { zebra: rowIndex % 2 === 1, isToday, excludePrivate });
      rowIndex += 1;
    }
  }

  if (y + 38 > MAX_CONTENT_Y) newPage();
  drawTotalsBar(canvas, stats, y + 10, cols, excludePrivate);

  const totalPages = pages.length;
  pages.forEach((page, i) => drawFooter(page, range, accountHolder, i + 1, totalPages));

  return assemblePdf(pages.map((page) => page.toStream()));
}

/** Trigger a binary file download in browsers (with delayed revoke for iOS Safari). */
export function downloadBytes(filename, bytes, mimeType = 'application/pdf') {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}
