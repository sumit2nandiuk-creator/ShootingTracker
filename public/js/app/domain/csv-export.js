/**
 * Database-migration CSV export.
 *
 * One row per shoot with every column from `shoots`, its linked `coordinators`
 * and `app_users` (owner) records, derived ledger totals, and lossless JSON
 * arrays for child `payments` and `media` rows plus `extra` metadata.
 *
 * Pure: rows in, RFC 4180 CSV text out — pinned by unit tests.
 */

export const EXPORT_COLUMNS = Object.freeze([
  'id',
  'shoot_date',
  'end_date',
  'start_time',
  'end_time',
  'title',
  'client_name',
  'shoot_type',
  'venue',
  'location',
  'fee',
  'paid_amount',
  'balance',
  'payment_status',
  'status',
  'coordinator_id',
  'coordinator',
  'coordinator_email',
  'coordinator_phone',
  'coordinator_notes',
  'coordinator_created_at',
  'contact_name',
  'contact_phone',
  'notes',
  'owner_id',
  'owner_email',
  'owner_name',
  'owner_role',
  'owner_is_active',
  'owner_tour_completed',
  'owner_created_at',
  'payments',
  'media',
  'extra',
  'dedupe_hash',
  'created_at',
  'updated_at'
]);

const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const roundMoney = (value) => Math.round(value * 100) / 100;

function numberCell(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  return Number.isFinite(num) ? roundMoney(num) : '';
}

function isoDate(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function isoTimestamp(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return String(value);
}

function boolCell(value) {
  if (value === null || value === undefined) return '';
  return value ? 'true' : 'false';
}

function jsonObjectCell(value) {
  if (typeof value === 'string') return value.trim() || '{}';
  if (value && typeof value === 'object' && !Array.isArray(value)) return JSON.stringify(value);
  return '{}';
}

function paymentsCell(payments) {
  if (!Array.isArray(payments) || !payments.length) return '[]';
  const normalized = payments.map((payment) => ({
    id: payment.id ?? null,
    amount: numberCell(payment.amount) === '' ? 0 : numberCell(payment.amount),
    paid_on: isoDate(payment.paid_on) || null,
    method: payment.method ?? null,
    note: payment.note ?? null,
    created_at: isoTimestamp(payment.created_at) || null
  }));
  return JSON.stringify(normalized);
}

function mediaCell(media) {
  if (!Array.isArray(media) || !media.length) return '[]';
  const normalized = media.map((item) => ({
    id: item.id ?? null,
    file_url: item.file_url ?? '',
    caption: item.caption ?? null,
    created_at: isoTimestamp(item.created_at) || null
  }));
  return JSON.stringify(normalized);
}

function resolvePaidAmount(shoot) {
  if (shoot.paid_amount !== undefined && shoot.paid_amount !== null && shoot.paid_amount !== '') {
    const parsed = Number(shoot.paid_amount);
    if (Number.isFinite(parsed)) return roundMoney(parsed);
  }
  if (Array.isArray(shoot.payments)) {
    return roundMoney(shoot.payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0));
  }
  return 0;
}

function resolvePaymentStatus(shoot, fee, paid) {
  if (shoot.payment_status) return shoot.payment_status;
  if (fee > 0 && paid >= fee) return 'paid';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

/**
 * Build a lossless CSV suitable for migrating into another database.
 *
 * @param {object[]} rows shoots as returned by `GET /api/export`
 * @returns {string} CSV text, or '' when there are no rows
 */
export function buildExportCsv(rows) {
  if (!rows.length) return '';
  const sorted = [...rows].sort((a, b) => {
    const dateA = isoDate(a.shoot_date);
    const dateB = isoDate(b.shoot_date);
    if (dateA < dateB) return -1;
    if (dateA > dateB) return 1;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });

  const lines = [EXPORT_COLUMNS.join(',')];
  for (const shoot of sorted) {
    const feeNum = Number.isFinite(Number(shoot.fee)) ? roundMoney(Number(shoot.fee)) : 0;
    const paidNum = resolvePaidAmount(shoot);
    const balance = roundMoney(feeNum - paidNum);
    const row = {
      id: shoot.id,
      shoot_date: isoDate(shoot.shoot_date),
      end_date: isoDate(shoot.end_date),
      start_time: shoot.start_time,
      end_time: shoot.end_time,
      title: shoot.title,
      client_name: shoot.client_name,
      shoot_type: shoot.shoot_type,
      venue: shoot.venue,
      location: shoot.location,
      fee: feeNum,
      paid_amount: paidNum,
      balance,
      payment_status: resolvePaymentStatus(shoot, feeNum, paidNum),
      status: shoot.status,
      coordinator_id: shoot.coordinator_id,
      coordinator: shoot.coordinator,
      coordinator_email: shoot.coordinator_email,
      coordinator_phone: shoot.coordinator_phone,
      coordinator_notes: shoot.coordinator_notes,
      coordinator_created_at: isoTimestamp(shoot.coordinator_created_at),
      contact_name: shoot.contact_name,
      contact_phone: shoot.contact_phone,
      notes: shoot.notes,
      owner_id: shoot.owner_id,
      owner_email: shoot.owner_email,
      owner_name: shoot.owner_name,
      owner_role: shoot.owner_role,
      owner_is_active: boolCell(shoot.owner_is_active),
      owner_tour_completed: boolCell(shoot.owner_tour_completed),
      owner_created_at: isoTimestamp(shoot.owner_created_at),
      payments: paymentsCell(shoot.payments),
      media: mediaCell(shoot.media),
      extra: jsonObjectCell(shoot.extra),
      dedupe_hash: shoot.dedupe_hash,
      created_at: isoTimestamp(shoot.created_at),
      updated_at: isoTimestamp(shoot.updated_at)
    };
    lines.push(EXPORT_COLUMNS.map((column) => csvCell(row[column])).join(','));
  }
  return lines.join('\n');
}

/** Trigger a browser download for generated text. */
export function downloadText(filename, content, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
