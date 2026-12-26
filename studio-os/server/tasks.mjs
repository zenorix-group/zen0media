import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ObjectId } from 'mongodb';
import { ClientError, activity, ensureDate, escaped, fields, idFilter, revisionFilter, websiteUrl } from './clients.mjs';
import { contentLinkedToTask } from './content.mjs';
import { clientScope, db, projectScope, referenceIds, taskAssignment, taskScope } from './database.mjs';
import { closedTaskStatuses, shiftDate, studioDate } from './dashboard.mjs';
import { nextMonth } from './projects.mjs';

const tasks = db.collection('tasks');
const graph = db.collection('taskDependencyGraph');
const graphId = 'dependencies';
const lockId = 'task-workflow';
const statuses = { backlog: 'Backlog', 'to-do': 'To do', 'in-progress': 'In progress', 'in-review': 'In review', blocked: 'Blocked', completed: 'Completed' };
const priorities = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const underway = ['in-progress', 'in-review', 'completed'];
const manages = user => user.role !== 'team-member';
const admin = user => ['super-admin', 'admin'].includes(user.role);
const idText = value => value == null ? '' : String(value);
const done = row => row?.status === 'completed' || (row?.status === 'archived' && row.previousStatus === 'completed');
const mentionsOf = row => [row.assigneeId, ...(row.collaboratorIds ?? [])].filter(Boolean);
function bad(message, code = 400) { throw new ClientError(code, message); }

// Keep prerequisite changes and task status transitions ordered on standalone MongoDB.
async function withWorkflowLock(work) {
  const token = randomUUID();
  const extend = () => new Date(Date.now() + 30000);
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await graph.updateOne({ _id: lockId, expiresAt: { $lte: new Date() } }, { $set: { token, expiresAt: extend() } }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      await delay(20);
      continue;
    }
    async function renew() {
      const result = await graph.updateOne({ _id: lockId, token, expiresAt: { $gt: new Date() } }, { $set: { expiresAt: extend() } });
      if (!result.matchedCount) bad('Another task update is in progress. Try again.', 409);
    }
    try { return await work(renew); }
    finally { await graph.updateOne({ _id: lockId, token }, { $set: { expiresAt: new Date(0) }, $unset: { token: '' } }); }
  }
  bad('Another task update is in progress. Try again.', 409);
}

export function initializeTasks() {
  return Promise.all([
    tasks.createIndex({ seriesId: 1, occurrence: 1 }, {
      unique: true, partialFilterExpression: { seriesId: { $type: 'string' }, occurrence: { $type: 'string' } },
    }),
    tasks.createIndex({ projectId: 1, dueOn: 1 }),
    tasks.createIndex({ clientId: 1, dueOn: 1 }),
  ]);
}

async function studio() {
  const settings = await db.collection('settings').findOne({ _id: 'studio' }, { projection: { timeZone: 1 } });
  const timeZone = settings?.timeZone ?? 'Asia/Kolkata';
  return { timeZone, today: studioDate(timeZone), statuses, priorities };
}

async function scopedProject(user, id) {
  const row = await db.collection('projects').findOne({ $and: [idFilter(id), await projectScope(user)] },
    { projection: { title: 1, clientId: 1, status: 1 } });
  if (!row) bad('Project not found.', 404);
  return row;
}
async function scopedClient(user, id) {
  if (!manages(user)) bad('Use an assigned project or the Tasks list.', 403);
  const row = await db.collection('clients').findOne({ ...idFilter(id), ...clientScope(user) }, { projection: { title: 1, status: 1 } });
  if (!row) bad('Client not found.', 404);
  return row;
}

async function options(user) {
  const [clients, projects, people] = await Promise.all([
    manages(user) ? db.collection('clients').find({ ...clientScope(user), status: { $ne: 'archived' } }, { projection: { title: 1 } }).sort({ title: 1 }).toArray() : [],
    projectScope(user).then(scope => db.collection('projects').find(scope, { projection: { title: 1, clientId: 1 } }).sort({ title: 1 }).toArray()),
    db.collection('users').find(manages(user) ? { accountStatus: { $ne: 'inactive' } } : { _id: user._id }, { projection: { name: 1 } }).sort({ name: 1 }).toArray(),
  ]);
  return {
    clients: clients.map(row => ({ id: idText(row._id), title: row.title })),
    projects: projects.map(row => ({ id: idText(row._id), title: row.title, clientId: idText(row.clientId) })),
    people: people.map(row => ({ id: idText(row._id), name: row.name })),
  };
}

export async function taskOptions(user, query) {
  const projectId = query.get('project');
  const clientId = query.get('client');
  const [config, choices, project, client] = await Promise.all([
    studio(), options(user), projectId ? scopedProject(user, projectId) : null, clientId ? scopedClient(user, clientId) : null,
  ]);
  return { ...config, ...choices,
    contextProject: project && { id: idText(project._id), title: project.title, clientId: idText(project.clientId) },
    contextClient: client && { id: idText(client._id), title: client.title, status: client.status },
  };
}

async function contextFilters(user, query) {
  const projectId = query.get('project');
  const clientId = query.get('client');
  const [project, client] = await Promise.all([projectId ? scopedProject(user, projectId) : null, clientId ? scopedClient(user, clientId) : null]);
  const filters = [];
  if (project) filters.push({ projectId: { $in: referenceIds([project._id]) } });
  if (client) {
    const ids = { $in: referenceIds([client._id]) };
    const projects = await db.collection('projects').find({ clientId: ids }, { projection: { _id: 1 } }).toArray();
    filters.push({ $or: [{ projectId: null, clientId: ids }, { projectId: { $in: referenceIds(projects.map(row => row._id)) } }] });
  }
  return {
    filters, contextProject: project && { id: idText(project._id), title: project.title },
    contextClient: client && { id: idText(client._id), title: client.title, status: client.status },
  };
}

async function directoryNames(rows) {
  const ids = values => ({ $in: referenceIds([...new Set(values.filter(Boolean).map(String))]) });
  const projects = await db.collection('projects').find({ _id: ids(rows.map(row => row.projectId)) }, { projection: { title: 1, clientId: 1 } }).toArray();
  const byProject = new Map(projects.map(row => [String(row._id), row]));
  const peopleIds = ids(rows.flatMap(row => [row.assigneeId, row.createdBy, ...(row.collaboratorIds ?? [])]));
  const [clients, people, legacyPeople] = await Promise.all([
    db.collection('clients').find({ _id: ids([...rows.map(row => row.clientId), ...projects.map(row => row.clientId)]) }, { projection: { title: 1 } }).toArray(),
    db.collection('users').find({ _id: peopleIds }, { projection: { name: 1, role: 1 } }).toArray(),
    db.collection('people').find({ _id: peopleIds }, { projection: { title: 1 } }).toArray(),
  ]);
  const names = new Map(legacyPeople.map(row => [String(row._id), { ...row, name: row.title }]));
  for (const row of people) names.set(String(row._id), row);
  return { projects: byProject, clients: new Map(clients.map(row => [String(row._id), row])), people: names };
}

function brief(row, names) {
  const project = names.projects.get(idText(row.projectId));
  const clientId = idText(project ? project.clientId : row.clientId);
  return {
    id: idText(row._id), title: row.title, status: row.status ?? 'backlog', priority: row.priority ?? 'normal',
    startOn: row.startOn ?? '', dueOn: row.dueOn ?? '', projectId: idText(row.projectId), project: project?.title ?? '',
    clientId, client: names.clients.get(clientId)?.title ?? row.client ?? '',
    assigneeId: idText(row.assigneeId), assignee: names.people.get(idText(row.assigneeId))?.name ?? row.assignee ?? '',
    revision: row.revision ?? 0,
  };
}

export async function listTasks(user, query) {
  const [config, context, visibility] = await Promise.all([studio(), contextFilters(user, query), taskScope(user)]);
  const focus = query.get('focus') ?? 'all';
  const status = query.get('status') ?? 'all';
  const term = (query.get('q') ?? '').trim();
  const assignee = query.get('assignee') ?? '';
  const month = query.get('month') ?? '';
  const page = Number(query.get('page') ?? 1);
  if (!['all', 'mine', 'assigned', 'today', 'overdue', 'workload'].includes(focus) || !['all', 'archived', ...Object.keys(statuses)].includes(status)
    || term.length > 120 || assignee.length > 90 || !Number.isSafeInteger(page) || page < 1 || page > 100000) bad('Invalid task filters.');
  if (month) ensureDate(month + '-01');
  const filters = [visibility, ...context.filters];
  filters.push(status === 'all' ? { status: { $ne: 'archived' } } : status === 'backlog' ? { status: { $in: ['backlog', null] } } : { status });
  if (['mine', 'assigned'].includes(focus)) filters.push(taskAssignment(user));
  if (assignee) filters.push({ assigneeId: { $in: referenceIds([assignee]) } });
  if (['mine', 'today', 'overdue'].includes(focus)) filters.push({ status: { $nin: closedTaskStatuses } });
  if (focus === 'today') filters.push({ dueOn: config.today });
  if (focus === 'overdue') filters.push({ dueOn: { $gt: '', $lt: config.today } });
  if (term) {
    const search = new RegExp(escaped(term), 'i');
    filters.push({ $or: [{ title: search }, { description: search }] });
  }
  if (month) {
    const range = { $gte: month + '-01', $lte: month + '-31' };
    filters.push({ $or: [{ startOn: range }, { dueOn: range }] });
  }
  const filter = { $and: filters };
  const pageSize = month ? 100 : 25;
  const [count, rows, choices] = await Promise.all([
    tasks.countDocuments(filter), tasks.find(filter, { projection: { comments: 0, activity: 0, attachments: 0 } })
      .sort({ dueOn: 1, updatedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(), options(user),
  ]);
  const names = await directoryNames(rows);
  const workload = focus === 'workload' && manages(user) ? await workloadFor(user, visibility, config.today, context) : [];
  return { ...config, ...context, ...choices, tasks: rows.map(row => brief(row, names)), total: count, page, pageSize, workload };
}

async function workloadFor(user, visibility, today, { filters, contextProject, contextClient }) {
  const projectFilter = await projectScope(user);
  const segment = contextProject ? idFilter(contextProject.id) : contextClient ? { clientId: { $in: referenceIds([contextClient.id]) } } : {};
  const [rows, projects, roster] = await Promise.all([
    tasks.find({ $and: [visibility, ...filters, { assigneeId: { $ne: null }, status: { $nin: ['archived', 'cancelled'] } }] },
      { projection: { assigneeId: 1, status: 1, dueOn: 1 } }).toArray(),
    db.collection('projects').find({ $and: [projectFilter, segment] }, { projection: { managerId: 1, memberIds: 1 } }).toArray(),
    admin(user) && !contextProject && !contextClient ? db.collection('users').find({}, { projection: { name: 1 } }).toArray() : [],
  ]);
  const ids = [...new Set([...projects.flatMap(project => [project.managerId, ...(project.memberIds ?? [])]), ...rows.map(row => row.assigneeId)].filter(Boolean).map(String))];
  const [people, legacyPeople] = await Promise.all([
    roster.length ? roster : db.collection('users').find({ _id: { $in: referenceIds(ids) } }, { projection: { name: 1 } }).toArray(),
    db.collection('people').find({ _id: { $in: referenceIds(ids) } }, { projection: { title: 1 } }).toArray(),
  ]);
  const blank = (id, name) => ({ id, name, assigned: 0, active: 0, completed: 0, overdue: 0 });
  const items = new Map(legacyPeople.map(person => [String(person._id), blank(String(person._id), person.title)]));
  for (const person of people) items.set(String(person._id), blank(String(person._id), person.name));
  for (const row of rows) {
    const id = idText(row.assigneeId);
    const item = items.get(id) ?? blank(id, 'Former team member');
    item.assigned++;
    if (done(row)) item.completed++;
    else {
      item.active++;
      if (row.dueOn && row.dueOn < today) item.overdue++;
    }
    items.set(id, item);
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function getRow(user, id) {
  const row = await tasks.findOne({ $and: [idFilter(id), await taskScope(user)] });
  if (!row) bad('Task not found.', 404);
  return row;
}

function dependencyMap(snapshot) {
  return new Map((snapshot?.entries ?? []).map(row => [row.taskId, row.beforeIds]));
}
async function dependenciesFor(row) {
  const snapshot = await graph.findOne({ _id: graphId });
  const ids = dependencyMap(snapshot).get(String(row._id)) ?? [];
  if (!ids.length) return [];
  const matches = await tasks.find({ _id: { $in: referenceIds(ids) } },
    { projection: { title: 1, status: 1, previousStatus: 1 } }).toArray();
  const byId = new Map(matches.map(item => [String(item._id), item]));
  return ids.map(id => ({ id, row: byId.get(id) }));
}
function contextOf(row) {
  return row.projectId ? { projectId: { $in: referenceIds([row.projectId]) } } :
    { projectId: null, clientId: row.clientId ? { $in: referenceIds([row.clientId]) } : null };
}

export async function getTask(user, id) {
  const row = await getRow(user, id);
  const scope = await taskScope(user);
  const [config, choices, names, before, project, linkedContent] = await Promise.all([
    studio(), options(user), directoryNames([row]), dependenciesFor(row),
    row.projectId && scopedProject(user, row.projectId).catch(error => { if (error.status === 404) return null; throw error; }),
    contentLinkedToTask(user, row._id),
  ]);
  const item = brief(row, names);
  const client = manages(user) && item.clientId && await scopedClient(user, item.clientId).catch(error => { if (error.status === 404) return null; throw error; });
  const visible = before.length ? await tasks.find({ $and: [scope, { _id: { $in: referenceIds(before.map(item => item.id)) } }] }, { projection: { _id: 1 } }).toArray() : [];
  const visibleIds = new Set(visible.map(item => idText(item._id)));
  const mentionable = [...new Set([...mentionsOf(row).map(String), String(user._id)])].flatMap(person => {
    const name = names.people.get(person)?.name ?? (person === String(user._id) ? user.name : undefined);
    return name ? [{ id: person, name }] : [];
  });
  const candidates = manages(user) ? await tasks.find({ $and: [scope, contextOf(row), { _id: { $ne: row._id }, status: { $ne: 'archived' } }] },
    { projection: { title: 1, status: 1 } }).sort({ title: 1 }).toArray() : [];
  return { ...config, ...choices, mentionable, candidates: candidates.map(({ _id, title }) => ({ id: idText(_id), title })), task: {
    ...item, description: row.description ?? '', createdBy: names.people.get(idText(row.createdBy))?.name ?? '',
    collaboratorIds: (row.collaboratorIds ?? []).map(String), collaborators: (row.collaboratorIds ?? []).map(id => names.people.get(idText(id))?.name).filter(Boolean),
    canOpenProject: !!project, canOpenClient: !!client, reminderOn: row.remindOn ?? '', repeat: row.repeat ?? 'none', linkedContent,
    subtasks: row.subtasks ?? [], attachments: row.attachments ?? [], comments: row.comments ?? [], activity: row.activity ?? [],
    dependencies: before.map(({ id, row: prior }) => ({ id: visibleIds.has(id) ? id : '', title: visibleIds.has(id) ? prior?.title ?? 'Task unavailable' : 'Restricted task', done: done(prior) })),
  } };
}

async function userIds(values, current = []) {
  if (!Array.isArray(values) || values.length > 30 || values.some(value => typeof value !== 'string' || !value || value.length > 90)) bad('Select valid workspace users.');
  const unique = [...new Set(values)];
  const known = new Map(current.map(id => [idText(id), id]));
  const additions = unique.filter(id => !known.has(id));
  if (additions.length) {
    const people = await db.collection('users').find({ _id: { $in: referenceIds(additions) }, accountStatus: { $ne: 'inactive' } }, { projection: { _id: 1 } }).toArray();
    if (people.length !== additions.length) bad('Select valid workspace users.');
    for (const person of people) known.set(String(person._id), person._id);
  }
  return unique.map(id => known.get(id));
}

async function profile(user, data, current) {
  const values = fields(data, ['title', 'description', 'projectId', 'clientId', 'assigneeId', 'status', 'priority', 'startOn', 'dueOn', 'reminderOn', 'repeat'], {
    title: 160, description: 6000, projectId: 90, clientId: 90, assigneeId: 90, startOn: 10, dueOn: 10, reminderOn: 10,
  });
  if (!values.title) bad('Enter a task title.');
  if (!Object.hasOwn(statuses, values.status) || !Object.hasOwn(priorities, values.priority) || !['none', 'weekly', 'monthly'].includes(values.repeat)) bad('Select a valid status, priority, and schedule.');
  for (const key of ['startOn', 'dueOn', 'reminderOn']) ensureDate(values[key]);
  if (values.startOn && values.dueOn && values.startOn > values.dueOn) bad('The due date must be on or after the start date.');
  if (values.repeat !== 'none' && !values.dueOn) bad('Set a due date for a recurring task.');
  const project = values.projectId && await scopedProject(user, values.projectId);
  if (project && values.clientId && values.clientId !== idText(project.clientId)) bad('The selected project belongs to a different client.');
  const client = !project && values.clientId && await scopedClient(user, values.clientId);
  if (client?.status === 'archived' && values.clientId !== idText(current?.clientId)) bad('Select a client that is not archived.');
  const [assigneeId] = values.assigneeId ? await userIds([values.assigneeId], current?.assigneeId ? [current.assigneeId] : []) : [];
  const collaboratorIds = (await userIds(data.collaboratorIds ?? [], current?.collaboratorIds)).filter(value => idText(value) !== idText(assigneeId));
  const clientId = project ? project.clientId ?? null : client?._id ?? null;
  if (!admin(user) && current && !project && !client && ![current.createdBy, assigneeId, ...collaboratorIds].some(id => idText(id) === String(user._id))) {
    bad('Keep an assignment when moving this task outside a managed client or project.', 403);
  }
  const anchors = Object.fromEntries(['startOn', 'dueOn', 'reminderOn'].map(key => [
    key, current?.[key === 'reminderOn' ? 'remindOn' : key] === values[key] ? current.anchors?.[key] ?? values[key] : values[key],
  ]));
  const { reminderOn, ...rest } = values;
  return { ...rest, projectId: project?._id ?? null, clientId, assigneeId: assigneeId ?? null, collaboratorIds, remindOn: reminderOn, anchors };
}

export async function createTask(user, data) {
  if (!manages(user)) bad('Only admins and managers can create tasks.', 403);
  const values = await profile(user, data ?? {});
  const at = new Date();
  const result = await tasks.insertOne({
    ...values, createdBy: user._id, subtasks: [], attachments: [], comments: [], activity: [activity(user, 'Task created')],
    revision: 1, createdAt: at, updatedAt: at,
  });
  return { id: String(result.insertedId) };
}

function listRows(value, read) {
  if (!Array.isArray(value) || value.length > 40) bad('Use up to 40 entries per section.');
  const used = new Set();
  return value.map(row => {
    const id = row?.id || randomUUID();
    if (typeof id !== 'string' || id.length > 90 || used.has(id)) bad('Invalid item reference.');
    used.add(id);
    return { id, ...read(row) };
  });
}

function checks(value) {
  return listRows(value, row => {
    const { title } = fields(row, ['title'], { title: 160 });
    if (!title) bad('Enter a title for each subtask.');
    return { title, done: row.done === true };
  });
}
function files(value) {
  return listRows(value, row => {
    const { title, url } = fields(row, ['title', 'url'], { title: 160, url: 500 });
    if (!title || !url) bad('Enter a title and URL for each file.');
    return { title, url: websiteUrl(url) };
  });
}

async function preventEarlyStart(row, status) {
  if (!underway.includes(status)) return;
  const dependencies = await dependenciesFor(row);
  if (dependencies.some(item => !done(item.row))) bad('Complete the prerequisite tasks before starting or completing this task.', 409);
}

export function updateTask(user, id, data) {
  if (['status', 'profile', 'archive', 'restore'].includes(data?.action)) {
    return withWorkflowLock(renew => writeTask(user, id, data, renew)).then(() => getTask(user, id));
  }
  return writeTask(user, id, data).then(() => getTask(user, id));
}

async function writeTask(user, id, data, renew) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0) bad('Reload the task before saving.');
  const row = await getRow(user, id);
  if ((row.revision ?? 0) !== data.revision) bad('This task changed. Reload it before saving.', 409);
  if (row.status === 'archived' && data.action !== 'restore') bad('Restore the task before editing it.', 409);
  const action = data.action;
  let changes;
  let event;
  const push = {};
  if (action === 'status') {
    if (typeof data.status !== 'string' || !Object.hasOwn(statuses, data.status)) bad('Select a valid task status.');
    await preventEarlyStart(row, data.status);
    changes = { status: data.status };
    event = 'Status changed to ' + statuses[data.status];
  } else if (action === 'subtasks-progress') {
    const ids = data.doneIds;
    const current = row.subtasks ?? [];
    const existing = new Set(current.map(item => item.id));
    if (!Array.isArray(ids) || ids.length > current.length || ids.some(value => !existing.has(value))) bad('Select valid subtasks.');
    changes = { subtasks: current.map(item => ({ ...item, done: ids.includes(item.id) })) };
    event = 'Subtask progress updated';
  } else if (action === 'comment') {
    const { note } = fields(data, ['note'], { note: 2500 });
    if (!note) bad('Enter a comment.');
    const available = new Set([...mentionsOf(row).map(String), String(user._id)]);
    if (!Array.isArray(data.mentions) || data.mentions.length > 30 || data.mentions.some(value => !available.has(value))) bad('Mention an assignee or collaborator.');
    changes = {};
    push.comments = { $each: [{ ...activity(user, 'Comment added'), note, mentions: [...new Set(data.mentions)] }], $position: 0 };
  } else {
    if (!manages(user)) bad('Only admins and managers can change task assignments or plans.', 403);
    if (action === 'profile') {
      changes = await profile(user, data, row);
      if (idText(row.projectId) !== idText(changes.projectId) || idText(row.clientId) !== idText(changes.clientId)) {
        const existing = await graph.findOne({ _id: graphId, entries: { $elemMatch: { $or: [{ taskId: id, beforeIds: { $ne: [] } }, { beforeIds: id }] } } });
        if (existing) bad('Remove the task’s dependency links before moving it to another project or client.', 409);
      }
      if (changes.status !== row.status) await preventEarlyStart(row, changes.status);
      event = changes.status === row.status ? 'Task details updated' : 'Task details and status updated';
    } else if (action === 'plan') {
      changes = { subtasks: checks(data.subtasks), attachments: files(data.attachments) };
      event = 'Subtasks and files updated';
    } else if (action === 'archive' || action === 'restore') {
      if (action === 'restore' && row.status !== 'archived') bad('This task is already active.');
      const restored = statuses[row.previousStatus] ? row.previousStatus : 'backlog';
      if (action === 'restore') await preventEarlyStart(row, restored);
      changes = action === 'archive' ? { status: 'archived', previousStatus: row.status } : { status: restored, previousStatus: null };
      event = action === 'archive' ? 'Task archived' : 'Task restored';
    } else bad('Choose a valid task action.');
  }
  if (event) push.activity = { $each: [activity(user, event)], $position: 0 };
  const scope = await taskScope(user);
  if (renew) await renew();
  const result = await tasks.updateOne({ $and: [{ _id: row._id }, scope, revisionFilter(data.revision)] },
    { $set: { ...changes, updatedAt: new Date() }, $inc: { revision: 1 }, $push: push });
  if (!result.matchedCount) bad('This task changed. Reload it before saving.', 409);
}

function introducesCycle(map, start, prerequisites) {
  const stack = [...prerequisites];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === start) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(map.get(id) ?? []));
  }
  return false;
}

export function saveDependencies(user, id, data) {
  return withWorkflowLock(renew => writeDependencies(user, id, data, renew)).then(() => getTask(user, id));
}

async function writeDependencies(user, id, data, renew) {
  if (!manages(user)) bad('Only admins and managers can edit dependencies.', 403);
  const row = await getRow(user, id);
  if (row.status === 'archived') bad('Restore the task before editing it.', 409);
  if (data?.revision != null && data.revision !== (row.revision ?? 0)) bad('This task changed. Reload it before saving.', 409);
  if (!Array.isArray(data?.beforeIds) || data.beforeIds.length > 30 || data.beforeIds.some(value => typeof value !== 'string' || !value || value.length > 90)) bad('Select valid prerequisite tasks.');
  const ids = [...new Set(data.beforeIds)];
  const found = await tasks.find({ $and: [
    { _id: { $in: referenceIds(ids) } }, await taskScope(user), contextOf(row),
  ] }, { projection: { status: 1, previousStatus: 1 } }).toArray();
  if (found.length !== ids.length) bad('Prerequisites must belong to the same project or client.');
  if (underway.includes(row.status) && found.some(item => !done(item))) bad('Finish the prerequisite or move this task back to To do first.', 409);
  const taskId = idText(row._id);
  const snapshot = await graph.findOne({ _id: graphId });
  const mapping = dependencyMap(snapshot);
  const existing = mapping.get(taskId) ?? [];
  if (existing.length === ids.length && ids.every(value => existing.includes(value))) return;
  if (introducesCycle(mapping, taskId, ids)) bad('These dependencies would create a cycle.', 409);
  if (ids.length) mapping.set(taskId, ids);
  else mapping.delete(taskId);
  const revision = snapshot?.revision ?? 0;
  await renew();
  try {
    const result = await graph.updateOne({ _id: graphId, ...revisionFilter(revision) }, {
      $set: { entries: Array.from(mapping, ([taskId, beforeIds]) => ({ taskId, beforeIds })) }, $inc: { revision: 1 },
    }, { upsert: !snapshot });
    if (!result.matchedCount && !result.upsertedCount) bad('The dependency list changed. Refresh before saving.', 409);
  } catch (error) {
    if (error.code === 11000) bad('The dependency list changed. Refresh before saving.', 409);
    throw error;
  }
  await tasks.updateOne({ _id: row._id }, { $inc: { revision: 1 }, $push: {
    activity: { $each: [activity(user, 'Task dependencies updated')], $position: 0 },
  } });
}

export async function nextTask(user, id) {
  if (!manages(user)) bad('Only admins and managers can generate recurring tasks.', 403);
  const row = await getRow(user, id);
  if (!row.dueOn || !['weekly', 'monthly'].includes(row.repeat) || row.status === 'archived') bad('Set a schedule and due date before generating the next task.', 409);
  const advance = (value, key) => !value ? '' : row.repeat === 'weekly' ? shiftDate(value, 7) : nextMonth(value, row.anchors?.[key] ?? value);
  const occurrence = advance(row.dueOn, 'dueOn');
  const seriesId = row.seriesId ?? idText(row._id);
  const existing = await tasks.findOne({ seriesId, occurrence }, { projection: { _id: 1 } });
  if (existing) return { id: idText((await getRow(user, existing._id))._id) };
  const at = new Date();
  const { title, description, projectId, clientId, assigneeId, collaboratorIds, attachments, priority, repeat } = row;
  try {
    const result = await tasks.insertOne({
      _id: new ObjectId(), title, description, projectId, clientId, assigneeId, collaboratorIds, attachments, priority, repeat,
      status: 'to-do', createdBy: user._id, seriesId, occurrence, startOn: advance(row.startOn, 'startOn'), dueOn: occurrence, remindOn: advance(row.remindOn, 'reminderOn'),
      anchors: row.anchors ?? { startOn: row.startOn, dueOn: row.dueOn, reminderOn: row.remindOn },
      subtasks: (row.subtasks ?? []).map(item => ({ ...item, done: false, id: randomUUID() })), comments: [],
      activity: [activity(user, 'Recurring task created')], revision: 1, createdAt: at, updatedAt: at,
    });
    return { id: String(result.insertedId) };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const same = await tasks.findOne({ seriesId, occurrence }, { projection: { _id: 1 } });
    if (!same) throw error;
    return { id: idText((await getRow(user, same._id))._id) };
  }
}
