import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { ClientError, activity, canonicalName, ensureDate, escaped, fields, idFilter, revisionFilter, websiteUrl } from './clients.mjs';
import { clientScope, db, projectScope, referenceIds } from './database.mjs';
import { activeProjectStatuses, studioDate } from './dashboard.mjs';

const projects = db.collection('projects');
const templates = db.collection('projectTemplates');
const projectTypes = db.collection('projectTypes');
const statusNames = {
  planning: 'Planning', 'not-started': 'Not started', 'in-progress': 'In progress',
  'on-hold': 'On hold', 'under-review': 'Under review', completed: 'Completed', cancelled: 'Cancelled',
};
const typeNames = {
  retainer: 'Monthly retainer', campaign: 'Social media campaign', creative: 'Creative production',
  video: 'Video production', seo: 'SEO', launch: 'Product launch', 'one-time': 'One-time creative project', other: 'Other',
};
const priorities = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const starterTemplates = [
  ['monthly', 'Monthly social media management', 'retainer', ['Approve content plan', 'Review published content']],
  ['onboarding', 'New client onboarding', 'other', ['Confirm scope', 'Kick-off meeting']],
  ['campaign', 'Social media campaign', 'campaign', ['Approve brief', 'Launch campaign']],
  ['launch', 'Product launch', 'launch', ['Approve launch plan', 'Launch']],
  ['video', 'Video production', 'video', ['Approve storyboard', 'Approve final cut']],
  ['creative', 'One-time creative project', 'one-time', ['Approve brief', 'Deliver final work']],
];
const financeKeys = ['revenueMinor', 'staffMinor', 'productionMinor', 'otherMinor'];
const idText = value => value == null ? '' : String(value);
const admin = user => ['admin', 'super-admin'].includes(user.role);
const finance = user => user.role === 'super-admin';
const canPlan = user => admin(user) || user.role === 'manager';
function bad(message, status = 400) { throw new ClientError(status, message); }

export function initializeProjects() {
  return Promise.all([
    projects.createIndex({ seriesId: 1, period: 1 }, {
      unique: true, partialFilterExpression: { seriesId: { $type: 'string' }, period: { $type: 'string' } },
    }),
    projectTypes.createIndex({ nameKey: 1 }, { unique: true }),
  ]);
}

async function studio() {
  const [row, customTypes] = await Promise.all([
    db.collection('settings').findOne({ _id: 'studio' }, { projection: { currency: 1, timeZone: 1 } }),
    projectTypes.find().sort({ label: 1 }).toArray(),
  ]);
  const timeZone = row?.timeZone ?? 'Asia/Kolkata';
  const custom = customTypes.map(({ _id, label, archived, revision }) => ({ id: String(_id), label, archived, revision }));
  const labels = rows => Object.fromEntries(rows.map(({ id, label }) => [id, label]));
  return {
    currency: row?.currency ?? 'INR', timeZone, today: studioDate(timeZone), statuses: statusNames, priorities,
    types: { ...typeNames, ...labels(custom) }, availableTypes: { ...typeNames, ...labels(custom.filter(type => !type.archived)) }, customTypes: custom,
  };
}

async function validateType(type, current) {
  if (Object.hasOwn(typeNames, type)) return;
  const custom = await projectTypes.findOne({ _id: type });
  if (!custom || (custom.archived && type !== current)) bad('Choose an available project type.');
}

export async function saveProjectType(user, id, data) {
  if (!admin(user)) bad('Only admins can edit project types.', 403);
  const { label } = fields(data, ['label'], { label: 80 });
  const nameKey = canonicalName(label);
  if (!label || Object.values(typeNames).some(name => canonicalName(name) === nameKey)) bad('Enter a distinct project type name.');
  const changes = { label, nameKey, archived: data?.archived === true };
  try {
    if (!id) {
      const key = 'custom-' + randomUUID();
      await projectTypes.insertOne({ _id: key, ...changes, revision: 1 });
      return { id: key };
    }
    if (!Number.isSafeInteger(data?.revision) || data.revision < 1) bad('Reload project types before saving.');
    const updated = await projectTypes.updateOne({ _id: id, revision: data.revision }, { $set: changes, $inc: { revision: 1 } });
    if (!updated.matchedCount) bad('This project type changed. Reload before saving.', 409);
    return { id };
  } catch (error) {
    if (error.code === 11000) bad('A project type already uses this name.', 409);
    throw error;
  }
}

async function clientFor(user, id, requireScope = false) {
  const client = await db.collection('clients').findOne({ ...idFilter(id), ...(requireScope && clientScope(user)) },
    { projection: { title: 1, status: 1, services: 1 } });
  if (!client) bad('Client not found.', 404);
  return client;
}

async function optionsFor(user) {
  if (!canPlan(user)) return { clients: [], people: [], templates: [] };
  const [clients, people, presets] = await Promise.all([
    db.collection('clients').find({ ...clientScope(user), status: { $ne: 'archived' } }, { projection: { title: 1, services: 1 } }).sort({ title: 1 }).toArray(),
    db.collection('users').find({ accountStatus: { $ne: 'inactive' } }, { projection: { name: 1, role: 1 } }).sort({ name: 1 }).toArray(),
    listTemplates(),
  ]);
  return {
    clients: clients.map(({ _id, title, services }) => ({
      id: String(_id), title, packageScope: (services ?? []).map(service =>
        [service.name, service.deliverables, service.exclusions && 'Exclusions: ' + service.exclusions].filter(Boolean).join('\n')
      ).join('\n\n').slice(0, 4000),
    })),
    people: people.map(({ _id, name, role }) => ({ id: String(_id), name, role })), templates: presets,
  };
}

export async function projectOptions(user, clientId = '') {
  if (clientId && user.role === 'team-member') bad('Open projects from your workspace.', 403);
  const [config, options, client] = await Promise.all([studio(), optionsFor(user), clientId ? clientFor(user, clientId, true) : null]);
  return { ...config, ...options, client: client && { id: String(client._id), title: client.title, status: client.status } };
}

function summary(row, clients, people) {
  const clientId = idText(row.clientId);
  const managerId = idText(row.managerId);
  const client = clients.get(clientId);
  return {
    id: String(row._id), title: row.title, clientId, client: client?.title ?? row.client ?? '', managerId, revision: row.revision ?? 0,
    manager: people.get(managerId)?.name ?? '', status: row.status ?? 'planning', type: row.type ?? 'other',
    typeLabel: row.typeLabel ?? '', priority: row.priority ?? 'normal', startOn: row.startOn ?? '', dueOn: row.dueOn ?? '',
    recurrence: row.recurrence ?? 'none', period: row.period ?? '',
    milestones: (row.milestones ?? []).map(({ id, title, dueOn, done }) => ({ id, title, dueOn, done })),
  };
}

async function namesFor(rows) {
  const ids = key => ({ $in: referenceIds([...new Set(rows.map(row => idText(row[key])).filter(Boolean))]) });
  const [clients, users] = await Promise.all([
    db.collection('clients').find({ _id: ids('clientId') }, { projection: { title: 1 } }).toArray(),
    db.collection('users').find({ _id: ids('managerId') }, { projection: { name: 1 } }).toArray(),
  ]);
  const indexed = list => new Map(list.map(row => [String(row._id), row]));
  return [indexed(clients), indexed(users)];
}

export async function listProjects(user, query) {
  const clientId = query.get('client') ?? '';
  const status = query.get('status') ?? 'all';
  const term = (query.get('q') ?? '').trim();
  const month = query.get('month') ?? '';
  const page = Number(query.get('page') ?? 1);
  if (!['all', 'active', ...Object.keys(statusNames)].includes(status) || term.length > 120 || !Number.isSafeInteger(page) || page < 1 || page > 100000) bad('Invalid project filters.');
  if (month) ensureDate(month + '-01');
  const config = await studio();
  const scope = await projectScope(user);
  const clauses = [scope];
  if (clientId) {
    if (user.role === 'team-member') bad('Open projects from your workspace.', 403);
    const owner = await clientFor(user, clientId, true);
    clauses.push({ clientId: { $in: referenceIds([owner._id]) } });
  }
  if (status === 'active') clauses.push({ status: { $in: activeProjectStatuses } });
  else if (status !== 'all') clauses.push({ status });
  if (term) {
    const text = new RegExp(escaped(term), 'i');
    clauses.push({ $or: [{ title: text }, { scope: text }] });
  }
  if (month) {
    const inMonth = { $gte: month + '-01', $lte: month + '-31' };
    clauses.push({ $or: [{ startOn: inMonth }, { dueOn: inMonth }, { 'milestones.dueOn': inMonth }, { 'deliverables.dueOn': inMonth }] });
  }
  const filter = { $and: clauses };
  const pageSize = month ? 100 : 25;
  const [rows, total, client] = await Promise.all([
    projects.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    projects.countDocuments(filter),
    clientId ? clientFor(user, clientId, true) : null,
  ]);
  const names = await namesFor(rows);
  return { ...config, projects: rows.map(row => ({
    ...summary(row, ...names),
    deliverables: month ? (row.deliverables ?? []).map(({ id, title, dueOn, done }) => ({ id, title, dueOn, done })) : [],
  })), page, pageSize, total, client: client && { id: String(client._id), title: client.title, status: client.status } };
}

async function loadProject(user, id) {
  const row = await projects.findOne({ $and: [idFilter(id), await projectScope(user)] });
  if (!row) bad('Project not found.', 404);
  return row;
}

export async function getProject(user, id) {
  const row = await loadProject(user, id);
  const managerCanOpenClient = row.clientId && user.role !== 'team-member' &&
    await db.collection('clients').findOne({ ...idFilter(row.clientId), ...clientScope(user) }, { projection: { _id: 1 } });
  const [config, names, choices, members] = await Promise.all([
    studio(), namesFor([row]), optionsFor(user),
    row.memberIds?.length ? db.collection('users').find({ _id: { $in: referenceIds(row.memberIds) } }, { projection: { name: 1 } }).toArray() : [],
  ]);
  const project = {
    ...summary(row, ...names), revision: row.revision ?? 0, canOpenClient: !!managerCanOpenClient,
    description: row.description ?? '', scope: row.scope ?? '', deliverables: row.deliverables ?? [],
    attachments: row.attachments ?? [], comments: row.comments ?? [], activity: row.activity ?? [],
    memberIds: (row.memberIds ?? []).map(String), members: members.map(({ _id, name }) => ({ id: String(_id), name })),
  };
  if (finance(user)) {
    const amounts = Object.fromEntries(financeKeys.map(key => [key, row.budget?.[key] ?? null]));
    const { revenueMinor, staffMinor, productionMinor, otherMinor } = amounts;
    project.budget = {
      ...amounts, method: row.budget?.method ?? '',
      contributionMinor: revenueMinor == null ? null : revenueMinor - (staffMinor ?? 0) - (productionMinor ?? 0) - (otherMinor ?? 0),
    };
  }
  return { ...config, ...choices, project };
}

function checkedRows(rows, read) {
  if (!Array.isArray(rows) || rows.length > 40) bad('Use up to 40 items per section.');
  const seen = new Set();
  return rows.map(row => {
    const values = read(row);
    const id = row?.id || randomUUID();
    if (typeof id !== 'string' || id.length > 80 || seen.has(id)) bad('An item reference is invalid.');
    seen.add(id);
    return { id, ...values };
  });
}

function checkpoints(rows, current) {
  const previous = new Map((current ?? []).map(item => [item.id, item]));
  return checkedRows(rows, row => {
    const values = fields(row, ['title', 'dueOn'], { title: 160, dueOn: 10 });
    if (!values.title) bad('Enter a name for each milestone or deliverable.');
    ensureDate(values.dueOn);
    const prior = previous.get(row.id);
    const dateAnchor = prior?.dueOn === values.dueOn ? prior.dateAnchor ?? values.dueOn : values.dueOn;
    return { ...values, ...(dateAnchor && { dateAnchor }), done: row.done === true };
  });
}

function attachments(rows) {
  return checkedRows(rows, row => {
    const values = fields(row, ['title', 'url'], { title: 160, url: 500 });
    if (!values.title || !values.url) bad('Enter a title and link for each attachment.');
    return { title: values.title, url: websiteUrl(values.url) };
  });
}

async function peopleFor(ids, current = []) {
  if (!Array.isArray(ids) || ids.length > 40 || ids.some(id => typeof id !== 'string' || !id || id.length > 90)) bad('Choose valid team members.');
  const unique = [...new Set(ids)];
  const people = await db.collection('users').find({ _id: { $in: referenceIds(unique) }, $or: [
    { accountStatus: { $ne: 'inactive' } }, { _id: { $in: referenceIds(current) } },
  ] }, { projection: { role: 1 } }).toArray();
  if (people.length !== unique.length) bad('Choose valid team members.');
  return people;
}

async function profile(user, data, current) {
  const values = fields(data, ['title', 'description', 'scope', 'typeLabel', 'startOn', 'dueOn', 'status', 'type', 'priority', 'recurrence', 'clientId', 'managerId'], {
    title: 160, description: 4000, scope: 4000, typeLabel: 80, startOn: 10, dueOn: 10, clientId: 90, managerId: 90,
  });
  if (!values.title) bad('Enter a project name.');
  if (!Object.hasOwn(statusNames, values.status) || !Object.hasOwn(priorities, values.priority)) bad('Choose a valid status and priority.');
  await validateType(values.type, current?.type);
  if (!['none', 'monthly'].includes(values.recurrence)) bad('Choose a valid recurrence.');
  ensureDate(values.startOn);
  ensureDate(values.dueOn);
  if (values.startOn && values.dueOn && values.startOn > values.dueOn) bad('The deadline must be on or after the start date.');
  if (values.recurrence === 'monthly' && !values.startOn) bad('Add a start date for a monthly project.');
  if (current?.seriesId && current.period && values.recurrence === 'monthly' && values.startOn.slice(0, 7) !== current.period) bad('A generated work period must stay in its original month.');
  let clientId = current?.clientId ?? null;
  if (values.clientId !== idText(clientId)) {
    const client = values.clientId && await clientFor(user, values.clientId, true);
    if (client?.status === 'archived') bad('Select a client that is not archived.');
    clientId = client?._id ?? null;
  }
  let managerId = current ? current.managerId ?? null : user.role === 'manager' ? user._id : null;
  if (admin(user) && values.managerId !== idText(managerId)) {
    const [manager] = values.managerId ? await peopleFor([values.managerId]) : [];
    if (manager && manager.role !== 'manager') bad('Choose a Manager account as the project manager.');
    managerId = manager?._id ?? null;
  }
  if (user.role === 'manager' && current?.clientId && clientId == null && idText(managerId) !== String(user._id)) {
    bad('A project must stay with an assigned client unless you are its project manager.', 403);
  }
  const people = await peopleFor(data.memberIds ?? [], current?.memberIds ?? []);
  const original = values.recurrence === 'monthly' && current ? await recurringSource(current) : current;
  const recurrenceAnchors = values.recurrence === 'monthly' ? Object.fromEntries(['startOn', 'dueOn'].map(key => [key,
    original?.[key] === values[key] ? original.recurrenceAnchors?.[key] ?? values[key] : values[key],
  ])) : null;
  return {
    ...values, clientId, managerId, memberIds: people.map(person => person._id),
    period: values.recurrence === 'monthly' ? values.startOn.slice(0, 7) : current?.period ?? null,
    recurrenceAnchors,
  };
}

function readBudget(data) {
  const amounts = Object.fromEntries(financeKeys.map(key => {
    const value = data?.[key] ?? null;
    if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 100000000000)) bad('Enter valid non-negative budget amounts.');
    return [key, value];
  }));
  return { ...amounts, ...fields(data, ['method']) };
}

export async function createProject(user, data) {
  if (!canPlan(user)) bad('Only admins and managers can add projects.', 403);
  const values = await profile(user, data ?? {});
  const presets = data?.templateId ? await listTemplates() : [];
  const template = presets.find(preset => preset.id === data?.templateId);
  if (data?.templateId && !template) bad('Choose an available project template.');
  const at = new Date();
  const result = await projects.insertOne({
    ...values, scope: Object.hasOwn(data, 'scope') ? values.scope : template?.scope ?? '',
    milestones: (template?.milestones ?? []).map(title => ({ id: randomUUID(), title, dueOn: '', done: false })),
    deliverables: (template?.deliverables ?? []).map(title => ({ id: randomUUID(), title, dueOn: '', done: false })),
    attachments: [], comments: [], activity: [activity(user, 'Project created')], revision: 1, createdAt: at, updatedAt: at,
  });
  return { id: String(result.insertedId) };
}

export async function updateProject(user, id, data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) bad('Reload the project before saving.');
  const row = await loadProject(user, id);
  if ((row.revision ?? 0) !== data.revision) bad('This project changed. Reload before saving.', 409);
  let changes = {};
  let event;
  const push = {};
  if (data.action === 'comment') {
    const { note } = fields(data, ['note'], { note: 2500 });
    if (!note) bad('Enter a comment.');
    push.comments = { $each: [{ ...activity(user, 'Comment added'), note }], $position: 0 };
  } else {
    if (!canPlan(user)) bad('Only admins and managers can edit projects.', 403);
    if (data.action === 'profile') {
      changes = await profile(user, data, row);
      event = 'Project details updated';
    } else if (data.action === 'status') {
      if (typeof data.status !== 'string' || !Object.hasOwn(statusNames, data.status)) bad('Choose a valid project status.');
      changes = { status: data.status };
      event = 'Status changed to ' + statusNames[data.status];
    } else if (data.action === 'plan') {
      const original = row.recurrence === 'monthly' ? await recurringSource(row) : row;
      changes = { milestones: checkpoints(data.milestones, original.milestones), deliverables: checkpoints(data.deliverables, original.deliverables), attachments: attachments(data.attachments) };
      if (original.recurrenceAnchors) changes.recurrenceAnchors = original.recurrenceAnchors;
      event = 'Project plan updated';
    } else if (data.action === 'budget') {
      if (!finance(user)) bad('Only Super Admins can edit project budgets.', 403);
      changes = { budget: readBudget(data.budget) };
      event = 'Project budget updated';
    } else bad('Choose a valid project action.');
  }
  if (event) push.activity = { $each: [activity(user, event)], $position: 0 };
  const filter = { $and: [{ _id: row._id }, await projectScope(user), revisionFilter(data.revision)] };
  const saved = await projects.updateOne(filter, { $set: { ...changes, updatedAt: new Date() }, $inc: { revision: 1 }, $push: push });
  if (!saved.matchedCount) bad('This project changed. Reload before saving.', 409);
  return getProject(user, id);
}

export function nextMonth(date, anchor = date) {
  if (!date) return '';
  const value = new Date(date + 'T00:00:00Z');
  const day = Number((anchor || date).slice(-2));
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + 1);
  const end = new Date(value);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  value.setUTCDate(Math.min(day, end.getUTCDate()));
  const next = value.toISOString().slice(0, 10);
  ensureDate(next);
  return next;
}

async function recurringSource(row) {
  if (row.recurrenceAnchors || !row.previousId) return row;
  const lineage = [row];
  const visited = new Set([String(row._id)]);
  let current = row;
  while (current.previousId && !current.recurrenceAnchors && !visited.has(String(current.previousId))) {
    visited.add(String(current.previousId));
    const parent = await projects.findOne(idFilter(current.previousId), { projection: {
      previousId: 1, recurrenceAnchors: 1, startOn: 1, dueOn: 1, milestones: 1, deliverables: 1,
    } });
    if (!parent) break;
    lineage.push(parent);
    current = parent;
  }
  function inherited(value, previous, anchor) {
    return value && previous && (value === nextMonth(previous) || value === nextMonth(previous, anchor)) ? anchor ?? previous : value;
  }
  return lineage.reverse().reduce((parent, child) => {
    const modeDates = Object.fromEntries(['startOn', 'dueOn'].map(key => [key,
      inherited(child[key], parent[key], parent.recurrenceAnchors?.[key]),
    ]));
    const carry = key => (child[key] ?? []).map((item, index) => {
      const prior = parent[key]?.[index];
      if (item.dateAnchor || !prior || prior.title !== item.title) return item;
      return { ...item, dateAnchor: inherited(item.dueOn, prior.dueOn, prior.dateAnchor) };
    });
    return { ...child, recurrenceAnchors: modeDates, milestones: carry('milestones'), deliverables: carry('deliverables') };
  });
}

export async function nextProject(user, id) {
  if (!canPlan(user)) bad('Only admins and managers can generate project periods.', 403);
  const source = await loadProject(user, id);
  if (source.recurrence !== 'monthly' || !source.startOn) bad('Set a monthly recurrence and start date first.', 409);
  const row = await recurringSource(source);
  const anchors = { startOn: row.recurrenceAnchors?.startOn ?? row.startOn, dueOn: row.recurrenceAnchors?.dueOn ?? row.dueOn };
  const startOn = nextMonth(row.startOn, anchors.startOn);
  const seriesId = row.seriesId ?? String(row._id);
  const period = startOn.slice(0, 7);
  const existing = await projects.findOne({ seriesId, period }, { projection: { _id: 1 } });
  if (existing) return { id: await getScopedId(user, existing._id) };
  if (row.clientId && (await clientFor(user, row.clientId)).status === 'archived') bad('Restore the client before generating a new period.', 409);
  const copyRows = rows => (rows ?? []).map(item => {
    const dateAnchor = item.dateAnchor || item.dueOn;
    return { ...item, id: randomUUID(), dueOn: nextMonth(item.dueOn, dateAnchor), ...(dateAnchor && { dateAnchor }), done: false };
  });
  const at = new Date();
  const { title, description, scope, clientId, managerId, memberIds, type, typeLabel, priority, recurrence, attachments: links, budget } = row;
  try {
    const result = await projects.insertOne({
      title, description, scope, clientId, managerId, memberIds, type, typeLabel, priority, recurrence, attachments: links ?? [],
      status: 'planning', seriesId, period, previousId: row._id, startOn, dueOn: nextMonth(row.dueOn, anchors.dueOn), recurrenceAnchors: anchors,
      milestones: copyRows(row.milestones), deliverables: copyRows(row.deliverables),
      budget: budget?.revenueMinor == null ? {} : { revenueMinor: budget.revenueMinor },
      comments: [], activity: [activity(user, 'Monthly period created')], revision: 1, createdAt: at, updatedAt: at,
    });
    return { id: String(result.insertedId) };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const concurrent = await projects.findOne({ seriesId, period }, { projection: { _id: 1 } });
    if (!concurrent) throw error;
    return { id: await getScopedId(user, concurrent._id) };
  }
}

async function getScopedId(user, id) {
  return String((await loadProject(user, String(id)))._id);
}

export async function listTemplates() {
  const saved = await templates.find().toArray();
  const builtIns = starterTemplates.map(([id, title, type, milestones]) => ({ id, title, type, milestones, deliverables: [], scope: '' }));
  const byId = new Map(builtIns.map(template => [template.id, template]));
  for (const { _id, title, type, scope, milestones, deliverables, revision } of saved) {
    byId.set(String(_id), { id: String(_id), title, type, scope, milestones, deliverables, revision });
  }
  return [...byId.values()];
}

export async function saveTemplate(user, id, data) {
  if (!admin(user)) bad('Only admins can edit project templates.', 403);
  const values = fields(data, ['title', 'type', 'scope'], { title: 160, type: 70, scope: 4000 });
  if (!values.title) bad('Enter a template name and type.');
  const initial = id ? await templates.findOne({ _id: id }) : null;
  const starter = starterTemplates.find(([key]) => key === id);
  if (id && !starter && !initial) bad('Template not found.', 404);
  await validateType(values.type, initial?.type ?? starter?.[2]);
  const labels = list => {
    if (!Array.isArray(list) || list.length > 40) bad('Use up to 40 template items.');
    return list.map(title => {
      if (typeof title !== 'string' || !title.trim() || title.length > 160) bad('Enter valid template item names.');
      return title.trim();
    });
  };
  const template = { ...values, milestones: labels(data?.milestones), deliverables: labels(data?.deliverables) };
  const key = id || randomUUID();
  const revision = data?.revision ?? 0;
  if (!Number.isSafeInteger(revision) || revision < 0) bad('Reload the template before saving.');
  try {
    const result = await templates.updateOne({ _id: key, ...revisionFilter(revision) }, { $set: template, $inc: { revision: 1 } }, { upsert: revision === 0 });
    if (!result.matchedCount && !result.upsertedCount) bad('This template changed. Reload before saving.', 409);
  } catch (error) {
    if (error.code === 11000) bad('This template changed. Reload before saving.', 409);
    throw error;
  }
  return { id: key };
}
