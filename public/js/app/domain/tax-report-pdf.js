import { MONTH_SHORT } from '../core/format.js';
import { appStatus } from './shoot-status.js';
import {
  PDF_LAYOUT,
  PDF_PALETTE,
  PageCanvas,
  assemblePdf,
  drawContinuationHeader,
  drawFooter,
  drawHeroBanner,
  formatDisplayDate,
  formatPdfMoney,
  formatShortDayMonth,
  formatAyLabel,
  formatFyLabel,
  truncateText,
  wrapText
} from './schedule-pdf.js';

const { marginX: MARGIN_X, contentW: CONTENT_W, maxContentY: MAX_CONTENT_Y } = PDF_LAYOUT;
const P = PDF_PALETTE;

const FY_MONTH_ORDER = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];

const QUARTER_DEFS = Object.freeze([
  { key: 'Q1', label: 'Q1', period: 'Apr - Jun', months: [4, 5, 6] },
  { key: 'Q2', label: 'Q2', period: 'Jul - Sep', months: [7, 8, 9] },
  { key: 'Q3', label: 'Q3', period: 'Oct - Dec', months: [10, 11, 12] },
  { key: 'Q4', label: 'Q4', period: 'Jan - Mar', months: [1, 2, 3] }
]);

function isoDateKey(value) {
  if (!value) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeMethod(raw) {
  const text = String(raw || '').trim();
  return text || 'Unspecified';
}

function classifyMode(method) {
  const lower = String(method || '').trim().toLowerCase();
  if (!lower || lower === 'unspecified' || lower === 'unknown' || lower === 'legacy') return 'Unspecified';
  if (/\bcash\b/.test(lower)) return 'Cash';
  return 'Digital / Banking';
}

function quarterIndexForMonth(monthNum) {
  if (monthNum >= 4 && monthNum <= 6) return 0;
  if (monthNum >= 7 && monthNum <= 9) return 1;
  if (monthNum >= 10 && monthNum <= 12) return 2;
  return 3;
}

function buildShootPayments(shoot, shootDate) {
  if (Array.isArray(shoot.payments) && shoot.payments.length > 0) {
    return shoot.payments
      .map((payment, idx) => {
        const amount = Math.max(0, Number(payment.amount) || 0);
        const rawPaidOn = isoDateKey(payment.paid_on);
        return {
          id: payment.id ?? `${shoot.id || 's'}-${idx}`,
          shootId: shoot.id ?? null,
          title: shoot.title || 'Untitled Entry',
          clientName: String(shoot.client_name || '').trim(),
          coordinator: String(shoot.coordinator || '').trim(),
          shootDate,
          paidOn: rawPaidOn || shootDate,
          dateEstimated: !rawPaidOn,
          legacy: false,
          method: normalizeMethod(payment.method),
          note: String(payment.note || '').trim(),
          amount
        };
      })
      .filter((p) => p.amount > 0);
  }
  const fallbackPaid = Math.max(0, Number(shoot.paid_amount) || 0);
  if (fallbackPaid > 0) {
    return [
      {
        id: `legacy-${shoot.id || Math.random()}`,
        shootId: shoot.id ?? null,
        title: shoot.title || 'Untitled Entry',
        clientName: String(shoot.client_name || '').trim(),
        coordinator: String(shoot.coordinator || '').trim(),
        shootDate,
        paidOn: shootDate,
        dateEstimated: true,
        legacy: true,
        method: 'Unspecified',
        note: 'Legacy payment total',
        amount: fallbackPaid
      }
    ];
  }
  return [];
}

function getOrCreateGroup(map, key) {
  if (!map.has(key)) {
    map.set(key, { name: key, entries: 0, billedFee: 0, cashReceived: 0, balanceDue: 0 });
  }
  return map.get(key);
}

/**
 * Compile Indian Financial Year (01 Apr YYYY - 31 Mar YYYY+1) accounting data
 * on both Cash Basis (by `paid_on`) and Accrual Basis (by `shoot_date`).
 *
 * Pure so exact ITR reconciliation identities can be pinned by unit tests.
 *
 * @param {object[]} shoots full shoot rows (preferably from `GET /api/export` with `payments[]`)
 * @param {number} startYear e.g. `2026` for FY 2026-27 (AY 2027-28)
 */
export function computeTaxYearSummary(shoots, startYear) {
  const y = Number(startYear);
  const fyStart = `${y}-04-01`;
  const fyEnd = `${y + 1}-03-31`;
  const fyLabel = formatFyLabel(y);
  const ayLabel = formatAyLabel(y);

  const months = FY_MONTH_ORDER.map((m) => {
    const year = m >= 4 ? y : y + 1;
    const ym = `${year}-${String(m).padStart(2, '0')}`;
    return {
      ym,
      month: m,
      label: `${MONTH_SHORT[m - 1]} ${year}`,
      entries: 0,
      completed: 0,
      billedFee: 0,
      cashReceived: 0,
      cumulativeCash: 0,
      billedBalance: 0
    };
  });
  const monthByYm = new Map(months.map((item) => [item.ym, item]));

  const quarters = QUARTER_DEFS.map((q) => ({
    ...q,
    entries: 0,
    billedFee: 0,
    cashReceived: 0,
    billedBalance: 0
  }));

  const clientMap = new Map();
  const coordMap = new Map();
  const modeMap = new Map();
  const receipts = [];
  const billedShoots = [];

  let billedTotal = 0;
  let sameFyCash = 0;
  let preFyCash = 0;
  let postFyCash = 0;
  let billedBalanceTotal = 0;
  let unpaidOrPartialCount = 0;

  let cashTotal = 0;
  let fyShootCash = 0;
  let priorFyCash = 0;
  let advanceNextFyCash = 0;

  let digitalAmount = 0;
  let cashModeAmount = 0;
  let unspecifiedAmount = 0;

  for (const shoot of shoots || []) {
    const shootDate = isoDateKey(shoot.shoot_date);
    const fee = Math.max(0, Number(shoot.fee) || 0);
    const payments = buildShootPayments(shoot, shootDate);
    const clientKey = String(shoot.client_name || '').trim() || 'Unspecified Client';
    const coordKey = String(shoot.coordinator || '').trim() || 'Direct / Unassigned';

    const inBilledFy = Boolean(shootDate) && shootDate >= fyStart && shootDate <= fyEnd;
    if (inBilledFy) {
      const totalPaidForShoot = payments.reduce((sum, p) => sum + p.amount, 0);
      const balanceDue = Math.max(0, fee - totalPaidForShoot);
      const sMonth = Number(shootDate.slice(5, 7));
      const q = quarters[quarterIndexForMonth(sMonth)];
      const mb = monthByYm.get(shootDate.slice(0, 7));

      let shootPre = 0;
      let shootIn = 0;
      let shootPost = 0;
      for (const p of payments) {
        if (!p.paidOn || (p.paidOn >= fyStart && p.paidOn <= fyEnd)) shootIn += p.amount;
        else if (p.paidOn < fyStart) shootPre += p.amount;
        else shootPost += p.amount;
      }

      billedTotal += fee;
      sameFyCash += shootIn;
      preFyCash += shootPre;
      postFyCash += shootPost;
      billedBalanceTotal += balanceDue;
      if (balanceDue > 0) unpaidOrPartialCount += 1;

      if (mb) {
        mb.entries += 1;
        if (appStatus(shoot.status) === 'completed') mb.completed += 1;
        mb.billedFee += fee;
        mb.billedBalance += balanceDue;
      }
      if (q) {
        q.entries += 1;
        q.billedFee += fee;
        q.billedBalance += balanceDue;
      }

      const cg = getOrCreateGroup(clientMap, clientKey);
      cg.entries += 1;
      cg.billedFee += fee;
      cg.balanceDue += balanceDue;

      const og = getOrCreateGroup(coordMap, coordKey);
      og.entries += 1;
      og.billedFee += fee;
      og.balanceDue += balanceDue;

      billedShoots.push({
        ...shoot,
        shootDate,
        fee,
        paidAmount: totalPaidForShoot,
        balanceDue,
        paymentStatus:
          fee > 0 && totalPaidForShoot >= fee
            ? 'paid'
            : totalPaidForShoot > 0
              ? 'partial'
              : 'unpaid'
      });
    }

    for (const payment of payments) {
      if (!payment.paidOn || payment.paidOn < fyStart || payment.paidOn > fyEnd) continue;

      const isPriorFy = Boolean(shootDate) && shootDate < fyStart;
      const isAdvanceNextFy = Boolean(shootDate) && shootDate > fyEnd;

      cashTotal += payment.amount;
      if (isPriorFy) priorFyCash += payment.amount;
      else if (isAdvanceNextFy) advanceNextFyCash += payment.amount;
      else fyShootCash += payment.amount;

      const pMonth = Number(payment.paidOn.slice(5, 7));
      const pq = quarters[quarterIndexForMonth(pMonth)];
      const pmb = monthByYm.get(payment.paidOn.slice(0, 7));
      if (pmb) pmb.cashReceived += payment.amount;
      if (pq) pq.cashReceived += payment.amount;

      getOrCreateGroup(clientMap, clientKey).cashReceived += payment.amount;
      getOrCreateGroup(coordMap, coordKey).cashReceived += payment.amount;

      const category = classifyMode(payment.method);
      if (category === 'Digital / Banking') digitalAmount += payment.amount;
      else if (category === 'Cash') cashModeAmount += payment.amount;
      else unspecifiedAmount += payment.amount;

      if (!modeMap.has(payment.method)) {
        modeMap.set(payment.method, { method: payment.method, category, txns: 0, amount: 0 });
      }
      const modeEntry = modeMap.get(payment.method);
      modeEntry.txns += 1;
      modeEntry.amount += payment.amount;

      receipts.push({ ...payment, isPriorFy, isAdvanceNextFy });
    }
  }

  let running = 0;
  for (const mb of months) {
    running += mb.cashReceived;
    mb.cumulativeCash = running;
  }

  receipts.sort((a, b) => {
    if (a.paidOn !== b.paidOn) return a.paidOn < b.paidOn ? -1 : 1;
    if (a.shootDate !== b.shootDate) return a.shootDate < b.shootDate ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  billedShoots.sort((a, b) => {
    if (a.shootDate !== b.shootDate) return a.shootDate < b.shootDate ? -1 : 1;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });

  const byValueDesc = (a, b) => (b.cashReceived || b.billedFee) - (a.cashReceived || a.billedFee) || a.name.localeCompare(b.name);
  const clients = [...clientMap.values()].sort(byValueDesc);
  const coordinators = [...coordMap.values()].sort(byValueDesc);
  const modes = [...modeMap.values()].sort((a, b) => b.amount - a.amount || a.method.localeCompare(b.method));

  return {
    startYear: y,
    fyStart,
    fyEnd,
    fyLabel,
    ayLabel,
    months,
    quarters,
    clients,
    coordinators,
    modes,
    receipts,
    billedShoots,
    totals: {
      billedEntries: billedShoots.length,
      receiptCount: receipts.length,
      billedTotal,
      sameFyCash,
      preFyCash,
      postFyCash,
      billedBalanceTotal,
      unpaidOrPartialCount,
      cashTotal,
      fyShootCash,
      priorFyCash,
      advanceNextFyCash,
      presumptive44Ada: Math.round(cashTotal * 0.5),
      digitalAmount,
      cashModeAmount,
      unspecifiedAmount,
      digitalPct: cashTotal > 0 ? Math.round((digitalAmount / cashTotal) * 1000) / 10 : 0,
      cashModePct: cashTotal > 0 ? Math.round((cashModeAmount / cashTotal) * 1000) / 10 : 0,
      unspecifiedPct: cashTotal > 0 ? Math.round((unspecifiedAmount / cashTotal) * 1000) / 10 : 0
    }
  };
}

/* ========================================================================== */
/* DRAWING HELPERS                                                            */
/* ========================================================================== */

function drawSectionHeading(canvas, title, rightNote, top) {
  canvas.rect(MARGIN_X, top + 1, 3, 12, { fill: P.primary });
  canvas.text(title, MARGIN_X + 8, top + 10.5, { size: 8.6, bold: true, color: P.ink });
  if (rightNote) {
    canvas.text(truncateText(rightNote, 240, 6.8, false), MARGIN_X + CONTENT_W, top + 10.5, {
      size: 6.8,
      color: P.muted,
      align: 'right'
    });
  }
  return top + 17;
}

function drawParticularsBox(canvas, summary, { accountHolder, accountEmail, top }) {
  const h = 76;
  const mid = MARGIN_X + CONTENT_W / 2;
  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 6, { fill: P.surface, stroke: P.line, lineWidth: 0.7 });
  canvas.rect(MARGIN_X, top, CONTENT_W, 17, { fill: P.primarySoft });
  canvas.line(MARGIN_X, top + 17, MARGIN_X + CONTENT_W, top + 17, P.primaryBorder, 0.6);
  canvas.line(mid, top, mid, top + h, P.line, 0.6);

  canvas.text('PART A  |  ASSESSEE DETAILS', MARGIN_X + 10, top + 11.5, { size: 6.6, bold: true, color: P.primaryDark });
  canvas.text('FINANCIAL & ASSESSMENT PERIOD', mid + 10, top + 11.5, { size: 6.6, bold: true, color: P.primaryDark });

  const drawKv = (x, rowY, label, value, bold = false) => {
    canvas.text(label, x + 10, rowY, { size: 6.7, color: P.muted });
    canvas.text(truncateText(value, CONTENT_W / 2 - 102, 7.1, bold), x + 88, rowY, {
      size: 7.1,
      bold,
      color: P.ink
    });
  };

  drawKv(MARGIN_X, top + 30, 'Name', accountHolder || '_____________________', true);
  drawKv(MARGIN_X, top + 43, 'Email', accountEmail || '_____________________');
  drawKv(MARGIN_X, top + 56, 'Category', 'Individual / Freelance');
  drawKv(MARGIN_X, top + 69, 'PAN (fill in)', '_____________________');

  drawKv(mid, top + 30, 'Financial Year', `${summary.fyLabel} (Apr - Mar)`, true);
  drawKv(mid, top + 43, 'Assessment Year', summary.ayLabel, true);
  drawKv(mid, top + 56, 'Period', `${formatDisplayDate(summary.fyStart)} - ${formatDisplayDate(summary.fyEnd)}`);
  drawKv(mid, top + 69, 'ITR Reference', 'ITR-4 (Sugam) / ITR-3');

  return top + h;
}

function drawTaxKpiRow(canvas, totals, top) {
  const gap = 9;
  const cards = [
    {
      label: 'GROSS RECEIPTS (CASH)',
      value: formatPdfMoney(totals.cashTotal),
      sub: `${totals.receiptCount} payment ${totals.receiptCount === 1 ? 'txn' : 'txns'} in FY`,
      accent: P.green
    },
    {
      label: 'GROSS BILLED (ACCRUAL)',
      value: formatPdfMoney(totals.billedTotal),
      sub: `${totals.billedEntries} ${totals.billedEntries === 1 ? 'entry' : 'entries'} dated in FY`,
      accent: P.primary
    },
    {
      label: 'PRIOR-FY ARREARS',
      value: formatPdfMoney(totals.priorFyCash),
      sub: 'Received in FY for older work',
      accent: P.indigo
    },
    {
      label: 'OUTSTANDING DUE',
      value: formatPdfMoney(totals.billedBalanceTotal),
      sub: totals.unpaidOrPartialCount > 0 ? `${totals.unpaidOrPartialCount} unpaid / partial` : 'All settled',
      accent: totals.billedBalanceTotal > 0 ? P.red : P.green
    }
  ];

  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 50;
  cards.forEach((card, i) => {
    const x = MARGIN_X + i * (cardW + gap);
    canvas.roundedRect(x, top, cardW, cardH, 6, { fill: P.surface, stroke: P.line, lineWidth: 0.65 });
    canvas.rect(x + 8, top, cardW - 16, 2.3, { fill: card.accent });
    canvas.text(card.label, x + 9, top + 15, { size: 5.9, bold: true, color: P.muted });
    canvas.text(truncateText(card.value, cardW - 18, 11.4, true), x + 9, top + 31.5, {
      size: 11.4,
      bold: true,
      color: card.accent === P.indigo ? P.ink : card.accent
    });
    canvas.text(truncateText(card.sub, cardW - 18, 6.2, false), x + 9, top + 43, {
      size: 6.2,
      color: P.muted
    });
  });

  return top + cardH;
}

function drawTableBandHeader(canvas, cols, top, h = 19) {
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: P.primarySoft, stroke: P.primaryBorder, lineWidth: 0.5 });
  let x = MARGIN_X;
  for (const col of cols) {
    const tx = col.align === 'right' ? x + col.w - 6 : col.align === 'center' ? x + col.w / 2 : x + 6;
    canvas.text(col.label, tx, top + h * 0.66, {
      size: 6.1,
      bold: true,
      color: P.primaryDark,
      align: col.align || 'left'
    });
    x += col.w;
  }
  return top + h;
}

function drawTableRowCells(canvas, cols, values, top, h, { bg = P.surface, bold = false, border = P.lineSoft, textColors = [] } = {}) {
  canvas.rect(MARGIN_X, top, CONTENT_W, h, { fill: bg });
  canvas.line(MARGIN_X, top + h, MARGIN_X + CONTENT_W, top + h, border, 0.5);
  let x = MARGIN_X;
  cols.forEach((col, i) => {
    const val = String(values[i] ?? '');
    const tx = col.align === 'right' ? x + col.w - 6 : col.align === 'center' ? x + col.w / 2 : x + 6;
    const maxW = Math.max(10, col.w - 11);
    canvas.text(truncateText(val, maxW, col.size || 6.9, bold || col.bold), tx, top + h * 0.66, {
      size: col.size || 6.9,
      bold: Boolean(bold || col.bold),
      color: textColors[i] || P.inkSoft,
      align: col.align || 'left'
    });
    x += col.w;
  });
  return top + h;
}

function drawQuarterlyTable(canvas, summary, top) {
  let y = drawSectionHeading(canvas, 'QUARTERLY SUMMARY (FORM 16 / FORM 26AS ALIGNMENT)', 'Cash receipts vs billed fees', top);
  const cols = [
    { label: 'QUARTER', w: 50, bold: true },
    { label: 'PERIOD', w: 92 },
    { label: 'ENTRIES', w: 42, align: 'center' },
    { label: 'BILLED (ACCRUAL)', w: 88, align: 'right' },
    { label: 'RECEIPTS (CASH)', w: 88, align: 'right' },
    { label: 'DUE (BILLED)', w: 80, align: 'right' },
    { label: 'TDS (PER 26AS)', w: 83.28, align: 'center' }
  ];
  y = drawTableBandHeader(canvas, cols, y, 18);
  summary.quarters.forEach((q, idx) => {
    y = drawTableRowCells(
      canvas,
      cols,
      [
        q.label,
        `${q.period} ${q.months[0] >= 4 ? summary.startYear : summary.startYear + 1}`,
        String(q.entries),
        formatPdfMoney(q.billedFee),
        formatPdfMoney(q.cashReceived),
        formatPdfMoney(q.billedBalance),
        'Ref. 26AS / AIS'
      ],
      y,
      17,
      {
        bg: idx % 2 === 1 ? P.zebraBg : P.surface,
        textColors: [P.primaryDark, P.muted, P.ink, P.ink, P.green, q.billedBalance > 0 ? P.red : P.muted, P.muted]
      }
    );
  });
  const t = summary.totals;
  y = drawTableRowCells(
    canvas,
    cols,
    [
      'TOTAL',
      summary.fyLabel,
      String(t.billedEntries),
      formatPdfMoney(t.billedTotal),
      formatPdfMoney(t.cashTotal),
      formatPdfMoney(t.billedBalanceTotal),
      '___________'
    ],
    y,
    19,
    {
      bg: P.violetBg,
      bold: true,
      border: P.primaryBorder,
      textColors: [P.primaryDark, P.ink, P.ink, P.ink, P.green, t.billedBalanceTotal > 0 ? P.red : P.green, P.muted]
    }
  );
  return y;
}

function drawPartBWorksheet(canvas, summary, top) {
  const t = summary.totals;
  let y = drawSectionHeading(canvas, 'PART B  |  COMPUTATION OF GROSS INCOME & ITR WORKSHEET', 'Illustrative summary for CA / filing', top);
  const cols = [
    { label: 'PARTICULARS', w: 283, size: 6.9 },
    { label: 'ITR / FORM REF.', w: 126, size: 6.5 },
    { label: 'AMOUNT (Rs.)', w: 114.28, align: 'right', size: 7.0 }
  ];
  y = drawTableBandHeader(canvas, cols, y, 18);

  const rows = [
    { v: ['1. Gross Receipts (Cash Basis - paid_on in FY)', 'Bank credits / AIS / Sch. BP', formatPdfMoney(t.cashTotal)], bold: true, bg: P.primarySoft, c: [P.ink, P.muted, P.green] },
    { v: [`   a) Received for ${summary.fyLabel} work`, 'Current FY receipts', formatPdfMoney(t.fyShootCash)], bg: P.surface, c: [P.inkSoft, P.muted, P.inkSoft] },
    { v: ['   b) Arrears received for prior FY work', 'Opening debtors collected', formatPdfMoney(t.priorFyCash)], bg: P.zebraBg, c: [P.inkSoft, P.muted, P.inkSoft] },
    { v: ['   c) Advances received for future FY work', 'Advance receipts', formatPdfMoney(t.advanceNextFyCash)], bg: P.surface, c: [P.inkSoft, P.muted, P.inkSoft] },
    { v: ['2. Gross Fees Billed (Accrual Basis - shoot_date in FY)', 'Invoice / P&L Turnover', formatPdfMoney(t.billedTotal)], bold: true, bg: P.primarySoft, c: [P.ink, P.muted, P.primaryDark] },
    { v: [`   a) Received within ${summary.fyLabel}`, 'Same-FY collections', formatPdfMoney(t.sameFyCash)], bg: P.surface, c: [P.inkSoft, P.muted, P.inkSoft] },
    { v: ['   b) Advance received prior to FY / after FY end', 'Timing difference', formatPdfMoney(t.preFyCash + t.postFyCash)], bg: P.zebraBg, c: [P.inkSoft, P.muted, P.inkSoft] },
    { v: ['   c) Balance receivable (unpaid / partial)', 'Closing sundry debtors', formatPdfMoney(t.billedBalanceTotal)], bg: P.surface, c: [P.inkSoft, P.muted, t.billedBalanceTotal > 0 ? P.red : P.muted] },
    { v: ['3. Sec. 44ADA Presumptive Income Benchmark (50%)', 'ITR-4 Sch. BP 62(ii) *', formatPdfMoney(t.presumptive44Ada)], bold: true, bg: P.greenSoft, c: [P.greenText, P.greenText, P.greenText] },
    { v: ['4. Less: Actual Business Expenses (if ITR-3 / audited)', 'P&L / Books of account', '________________'], bg: P.surface, c: [P.inkSoft, P.muted, P.muted] },
    { v: ['5. Less: Chapter VI-A Deductions (Old Regime)', 'Sec. 80C / 80D / 80CCD', '________________'], bg: P.zebraBg, c: [P.inkSoft, P.muted, P.muted] },
    { v: ['6. Less: TDS (Form 16 / 16A) & Advance Tax Paid', 'Verify Form 26AS & AIS', '________________'], bg: P.surface, c: [P.inkSoft, P.muted, P.muted] },
    { v: ['7. Net Taxable Income / Self-Assessment Tax Payable', 'Compute on IT Portal', '________________'], bold: true, bg: P.violetBg, c: [P.primaryDark, P.primaryDark, P.muted] }
  ];

  for (const row of rows) {
    y = drawTableRowCells(canvas, cols, row.v, y, 16.5, {
      bg: row.bg,
      bold: row.bold,
      textColors: row.c
    });
  }

  // Sec. 44ADA receipt-mode strip
  y += 10;
  const stripH = 26;
  canvas.roundedRect(MARGIN_X, y, CONTENT_W, stripH, 5, { fill: P.surfaceSoft, stroke: P.line, lineWidth: 0.6 });
  canvas.text('RECEIPT MODE CHECK (SEC. 44ADA 95% NON-CASH RULE):', MARGIN_X + 10, y + 10.5, {
    size: 5.9,
    bold: true,
    color: P.primaryDark
  });
  const modeSummary =
    t.cashTotal > 0
      ? `Digital / Banking: ${formatPdfMoney(t.digitalAmount)} (${t.digitalPct}%)  |  Cash: ${formatPdfMoney(t.cashModeAmount)} (${t.cashModePct}%)  |  Unspecified: ${formatPdfMoney(t.unspecifiedAmount)} (${t.unspecifiedPct}%)`
      : 'No payment receipts recorded in this financial year yet.';
  canvas.text(truncateText(modeSummary, CONTENT_W - 20, 6.8, false), MARGIN_X + 10, y + 20.5, {
    size: 6.8,
    bold: true,
    color: P.inkSoft
  });
  y += stripH;

  // Reconciliation note
  y += 10;
  const noteH = 44;
  canvas.roundedRect(MARGIN_X, y, CONTENT_W, noteH, 5, { fill: '#fffbeb', stroke: '#fde68a', lineWidth: 0.6 });
  canvas.text('IMPORTANT FILING & RECONCILIATION NOTE', MARGIN_X + 10, y + 12, { size: 6.2, bold: true, color: P.amberText });
  const noteText =
    '* This statement is generated from Financial Tracker records to assist with Form 16 / ITR preparation (ITR-3 or ITR-4). ' +
    'Sec. 44ADA applies to eligible specified professions (50% presumptive profit up to Rs. 50L, or Rs. 75L when cash receipts are <= 5%). ' +
    'This app does not store PAN, TAN, TDS deductions, bank interest, or business expenses — always reconcile against Form 26AS, AIS, TIS and bank statements.';
  const noteLines = wrapText(noteText, CONTENT_W - 20, 6.3, false, 4);
  let ny = y + 22;
  for (const line of noteLines) {
    canvas.text(line, MARGIN_X + 10, ny, { size: 6.3, color: '#78350f' });
    ny += 8.2;
  }
  return y + noteH;
}

function drawSignOffBlock(canvas, summary, { accountHolder, generatedOn, top }) {
  const h = 84;
  canvas.roundedRect(MARGIN_X, top, CONTENT_W, h, 6, { fill: P.surfaceSoft, stroke: P.line, lineWidth: 0.7 });
  canvas.rect(MARGIN_X, top, CONTENT_W, 16, { fill: P.primarySoft });
  canvas.line(MARGIN_X, top + 16, MARGIN_X + CONTENT_W, top + 16, P.primaryBorder, 0.55);
  canvas.text('VERIFICATION & DECLARATION', MARGIN_X + 10, top + 11, { size: 6.5, bold: true, color: P.primaryDark });

  const decl =
    `I hereby verify that the income, billed fees and receipt entries compiled above for ${summary.fyLabel} (${summary.ayLabel}) ` +
    'reflect the records maintained in Financial Tracker to the best of my knowledge. Final taxable income, TDS credits, deductions ' +
    'and statutory filings should be confirmed against Form 26AS, AIS, TIS and bank statements before submission.';
  const lines = wrapText(decl, CONTENT_W - 20, 6.7, false, 3);
  let ly = top + 28;
  for (const line of lines) {
    canvas.text(line, MARGIN_X + 10, ly, { size: 6.7, color: P.inkSoft });
    ly += 9.5;
  }

  canvas.text('Place: _______________________', MARGIN_X + 10, top + 70, { size: 7.0, color: P.inkSoft });
  canvas.text(`Date: ${formatDisplayDate(generatedOn)}`, MARGIN_X + 170, top + 70, { size: 7.0, color: P.inkSoft });
  canvas.line(MARGIN_X + CONTENT_W - 175, top + 59, MARGIN_X + CONTENT_W - 10, top + 59, P.muted, 0.6);
  canvas.text(truncateText(accountHolder || 'Assessee Signature', 165, 7.0, true), MARGIN_X + CONTENT_W - 10, top + 70, {
    size: 7.0,
    bold: true,
    color: P.ink,
    align: 'right'
  });
  return top + h;
}

/**
 * Generate a professional Indian Tax Year (FY Apr-Mar / AY) PDF statement
 * designed for Form 16 / ITR-3 / ITR-4 preparation and CA reconciliation.
 *
 * Pure and zero-dependency; works identically in browsers and Node tests.
 *
 * @param {object[]} shoots full shoot rows (preferably from `GET /api/export`)
 * @param {{
 *   range: ReturnType<import('./schedule-pdf.js').resolveScheduleRange>,
 *   today: string,
 *   accountHolder?: string,
 *   accountEmail?: string
 * }} options
 * @returns {Uint8Array} valid PDF 1.4 bytes
 */
export function buildTaxReportPdf(shoots, { range, today, accountHolder = '', accountEmail = '' }) {
  const startYear = Number(range.taxStartYear) || Number(String(range.from || today).slice(0, 4));
  const summary = computeTaxYearSummary(shoots, startYear);
  const t = summary.totals;

  const pages = [];
  let canvas = new PageCanvas();
  pages.push(canvas);
  let y = 0;

  const newPage = () => {
    canvas = new PageCanvas();
    pages.push(canvas);
    y = drawContinuationHeader(canvas, range, accountHolder);
  };

  const ensureSpace = (needed, redraw) => {
    if (y + needed > MAX_CONTENT_Y) {
      newPage();
      if (redraw) redraw();
    }
  };

  /* ---- Page 1: Form 16-Style Certificate & Summary ---- */
  y = drawHeroBanner(canvas, range, {
    generatedOn: today,
    accountHolder,
    kicker: 'INCOME TRACKER  |  TAX STATEMENT'
  });
  y = drawParticularsBox(canvas, summary, { accountHolder, accountEmail, top: y + 12 });
  y = drawTaxKpiRow(canvas, t, y + 11);
  y = drawQuarterlyTable(canvas, summary, y + 14);
  y = drawPartBWorksheet(canvas, summary, y + 14);

  /* ---- Page 2: Monthly, Client, Coordinator & Mode Annexures ---- */
  newPage();

  const monthCols = [
    { label: 'MONTH', w: 78, bold: true },
    { label: 'ENTRIES', w: 44, align: 'center' },
    { label: 'DONE', w: 42, align: 'center' },
    { label: 'BILLED FEES', w: 90, align: 'right' },
    { label: 'RECEIVED (CASH)', w: 90, align: 'right' },
    { label: 'CUMULATIVE', w: 92, align: 'right' },
    { label: 'RECEIVABLE', w: 87.28, align: 'right' }
  ];
  y = drawSectionHeading(canvas, 'ANNEXURE A  |  MONTH-BY-MONTH BREAKDOWN', `${summary.fyLabel} (12 months)`, y);
  y = drawTableBandHeader(canvas, monthCols, y, 18);
  summary.months.forEach((m, idx) => {
    y = drawTableRowCells(
      canvas,
      monthCols,
      [
        m.label,
        String(m.entries),
        String(m.completed),
        formatPdfMoney(m.billedFee),
        formatPdfMoney(m.cashReceived),
        formatPdfMoney(m.cumulativeCash),
        formatPdfMoney(m.billedBalance)
      ],
      y,
      15.5,
      {
        bg: idx % 2 === 1 ? P.zebraBg : P.surface,
        textColors: [P.ink, P.inkSoft, P.muted, P.ink, m.cashReceived > 0 ? P.green : P.muted, P.inkSoft, m.billedBalance > 0 ? P.red : P.muted]
      }
    );
  });
  const totalCompleted = summary.months.reduce((s, m) => s + m.completed, 0);
  y = drawTableRowCells(
    canvas,
    monthCols,
    [
      'TOTAL',
      String(t.billedEntries),
      String(totalCompleted),
      formatPdfMoney(t.billedTotal),
      formatPdfMoney(t.cashTotal),
      formatPdfMoney(t.cashTotal),
      formatPdfMoney(t.billedBalanceTotal)
    ],
    y,
    18,
    {
      bg: P.violetBg,
      bold: true,
      border: P.primaryBorder,
      textColors: [P.primaryDark, P.ink, P.ink, P.ink, P.green, P.ink, t.billedBalanceTotal > 0 ? P.red : P.green]
    }
  );

  // Annexure B — Client / Payer-Wise Summary
  y += 16;
  const clientCols = [
    { label: 'CLIENT / PAYER', w: 168, bold: true },
    { label: 'ENTRIES', w: 44, align: 'center' },
    { label: 'BILLED FEES', w: 82, align: 'right' },
    { label: 'FY RECEIPTS', w: 82, align: 'right' },
    { label: 'DUE (BILLED)', w: 72, align: 'right' },
    { label: '26AS / TDS', w: 75.28, align: 'center' }
  ];
  const drawClientHead = () => {
    y = drawSectionHeading(canvas, 'ANNEXURE B  |  PAYER / CLIENT-WISE SUMMARY', 'Match against Form 16A / 26AS deductors', y);
    y = drawTableBandHeader(canvas, clientCols, y, 18);
  };
  ensureSpace(56, null);
  drawClientHead();
  if (!summary.clients.length) {
    y = drawTableRowCells(canvas, clientCols, ['No client records in this FY', '-', '-', '-', '-', '-'], y, 17, { textColors: [P.muted] });
  } else {
    summary.clients.forEach((client, idx) => {
      ensureSpace(16, drawClientHead);
      y = drawTableRowCells(
        canvas,
        clientCols,
        [
          client.name,
          String(client.entries),
          formatPdfMoney(client.billedFee),
          formatPdfMoney(client.cashReceived),
          formatPdfMoney(client.balanceDue),
          '_________'
        ],
        y,
        15.5,
        {
          bg: idx % 2 === 1 ? P.zebraBg : P.surface,
          textColors: [P.ink, P.inkSoft, P.ink, P.green, client.balanceDue > 0 ? P.red : P.muted, P.muted]
        }
      );
    });
  }

  // Annexure C — Coordinator-Wise Summary
  y += 16;
  const coordCols = [
    { label: 'COORDINATOR', w: 196, bold: true },
    { label: 'ENTRIES', w: 48, align: 'center' },
    { label: 'BILLED FEES', w: 94, align: 'right' },
    { label: 'FY RECEIPTS', w: 94, align: 'right' },
    { label: 'DUE (BILLED)', w: 91.28, align: 'right' }
  ];
  const drawCoordHead = () => {
    y = drawSectionHeading(canvas, 'ANNEXURE C  |  COORDINATOR-WISE SUMMARY', 'Gross billed & cash receipts', y);
    y = drawTableBandHeader(canvas, coordCols, y, 18);
  };
  ensureSpace(56, null);
  drawCoordHead();
  if (!summary.coordinators.length) {
    y = drawTableRowCells(canvas, coordCols, ['No coordinator records in this FY', '-', '-', '-', '-'], y, 17, { textColors: [P.muted] });
  } else {
    summary.coordinators.forEach((coord, idx) => {
      ensureSpace(16, drawCoordHead);
      y = drawTableRowCells(
        canvas,
        coordCols,
        [
          coord.name,
          String(coord.entries),
          formatPdfMoney(coord.billedFee),
          formatPdfMoney(coord.cashReceived),
          formatPdfMoney(coord.balanceDue)
        ],
        y,
        15.5,
        {
          bg: idx % 2 === 1 ? P.zebraBg : P.surface,
          textColors: [P.ink, P.inkSoft, P.ink, P.green, coord.balanceDue > 0 ? P.red : P.muted]
        }
      );
    });
  }

  // Annexure D — Payment Receipt Mode Summary
  y += 16;
  const modeCols = [
    { label: 'PAYMENT MODE', w: 156, bold: true },
    { label: 'TXNS', w: 58, align: 'center' },
    { label: 'TOTAL RECEIVED', w: 106, align: 'right' },
    { label: 'SHARE', w: 58, align: 'right' },
    { label: 'CLASSIFICATION', w: 145.28, align: 'center' }
  ];
  const drawModeHead = () => {
    y = drawSectionHeading(canvas, 'ANNEXURE D  |  RECEIPT MODE SUMMARY', 'Digital vs cash check (Sec. 44ADA)', y);
    y = drawTableBandHeader(canvas, modeCols, y, 18);
  };
  ensureSpace(56, null);
  drawModeHead();
  if (!summary.modes.length) {
    y = drawTableRowCells(canvas, modeCols, ['No receipts recorded in this FY', '0', formatPdfMoney(0), '0%', '-'], y, 17, { textColors: [P.muted] });
  } else {
    summary.modes.forEach((mode, idx) => {
      ensureSpace(16, drawModeHead);
      const pct = t.cashTotal > 0 ? `${Math.round((mode.amount / t.cashTotal) * 1000) / 10}%` : '0%';
      y = drawTableRowCells(
        canvas,
        modeCols,
        [mode.method, String(mode.txns), formatPdfMoney(mode.amount), pct, mode.category],
        y,
        15.5,
        {
          bg: idx % 2 === 1 ? P.zebraBg : P.surface,
          textColors: [P.ink, P.inkSoft, P.green, P.inkSoft, mode.category === 'Digital / Banking' ? P.greenText : mode.category === 'Cash' ? P.amberText : P.muted]
        }
      );
    });
  }

  /* ---- Annexure E: Cash Receipts Register ---- */
  newPage();
  const receiptCols = [
    { label: 'PAID ON', w: 60, size: 6.4, bold: true },
    { label: 'SHOOT DATE', w: 60, size: 6.3 },
    { label: 'ENTRY & CLIENT', w: 166, size: 6.5 },
    { label: 'COORDINATOR', w: 82, size: 6.4 },
    { label: 'MODE', w: 78, size: 6.3 },
    { label: 'AMOUNT (Rs.)', w: 77.28, size: 6.6, align: 'right' }
  ];
  const drawReceiptHead = () => {
    y = drawSectionHeading(canvas, 'ANNEXURE E  |  PAYMENT RECEIPTS REGISTER (CASH BASIS)', `Paid between ${formatDisplayDate(summary.fyStart)} and ${formatDisplayDate(summary.fyEnd)}`, y);
    y = drawTableBandHeader(canvas, receiptCols, y, 18);
  };
  drawReceiptHead();
  if (!summary.receipts.length) {
    y = drawTableRowCells(canvas, receiptCols, ['-', '-', 'No payment receipts recorded in this financial year', '-', '-', formatPdfMoney(0)], y, 18, { textColors: [P.muted] });
  } else {
    summary.receipts.forEach((r, idx) => {
      ensureSpace(16, drawReceiptHead);
      const tag = r.isPriorFy ? ' [Prior FY]' : r.isAdvanceNextFy ? ' [Advance]' : r.legacy ? ' [Est.]' : '';
      const entryDesc = `${r.title}${r.clientName ? ` - ${r.clientName}` : ''}${tag}`;
      y = drawTableRowCells(
        canvas,
        receiptCols,
        [
          formatShortDayMonth(r.paidOn),
          r.shootDate ? formatShortDayMonth(r.shootDate) : '-',
          entryDesc,
          r.coordinator || '-',
          r.method,
          formatPdfMoney(r.amount)
        ],
        y,
        15,
        {
          bg: idx % 2 === 1 ? P.zebraBg : P.surface,
          textColors: [P.ink, P.muted, P.inkSoft, P.muted, P.muted, P.green]
        }
      );
    });
    ensureSpace(20, drawReceiptHead);
    y = drawTableRowCells(
      canvas,
      receiptCols,
      ['TOTAL', '', `${t.receiptCount} ${t.receiptCount === 1 ? 'receipt' : 'receipts'} in ${summary.fyLabel}`, '', '', formatPdfMoney(t.cashTotal)],
      y,
      18,
      {
        bg: P.violetBg,
        bold: true,
        border: P.primaryBorder,
        textColors: [P.primaryDark, P.ink, P.ink, P.muted, P.muted, P.green]
      }
    );
  }

  /* ---- Annexure F: Billed Entries & Receivables Schedule ---- */
  y += 18;
  const billedCols = [
    { label: 'SHOOT DATE', w: 60, size: 6.4, bold: true },
    { label: 'ENTRY & CLIENT', w: 158, size: 6.5 },
    { label: 'COORDINATOR', w: 76, size: 6.3 },
    { label: 'FEE (Rs.)', w: 63, size: 6.5, align: 'right' },
    { label: 'PAID', w: 60, size: 6.5, align: 'right' },
    { label: 'DUE', w: 56, size: 6.5, align: 'right' },
    { label: 'STATUS', w: 50.28, size: 6.0, align: 'center' }
  ];
  const drawBilledHead = () => {
    y = drawSectionHeading(canvas, 'ANNEXURE F  |  BILLED ENTRIES & RECEIVABLES (ACCRUAL BASIS)', `Shoot dates in ${summary.fyLabel}`, y);
    y = drawTableBandHeader(canvas, billedCols, y, 18);
  };
  ensureSpace(58, null);
  drawBilledHead();
  if (!summary.billedShoots.length) {
    y = drawTableRowCells(canvas, billedCols, ['-', 'No billed entries in this financial year', '-', formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0), '-'], y, 18, { textColors: [P.muted] });
  } else {
    summary.billedShoots.forEach((s, idx) => {
      ensureSpace(16, drawBilledHead);
      const entryDesc = `${s.title || 'Untitled Entry'}${s.client_name ? ` - ${s.client_name}` : ''}`;
      const payLabel = s.paymentStatus.toUpperCase();
      const payColor = s.paymentStatus === 'paid' ? P.greenText : s.paymentStatus === 'partial' ? P.amberText : P.redText;
      y = drawTableRowCells(
        canvas,
        billedCols,
        [
          formatShortDayMonth(s.shootDate),
          entryDesc,
          s.coordinator || '-',
          formatPdfMoney(s.fee),
          formatPdfMoney(s.paidAmount),
          formatPdfMoney(s.balanceDue),
          payLabel
        ],
        y,
        15,
        {
          bg: idx % 2 === 1 ? P.zebraBg : P.surface,
          textColors: [P.ink, P.inkSoft, P.muted, P.ink, P.green, s.balanceDue > 0 ? P.red : P.muted, payColor]
        }
      );
    });
    ensureSpace(20, drawBilledHead);
    const totalPaidOnBilled = t.sameFyCash + t.preFyCash + t.postFyCash;
    y = drawTableRowCells(
      canvas,
      billedCols,
      [
        'TOTAL',
        `${t.billedEntries} ${t.billedEntries === 1 ? 'entry' : 'entries'} in ${summary.fyLabel}`,
        '',
        formatPdfMoney(t.billedTotal),
        formatPdfMoney(totalPaidOnBilled),
        formatPdfMoney(t.billedBalanceTotal),
        ''
      ],
      y,
      18,
      {
        bg: P.violetBg,
        bold: true,
        border: P.primaryBorder,
        textColors: [P.primaryDark, P.ink, P.muted, P.ink, P.green, t.billedBalanceTotal > 0 ? P.red : P.green, P.muted]
      }
    );
  }

  // Formal sign-off block
  y += 16;
  ensureSpace(88, null);
  drawSignOffBlock(canvas, summary, { accountHolder, generatedOn: today, top: y });

  const totalPages = pages.length;
  pages.forEach((page, i) => drawFooter(page, range, accountHolder, 'Financial Tracker', i + 1, totalPages));
  return assemblePdf(pages.map((page) => page.toStream()));
}
