import { ClientError, ensureDate, fields, idFilter, revisionFilter } from './clients.mjs';
import { db } from './database.mjs';
import { studioDate } from './dashboard.mjs';
import { invoiceTotals } from './invoices.mjs';

const quotations = db.collection('quotations');
const clients = db.collection('clients');
const settings = db.collection('settings');
const longText = { from: 600, billTo: 600, priceNote: 600, note: 2000, terms: 5000 };
const defaults = {
  from: 'Zeno Media',
  priceNote: 'All prices are in Indian rupees. GST at 18% is extra if applicable. Add-ons are billed only if selected.',
  note: 'This quotation is an estimate based on the items above. A detailed and accurate quote will be provided after we discuss the requirements and the number of contents.',
  terms: [
    'Payment: an advance payment is required to start work, and the advance amount is confirmed along with the final quote. The balance is paid on final delivery. Add-ons are billed at the rates above once selected.',
    'Timeline: first video within 3 working days after receiving content and brand details.',
    'Delivery: MP4 files.',
    'Corrections: 5 corrections included per video (text, visuals, edits). Corrections beyond 5 are charged as an additional fee. A new concept counts as a new project.',
    'Usage: the client owns the final videos for its own social and promotional use. Paid ads need written agreement.',
    'Client content: the client supplies text, images and logos and confirms the right to use them.',
    'Cancellation: the advance is non-refundable once work has started.',
  ].join('\n'),
};

function fail(message, status = 400) { throw new ClientError(status, message); }

async function studio() {
  const saved = await settings.findOne({ _id: 'studio' }) ?? {};
  return { currency: saved.currency ?? 'INR', today: studioDate(saved.timeZone ?? 'Asia/Kolkata'), from: saved.documentFrom };
}

const item = row => {
  const { _id, history, updatedAt, clientId, ...rest } = row;
  return { ...rest, id: String(_id), clientId: String(clientId ?? '') };
};

async function record(id) {
  const row = await quotations.findOne(idFilter(id));
  if (!row) fail('Quotation not found.', 404);
  return row;
}

export async function listQuotations() {
  const [rows, { today, currency }] = await Promise.all([quotations.find().sort({ issuedOn: -1, _id: -1 }).toArray(), studio()]);
  return { today, currency, items: rows.map(item) };
}

export async function getQuotation(id) {
  const [row, { today }] = await Promise.all([record(id), studio()]);
  return { today, item: item(row) };
}

export async function quotationOptions() {
  const [rows, latest, { today, currency, from }] = await Promise.all([
    clients.find({ status: { $ne: 'archived' } }, { projection: { title: 1, contacts: 1 } }).sort({ title: 1 }).toArray(),
    quotations.find().sort({ _id: -1 }).limit(1).next(),
    studio(),
  ]);
  const starting = { ...defaults, ...(from && { from }) };
  return {
    today, currency,
    ...Object.fromEntries(['from', 'priceNote', 'note', 'terms'].map(key => [key, latest?.[key] ?? starting[key]])),
    clients: rows.map(row => ({ id: String(row._id), title: row.title,
      billTo: [row.title, row.contacts?.[0]?.name, row.contacts?.[0]?.phone].filter(Boolean).join('\n') })),
  };
}

function readAddOns(rows) {
  if (!Array.isArray(rows) || rows.length > 20) fail('Add no more than 20 optional add-ons.');
  return rows.map(row => {
    const { name, notes } = fields(row, ['name', 'notes'], { name: 200, notes: 300 });
    if (!name) fail('Name every add-on.');
    if (!Number.isSafeInteger(row.rateMinor) || row.rateMinor < 0 || row.rateMinor > 100_000_000_000) fail('Enter a valid add-on rate.');
    return { name, notes, rateMinor: row.rateMinor };
  });
}

// A quotation can go to someone who is not a client yet, so the client is optional.
async function values(data) {
  const text = fields(data, ['clientId', 'issuedOn', 'dueOn', ...Object.keys(longText)],
    { clientId: 180, issuedOn: 10, dueOn: 10, ...longText });
  if (!text.issuedOn || !text.dueOn) fail('Enter the quotation date and the valid-until date.');
  ensureDate(text.issuedOn);
  ensureDate(text.dueOn);
  if (text.dueOn < text.issuedOn) fail('The valid-until date cannot be before the quotation date.');
  if (!text.billTo) fail('Enter who the quotation is for.');
  const found = text.clientId && await clients.findOne(idFilter(text.clientId), { projection: { title: 1 } });
  if (text.clientId && !found) fail('Choose a valid client.');
  return { ...text, clientId: found?._id ?? '', client: found?.title ?? text.billTo.split('\n')[0],
    addOns: readAddOns(data.addOns), ...invoiceTotals(data.items, data.taxPercent) };
}

const change = (user, action) => ({ action, actor: user.name, actorId: String(user._id), at: new Date() });

export async function createQuotation(user, data) {
  const next = await values(data);
  const { currency } = await studio();
  const { sequence } = await db.collection('counters').findOneAndUpdate({ _id: 'quotation' }, { $inc: { sequence: 1 } },
    { upsert: true, returnDocument: 'after' });
  const result = await quotations.insertOne({
    ...next, number: 'QT-' + String(sequence).padStart(3, '0'), currency, status: 'sent', revision: 0,
    history: [change(user, 'created')], updatedAt: new Date(),
  });
  return getQuotation(String(result.insertedId));
}

export async function updateQuotation(user, id, data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) fail('Reload the quotation before saving.');
  const row = await record(id);
  const { action } = data;
  let changes;
  if (action === 'edit' && row.status === 'sent') changes = await values(data);
  else if (['accepted', 'rejected'].includes(action) && row.status === 'sent') changes = { status: action };
  else if (action === 'reopen' && row.status !== 'sent') changes = { status: 'sent' };
  else fail('That action does not apply to this quotation. Reload the page.', 409);
  const result = await quotations.updateOne({ _id: row._id, ...revisionFilter(data.revision) }, {
    $set: { ...changes, updatedAt: new Date() }, $inc: { revision: 1 }, $push: { history: change(user, action) },
  });
  if (!result.matchedCount) fail('This quotation changed. Reload the page before saving.', 409);
  return getQuotation(id);
}
