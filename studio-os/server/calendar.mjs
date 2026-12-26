import { randomUUID } from 'node:crypto';
import { activeAccounts } from './auth.mjs';
import { ClientError, ensureDate, fields, loadClient } from './clients.mjs';
import { contentForCalendar, stages } from './content.mjs';
import { clientScope, db, projectScope, referenceIds, taskScope } from './database.mjs';
import { shiftDate, studioDate } from './dashboard.mjs';
import { datedLeadFollowUps } from './leads.mjs';
import { rosterScope } from './team.mjs';

const textId = id => String(id ?? '');
const find = (collection, filter, projection) => db.collection(collection).find(filter, { projection }).toArray();
const ids = values => ({ $in: referenceIds([...new Set(values.filter(Boolean).map(String))]) });
const choices = (rows, field) => rows.map(row => ({ id: textId(row._id), name: row[field] }))
  .sort((a, b) => a.name.localeCompare(b.name));
const internalEvents = db.collection('calendarEvents');
export const canManageCalendar = user => ['admin', 'super-admin'].includes(user.role);

export async function saveInternalEvent(user, id, data) {
  if (!canManageCalendar(user)) throw new ClientError(403, 'Only admins can manage internal events.');
  const current = id ? await internalEvents.findOne({ _id: id, archived: { $ne: true } }) : null;
  if (id && !current) throw new ClientError(404, 'Internal event not found.');
  if (current && data?.revision !== current.revision) throw new ClientError(409, 'This event changed. Refresh the calendar before saving.');
  let changes;
  if (current && data?.archive === true) {
    changes = { archived: true };
  } else {
    const values = fields(data, ['title', 'date', 'startTime', 'endTime', 'notes', 'audience'],
      { title: 160, date: 10, startTime: 5, endTime: 5, notes: 2000, audience: 20 });
    const { title, date, startTime, endTime, audience } = values;
    if (!title || !date || !['studio', 'participants'].includes(audience)) throw new ClientError(400, 'Enter an event title, date, and audience.');
    ensureDate(date);
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if ((startTime && !time.test(startTime)) || (endTime && (!time.test(endTime) || !startTime || endTime <= startTime))) {
      throw new ClientError(400, 'Enter valid times, with the end after the start.');
    }
    let memberIds = [];
    if (audience === 'participants') {
      const selected = data.memberIds;
      if (!Array.isArray(selected) || !selected.length || selected.length > 50 || selected.some(id => typeof id !== 'string' || !id || id.length > 90)) {
        throw new ClientError(400, 'Choose between 1 and 50 team members.');
      }
      const retained = (current?.memberIds ?? []).map(textId);
      const members = await find('users', { $and: [{ _id: ids(selected) }, { $or: [activeAccounts, { _id: ids(retained) }] }] }, { _id: 1 });
      memberIds = members.map(row => row._id);
      if (memberIds.length !== new Set(selected).size) throw new ClientError(400, 'Choose active team members.');
    }
    changes = { ...values, memberIds };
  }
  if (!current) {
    const _id = randomUUID();
    await internalEvents.insertOne({ _id, ...changes, revision: 1 });
    return { id: _id };
  }
  const result = await internalEvents.updateOne({ _id: id, revision: current.revision }, { $set: changes, $inc: { revision: 1 } });
  if (!result.matchedCount) throw new ClientError(409, 'This event changed. Refresh the calendar before saving.');
  return { id };
}

async function calendarPeriod(query) {
  const settings = await db.collection('settings').findOne({ _id: 'studio' }, { projection: { timeZone: 1, contentStatuses: 1 } });
  const timeZone = settings?.timeZone ?? 'Asia/Kolkata';
  const today = studioDate(timeZone);
  const firstOfMonth = today.slice(0, 7) + '-01';
  const nextMonth = new Date(firstOfMonth + 'T12:00:00Z');
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const hasRange = query.has('start') || query.has('end');
  const start = hasRange ? query.get('start') : firstOfMonth;
  const end = hasRange ? query.get('end') : shiftDate(nextMonth.toISOString().slice(0, 10), -1);
  if (!start || !end) throw new ClientError(400, 'Choose a calendar date range.');
  ensureDate(start);
  ensureDate(end);
  if (end < start || (new Date(end) - new Date(start)) / 86400000 > 41) {
    throw new ClientError(400, 'Choose a calendar range of up to six weeks.');
  }
  return { today, timeZone, start, end, contentStatuses: { ...stages, ...settings?.contentStatuses } };
}

function contentEvent(row) {
  return { kind: 'content', id: textId(row._id), title: row.title, date: row.calendarOn,
    status: row.status ?? 'idea', platform: row.platform ?? '' };
}

function compareEvents(a, b) {
  return a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

export async function readClientCalendar(user, id, query) {
  const client = await loadClient(user, id);
  const period = await calendarPeriod(query);
  const clientIds = ids([client._id]);
  const projects = await find('projects', { clientId: clientIds }, { _id: 1 });
  const filter = { $or: [
    { clientId: clientIds },
    { clientId: { $in: [null, ''] }, projectId: ids(projects.map(project => project._id)) },
  ] };
  const rows = await contentForCalendar(user, { $gte: period.start, $lte: period.end }, filter);
  return { ...period, events: rows.map(contentEvent).sort(compareEvents) };
}

export async function readCalendar(user, query) {
  const period = await calendarPeriod(query);
  const range = { $gte: period.start, $lte: period.end };
  const [visibleTasks, visibleProjects, visibleTeam] = await Promise.all([taskScope(user), projectScope(user), rosterScope(user)]);
  const canManageEvents = canManageCalendar(user);
  const internalScope = canManageEvents ? {} : { $or: [{ audience: 'studio' }, { memberIds: ids([user._id]) }] };
  const [tasks, milestones, availability, followUps, internal, eventPeople, content] = await Promise.all([
    find('tasks', { $and: [visibleTasks, { dueOn: range, status: { $nin: ['archived', 'cancelled'] } }] },
      { title: 1, dueOn: 1, status: 1, clientId: 1, projectId: 1, assigneeId: 1, collaboratorIds: 1 }),
    find('projects', { $and: [visibleProjects, { 'milestones.dueOn': range, status: { $ne: 'archived' } }] },
      { title: 1, clientId: 1, managerId: 1, memberIds: 1, milestones: 1 }),
    find('users', { $and: [visibleTeam, activeAccounts, { 'teamProfile.availableOn': range }] },
      { name: 1, 'teamProfile.availableOn': 1, 'teamProfile.availability': 1 }),
    datedLeadFollowUps(user, range),
    internalEvents.find({ ...internalScope, date: range, archived: { $ne: true } }).toArray(),
    canManageEvents ? find('users', activeAccounts, { name: 1 }) : [],
    contentForCalendar(user, range),
  ]);
  const taskProjects = await find('projects', { $and: [visibleProjects, { _id: ids([...tasks, ...content].map(row => row.projectId)) }] },
    { title: 1, clientId: 1 });
  const projects = new Map([...taskProjects, ...milestones].map(row => [textId(row._id), row]));
  const clientIds = ids([...projects.values()].map(row => row.clientId).concat(tasks.filter(row => !row.projectId).map(row => row.clientId),
    content.map(row => row.clientId)));
  const teamIds = ids([...milestones.flatMap(row => [row.managerId, ...(row.memberIds ?? [])]),
    ...tasks.flatMap(row => [row.assigneeId, ...(row.collaboratorIds ?? [])]), ...availability.map(row => row._id),
    ...followUps.map(row => row.assigneeId), ...internal.flatMap(row => row.memberIds), ...content.map(row => row.assigneeId)]);
  const [clientRows, members] = await Promise.all([
    user.role === 'team-member' ? [] : find('clients', { $and: [clientScope(user), { _id: clientIds }] }, { title: 1 }),
    find('users', { $and: [visibleTeam, { _id: teamIds }] }, { name: 1 }),
  ]);
  const clientNames = new Map(clientRows.map(row => [textId(row._id), row.title]));
  const memberNames = new Map(members.map(row => [textId(row._id), row.name]));
  const clientKey = id => clientNames.has(textId(id)) ? textId(id) : '';
  const teamKeys = members => [...new Set(members.map(textId).filter(id => memberNames.has(id)))];
  const events = [
    ...tasks.map(row => {
      const project = projects.get(textId(row.projectId));
      return { kind: 'task', id: textId(row._id), date: row.dueOn, title: row.title, done: row.status === 'completed',
        project: textId(project?._id), client: clientKey(row.projectId ? project?.clientId : row.clientId),
        members: teamKeys([row.assigneeId, ...(row.collaboratorIds ?? [])]) };
    }),
    ...milestones.flatMap(row => (row.milestones ?? []).filter(item => item.dueOn >= period.start && item.dueOn <= period.end).map((item) => ({
      kind: 'milestone', id: textId(row._id) + ':' + item.id, date: item.dueOn, title: item.title, done: item.done === true,
      project: textId(row._id), client: clientKey(row.clientId), members: teamKeys([row.managerId, ...(row.memberIds ?? [])]),
    }))),
    ...availability.map(row => ({
      kind: 'availability', id: textId(row._id), title: row.name, date: row.teamProfile.availableOn,
      status: row.teamProfile.availability ?? 'available', members: [textId(row._id)],
    })),
    ...followUps.map(row => ({
      kind: 'follow-up', id: textId(row._id), title: row.title, date: row.followUpOn, members: teamKeys([row.assigneeId]),
    })),
    ...content.map(row => ({
      ...contentEvent(row),
      project: projects.has(textId(row.projectId)) ? textId(row.projectId) : '', client: clientKey(row.clientId),
      members: teamKeys([row.assigneeId]),
    })),
    ...internal.map(row => ({
      kind: 'internal', id: row._id, title: row.title, date: row.date, notes: row.notes, startTime: row.startTime, endTime: row.endTime,
      audience: row.audience, members: teamKeys(row.memberIds), ...(canManageEvents && { revision: row.revision }),
    })),
  ].sort(compareEvents);
  return { ...period, events, clients: choices(clientRows, 'title'), projects: choices([...projects.values()], 'title'),
    members: choices(members, 'name'), canManageEvents, eventPeople: choices(eventPeople, 'name') };
}
