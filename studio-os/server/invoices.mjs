import { ClientError, ensureDate, fields, idFilter, revisionFilter } from './clients.mjs';
import { db } from './database.mjs';
import { studioDate } from './dashboard.mjs';

const invoices = db.collection('invoices');
const clients = db.collection('clients');
const counters = db.collection('counters');
const maximumMinor = 100_000_000_000;

function fail(message, status = 400) { throw new ClientError(status, message); }

async function studio() {
  const saved = await db.collection('settings').findOne({ _id: 'studio' }, { projection: { currency: 1, timeZone: 1, documentFrom: 1 } });
  return { from: saved?.documentFrom ?? '', currency: saved?.currency ?? 'INR', today: studioDate(saved?.timeZone ?? 'Asia/Kolkata') };
}

function item(row) {
  return {
    id: String(row._id), revision: row.revision ?? 0, number: row.number ?? row.title, clientId: String(row.clientId ?? ''),
    client: row.client ?? '', from: row.from ?? '', billTo: row.billTo ?? '', notes: row.notes ?? '',
    issuedOn: row.issuedOn ?? '', dueOn: row.dueOn ?? '', paidOn: row.paidOn ?? '', status: row.status, currency: row.currency,
    items: row.items ?? [], taxPercent: row.taxPercent ?? 0, subtotalMinor: row.subtotalMinor ?? row.totalMinor,
    taxMinor: row.taxMinor ?? 0, totalMinor: row.totalMinor, paidMinor: row.paidMinor, payments: row.payments ?? [],
  };
}

async function record(id) {
  const row = await invoices.findOne(idFilter(id));
  if (!row) fail('Invoice not found.', 404);
  return row;
}

export async function listInvoices() {
  const [rows, context] = await Promise.all([invoices.find().sort({ issuedOn: -1, _id: -1 }).toArray(), studio()]);
  return { ...context, items: rows.map(item) };
}

export async function getInvoice(id) {
  const [row, context] = await Promise.all([record(id), studio()]);
  return { ...context, item: { ...item(row), currency: row.currency ?? context.currency } };
}

export async function invoiceOptions() {
  const [rows, latest, context] = await Promise.all([
    clients.find({ status: { $ne: 'archived' } }, { projection: { title: 1, contacts: 1 } }).sort({ title: 1 }).toArray(),
    invoices.find({}, { projection: { from: 1, notes: 1 } }).sort({ _id: -1 }).limit(1).next(),
    studio(),
  ]);
  return {
    ...context, from: latest?.from ?? context.from, notes: latest?.notes ?? '',
    clients: rows.map(row => {
      const contact = row.contacts?.[0] ?? {};
      return { id: String(row._id), title: row.title, billTo: [row.title, contact.name, contact.email, contact.phone].filter(Boolean).join('\n') };
    }),
  };
}

// Totals are always recalculated here; amounts sent by the browser are never trusted.
export function invoiceTotals(lines, taxPercent) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 50) fail('Add between 1 and 50 line items.');
  if (typeof taxPercent !== 'number' || !(taxPercent >= 0 && taxPercent <= 100)) fail('Enter a tax rate from 0 to 100.');
  const items = lines.map(line => {
    const { description } = fields(line, ['description'], { description: 300 });
    const { quantity, rateMinor } = line;
    if (!description) fail('Describe every line item.');
    if (typeof quantity !== 'number' || !(quantity > 0 && quantity <= 100000)) fail('Enter a quantity above zero.');
    if (!Number.isSafeInteger(rateMinor) || rateMinor < 0 || rateMinor > maximumMinor) fail('Enter a valid rate.');
    return { description, quantity, rateMinor, amountMinor: Math.round(quantity * rateMinor) };
  });
  const subtotalMinor = items.reduce((sum, line) => sum + line.amountMinor, 0);
  const taxMinor = Math.round(subtotalMinor * taxPercent / 100);
  const totalMinor = subtotalMinor + taxMinor;
  if (totalMinor <= 0 || totalMinor > maximumMinor) fail('The invoice total must be above zero and within limits.');
  return { items, taxPercent, subtotalMinor, taxMinor, totalMinor };
}

async function values(data) {
  const text = fields(data, ['clientId', 'from', 'billTo', 'notes', 'issuedOn', 'dueOn'],
    { clientId: 180, from: 600, billTo: 600, notes: 2000, issuedOn: 10, dueOn: 10 });
  if (!text.issuedOn || !text.dueOn) fail('Enter the invoice date and due date.');
  ensureDate(text.issuedOn);
  ensureDate(text.dueOn);
  if (text.dueOn < text.issuedOn) fail('The due date cannot be before the invoice date.');
  const client = text.clientId && await clients.findOne(idFilter(text.clientId), { projection: { title: 1 } });
  if (!client) fail('Choose a client.');
  return { ...text, clientId: client._id, client: client.title, ...invoiceTotals(data.items, data.taxPercent) };
}

const change = (user, action) => ({ action, actor: user.name, actorId: String(user._id), at: new Date() });

export async function createInvoice(user, data) {
  const next = await values(data);
  const { currency } = await studio();
  const { sequence } = await counters.findOneAndUpdate({ _id: 'invoice' }, { $inc: { sequence: 1 } },
    { upsert: true, returnDocument: 'after' });
  const number = 'INV-' + String(sequence).padStart(4, '0');
  const result = await invoices.insertOne({
    ...next, number, title: number + ' · ' + next.client, currency, status: 'issued', paidMinor: 0, revision: 0,
    history: [change(user, 'created')], updatedAt: new Date(),
  });
  return getInvoice(String(result.insertedId));
}

// Returns the invoice fields that follow from the money received so far.
export function paymentState(totalMinor, payments) {
  const paidMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  const status = paidMinor >= totalMinor ? 'paid' : paidMinor > 0 ? 'partially-paid' : 'issued';
  return { payments, paidMinor, status, paidOn: status === 'paid' ? payments.at(-1).paidOn : '' };
}

export function newPayment(row, data, today) {
  const balance = row.totalMinor - row.paidMinor;
  const { paidOn, method } = fields(data, ['paidOn', 'method'], { paidOn: 10, method: 100 });
  const { amountMinor } = data;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) fail('Enter an amount above zero.');
  if (amountMinor > balance) fail('The amount is more than the balance due.');
  ensureDate(paidOn);
  if (!paidOn || paidOn > today) fail('Enter the date you received it. It cannot be in the future.');
  return { amountMinor, paidOn, method };
}

export async function updateInvoice(user, id, data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) fail('Reload the invoice before saving.');
  const row = await record(id);
  const { action } = data;
  let changes;
  const open = ['issued', 'partially-paid'].includes(row.status);
  const payments = row.payments ?? [];
  if (action === 'edit') {
    if (!open) fail('Only unpaid invoices can be edited.', 409);
    const next = await values(data);
    if (next.totalMinor <= row.paidMinor) fail('The total must stay above the amount already received.');
    changes = { ...next, title: row.number + ' · ' + next.client };
  } else if (action === 'payment' && open) {
    const { today } = await studio();
    changes = paymentState(row.totalMinor, [...payments, newPayment(row, data, today)]);
  } else if (action === 'undo-payment' && row.paidMinor > 0) {
    changes = paymentState(row.totalMinor, payments.slice(0, -1));
  } else if (action === 'cancel' && row.status === 'issued') {
    changes = { status: 'cancelled' };
  } else {
    fail('That action does not apply to this invoice. Reload the page.', 409);
  }
  const result = await invoices.updateOne({ _id: row._id, ...revisionFilter(data.revision) }, {
    $set: { ...changes, updatedAt: new Date() }, $inc: { revision: 1 }, $push: { history: change(user, action) },
  });
  if (!result.matchedCount) fail('This invoice changed. Reload the page before saving.', 409);
  return getInvoice(id);
}
