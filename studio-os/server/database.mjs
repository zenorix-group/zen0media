import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.ZENO_MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
export const db = client.db(process.env.ZENO_MONGODB_DB ?? 'zeno_studio_os');
export const closeDatabase = () => client.close();

const recordFields = {
  clients: ['status'],
  leads: ['createdOn', 'status', 'stage', 'assigneeId', 'followUpOn', 'reminder'],
  projects: ['status', 'memberIds', 'managerId'],
  tasks: ['dueOn', 'status', 'assignee', 'assigneeId', 'collaboratorIds', 'remindOn', 'comments.id', 'comments.mentions'],
  content: ['publishOn', 'platform', 'status'],
  invoices: ['dueOn', 'status', 'totalMinor', 'paidMinor'],
  retainers: ['status', 'monthlyMinor'],
  alerts: ['status', 'recordType', 'recordId'],
};
const recordTypes = { invoice: 'invoices', task: 'tasks', content: 'content' };

export function referenceIds(ids) {
  return ids.flatMap(id => {
    const value = String(id);
    return ObjectId.isValid(value) ? [value, new ObjectId(value)] : [value];
  });
}

export function clientScope(user) {
  return user.role === 'manager' ? { managerIds: { $in: referenceIds([user._id]) } } : {};
}

async function managedClientIds(user) {
  const clients = await db.collection('clients').find(clientScope(user), { projection: { _id: 1 } }).toArray();
  return { $in: referenceIds(clients.map(client => client._id)) };
}

export async function projectScope(user, clientIds) {
  const assigned = { $in: referenceIds([user._id]) };
  if (user.role === 'manager') return { $or: [{ managerId: assigned }, { clientId: clientIds ?? await managedClientIds(user) }] };
  if (user.role === 'team-member') return { memberIds: assigned };
  return {};
}

async function managerFilters(user, assigned) {
  const clientIds = await managedClientIds(user);
  const projects = await projectScope(user, clientIds);
  const managedProjects = await db.collection('projects').find(projects, { projection: { _id: 1 } }).toArray();
  const projectIds = { $in: referenceIds(managedProjects.map(project => project._id)) };
  const work = { $or: [{ projectId: projectIds }, { projectId: null, clientId: clientIds }] };
  return { clients: { _id: clientIds }, leads: { assigneeId: assigned }, projects,
    tasks: { $or: [work, { projectId: null, clientId: null, $or: [{ createdBy: assigned }, { assigneeId: assigned }, { collaboratorIds: assigned }] }] }, content: work };
}

export const taskAssignment = user => {
  const ids = { $in: referenceIds([user._id]) };
  return { $or: [{ assigneeId: ids }, { collaboratorIds: ids }] };
};

export async function taskScope(user) {
  if (user.role === 'manager') return (await managerFilters(user, { $in: referenceIds([user._id]) })).tasks;
  return user.role === 'team-member' ? taskAssignment(user) : {};
}

export async function contentScope(user) {
  const assigned = { $in: referenceIds([user._id]) };
  if (user.role === 'manager') return (await managerFilters(user, assigned)).content;
  return user.role === 'team-member' ? { assigneeId: assigned } : {};
}

async function filtersFor(user) {
  const assigned = { $in: referenceIds([user._id]) };
  const ownAlerts = { userId: assigned };
  if (user.role === 'super-admin') {
    return { ...Object.fromEntries(Object.keys(recordFields).map(key => [key, {}])),
      alerts: { $or: [ownAlerts, { userId: null }] } };
  }
  if (user.role === 'admin') return { clients: {}, leads: {}, projects: {}, tasks: {}, content: {}, alerts: ownAlerts };
  if (user.role === 'manager') return { ...await managerFilters(user, assigned), alerts: ownAlerts };
  return { tasks: taskAssignment(user), content: { assigneeId: assigned }, alerts: ownAlerts };
}

async function readRecords(filters) {
  const scoped = await Promise.all(Object.entries(filters).map(async ([collection, filter]) => {
    const projection = Object.fromEntries(['title', 'description', 'client', ...recordFields[collection]].map(field => [field, 1]));
    const rows = await db.collection(collection).find(filter, { projection }).toArray();
    return [collection, rows.map(({ _id, assigneeId, ...row }) => ({
      ...row, id: String(_id), ...(assigneeId != null && { assigneeId: String(assigneeId) }),
    }))];
  }));
  return Object.fromEntries(scoped);
}

function applyAlertLinks(records) {
  const byType = Object.fromEntries(Object.entries(recordTypes).map(([type, key]) => [
    type, new Map((records[key] ?? []).map(row => [row.id, row])),
  ]));
  return records.alerts.flatMap(({ recordId, recordType, ...alert }) => {
    if (recordId == null && recordType == null) return [alert];
    const related = Object.hasOwn(byType, recordType) && byType[recordType].get(String(recordId));
    return related ? [{ ...alert, related, recordType }] : [];
  });
}

async function workloadPeople(records, user) {
  if (user.role === 'team-member') return [];
  const assigned = [...records.tasks.map(task => task.assigneeId), ...records.projects.flatMap(project => [project.managerId, ...(project.memberIds ?? [])])];
  const assignedIds = referenceIds([...new Set(assigned.filter(Boolean).map(String))]);
  const assignees = { _id: { $in: assignedIds } };
  const filter = user.role === 'manager' ? assignees : {};
  const [people, accounts] = await Promise.all([
    db.collection('people').find(filter, { projection: { title: 1, status: 1 } }).toArray(),
    db.collection('users').find(filter, { projection: { name: 1, accountStatus: 1 } }).toArray(),
  ]);
  const names = new Map(people.map(({ _id, ...record }) => [String(_id), { ...record, id: String(_id), account: false }]));
  for (const { _id, name, accountStatus } of accounts) names.set(String(_id), {
    id: String(_id), title: name, status: accountStatus ?? 'active', account: true,
  });
  return [...names.values()];
}

export async function dashboardRecords(user) {
  const [settings, records] = await Promise.all([
    db.collection('settings').findOne({ _id: 'studio' }, { projection: { currency: 1, timeZone: 1 } }),
    filtersFor(user).then(readRecords),
  ]);
  const userId = String(user._id);
  const taskNotices = records.tasks.flatMap(row => {
    const mentions = (row.comments ?? []).filter(comment => (comment.mentions ?? []).some(id => String(id) === userId));
    return mentions.map(comment => ({ id: 'task-mention-' + comment.id, title: 'Mention in ' + row.title, status: 'unread', taskId: row.id }));
  });
  const tasks = records.tasks.map(({ comments, collaboratorIds, ...row }) => ({ ...row, collaboratorIds: (collaboratorIds ?? []).map(String) }));
  const alerts = applyAlertLinks({ ...records, tasks });
  return {
    ...records, tasks, projects: records.projects?.map(({ memberIds, managerId, ...row }) => row), currency: settings?.currency, timeZone: settings?.timeZone,
    people: await workloadPeople(records, user),
    alerts: [...alerts, ...taskNotices],
  };
}
