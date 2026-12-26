import { randomUUID } from 'node:crypto';
import { clientScope, db, referenceIds } from './database.mjs';

const clients = db.collection('clients');
export const statuses = ['onboarding', 'active', 'paused', 'completed', 'archived'];
const editableStatuses = statuses.slice(0, -1);
const billingFrequencies = ['one-time', 'monthly', 'quarterly', 'annually', 'custom'];
const contractStatuses = ['not-started', 'draft', 'signed', 'expired'];
const defaultChecklist = [
  { title: 'Create the client workspace', done: true },
  { title: 'Add business and contact details', done: false },
  { title: 'Record agreed services and pricing', done: false },
  { title: 'Upload the logo and brand assets', done: false },
  { title: 'Collect social media links', done: false },
  { title: 'Collect brand guidelines', done: false },
  { title: 'Record audience and content requirements', done: false },
  { title: 'Set up the first content calendar', done: false },
  { title: 'Confirm billing details and agreement', done: false },
];
const profileFields = ['industry', 'website', 'socialProfiles', 'startOn', 'description'];
const brandFields = ['colors', 'typography', 'logos', 'voice', 'audience', 'guidelines', 'contentRequirements', 'competitors', 'references', 'instructions'];
const contactFields = ['name', 'role', 'email', 'phone'];
const serviceFields = ['name', 'packageName', 'frequency', 'startOn', 'endOn', 'renewalOn', 'deliverables', 'exclusions', 'contractStatus'];
const accessibleRoles = new Set(['super-admin', 'admin', 'manager']);
const admins = new Set(['super-admin', 'admin']);

export const canReadClients = user => accessibleRoles.has(user.role);
const canAdminister = user => admins.has(user.role);
const canViewPricing = user => user.role === 'super-admin';
export const canonicalName = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
const contactName = client => client.contacts?.[0] ?? {};
const rowFields = ['title', 'status', 'industry', 'website', 'socialProfiles', 'startOn', 'contacts', 'services', 'managerIds'];
const rowProjection = Object.fromEntries(rowFields.map(field => [field, 1]));

export class ClientError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function invalid(message) {
  throw new ClientError(400, message);
}

export function fields(data, keys, limits = {}) {
  return Object.fromEntries(keys.map(key => {
    const value = data?.[key] ?? '';
    if (typeof value !== 'string' || value.length > (limits[key] ?? 2000)) invalid('Check the size and format of your entries.');
    return [key, value.trim()];
  }));
}

export function ensureDate(value) {
  if (!value) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid('Use valid calendar dates.');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid('Use valid calendar dates.');
}

function entries(value, maximum, read) {
  if (!Array.isArray(value) || value.length > maximum) invalid('Check the number of records in this section.');
  return value.map(read);
}

export function checkEmail(email) {
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Enter a valid contact email address.');
}

export function websiteUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(/^[a-z]+:/i.test(value) ? value : 'https://' + value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) invalid('Enter a valid website URL.');
    return url.href;
  } catch {
    invalid('Enter a valid website URL.');
  }
}

export const revisionFilter = revision => revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision };
export const idFilter = id => ({ _id: { $in: referenceIds([id]) } });

async function settings() {
  const studio = await db.collection('settings').findOne({ _id: 'studio' }, { projection: { currency: 1, timeZone: 1 } });
  return { currency: studio?.currency ?? 'INR', timeZone: studio?.timeZone ?? 'Asia/Kolkata' };
}

async function listManagers() {
  const managers = await db.collection('users').find({ role: 'manager' }, { projection: { name: 1, email: 1 } }).sort({ name: 1, _id: 1 }).toArray();
  return managers.map(({ _id, name, email }) => ({ id: String(_id), name, email }));
}

function brief(row, managerNames, showPricing) {
  const contact = contactName(row);
  const services = row.services ?? [];
  const values = showPricing ? packageValues(services) : [];
  return {
    id: String(row._id), title: row.title, status: row.status, industry: row.industry ?? '',
    startOn: row.startOn ?? '', website: row.website ?? '', socialProfiles: row.socialProfiles ?? '',
    contact: { name: contact.name ?? '', email: contact.email ?? '', phone: contact.phone ?? '' },
    services: services.map(service => service.name),
    managers: (row.managerIds ?? []).map(id => managerNames.get(String(id))).filter(Boolean),
    ...(showPricing && { packageValues: values, packageValueMinor: values.length === 1 ? values[0].amountMinor : null }),
  };
}

function packageValues(services) {
  const totals = new Map();
  const individual = [];
  for (const service of services) {
    if (!Number.isSafeInteger(service.priceMinor)) continue;
    if (!billingFrequencies.includes(service.frequency) || service.frequency === 'custom') {
      individual.push({ amountMinor: service.priceMinor, label: service.name });
    } else {
      totals.set(service.frequency, (totals.get(service.frequency) ?? 0) + service.priceMinor);
    }
  }
  return [...Array.from(totals, ([frequency, amountMinor]) => ({ frequency, amountMinor })), ...individual];
}

export async function initializeClients() {
  await Promise.all([
    clients.createIndex({ nameKey: 1 }, { unique: true, partialFilterExpression: { nameKey: { $type: 'string' } } }),
    clients.createIndex({ sourceLeadIds: 1 }, { unique: true, sparse: true }),
    clients.createIndex({ sourceLeadIdentity: 1 }, { unique: true, sparse: true }),
  ]);
}

export async function listClients(user, query) {
  const status = query.get('status') ?? 'all';
  const term = (query.get('q') ?? '').trim();
  const page = Number(query.get('page') ?? 1);
  if (!['all', ...statuses].includes(status) || !Number.isSafeInteger(page) || page < 1 || page > 100000 || term.length > 120) invalid('Invalid client filter.');
  const clauses = [clientScope(user), status === 'all' ? { status: { $ne: 'archived' } } : { status }];
  if (term) {
    const search = new RegExp(escaped(term), 'i');
    clauses.push({ $or: ['title', 'industry', 'contacts.name', 'contacts.email', 'contacts.phone', 'website', 'socialProfiles', 'services.name', 'services.packageName'].map(key => ({ [key]: search })) });
  }
  const filter = { $and: clauses };
  const pageSize = 25;
  const [rows, total, managers, studio] = await Promise.all([
    clients.find(filter, { projection: rowProjection }).collation({ locale: 'en', strength: 2 })
      .sort({ title: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    clients.countDocuments(filter),
    listManagers(),
    settings(),
  ]);
  const managerNames = new Map(managers.map(({ id, name }) => [id, name]));
  return { clients: rows.map(row => brief(row, managerNames, canViewPricing(user))), total, page, pageSize, currency: studio.currency };
}

function serializeClient(row, user) {
  return {
    id: String(row._id), title: row.title, status: row.status, revision: row.revision ?? 0,
    ...Object.fromEntries(profileFields.map(key => [key, row[key] ?? ''])),
    brand: Object.fromEntries(brandFields.map(key => [key, row.brand?.[key] ?? ''])),
    contacts: (row.contacts ?? []).map(contact => fields(contact, contactFields)),
    services: (row.services ?? []).map(service => ({
      id: service.id, ...Object.fromEntries(serviceFields.map(key => [key, service[key] ?? ''])),
      ...(canViewPricing(user) && { priceMinor: service.priceMinor ?? null }),
    })),
    checklist: row.checklist ?? defaultChecklist.map((item, index) => ({ ...item, id: 'onboarding-' + index })),
    managerIds: (row.managerIds ?? []).map(String), activity: row.activity ?? [],
  };
}

export async function loadClient(user, id) {
  const row = await clients.findOne({ ...idFilter(id), ...clientScope(user) });
  if (!row) throw new ClientError(404, 'Client not found.');
  return row;
}

export async function getClient(user, id) {
  const row = await loadClient(user, id);
  const leadScope = user.role === 'manager' ? { assigneeId: { $in: referenceIds([user._id]) } } : {};
  const [managers, studio, sourceLeads] = await Promise.all([listManagers(), settings(),
    row.sourceLeadIds?.length ? db.collection('leads').find({ _id: { $in: referenceIds(row.sourceLeadIds) }, ...leadScope }, { projection: { title: 1 } }).toArray() : [],
  ]);
  return {
    client: serializeClient(row, user), ...studio,
    managers: canAdminister(user) ? managers : managers.filter(manager => (row.managerIds ?? []).some(id => String(id) === manager.id)).map(({ id, name }) => ({ id, name })),
    sourceLeads: sourceLeads.map(({ _id, title }) => ({ id: String(_id), title })),
  };
}

export async function clientOptions(user) {
  return { managers: canAdminister(user) ? await listManagers() : [] };
}

async function assignments(values, current) {
  const next = [...new Set(entries(values, 30, id => {
    if (typeof id !== 'string' || !id || id.length > 60) invalid('Select a valid manager.');
    return id;
  }))];
  const previous = new Set((current ?? []).map(String));
  const additions = next.filter(id => !previous.has(id));
  if (additions.length) {
    const managers = await db.collection('users').countDocuments({ _id: { $in: referenceIds(additions) }, role: 'manager', accountStatus: { $ne: 'inactive' } });
    if (managers !== additions.length) invalid('Select a valid manager.');
  }
  return next;
}

async function profile(data, user, current) {
  const values = fields(data, ['title', ...profileFields], { title: 160, industry: 100, website: 300, startOn: 10 });
  if (!values.title) invalid('Enter the business name.');
  ensureDate(values.startOn);
  values.website = websiteUrl(values.website);
  const brand = fields(data.brand, brandFields);
  const contacts = entries(data.contacts, 20, input => {
    const contact = fields(input, contactFields, { name: 100, role: 100, email: 254, phone: 80 });
    if (!contact.name) invalid('Enter a name for each contact.');
    checkEmail(contact.email);
    return contact;
  });
  const status = canAdminister(user) ? data.status : current.status;
  if (!editableStatuses.includes(status)) invalid('Select a valid client status.');
  const managerIds = canAdminister(user) ? await assignments(data.managerIds, current?.managerIds) : current.managerIds;
  return { ...values, nameKey: canonicalName(values.title), status, brand, contacts, managerIds };
}

async function ensureUniqueName(nameKey, currentId) {
  const candidates = clients.find({ nameKey: { $exists: false }, ...(currentId != null && { _id: { $ne: currentId } }) }, { projection: { title: 1 } });
  for await (const candidate of candidates) {
    if (typeof candidate.title === 'string' && canonicalName(candidate.title) === nameKey) {
      throw new ClientError(409, 'A client already uses this business name.');
    }
  }
}

export function activity(user, title) {
  return { id: randomUUID(), title, actor: user.name, at: new Date() };
}

export async function createClient(user, data) {
  if (!canAdminister(user)) throw new ClientError(403, 'Only admins can create client records.');
  if (!data || typeof data !== 'object') invalid('Enter the client details.');
  const client = await profile(data, user);
  await ensureUniqueName(client.nameKey);
  const at = new Date();
  try {
    const result = await clients.insertOne({
      ...client, revision: 1, services: [], checklist: defaultChecklist.map(item => ({ ...item, id: randomUUID() })),
      activity: [activity(user, 'Client created')], createdAt: at, updatedAt: at,
    });
    return { id: String(result.insertedId) };
  } catch (error) {
    if (error.code === 11000) throw new ClientError(409, 'A client already uses this business name.');
    throw error;
  }
}

function domain(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}

export async function clientMatches(lead) {
  const name = canonicalName(lead.title);
  const site = domain(lead.website);
  const email = lead.email?.toLowerCase();
  const rows = await clients.find({}, { projection: { title: 1, nameKey: 1, website: 1, contacts: 1, status: 1, sourceLeadIdentity: 1 } }).toArray();
  return rows.flatMap(row => {
    const exactName = (row.nameKey ?? canonicalName(row.title ?? '')) === name;
    const sameWebsite = !!site && (domain(row.website) === site || (row.sourceLeadIdentity ?? []).includes('website:' + site));
    const sameEmail = !!email && ((row.contacts ?? []).some(contact => contact.email?.toLowerCase() === email) || (row.sourceLeadIdentity ?? []).includes('email:' + email));
    return exactName || sameWebsite || sameEmail ? [{ id: String(row._id), title: row.title, status: row.status, exactName, sameWebsite, sameEmail }] : [];
  });
}

export async function attachLeadToClient(user, lead, target) {
  const sourceId = String(lead._id);
  const alreadyLinked = await clients.findOne({ sourceLeadIds: sourceId }, { projection: { _id: 1 } });
  if (alreadyLinked) return String(alreadyLinked._id);
  const matches = await clientMatches(lead);
  const exact = matches.filter(candidate => candidate.exactName);
  if (target.create && exact.length > 1) throw new ClientError(409, 'Multiple client records match this business. Review the CRM records before retrying.');
  const matchId = target.create ? exact[0]?.id : target.id;
  if (matchId) {
    try {
      const result = await clients.updateOne({ ...idFilter(matchId), sourceLeadIds: { $ne: sourceId } }, {
        $addToSet: { sourceLeadIds: sourceId }, $set: { updatedAt: new Date() }, $inc: { revision: 1 },
        $push: { activity: { $each: [activity(user, 'Won lead linked')], $position: 0 } },
      });
      if (result.matchedCount) return matchId;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    const linked = await clients.findOne({ sourceLeadIds: sourceId }, { projection: { _id: 1 } });
    if (linked) return String(linked._id);
    throw new ClientError(409, 'The selected client is no longer available.');
  }
  if (matches.length) throw new ClientError(409, 'A possible client match appeared. Refresh the matches and choose the existing client.');
  const assignee = lead.assigneeId && await db.collection('users').findOne({ ...idFilter(lead.assigneeId), role: 'manager' }, { projection: { _id: 1 } });
  const description = [lead.enquiry && 'Enquiry: ' + lead.enquiry, lead.notes, lead.interest && 'Interested services: ' + lead.interest]
    .filter(Boolean).join('\n\n').slice(0, 2000);
  const profileData = await profile({
    title: lead.title, industry: lead.industry, website: lead.website, socialProfiles: lead.socialProfiles,
    description, status: 'onboarding', managerIds: assignee ? [String(assignee._id)] : [],
    contacts: lead.contact ? [{ name: lead.contact, email: lead.email, phone: lead.phone }] : [],
  }, user);
  const services = lead.agreement?.name ? [{ id: randomUUID(), ...lead.agreement }] : [];
  const site = domain(lead.website);
  const sourceLeadIdentity = [site && 'website:' + site, lead.email && 'email:' + lead.email.toLowerCase()].filter(Boolean);
  const at = new Date();
  try {
    await clients.insertOne({
      _id: target.id, ...profileData, revision: 1, services, sourceLeadIds: [sourceId],
      ...(sourceLeadIdentity.length && { sourceLeadIdentity }),
      checklist: defaultChecklist.map(item => ({ ...item, id: randomUUID() })),
      activity: [activity(user, 'Client created from a won lead')], createdAt: at, updatedAt: at,
    });
    return String(target.id);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const linked = await clients.findOne({ sourceLeadIds: sourceId }, { projection: { _id: 1 } });
    if (linked) return String(linked._id);
    const existing = await clients.findOne({ nameKey: profileData.nameKey }, { projection: { _id: 1 } });
    if (existing) return attachLeadToClient(user, lead, { create: false, id: String(existing._id) });
    throw new ClientError(409, 'A possible client match appeared. Refresh the matches and choose the existing client.');
  }
}

function readServices(data, user, current) {
  const ids = new Set();
  const previous = new Map((current.services ?? []).map(row => [row.id, row]));
  return entries(data.services, 25, row => {
    const service = fields(row, serviceFields, { name: 120, packageName: 120, frequency: 32, contractStatus: 32, startOn: 10, endOn: 10, renewalOn: 10 });
    if (!service.name) invalid('Enter a name for each service.');
    if (service.frequency && !billingFrequencies.includes(service.frequency)) invalid('Select a valid billing frequency.');
    if (service.contractStatus && !contractStatuses.includes(service.contractStatus)) invalid('Select a valid contract status.');
    for (const key of ['startOn', 'endOn', 'renewalOn']) ensureDate(service[key]);
    if (service.startOn && service.endOn && service.endOn < service.startOn) invalid('The service end date must be on or after its start date.');
    if (row.id && (!previous.has(row.id) || ids.has(row.id))) invalid('A service reference is invalid.');
    const id = row.id || randomUUID();
    ids.add(id);
    const priceMinor = canViewPricing(user) ? row.priceMinor ?? null : previous.get(id)?.priceMinor ?? null;
    if (priceMinor !== null && (!Number.isSafeInteger(priceMinor) || priceMinor < 0 || priceMinor > 100000000000)) invalid('Enter a valid non-negative service price.');
    return { id, ...service, priceMinor };
  });
}

function readChecklist(data, current) {
  const ids = new Set();
  const previous = new Set((current.checklist ?? []).map(row => row.id));
  return entries(data.checklist, 40, row => {
    const { title } = fields(row, ['title'], { title: 160 });
    if (!title || typeof row.done !== 'boolean') invalid('Enter a label for each checklist item.');
    if (row.id && (typeof row.id !== 'string' || row.id.length > 60 || ids.has(row.id) || (!previous.has(row.id) && current.checklist))) invalid('A checklist reference is invalid.');
    const id = row.id || randomUUID();
    ids.add(id);
    return { id, title, done: row.done };
  });
}

export async function updateClient(user, id, data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) invalid('Reload the client before saving.');
  const current = await loadClient(user, id);
  if ((current.revision ?? 0) !== data.revision) throw new ClientError(409, 'This client changed. Reload the page before saving.');
  const action = data.action;
  const admin = canAdminister(user);
  let changes;
  let activityTitle;
  if (action === 'archive' || action === 'restore') {
    if (!admin) throw new ClientError(403, 'Only admins can archive or restore clients.');
    if ((action === 'restore') !== (current.status === 'archived')) invalid('The client is already in that state.');
    changes = action === 'archive'
      ? { status: 'archived', previousStatus: current.status }
      : { status: editableStatuses.includes(current.previousStatus) ? current.previousStatus : 'onboarding', previousStatus: null };
    activityTitle = action === 'archive' ? 'Client archived' : 'Client restored';
  } else {
    if (current.status === 'archived') throw new ClientError(409, 'Restore the archived client before editing it.');
    if (action === 'profile') {
      changes = await profile(data, user, current);
      if (changes.nameKey !== current.nameKey) await ensureUniqueName(changes.nameKey, current._id);
      activityTitle = 'Client profile updated';
    } else if (action === 'services') {
      if (!admin) throw new ClientError(403, 'Only admins can edit service agreements.');
      changes = { services: readServices(data, user, current) };
      activityTitle = 'Services and scope updated';
    } else if (action === 'checklist') {
      changes = { checklist: readChecklist(data, current) };
      activityTitle = 'Onboarding checklist updated';
    } else {
      invalid('Choose a valid client action.');
    }
  }
  try {
    const changed = await clients.updateOne({ _id: current._id, ...clientScope(user), ...revisionFilter(data.revision) }, {
      $set: { ...changes, updatedAt: new Date() },
      $inc: { revision: 1 },
      $push: { activity: { $each: [activity(user, activityTitle)], $position: 0 } },
    });
    if (!changed.matchedCount) throw new ClientError(409, 'This client changed. Reload the page before saving.');
    return getClient(user, id);
  } catch (error) {
    if (error.code === 11000) throw new ClientError(409, 'A client already uses this business name.');
    throw error;
  }
}
