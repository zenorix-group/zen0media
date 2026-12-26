import { activeAccounts, inviteUser, isSuperAdmin, isWorkspaceOwner, renewInvite, validRole } from './auth.mjs';
import { ClientError, activity, checkEmail, ensureDate, escaped, fields, idFilter } from './clients.mjs';
import { clientScope, db, projectScope, referenceIds, taskScope } from './database.mjs';
import { closedTaskStatuses, studioDate } from './dashboard.mjs';

const users = db.collection('users');
const clients = db.collection('clients');
const projects = db.collection('projects');
const tasks = db.collection('tasks');
const engagementNames = { employee: 'Employee', contractor: 'Contractor', freelancer: 'Freelancer', intern: 'Intern', partner: 'Partner', other: 'Other' };
const availabilityNames = { available: 'Available', limited: 'Limited availability', away: 'Away' };
const teamFields = ['phone', 'engagement', 'startOn', 'skills', 'availability', 'availableOn', 'availabilityNote'];
const privateFields = { name: 1, email: 1, role: 1, accountStatus: 1, teamProfile: 1, teamRevision: 1, inviteExpiresAt: 1, inviteOnly: 1 };
const admin = user => ['super-admin', 'admin'].includes(user.role);
const idText = id => String(id ?? '');
function bad(message, code = 400) { throw new ClientError(code, message); }

export async function rosterScope(user) {
  if (admin(user)) return {};
  if (user.role === 'team-member') return { _id: user._id };
  const [projectVisibility, taskVisibility] = await Promise.all([projectScope(user), taskScope(user)]);
  const [projectRows, taskRows, clientRows] = await Promise.all([
    projects.find(projectVisibility, { projection: { managerId: 1, memberIds: 1 } }).toArray(),
    tasks.find(taskVisibility, { projection: { assigneeId: 1, collaboratorIds: 1 } }).toArray(),
    clients.find(clientScope(user), { projection: { managerIds: 1, teamIds: 1 } }).toArray(),
  ]);
  const ids = new Set([user._id, ...projectRows.flatMap(row => [row.managerId, ...(row.memberIds ?? [])]),
    ...taskRows.flatMap(row => [row.assigneeId, ...(row.collaboratorIds ?? [])]),
    ...clientRows.flatMap(row => [...(row.managerIds ?? []), ...(row.teamIds ?? [])])].filter(Boolean).map(String));
  return { _id: { $in: referenceIds([...ids]) } };
}

async function memberRow(user, id) {
  const row = await users.findOne({ $and: [idFilter(id), await rosterScope(user)] }, { projection: privateFields });
  if (!row) bad('Team member not found.', 404);
  return row;
}

function profile(row, user, detailed) {
  const stored = row.teamProfile ?? {};
  const result = {
    id: String(row._id), name: row.name, email: row.email, role: row.role, status: row.accountStatus ?? 'active',
    protectedOwner: isWorkspaceOwner(row),
    phone: stored.phone ?? '', engagement: stored.engagement ?? '', startOn: stored.startOn ?? '',
    skills: stored.skills ?? '', availability: stored.availability ?? 'available', availableOn: stored.availableOn ?? '',
    availabilityNote: stored.availabilityNote ?? '', revision: row.teamRevision ?? 0,
  };
  if (detailed && isSuperAdmin(user)) {
    result.internalNotes = stored.internalNotes ?? '';
    result.inviteExpiresAt = row.inviteExpiresAt ?? null;
    result.inviteOnly = row.inviteOnly === true;
  }
  return result;
}

async function studioToday() {
  const row = await db.collection('settings').findOne({ _id: 'studio' }, { projection: { timeZone: 1 } });
  return studioDate(row?.timeZone ?? 'Asia/Kolkata');
}

function totals(rows, today, members) {
  const map = new Map(members.map(member => [idText(member._id), { assigned: 0, open: 0, completed: 0, overdue: 0 }]));
  for (const row of rows) {
    const counts = map.get(idText(row.assigneeId));
    if (!counts || ['archived', 'cancelled'].includes(row.status)) continue;
    counts.assigned++;
    if (row.status === 'completed') counts.completed++;
    else {
      counts.open++;
      if (row.dueOn && row.dueOn < today) counts.overdue++;
    }
  }
  return map;
}

async function workload(user, members) {
  const [scope, today] = await Promise.all([taskScope(user), studioToday()]);
  const rows = await tasks.find({ $and: [
    scope, { assigneeId: { $in: referenceIds(members.map(row => row._id)) }, status: { $nin: ['archived', 'cancelled'] } },
  ] }, { projection: { title: 1, dueOn: 1, status: 1, assigneeId: 1, priority: 1 } }).sort({ dueOn: 1, _id: 1 }).toArray();
  return { today, rows, totals: totals(rows, today, members) };
}

export async function listTeam(user, query) {
  const status = query.get('status') || 'active';
  const term = (query.get('q') ?? '').trim();
  const requestedRole = query.get('role') || '';
  const page = Number(query.get('page') ?? '1');
  if (!['all', 'active', 'inactive', 'invited'].includes(status) || term.length > 120 || (requestedRole && !validRole(requestedRole)) ||
    !Number.isSafeInteger(page) || page < 1 || page > 100000) bad('Invalid team filters.');
  const filters = [await rosterScope(user)];
  if (status === 'active') filters.push(activeAccounts);
  else if (status !== 'all') filters.push({ accountStatus: status });
  if (requestedRole) filters.push({ role: requestedRole });
  if (term) {
    const expression = new RegExp(escaped(term), 'i');
    filters.push({ $or: ['name', 'email', 'teamProfile.skills'].map(key => ({ [key]: expression })) });
  }
  const filter = { $and: filters };
  const pageSize = 24;
  const [rows, total] = await Promise.all([
    users.find(filter, { projection: privateFields }).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    users.countDocuments(filter),
  ]);
  const summary = await workload(user, rows);
  return {
    members: rows.map(row => ({ ...profile(row, user, false), workload: summary.totals.get(idText(row._id)) })),
    page, pageSize, total, canInvite: isSuperAdmin(user), engagementNames, availabilityNames,
  };
}

async function assignments(user, member) {
  const ids = { $in: referenceIds([member._id]) };
  const canShowClients = user.role !== 'team-member';
  const scope = await projectScope(user);
  const [direct, assigned] = await Promise.all([
    clients.find({ $and: [...(canShowClients ? [clientScope(user)] : []), { $or: [{ managerIds: ids }, { teamIds: ids }] }] },
      { projection: { title: 1, managerIds: 1, teamIds: 1 } }).sort({ title: 1 }).toArray(),
    projects.find({ $and: [scope, { $or: [{ managerId: ids }, { memberIds: ids }] }] },
      { projection: { title: 1, status: 1, managerId: 1, memberIds: 1, clientId: 1 } }).sort({ title: 1 }).toArray(),
  ]);
  const directly = new Map(direct.map(row => [idText(row._id), {
    id: idText(row._id), title: row.title, canOpen: canShowClients, direct: true,
    manager: (row.managerIds ?? []).some(value => idText(value) === idText(member._id)),
  }]));
  const linked = assigned.map(row => idText(row.clientId)).filter(id => id && !directly.has(id));
  const viaProjects = await clients.find({
    _id: { $in: referenceIds(linked) },
  }, { projection: { title: 1, managerIds: 1 } }).toArray();
  for (const row of viaProjects) directly.set(idText(row._id), {
    id: idText(row._id), title: row.title, direct: false,
    canOpen: admin(user) || (user.role === 'manager' && (row.managerIds ?? []).some(id => idText(id) === idText(user._id))),
  });
  return {
    clients: [...directly.values()].sort((a, b) => a.title.localeCompare(b.title)),
    projects: assigned.map(row => ({ id: idText(row._id), title: row.title, status: row.status,
      manager: idText(row.managerId) === idText(member._id), member: (row.memberIds ?? []).some(id => idText(id) === idText(member._id)) })),
  };
}

export async function getMember(user, id) {
  const row = await memberRow(user, id);
  const [assign, summary, clientOptions, projectOptions] = await Promise.all([
    assignments(user, row), workload(user, [row]),
    admin(user) ? clients.find({ status: { $ne: 'archived' } }, { projection: { title: 1 } }).sort({ title: 1 }).toArray() : [],
    admin(user) ? projects.find({}, { projection: { title: 1 } }).sort({ title: 1 }).toArray() : [],
  ]);
  return {
    member: profile(row, user, true), assignments: assign, today: summary.today, workload: summary.totals.get(idText(row._id)),
    tasks: summary.rows.filter(task => !closedTaskStatuses.includes(task.status)).slice(0, 6).map(task => ({
      id: idText(task._id), title: task.title, dueOn: task.dueOn ?? '', status: task.status ?? 'backlog',
    })),
    canEdit: admin(user) || idText(user._id) === idText(row._id), canAssign: admin(user),
    canManageAccount: isSuperAdmin(user) && !isWorkspaceOwner(row) && idText(user._id) !== idText(row._id),
    engagementNames, availabilityNames, clientOptions: clientOptions.map(row => ({ id: idText(row._id), title: row.title })),
    projectOptions: projectOptions.map(row => ({ id: idText(row._id), title: row.title })),
  };
}

function memberVersion(row, data) {
  const revision = row.teamRevision ?? 0;
  if (data?.revision !== revision) bad('This team member changed. Reload before saving.', 409);
  return revision ? { teamRevision: revision } : { $or: [{ teamRevision: 0 }, { teamRevision: { $exists: false } }] };
}

async function saveProfile(user, row, data) {
  if (!admin(user) && idText(user._id) !== idText(row._id)) bad('You can only edit your own team profile.', 403);
  const version = memberVersion(row, data);
  const allowed = admin(user) ? teamFields : ['phone', 'skills', 'availability', 'availableOn', 'availabilityNote'];
  const values = fields(data, [...allowed, ...(isSuperAdmin(user) ? ['internalNotes'] : [])], { phone: 80, engagement: 32, startOn: 10, availableOn: 10, availability: 32 });
  if (values.engagement && !Object.hasOwn(engagementNames, values.engagement)) bad('Select a valid employment type.');
  if (!Object.hasOwn(availabilityNames, values.availability)) bad('Select an availability status.');
  if (admin(user)) ensureDate(values.startOn);
  ensureDate(values.availableOn);
  const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => ['teamProfile.' + key, value]));
  if (admin(user)) {
    const { name } = fields(data, ['name'], { name: 80 });
    if (!name) bad('Enter a name.');
    changes.name = name;
  }
  const result = await users.updateOne({ _id: row._id, ...version }, { $set: changes, $inc: { teamRevision: 1 } });
  if (!result.matchedCount) bad('This team member changed. Reload before saving.', 409);
}

function mayManageAccount(user, row) {
  if (!isSuperAdmin(user)) bad('Only Super Admins can manage accounts.', 403);
  if (isWorkspaceOwner(row) || idText(user._id) === idText(row._id)) bad('This account keeps its existing access.', 403);
}

async function saveAccount(user, row, data) {
  mayManageAccount(user, row);
  const current = row.accountStatus ?? 'active';
  if (!validRole(data.role) || !['active', 'inactive', 'invited'].includes(data.status) ||
    (row.inviteOnly && data.status === 'active') || (current !== 'invited' && data.status === 'invited')) bad('Pending accounts activate when their invitation is accepted.');
  const result = await users.updateOne({ _id: row._id, ...memberVersion(row, data) }, {
    $set: { role: data.role, accountStatus: data.status }, $inc: { sessionVersion: 1, teamRevision: 1 },
    ...(row.inviteOnly && data.status === 'inactive' && { $unset: { inviteDigest: '', inviteExpiresAt: '' } }),
  });
  if (!result.matchedCount) bad('This team member changed. Reload before saving.', 409);
}

export async function updateMember(user, id, data) {
  const row = await memberRow(user, id);
  if (data?.action === 'profile') await saveProfile(user, row, data);
  else if (data?.action === 'account') await saveAccount(user, row, data);
  else bad('Choose a valid team action.');
  return getMember(user, id);
}

export async function createInvite(user, data) {
  if (!isSuperAdmin(user)) bad('Only Super Admins can invite users.', 403);
  const { name, email } = fields(data, ['name', 'email'], { name: 80, email: 254 });
  if (!name || !email || !validRole(data?.role)) bad('Enter a name, email, and role.');
  checkEmail(email);
  try { return await inviteUser({ name, email: email.toLowerCase(), role: data.role }); }
  catch (error) {
    if (error.code === 11000) bad('An account already uses this email address.', 409);
    throw error;
  }
}

export async function reissueInvite(user, id) {
  const row = await memberRow(user, id);
  mayManageAccount(user, row);
  const result = await renewInvite(row._id);
  if (!result) bad('This account has no pending invitation.', 409);
  return result;
}

export async function changeAssignment(user, id, data) {
  if (!admin(user)) bad('Only admins can change team assignments.', 403);
  const row = await memberRow(user, id);
  const kind = data?.kind;
  const { targetId } = fields(data, ['targetId'], { targetId: 90 });
  if (!['project', 'client'].includes(kind) || !targetId || typeof data.assigned !== 'boolean') bad('Choose a valid assignment.');
  if (data.assigned && row.accountStatus === 'inactive') bad('Reactivate the account before assigning new work.', 409);
  const collection = kind === 'project' ? projects : clients;
  const source = await collection.findOne(idFilter(targetId), { projection: { status: 1, managerId: 1 } });
  if (!source) bad('Assignment target not found.', 404);
  if (data.assigned && kind === 'client' && source.status === 'archived') bad('Choose a client that is not archived.');
  const managesProject = kind === 'project' && (data.assigned ? row.role === 'manager' : idText(source.managerId) === idText(row._id));
  const key = kind === 'project' ? 'memberIds' : row.role === 'manager' ? 'managerIds' : 'teamIds';
  const ids = { $in: referenceIds([row._id]) };
  const filter = { _id: source._id, [key]: data.assigned ? { $not: ids } : ids };
  let update = data.assigned ? { $addToSet: { [key]: row._id } } :
    { $pull: kind === 'client' ? { managerIds: ids, teamIds: ids } : { memberIds: ids } };
  if (managesProject) {
    if (data.assigned && idText(source.managerId) === idText(row._id)) return getMember(user, id);
    if (data.assigned && source.managerId) bad('This project already has a manager. Change the manager from the project workspace.', 409);
    delete filter[key];
    filter.managerId = data.assigned ? null : ids;
    update = data.assigned ? {} : { $pull: { memberIds: ids } };
  }
  if (kind === 'client' && !data.assigned) {
    delete filter[key];
    filter.$or = [{ managerIds: ids }, { teamIds: ids }];
  }
  const result = await collection.updateOne(filter, {
    ...update, $set: { updatedAt: new Date(), ...(managesProject && { managerId: data.assigned ? row._id : null }) }, $inc: { revision: 1 },
    $push: { activity: { $each: [activity(user, (data.assigned ? 'Assigned ' : 'Removed ') + row.name)], $position: 0 } },
  });
  if (managesProject && data.assigned && !result.matchedCount) {
    const latest = await collection.findOne({ _id: source._id }, { projection: { managerId: 1 } });
    if (idText(latest?.managerId) !== idText(row._id)) bad('The project manager changed. Reload the assignment and try again.', 409);
  }
  return getMember(user, id);
}
