import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import {
  ClientError, activity, attachLeadToClient, canonicalName, checkEmail, clientMatches, ensureDate, escaped,
  fields, idFilter, revisionFilter, websiteUrl,
} from './clients.mjs';
import { db, referenceIds } from './database.mjs';
import { shiftDate, studioDate } from './dashboard.mjs';

const leads = db.collection('leads');
const settings = db.collection('settings');
const sourceNames = {
  instagram: 'Instagram', website: 'Website enquiry', whatsapp: 'WhatsApp', referral: 'Referral',
  'cold-email': 'Cold email', linkedin: 'LinkedIn', fiverr: 'Fiverr', 'direct-call': 'Direct call', manual: 'Other / manual',
};
const defaultStages = [
  ['new', 'New lead'], ['contacted', 'Contacted'], ['interested', 'Interested'], ['meeting', 'Meeting / discussion'],
  ['proposal-sent', 'Proposal sent'], ['negotiation', 'Negotiation'], ['won', 'Won'], ['lost', 'Lost'],
].map(([id, label]) => ({ id, label }));
const standardStageIds = new Set(defaultStages.map(stage => stage.id));
const leadFields = [
  'title', 'industry', 'contact', 'email', 'phone', 'website', 'socialProfiles', 'interest', 'enquiry', 'notes',
  'lastContactOn', 'followUpOn', 'followUpNotes', 'lostReason',
];
const limits = { title: 160, industry: 100, contact: 100, email: 254, phone: 80, website: 300, lastContactOn: 10, followUpOn: 10, notes: 4000 };
const validPeriods = [0, 7, 30, 90];
const followUpFilters = ['all', 'due', 'overdue', 'upcoming', 'unscheduled'];
const admin = user => ['admin', 'super-admin'].includes(user.role);
export const canManageLeads = user => admin(user) || user.role === 'manager';
const scope = user => admin(user) ? {} : { assigneeId: { $in: referenceIds([user._id]) } };
const stageExpr = { $ifNull: ['$stage', { $ifNull: ['$status', 'new'] }] };
const openFollowUp = { $expr: { $not: [{ $in: [stageExpr, ['won', 'lost']] }] } };

export function datedLeadFollowUps(user, range) {
  if (!canManageLeads(user)) return [];
  return leads.find({ $and: [scope(user), openFollowUp, { followUpOn: range }] },
    { projection: { title: 1, assigneeId: 1, followUpOn: 1 } }).toArray();
}

function bad(message, status = 400) { throw new ClientError(status, message); }

async function studioConfig() {
  const studio = await settings.findOne({ _id: 'studio' }, { projection: { leadStages: 1, leadStagesRevision: 1, currency: 1, timeZone: 1 } });
  return {
    stages: studio?.leadStages ?? defaultStages, sources: sourceNames, currency: studio?.currency ?? 'INR',
    pipelineRevision: studio?.leadStagesRevision ?? 0,
    today: studioDate(studio?.timeZone ?? 'Asia/Kolkata'),
  };
}

async function owners(user) {
  const filter = admin(user) ? { role: { $in: ['admin', 'super-admin', 'manager'] } } : { _id: user._id };
  const list = await db.collection('users').find(filter, { projection: { name: 1, role: 1 } }).sort({ name: 1 }).toArray();
  return list.map(person => ({ id: String(person._id), name: person.name }));
}

export async function leadOptions(user) {
  const [config, people] = await Promise.all([studioConfig(), owners(user)]);
  return { ...config, owners: people };
}

export async function saveLeadStages(user, data) {
  if (!admin(user)) bad('Only admins can change pipeline stages.', 403);
  const { stages: current, pipelineRevision } = await studioConfig();
  const revision = data?.revision ?? 0;
  if (revision !== pipelineRevision) bad('The pipeline changed. Reload before saving.', 409);
  const existing = new Set(current.map(stage => stage.id));
  const stages = data?.stages;
  if (!Array.isArray(stages) || stages.length < existing.size || stages.length > 30) bad('Keep the existing stages and use up to 30 stages.');
  const labels = new Set();
  const checked = stages.map(stage => {
    const label = typeof stage?.label === 'string' ? stage.label.trim() : '';
    if (!label || label.length > 45 || labels.has(label.toLowerCase())) bad('Use a distinct label for each stage.');
    if (stage.id && !existing.delete(stage.id)) bad('Include each existing stage once.');
    const id = stage.id || 'custom-' + randomUUID();
    if (stage.archived === true && standardStageIds.has(id)) bad('Standard stages stay available for lead workflows.');
    labels.add(label.toLowerCase());
    return { id, label, archived: stage.archived === true };
  });
  if (existing.size) bad('Archive an existing custom stage to retain its lead history.');
  const filter = revision ? { leadStagesRevision: revision } : { leadStagesRevision: { $exists: false } };
  try {
    const result = await settings.updateOne({ _id: 'studio', ...filter }, {
      $set: { leadStages: checked }, $inc: { leadStagesRevision: 1 },
    }, { upsert: revision === 0 });
    if (!result.matchedCount && !result.upsertedCount) bad('The pipeline changed. Reload before saving.', 409);
  } catch (error) {
    if (error.code === 11000) bad('The pipeline changed. Reload before saving.', 409);
    throw error;
  }
  return { stages: checked, pipelineRevision: revision + 1 };
}

function stageOf(row) { return row.stage ?? row.status ?? 'new'; }

function brief(row) {
  return {
    id: String(row._id), title: row.title, stage: stageOf(row), source: row.source ?? 'manual',
    contact: row.contact ?? '', email: row.email ?? '', phone: row.phone ?? '',
    industry: row.industry ?? '', interest: row.interest ?? '', assigneeId: row.assigneeId ? String(row.assigneeId) : '',
    website: row.website ?? '', socialProfiles: row.socialProfiles ?? '', notes: row.notes ?? '',
    createdOn: row.createdOn ?? '', lastContactOn: row.lastContactOn ?? '', followUpOn: row.followUpOn ?? '',
    estimatedMinor: row.estimatedMinor ?? null, basis: row.basis ?? 'one-time', converted: !!row.clientId,
  };
}

export async function similarLeads(user, query) {
  const { title, email, skip } = fields(Object.fromEntries(query), ['title', 'email', 'skip'], { title: 160, email: 254, skip: 180 });
  const key = title.length >= 3 ? canonicalName(title) : '';
  const mail = email.includes('@') ? email.toLowerCase() : '';
  if (!key && !mail) return { matches: [] };
  const matches = [];
  const rows = leads.find(scope(user), { projection: { title: 1, email: 1, stage: 1, status: 1 } });
  for await (const row of rows) {
    if (String(row._id) === skip) continue;
    const sameName = !!key && canonicalName(row.title ?? '') === key;
    const sameEmail = !!mail && row.email?.toLowerCase() === mail;
    if (sameName || sameEmail) matches.push({ id: String(row._id), title: row.title, stage: stageOf(row), sameName, sameEmail });
    if (matches.length === 5) break;
  }
  return { matches };
}

export async function listLeads(user, query) {
  const config = await studioConfig();
  const stage = query.get('stage') || 'all';
  const term = (query.get('q') ?? '').trim();
  const follow = query.get('follow') || 'all';
  const days = Number(query.get('days') ?? 0);
  const page = Number(query.get('page') ?? 1);
  if (!['all', ...config.stages.map(row => row.id)].includes(stage) || !followUpFilters.includes(follow) ||
    !validPeriods.includes(days) || term.length > 120 || !Number.isSafeInteger(page) || page < 1 || page > 100000) bad('Invalid lead filters.');
  const clauses = [scope(user)];
  if (stage !== 'all') clauses.push({ $expr: { $eq: [stageExpr, stage] } });
  if (days) clauses.push({ createdOn: { $gte: shiftDate(config.today, 1 - days), $lte: config.today } });
  if (term) {
    const search = new RegExp(escaped(term), 'i');
    clauses.push({ $or: ['title', 'contact', 'email', 'phone', 'industry', 'interest'].map(key => ({ [key]: search })) });
  }
  if (follow !== 'all') {
    clauses.push(openFollowUp);
    const date = config.today;
    clauses.push(follow === 'unscheduled' ? { followUpOn: { $in: [null, ''] } } :
      follow === 'overdue' ? { followUpOn: { $gt: '', $lt: date } } :
      follow === 'due' ? { followUpOn: date } : { followUpOn: { $gt: date } });
  }
  const filter = { $and: clauses };
  const pageSize = 25;
  const sort = follow === 'all' ? { createdOn: -1, createdAt: -1, _id: -1 } : { followUpOn: 1, title: 1, _id: 1 };
  const [rows, total, people] = await Promise.all([
    leads.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).toArray(), leads.countDocuments(filter), owners(user),
  ]);
  return { ...config, leads: rows.map(brief), total, page, pageSize, owners: people };
}

async function readLead(user, id) {
  const row = await leads.findOne({ ...idFilter(id), ...scope(user) });
  if (!row) bad('Lead not found.', 404);
  return row;
}

export async function getLead(user, id) {
  const row = await readLead(user, id);
  const [options, client] = await Promise.all([
    leadOptions(user),
    row.clientId ? db.collection('clients').findOne({
      ...idFilter(row.clientId), ...(admin(user) ? {} : { managerIds: { $in: referenceIds([user._id]) } }),
    }, { projection: { title: 1, status: 1 } }) : null,
  ]);
  const agreement = row.agreement ?? {};
  const details = {
    ...brief(row), ...Object.fromEntries(leadFields.map(key => [key, row[key] ?? ''])),
    revision: row.revision ?? 0, reminder: row.reminder === true,
    activity: row.activity ?? [], converting: !!row.conversionTarget && !row.clientId,
    client: client ? { id: String(client._id), title: client.title, status: client.status } : null,
    agreement: { name: agreement.name ?? '', packageName: agreement.packageName ?? '',
      frequency: agreement.frequency ?? '', deliverables: agreement.deliverables ?? '',
      ...(user.role === 'super-admin' && { priceMinor: agreement.priceMinor ?? null }) },
  };
  return { ...options, lead: details };
}

function amount(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0 || value > 100000000000) bad('Enter a valid non-negative amount.');
  return value;
}

async function readProfile(user, data, current = {}) {
  const values = fields(data, leadFields, limits);
  if (!values.title) bad('Enter a business name.');
  if (!values.contact && (values.email || values.phone)) bad('Add a contact name for the email or phone number.');
  checkEmail(values.email);
  values.website = websiteUrl(values.website);
  ensureDate(values.lastContactOn);
  ensureDate(values.followUpOn);
  const source = data.source ?? 'manual';
  if (typeof source !== 'string' || !Object.hasOwn(sourceNames, source)) bad('Select a lead source.');
  const stage = data.stage ?? 'new';
  await validateStage(stage, stageOf(current));
  const basis = data.basis ?? 'one-time';
  if (!['one-time', 'monthly'].includes(basis)) bad('Select an estimate period.');
  let assigneeId = current.assigneeId ?? user._id;
  if (admin(user) && Object.hasOwn(data, 'assigneeId')) {
    if (typeof data.assigneeId !== 'string' || data.assigneeId.length > 60) bad('Choose a valid lead owner.');
    const owner = data.assigneeId && await db.collection('users').findOne({ ...idFilter(data.assigneeId), role: { $in: ['super-admin', 'admin', 'manager'] } }, { projection: { _id: 1 } });
    if (data.assigneeId && !owner) bad('Choose a valid lead owner.');
    assigneeId = owner?._id ?? null;
  }
  const agreement = fields(data.agreement, ['name', 'packageName', 'frequency', 'deliverables'], { name: 120, packageName: 120, frequency: 32 });
  if (agreement.frequency && !['one-time', 'monthly', 'quarterly', 'annually', 'custom'].includes(agreement.frequency)) bad('Select a billing frequency.');
  agreement.priceMinor = user.role === 'super-admin' ? amount(data.agreement?.priceMinor) : current.agreement?.priceMinor ?? null;
  if (!agreement.name && (agreement.packageName || agreement.deliverables || agreement.frequency || agreement.priceMinor != null)) bad('Enter a name for the agreed service.');
  return { ...values, source, stage, assigneeId, basis, agreement, estimatedMinor: amount(data.estimatedMinor), reminder: data.reminder === true && !!values.followUpOn };
}

async function validateStage(stage, previous) {
  const { stages } = await studioConfig();
  if (!stages.some(row => row.id === stage && (!row.archived || stage === previous))) bad('Select an available pipeline stage.');
}

export async function createLead(user, data) {
  if (!admin(user)) bad('Only admins can add leads.', 403);
  if (!data || typeof data !== 'object') bad('Enter lead details.');
  const profile = await readProfile(user, data);
  const { today } = await studioConfig();
  const now = new Date();
  const result = await leads.insertOne({
    ...profile, createdOn: today, createdAt: now, updatedAt: now, revision: 1, activity: [activity(user, 'Lead added')],
  });
  return { id: String(result.insertedId) };
}

export async function updateLead(user, id, data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) bad('Reload the lead before saving.');
  const current = await readLead(user, id);
  if ((current.revision ?? 0) !== data.revision) bad('This lead changed. Reload before saving.', 409);
  let changes;
  let event;
  if (data.action === 'contact') {
    const note = fields(data, ['note', 'contactOn'], { note: 2500, contactOn: 10 });
    ensureDate(note.contactOn);
    if (!note.note || !note.contactOn) bad('Enter a contact date and note.');
    changes = { lastContactOn: [current.lastContactOn ?? '', note.contactOn].sort().at(-1) };
    event = { ...activity(user, 'Contact logged'), ...note };
  } else {
    if (current.conversionTarget) bad('Converted leads preserve their original details.', 409);
    if (data.action === 'stage') {
      await validateStage(data.stage, stageOf(current));
      const { lostReason } = fields(data, ['lostReason']);
      changes = { stage: data.stage, ...(data.stage === 'lost' && { lostReason }) };
    } else if (data.action === 'profile') {
      changes = await readProfile(user, data, current);
    } else bad('Choose a valid lead action.');
    event = activity(user, changes.stage !== stageOf(current) ? 'Pipeline stage changed' : 'Lead updated');
    if (changes.stage !== stageOf(current)) Object.assign(event, { fromStage: stageOf(current), toStage: changes.stage });
  }
  const result = await leads.updateOne({ _id: current._id, ...scope(user), ...revisionFilter(data.revision) }, {
    $set: { ...changes, updatedAt: new Date() }, $inc: { revision: 1 },
    $push: { activity: { $each: [event], $position: 0 } },
  });
  if (!result.matchedCount) bad('This lead changed. Reload before saving.', 409);
  return getLead(user, id);
}

export async function conversionDetails(user, id) {
  if (!admin(user)) bad('Only admins can convert won leads.', 403);
  const row = await readLead(user, id);
  if (row.clientId) return { clientId: String(row.clientId), candidates: [] };
  if (stageOf(row) !== 'won') bad('Move this lead to Won before converting it.', 409);
  const candidates = await clientMatches(row);
  const needsSelection = row.conversionTarget?.create && candidates.length && !candidates.some(candidate => candidate.exactName);
  return { candidates, pending: !!row.conversionTarget && !needsSelection };
}

export async function convertLead(user, id, data) {
  if (!admin(user)) bad('Only admins can convert won leads.', 403);
  let row = await readLead(user, id);
  if (row.clientId) return { clientId: String(row.clientId) };
  if (stageOf(row) !== 'won') bad('Move this lead to Won before converting it.', 409);
  let target = row.conversionTarget;
  if (target?.create && data?.clientId) {
    const selected = (await clientMatches(row)).find(candidate => candidate.id === data.clientId);
    if (!selected) bad('The selected client is no longer a match.', 409);
    const choice = { id: selected.id, create: false };
    const updated = await leads.updateOne({ _id: row._id, 'conversionTarget.create': true, clientId: { $exists: false } }, { $set: { conversionTarget: choice } });
    target = updated.matchedCount ? choice : (await readLead(user, id)).conversionTarget;
  }
  if (!target) {
    const candidates = await clientMatches(row);
    const selected = candidates.find(candidate => candidate.id === data?.clientId);
    if (data?.clientId && !selected) bad('The selected client is no longer a match.', 409);
    if (candidates.length && !selected) bad('Choose the matching client before converting.', 409);
    target = selected ? { id: selected.id, create: false } : { id: new ObjectId(), create: true };
    const result = await leads.updateOne({ _id: row._id, conversionTarget: { $exists: false }, ...revisionFilter(row.revision ?? 0) }, {
      $set: { conversionTarget: target }, $inc: { revision: 1 },
    });
    if (!result.matchedCount) {
      const saved = await readLead(user, id);
      if (saved.clientId) return { clientId: String(saved.clientId) };
      if (!saved.conversionTarget) bad('This lead changed. Review it before converting.', 409);
      row = saved;
      target = saved.conversionTarget;
    }
  }
  const clientId = await attachLeadToClient(user, row, target);
  await leads.updateOne({ _id: row._id, clientId: { $exists: false } }, {
    $set: { clientId, convertedAt: new Date(), updatedAt: new Date() }, $inc: { revision: 1 },
    $push: { activity: { $each: [activity(user, 'Won lead converted')], $position: 0 } },
  });
  return { clientId };
}
