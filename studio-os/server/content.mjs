import { activeAccounts } from './auth.mjs';
import { ClientError, ensureDate, escaped, fields, idFilter, revisionFilter, websiteUrl } from './clients.mjs';
import { clientScope, contentScope, db, projectScope, referenceIds, taskScope } from './database.mjs';

const content = db.collection('content');
const settings = db.collection('settings');
export const stages = {
  idea: 'Idea', planning: 'Brief / Planning', assigned: 'Assigned', 'in-production': 'In production',
  'internal-review': 'Internal review', 'client-approval': 'Client approval', 'ready-to-publish': 'Ready to publish',
  scheduled: 'Scheduled', published: 'Published', archived: 'Archived',
};
const platforms = ['Instagram', 'Facebook', 'LinkedIn', 'TikTok', 'YouTube', 'X', 'Website', 'Email', 'Other'];
const formats = ['Static post', 'Carousel', 'Reel / Short video', 'Story', 'Other'];
const approvals = { pending: 'Pending', approved: 'Approved', 'changes-requested': 'Changes requested' };
const textId = value => String(value ?? '');
const canPlan = user => user.role !== 'team-member';
const captionFields = ['concept', 'caption', 'hashtags', 'brief', 'references'];
const planFields = ['title', 'campaign', 'platform', 'format', 'objective', 'clientId', 'projectId', 'taskId',
  'assigneeId', 'publishOn', 'status', 'approval', 'approvalNote', 'publishedOn', 'publishedUrl'];
function fail(message, status = 400) { throw new ClientError(status, message); }
const inIds = values => ({ $in: referenceIds([...new Set(values.filter(Boolean).map(String))]) });

async function config() {
  const { contentStatuses = {}, contentFormats = [] } = await settings.findOne({ _id: 'studio' },
    { projection: { contentStatuses: 1, contentFormats: 1 } }) ?? {};
  return { statuses: { ...stages, ...contentStatuses }, platforms, formats: [...formats, ...contentFormats], approvals };
}

async function record(user, id) {
  const row = await content.findOne({ $and: [idFilter(id), await contentScope(user)] });
  if (!row) fail('Content item not found.', 404);
  return row;
}

async function referencesFor(user, rows) {
  const [projects, clients, creators, tasks] = await Promise.all([
    db.collection('projects').find({ $and: [await projectScope(user), { _id: inIds(rows.map(row => row.projectId)) }] },
      { projection: { title: 1, clientId: 1 } }).toArray(),
    db.collection('clients').find({ _id: inIds(rows.map(row => row.clientId)) }, { projection: { title: 1 } }).toArray(),
    db.collection('users').find({ _id: inIds(rows.map(row => row.assigneeId)) }, { projection: { name: 1 } }).toArray(),
    db.collection('tasks').find({ $and: [await taskScope(user), { _id: inIds(rows.map(row => row.taskId)) }] },
      { projection: { title: 1 } }).toArray(),
  ]);
  const labels = (values, field) => new Map(values.map(row => [textId(row._id), row[field]]));
  return { projects: labels(projects, 'title'), clients: labels(clients, 'title'), creators: labels(creators, 'name'), tasks: labels(tasks, 'title') };
}

function item(row, names, detailed = false) {
  return {
    ...Object.fromEntries([...planFields, ...captionFields].map(key => [key, row[key] ?? ''])),
    id: textId(row._id), revision: row.revision ?? 0, approval: row.approval ?? 'pending', status: row.status ?? 'idea',
    clientId: textId(row.clientId), projectId: textId(row.projectId), taskId: textId(row.taskId), assigneeId: textId(row.assigneeId),
    client: names.clients.get(textId(row.clientId)) ?? row.client ?? '', project: names.projects.get(textId(row.projectId)) ?? '',
    creator: names.creators.get(textId(row.assigneeId)) ?? '', task: names.tasks.get(textId(row.taskId)) ?? '',
    ...(detailed && { approvalHistory: (row.approvalHistory ?? []).map(({ status, actor, at }) => ({ status, actor, at })) }),
  };
}

export async function listContent(user, query) {
  const options = await config();
  const status = query.get('status') ?? '';
  const platform = query.get('platform') ?? '';
  const term = (query.get('q') ?? '').trim();
  const page = Number(query.get('page') ?? 1);
  if (term.length > 120 || !Number.isSafeInteger(page) || page < 1 || page > 100000 || platform.length > 80 ||
    (status && !Object.hasOwn(options.statuses, status))) fail('Invalid content filters.');
  const scope = await contentScope(user);
  const clauses = [scope];
  if (status) clauses.push(status === 'idea' ? { status: { $in: ['idea', null] } } : { status });
  else clauses.push({ status: { $ne: 'archived' } });
  if (platform) clauses.push({ platform });
  if (term) clauses.push({ $or: ['title', 'campaign', 'concept'].map(key => ({ [key]: new RegExp(escaped(term), 'i') })) });
  const filter = { $and: clauses };
  const pageSize = 24;
  const [rows, total, savedPlatforms] = await Promise.all([
    content.find(filter).sort({ publishOn: -1, updatedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    content.countDocuments(filter), content.distinct('platform', scope),
  ]);
  const names = await referencesFor(user, rows);
  return { ...options, platforms: [...new Set([...platforms, ...savedPlatforms.filter(Boolean)])], items: rows.map(row => item(row, names)), page, pageSize, total };
}

export async function getContent(user, id) {
  const row = await record(user, id);
  const [options, names] = await Promise.all([config(), referencesFor(user, [row])]);
  return { ...options, item: item(row, names, true) };
}

export async function contentOptions(user) {
  const options = await config();
  if (!canPlan(user)) return options;
  const visibleProjects = await projectScope(user);
  const [projectRows, creators, tasks] = await Promise.all([
    db.collection('projects').find(visibleProjects, { projection: { title: 1, clientId: 1 } }).sort({ title: 1 }).toArray(),
    db.collection('users').find(activeAccounts, { projection: { name: 1 } }).sort({ name: 1 }).toArray(),
    db.collection('tasks').find({ $and: [await taskScope(user), { status: { $ne: 'archived' } }] },
      { projection: { title: 1, projectId: 1, clientId: 1 } }).sort({ title: 1 }).toArray(),
  ]);
  const clients = await db.collection('clients').find({ status: { $ne: 'archived' },
    $or: [clientScope(user), { _id: inIds(projectRows.map(row => row.clientId)) }] }, { projection: { title: 1 } }).sort({ title: 1 }).toArray();
  return { ...options, clients: clients.map(row => ({ id: textId(row._id), title: row.title })),
    projects: projectRows.map(row => ({ id: textId(row._id), title: row.title, clientId: textId(row.clientId) })),
    creators: creators.map(row => ({ id: textId(row._id), title: row.name })),
    tasks: tasks.map(row => ({ id: textId(row._id), title: row.title, clientId: textId(row.clientId), projectId: textId(row.projectId) })) };
}

function creativeValues(data) {
  const values = fields(data, captionFields, { concept: 4000, caption: 8000, brief: 8000, references: 6000, hashtags: 1000 });
  values.references = values.references.split(/\r?\n/).map(value => websiteUrl(value.trim())).filter(Boolean).join('\n');
  return values;
}

async function planningValues(user, data, current) {
  const options = await config();
  const values = fields(data, planFields, { title: 160, campaign: 120, platform: 80, format: 80, objective: 2000,
    clientId: 90, projectId: 90, taskId: 90, assigneeId: 90, publishOn: 10, status: 80, approval: 30,
    approvalNote: 1000, publishedOn: 10, publishedUrl: 1000 });
  for (const key of ['approvalNote', 'publishedOn']) {
    if (!Object.hasOwn(data ?? {}, key)) values[key] = current?.[key] ?? '';
  }
  const { status, platform, format, approval, publishOn } = values;
  if (!values.title || !Object.hasOwn(options.statuses, status) || !Object.hasOwn(approvals, approval)) fail('Enter a title and choose a valid status.');
  if ((!platforms.includes(platform) && platform !== (current?.platform ?? '')) ||
    (!options.formats.includes(format) && format !== (current?.format ?? ''))) fail('Choose a valid platform and format.');
  if ((!current && (!platform || !format || !values.clientId)) || (current?.clientId && !values.clientId)) fail('Choose a client, platform, and format.');
  if (['scheduled', 'ready-to-publish'].includes(status) && !publishOn) fail('Add a planned publishing date for this status.');
  if (status === 'published' && !values.publishedOn && (current?.status !== 'published' || current.publishedOn)) {
    fail('Enter the date the content actually went live.');
  }
  if (status === 'assigned' && !values.assigneeId) fail('Choose a creator to assign this item.');
  ensureDate(publishOn);
  ensureDate(values.publishedOn);
  values.publishedUrl = websiteUrl(values.publishedUrl);
  const [project, directClient, creator, task] = await Promise.all([
    values.projectId && db.collection('projects').findOne({ $and: [idFilter(values.projectId), await projectScope(user)] }),
    values.clientId && db.collection('clients').findOne(idFilter(values.clientId)),
    values.assigneeId && db.collection('users').findOne({ $and: [idFilter(values.assigneeId),
      values.assigneeId === textId(current?.assigneeId) ? {} : activeAccounts] }),
    values.taskId && db.collection('tasks').findOne({ $and: [idFilter(values.taskId), await taskScope(user)] }),
  ]);
  if (values.projectId && (!project || (project.clientId && textId(project.clientId) !== values.clientId))) fail('Choose a project for the selected client.');
  if (values.clientId && (!directClient || (directClient.status === 'archived' && values.clientId !== textId(current?.clientId)))) fail('Choose an available client.');
  if (user.role === 'manager' && !project?.clientId && (!project || values.clientId) &&
    !await db.collection('clients').findOne({ $and: [idFilter(values.clientId), clientScope(user)] })) fail('Choose a client or project assigned to you.', 403);
  if (values.assigneeId && !creator) fail('Choose an active creator.');
  if (values.taskId && (!task || (task.projectId && textId(task.projectId) !== values.projectId) ||
    (task.clientId && textId(task.clientId) !== values.clientId) || (task.status === 'archived' && values.taskId !== textId(current?.taskId)))) {
    fail('Choose a visible task for the same client or project.');
  }
  return { ...values, clientId: directClient?._id ?? null, projectId: project?._id ?? null, assigneeId: creator?._id ?? null, taskId: task?._id ?? null };
}

export async function saveContent(user, id, data) {
  const now = new Date();
  const current = id ? await record(user, id) : null;
  if (!current && !canPlan(user)) fail('Only admins and managers can create content.', 403);
  if (current && data?.revision !== (current.revision ?? 0)) fail('This item changed. Reload before saving.', 409);
  let values = creativeValues(data);
  if (canPlan(user)) values = { ...values, ...await planningValues(user, data, current) };
  else {
    if (!['idea', 'planning', 'assigned', 'in-production'].includes(current.status ?? 'idea')) fail('This item is already in review or publishing.', 403);
    if (['in-production', 'internal-review'].includes(data?.status)) values.status = data.status;
  }
  const approvalChanged = canPlan(user) && (values.approval !== (current?.approval ?? 'pending') ||
    values.approvalNote !== (current?.approvalNote ?? ''));
  const approvalEntry = { status: values.approval, actor: user.name, actorId: user._id, at: now };
  if (!current) {
    const result = await content.insertOne({ ...values, ...(approvalChanged && { approvalHistory: [approvalEntry] }),
      revision: 1, createdAt: now, updatedAt: now });
    return { id: textId(result.insertedId) };
  }
  const result = await content.updateOne({ $and: [{ _id: current._id }, await contentScope(user), revisionFilter(data.revision)] },
    { $set: { ...values, updatedAt: now }, $inc: { revision: 1 },
      ...(approvalChanged && { $push: { approvalHistory: approvalEntry } }) });
  if (!result.matchedCount) fail('This item changed. Reload before saving.', 409);
  return getContent(user, id);
}

export async function contentForCalendar(user, range, clientFilter = {}) {
  const rows = await content.find({ $and: [await contentScope(user), clientFilter, { $or: [
    { status: { $nin: ['published', 'archived'] }, publishOn: range },
    { status: 'published', publishedOn: range },
    { status: 'published', publishedOn: { $in: [null, ''] }, publishOn: range },
  ] }] }, { projection: { title: 1, status: 1, platform: 1, publishOn: 1, publishedOn: 1, clientId: 1, projectId: 1, assigneeId: 1 } }).toArray();
  return rows.map(row => ({ ...row, calendarOn: row.status === 'published' && row.publishedOn ? row.publishedOn : row.publishOn }));
}

export async function contentLinkedToTask(user, id) {
  const rows = await content.find({ $and: [await contentScope(user), { taskId: inIds([id]), status: { $ne: 'archived' } }] },
    { projection: { title: 1 } }).sort({ title: 1 }).toArray();
  return rows.map(row => ({ id: textId(row._id), title: row.title }));
}

export async function saveContentSettings(user, data) {
  if (!['admin', 'super-admin'].includes(user.role)) fail('Only admins can configure Content Studio.', 403);
  const { stageLabels, customFormats } = fields(data, ['stageLabels', 'customFormats'], { stageLabels: 1500, customFormats: 1000 });
  const names = stageLabels.split(/\r?\n/).map(value => value.trim());
  if (names.length !== Object.keys(stages).length || names.some(value => !value || value.length > 60) || new Set(names.map(value => value.toLowerCase())).size !== names.length) fail('Enter one distinct label for each stage.');
  const extraFormats = [...new Set(customFormats.split(/\r?\n/).map(value => value.trim()).filter(value => value && !formats.includes(value)))];
  if (extraFormats.length > 25 || extraFormats.some(value => value.length > 60)) fail('Enter up to 25 extra formats.');
  await settings.updateOne({ _id: 'studio' }, { $set: {
    contentStatuses: Object.fromEntries(Object.keys(stages).map((key, index) => [key, names[index]])), contentFormats: extraFormats,
  } }, { upsert: true });
  return config();
}
