import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, List, ListChecks, Plus, Search, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { contentUrl } from './Content.jsx';

const defaultTask = { title: '', description: '', projectId: '', clientId: '', assigneeId: '', collaboratorIds: [], status: 'to-do', priority: 'normal', startOn: '', dueOn: '', reminderOn: '', repeat: 'none' };
const focusLabels = { all: 'All tasks', assigned: 'My tasks', today: 'Due today', overdue: 'Overdue', workload: 'Workload' };
const layouts = { list: 'List', board: 'Board', calendar: 'Calendar' };
const layoutIcons = { list: List, board: ListChecks, calendar: CalendarDays };
const canManage = user => user.role !== 'team-member';
const api = id => '/api/tasks/' + encodeURIComponent(id);
const projectLink = id => '/?view=projects&project=' + encodeURIComponent(id);
const clientLink = id => '/?view=clients&client=' + encodeURIComponent(id);
const query = () => new URLSearchParams(location.search);
const openStatuses = ['backlog', 'to-do', 'in-progress', 'in-review', 'blocked'];
export const clientTasksUrl = id => '/?view=tasks&client=' + encodeURIComponent(id);
export const projectTasksUrl = id => '/?view=tasks&project=' + encodeURIComponent(id);

export function taskUrl(changes = {}) {
  const current = query();
  const params = new URLSearchParams({ view: 'tasks' });
  if (current.get('view') === 'tasks') {
    for (const key of ['focus', 'status', 'project', 'client', 'assignee', 'layout', 'month', 'q', 'page']) if (current.get(key)) params.set(key, current.get(key));
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value == null || value === '') params.delete(key);
    else params.set(key, value);
  }
  return '/?' + params;
}

function dateLabel(date, full = true) {
  return date ? new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(full && { year: 'numeric' }), timeZone: 'UTC' }) : '—';
}

async function request(url, { method, body, signal } = {}) {
  const response = await fetch(url, { method, signal, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Could not complete the request.'), { status: response.status });
  return data;
}

function useData(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request(url, { signal: controller.signal }).then(setData).catch(failure => {
      if (failure.status === 401) expired();
      if (failure.name !== 'AbortError') setError(failure.message);
    });
    return () => controller.abort();
  }, [url, expired, attempt]);
  return { data, setData, error, refresh: () => setAttempt(value => value + 1) };
}

function useAction(expired) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(url, method, body, success) {
    setBusy(true);
    setError('');
    try { success(await request(url, { method, body })); }
    catch (failure) { if (failure.status === 401) expired(); setError(failure.message); }
    finally { setBusy(false); }
  }
  return { busy, error, save };
}

function Field({ label, value, set, type = 'text', required, maxLength, inputRef }) {
  const props = { value: value ?? '', required, maxLength, onChange: event => set(event.target.value) };
  return <label className="crm-field"><span>{label}</span>{type === 'textarea' ? <textarea rows={3} {...props} /> : <input type={type} ref={inputRef} {...props} />}</label>;
}

function Actions({ action, label, cancel }) {
  return <>
    {action.error && <p role="alert" className="auth-error">{action.error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : label}</button>
      {cancel && <button className="basic-button" type="button" disabled={action.busy} onClick={cancel}>Cancel</button>}</div>
  </>;
}
function Loading({ state }) {
  return <div className="panel crm-state"><p role={state.error ? 'alert' : 'status'}>{state.error || 'Loading tasks…'}</p>
    {state.error && <button className="basic-button" onClick={state.refresh}>Try again</button>}</div>;
}
function Status({ value, labels }) {
  return <span className={'client-status' + (value === 'completed' ? ' client-status-active' : '')}>{labels[value] ?? (value === 'archived' ? 'Archived' : value)}</span>;
}

function TaskTable({ data }) {
  return <div className="crm-table-wrap" role="region" aria-label="Task table" tabIndex={0}><table className="crm-table">
    <thead><tr><th scope="col">Task</th><th scope="col">Status</th><th scope="col">Assignee</th><th scope="col">Priority</th><th scope="col">Due date</th></tr></thead>
    <tbody>{data.tasks.map(row => <tr key={row.id}>
      <td><a href={taskUrl({ task: row.id })}>{row.title}<ChevronRight size={14} aria-hidden="true" /></a>
        <small>{[row.client, row.project].filter(Boolean).join(' · ')}</small></td>
      <td><Status value={row.status} labels={data.statuses} /></td><td>{row.assignee || 'Unassigned'}</td>
      <td>{data.priorities[row.priority] ?? row.priority}</td>
      <td className={row.dueOn && row.dueOn < data.today && openStatuses.includes(row.status) ? 'lead-overdue' : undefined}>{dateLabel(row.dueOn)}</td>
    </tr>)}</tbody>
  </table></div>;
}

function TaskBoard({ data, status, expired, refresh }) {
  const [moving, setMoving] = useState(null);
  const [next, setNext] = useState('');
  const dialog = useRef(null);
  const action = useAction(expired);
  useEffect(() => {
    if (!moving) return;
    const sheet = dialog.current;
    sheet.showModal();
    return () => sheet.close();
  }, [moving]);
  const lanes = status === 'all' ? Object.entries(data.statuses) : [[status, data.statuses[status] ?? 'Archived']];
  return <>
    <div className="project-board" role="region" aria-label="Tasks by status" tabIndex={0}>
      {lanes.map(([key, title]) => {
        const rows = data.tasks.filter(row => row.status === key);
        return <section key={key} className="project-lane" aria-label={title}><h2>{title}<span>{rows.length}</span></h2>
          {rows.map(row => <article className="project-board-card" key={row.id}>
            <a href={taskUrl({ task: row.id })}><strong>{row.title}</strong></a><small>{row.assignee || 'Unassigned'}</small>
            {row.dueOn && <small>Due {dateLabel(row.dueOn, false)}</small>}
            {row.status !== 'archived' && <button className="crm-text-button" type="button" aria-label={'Move ' + row.title} onClick={() => { setNext(row.status); setMoving(row); }}>Move</button>}
          </article>)}
          {!rows.length && <p className="crm-muted">No tasks</p>}
        </section>;
      })}
    </div>
    {moving && <dialog ref={dialog} className="project-move-dialog" aria-labelledby="task-move-title" onCancel={event => {
      event.preventDefault(); if (!action.busy) setMoving(null);
    }}><h2 id="task-move-title">Move task</h2><p>{moving.title}</p>
      <form onSubmit={event => {
        event.preventDefault();
        if (moving.status === next) return setMoving(null);
        action.save(api(moving.id), 'PATCH', { action: 'status', revision: moving.revision, status: next }, () => { setMoving(null); refresh(); });
      }}>
        <ChoiceMenu label="Move to" value={next} options={data.statuses} onChange={setNext} />
        <Actions action={action} label="Move task" cancel={() => setMoving(null)} />
      </form>
    </dialog>}
  </>;
}

function shiftedMonth(month, delta) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

function Calendar({ data, month }) {
  const [chosen, choose] = useState('');
  const start = new Date(month + '-01T00:00:00Z');
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const offset = (start.getUTCDay() + 6) % 7;
  const days = Array.from({ length: end.getUTCDate() }, (_, index) => month + '-' + String(index + 1).padStart(2, '0'));
  const entries = new Map();
  for (const row of data.tasks) {
    for (const [day, label] of [[row.startOn, 'Starts'], [row.dueOn, 'Due']]) {
      if (!day?.startsWith(month + '-')) continue;
      const items = entries.get(day) ?? [];
      items.push({ ...row, label });
      entries.set(day, items);
    }
  }
  const selected = chosen || (days.includes(data.today) ? data.today : [...entries.keys()].sort()[0]) || days[0];
  return <section className="panel project-calendar">
    <div className="panel-heading"><h2>{start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2>
      <div className="crm-actions">
        <a className="icon-button" aria-label="Previous month" href={taskUrl({ month: shiftedMonth(month, -1), page: null })}><ChevronLeft size={16} /></a>
        <a className="icon-button" aria-label="Next month" href={taskUrl({ month: shiftedMonth(month, 1), page: null })}><ChevronRight size={16} /></a>
      </div>
    </div>
    <div className="project-month">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day}>{day}</span>)}
      {Array.from({ length: offset }, (_, index) => <i key={index} />)}
      {days.map(day => <button key={day} type="button" aria-label={dateLabel(day)} aria-pressed={day === selected} aria-current={day === data.today ? 'date' : undefined}
        onClick={() => choose(day)}>{Number(day.slice(-2))}{entries.has(day) && <small>{entries.get(day).length}</small>}</button>)}
    </div>
    <section className="project-calendar-events" aria-label={'Tasks on ' + dateLabel(selected)}><h3>{dateLabel(selected)}</h3>
      {entries.has(selected) ? <ul>{entries.get(selected).map(row => <li key={row.id + row.label}>
        <a href={taskUrl({ task: row.id })}>{row.title}</a><small>{row.label}</small></li>)}</ul> : <p className="crm-muted">No task dates on this day.</p>}
    </section>
  </section>;
}

function Workload({ data }) {
  return <section className="panel crm-results" aria-label="Team task workload">
    {data.workload.length ? <div className="crm-table-wrap"><table className="crm-table">
      <thead><tr><th scope="col">Team member</th><th scope="col">Assigned</th><th scope="col">Open</th><th scope="col">Completed</th><th scope="col">Overdue</th></tr></thead>
      <tbody>{data.workload.map(row => <tr key={row.id}>
        <td><a href={taskUrl({ focus: 'all', assignee: row.id, status: null, page: null })}>{row.name}</a></td>
        <td>{row.assigned}</td><td>{row.active}</td><td>{row.completed}</td><td>{row.overdue}</td>
      </tr>)}</tbody>
    </table></div> : <div className="crm-empty"><h2>No team members in this view</h2></div>}
    {!!data.workload.length && <p className="task-workload-note">Counts show task volume. Use scope, complexity, and deadlines when assigning work.</p>}
  </section>;
}

function Directory({ user, expired, openTask }) {
  const params = query();
  const focus = params.get('focus') ?? 'all';
  const status = params.get('status') ?? 'all';
  const layout = params.get('layout') ?? 'list';
  const project = params.get('project') ?? '';
  const client = params.get('client') ?? '';
  const assignee = params.get('assignee') ?? '';
  const page = params.get('page') ?? '1';
  const [draft, setDraft] = useState(params.get('q') ?? '');
  const [term, setTerm] = useState(draft);
  const [month, setMonth] = useState(params.get('month') ?? '');
  const filter = new URLSearchParams({ focus, status, q: term, page, ...(project && { project }), ...(client && { client }),
    ...(assignee && { assignee }), ...(layout === 'calendar' && month && { month }) });
  const state = useData('/api/tasks?' + filter, expired);
  const data = state.data;
  const noTasks = data?.total === 0 && focus === 'all' && status === 'all' && !term;
  useEffect(() => {
    if (layout === 'calendar' && !month && data?.today) setMonth(data.today.slice(0, 7));
  }, [layout, month, data?.today]);
  useEffect(() => {
    if (draft.trim() === term) return;
    const timer = setTimeout(() => {
      const trimmed = draft.trim();
      history.replaceState(history.state, '', taskUrl({ q: trimmed, page: null, task: query().get('task') }));
      setTerm(trimmed);
    }, 230);
    return () => clearTimeout(timer);
  }, [draft, term]);

  const create = label => <a className="action-button" href={taskUrl({ task: 'new' })} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); openTask();
  }}><Plus size={17} />{label}</a>;
  const navigate = changes => location.assign(taskUrl({ ...changes, page: null, q: draft.trim() }));
  const title = data?.contextProject ?? data?.contextClient;
  return <>
    {title && <a className="crm-back" href={data.contextProject ? projectLink(title.id) : clientLink(title.id)}><ArrowLeft size={16} /> {title.title}</a>}
    <div className="intro crm-intro"><h1>{focus === 'workload' ? 'Task workload' : !canManage(user) ? 'My tasks' : 'Tasks'}</h1>
      {canManage(user) && !noTasks && data?.contextClient?.status !== 'archived' && create('New task')}
    </div>
    {state.error || !data ? <Loading state={state} /> : <section className="lead-directory" aria-label="Task directory">
      <div className="crm-toolbar">
        <div className="crm-filters" role="group" aria-label="Task filter">
          {Object.entries(focusLabels).filter(([key]) => key !== 'workload' || canManage(user)).map(([key, label]) =>
            <a key={key} aria-current={key === focus || (key === 'assigned' && focus === 'mine') ? 'true' : undefined}
              href={taskUrl({ focus: key === 'all' ? null : key, status: null, assignee: null, page: null, q: draft.trim() })}>{label}</a>)}
        </div>
        {focus !== 'workload' && <div className="crm-filters project-view-menu" role="group" aria-label="Task view">
          {Object.entries(layouts).map(([id, label]) => {
            const Icon = layoutIcons[id];
            return <a key={id} aria-current={layout === id ? 'true' : undefined} href={taskUrl({ layout: id === 'list' ? null : id, page: null, q: draft.trim() })}><Icon size={15} />{label}</a>;
          })}
        </div>}
      </div>
      {['mine', 'assigned'].includes(focus) && <div className="task-mine-filter">
        {focus === 'mine' ? <><span>Open tasks only</span><a className="crm-simple-link" href={taskUrl({ focus: 'assigned', status: null, page: null })}>Include completed</a></> :
          <a className="crm-simple-link" href={taskUrl({ focus: 'mine', status: null, page: null })}>Show open tasks only</a>}
      </div>}
      {focus !== 'workload' && <div className="crm-toolbar lead-toolbar task-toolbar">
        <form className="crm-search" onSubmit={event => { event.preventDefault(); navigate({}); }}>
          <Search size={17} aria-hidden="true" /><input type="search" aria-label="Search tasks" placeholder="Search tasks…" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} />
          {draft && <button type="button" aria-label="Clear task search" onClick={() => setDraft('')}><X size={15} /></button>}
        </form>
        <div className="lead-filter-menu">
          <ChoiceMenu compact label="Status" value={status} options={{ all: 'Any status', ...data.statuses, archived: 'Archived' }}
            onChange={value => navigate({ status: value === 'all' ? null : value,
              ...(value === 'archived' && { focus: ['assigned', 'mine'].includes(focus) ? 'assigned' : null }),
              ...(value === 'completed' && focus === 'mine' && { focus: 'assigned' }),
            })} />
          {canManage(user) && <ChoiceMenu compact label="Assignee" value={assignee}
            options={Object.fromEntries([['', 'Anyone'], ...data.people.map(person => [person.id, person.name])])} onChange={value => navigate({ assignee: value })} />}
          {canManage(user) && !title && <ChoiceMenu compact label="Client" value="" options={Object.fromEntries([['', 'Any client'], ...data.clients.map(row => [row.id, row.title])])} onChange={value => navigate({ client: value, project: null })} />}
          {!title && !!data.projects.length && <ChoiceMenu compact label="Project" value="" options={Object.fromEntries([['', 'Any project'], ...data.projects.map(row => [row.id, row.title])])} onChange={value => navigate({ project: value, client: null })} />}
        </div>
      </div>}
      {focus === 'workload' ? <Workload data={data} /> : layout === 'calendar' && month ? <Calendar data={data} month={month} key={month} /> :
        layout === 'board' ? <TaskBoard data={data} status={status} expired={expired} refresh={state.refresh} /> :
          <section className="panel crm-results">
            {data.tasks.length ? <TaskTable data={data} /> : <div className="crm-empty">
              <div className="crm-empty-mark" aria-hidden="true"><ListChecks size={27} /></div>
              <h2>{noTasks ? 'No tasks yet' : focus === 'today' && status === 'all' && !term ? 'No tasks due today' : focus === 'overdue' && status === 'all' && !term ? 'No overdue tasks' : 'No tasks match these filters'}</h2>
              {noTasks && canManage(user) && data.contextClient?.status !== 'archived' ? create('Add your first task') : !noTasks &&
                <a className="crm-simple-link" href={taskUrl({ focus: null, status: null, assignee: null, q: null, page: null })}>Clear filters</a>}
            </div>}
          </section>}
      {focus !== 'workload' && (data.total > data.pageSize || data.page > 1) && <div className="crm-pagination"><span>Page {data.page} · {data.total} tasks</span>
        <div>{data.page > 1 && <a href={taskUrl({ page: data.page - 1 })} aria-label="Previous page"><ChevronLeft size={16} /></a>}
          {data.page * data.pageSize < data.total && <a href={taskUrl({ page: data.page + 1 })} aria-label="Next page"><ChevronRight size={16} /></a>}</div>
      </div>}
    </section>}
  </>;
}

function TaskFields({ draft, set, data, quick, focus }) {
  const change = key => value => set(previous => ({ ...previous, [key]: value }));
  const people = Object.fromEntries([['', 'Unassigned'], ...data.people.map(person => [person.id, person.name])]);
  if (draft.assigneeId && !people[draft.assigneeId]) people[draft.assigneeId] = draft.assignee || 'Current assignee';
  const projectOptions = Object.fromEntries([['', 'No project'], ...data.projects.map(row => [row.id, row.title])]);
  if (draft.projectId && !projectOptions[draft.projectId]) projectOptions[draft.projectId] = draft.project || 'Current project';
  const clientOptions = Object.fromEntries([['', 'Internal task'], ...data.clients.map(row => [row.id, row.title])]);
  if (draft.clientId && !clientOptions[draft.clientId]) clientOptions[draft.clientId] = draft.client || 'Current client';
  const details = <>
    <div className="crm-form-grid">
      <ChoiceMenu label="Status" value={draft.status} options={data.statuses} onChange={change('status')} />
      <ChoiceMenu label="Priority" value={draft.priority} options={data.priorities} onChange={change('priority')} />
      <Field label="Start date" value={draft.startOn} set={change('startOn')} type="date" />
      <Field label="Remind assignee on" value={draft.reminderOn} set={change('reminderOn')} type="date" />
      <ChoiceMenu label="Repeat" value={draft.repeat} options={{ none: 'One-time', weekly: 'Weekly', monthly: 'Monthly' }} onChange={change('repeat')} />
    </div>
    <Field label="Description" value={draft.description} set={change('description')} type="textarea" maxLength={6000} />
    {!quick && !!data.people.length && <fieldset><legend>Collaborators</legend><div className="project-members">{data.people.filter(person => person.id !== draft.assigneeId).map(person =>
      <label key={person.id}><input type="checkbox" checked={draft.collaboratorIds.includes(person.id)} onChange={event => change('collaboratorIds')(
        event.target.checked ? [...draft.collaboratorIds, person.id] : draft.collaboratorIds.filter(id => id !== person.id))} />{person.name}</label>
    )}</div></fieldset>}
  </>;
  return <>
    <Field label="Task title" value={draft.title} set={change('title')} maxLength={160} inputRef={focus} required />
    <ChoiceMenu label="Project" value={draft.projectId} options={projectOptions} onChange={projectId => set(previous => ({
      ...previous, projectId, clientId: projectId ? data.projects.find(row => row.id === projectId)?.clientId ?? '' : '',
    }))} />
    {!draft.projectId && <ChoiceMenu label="Client" value={draft.clientId} options={clientOptions} onChange={change('clientId')} />}
    <div className="crm-form-grid"><ChoiceMenu label="Assignee" value={draft.assigneeId} options={people} onChange={change('assigneeId')} />
      <Field label="Due date" value={draft.dueOn} set={change('dueOn')} type="date" required={draft.repeat !== 'none'} /></div>
    {quick ? <details className="crm-form-details"><summary>More details</summary><div className="project-extra-fields">{details}</div></details> : details}
  </>;
}

function NewTask({ expired, close, focusFilter, today }) {
  const params = query();
  const context = new URLSearchParams();
  for (const key of ['client', 'project']) if (params.get(key)) context.set(key, params.get(key));
  const state = useData('/api/tasks/options?' + context, expired);
  const action = useAction(expired);
  const dialog = useRef(null);
  const focus = useRef(null);
  const [draft, setDraft] = useState(() => ({ ...defaultTask, projectId: params.get('project') ?? '', clientId: params.get('client') ?? '',
    dueOn: focusFilter === 'today' ? today ?? '' : '',
  }));
  useEffect(() => { const element = dialog.current; element.showModal(); return () => element.close(); }, []);
  useEffect(() => { if (state.data) focus.current?.focus(); }, [state.data]);
  useEffect(() => {
    if (focusFilter === 'today' && !today && state.data?.today) setDraft(previous => ({ ...previous, dueOn: previous.dueOn || state.data.today }));
  }, [focusFilter, today, state.data]);

  return <dialog className="client-sheet" ref={dialog} aria-labelledby="new-task-title" onCancel={event => { event.preventDefault(); if (!action.busy) close(); }}>
    <header className="client-sheet-heading"><div className="client-sheet-icon"><ListChecks size={23} /></div>
      <button className="icon-button" type="button" aria-label="Close new task" disabled={action.busy} onClick={close}><X size={18} /></button><h2 id="new-task-title">New task</h2></header>
    {!state.data ? <Loading state={state} /> : <form className="client-sheet-form" onSubmit={event => {
      event.preventDefault();
      action.save('/api/tasks', 'POST', draft, result => location.replace(taskUrl({ task: result.id })));
    }}><div className="client-sheet-fields"><TaskFields draft={draft} set={setDraft} data={state.data} quick focus={focus} /></div>
      <footer className="client-sheet-footer"><Actions action={action} label="Create task" cancel={close} /></footer>
    </form>}
  </dialog>;
}

function TaskEdit({ data, expired, saved, cancel }) {
  const [draft, setDraft] = useState(() => ({ ...defaultTask, ...data.task }));
  const action = useAction(expired);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    const profile = Object.fromEntries(Object.keys(defaultTask).map(key => [key, draft[key]]));
    action.save(api(draft.id), 'PATCH', { ...profile, action: 'profile', revision: draft.revision }, saved);
  }}><TaskFields draft={draft} set={setDraft} data={data} /><Actions action={action} label="Save task" cancel={cancel} /></form>;
}

function Overview({ data }) {
  const row = data.task;
  const entries = [
    ['Project', row.project && (row.canOpenProject ? <a className="crm-simple-link" href={projectLink(row.projectId)}>{row.project}</a> : row.project)],
    ['Client', row.client && (row.canOpenClient ? <a className="crm-simple-link" href={clientLink(row.clientId)}>{row.client}</a> : row.client)],
    ['Assignee', row.assignee || 'Unassigned'], ['Collaborators', row.collaborators.join(', ')], ['Created by', row.createdBy],
    ['Priority', data.priorities[row.priority] ?? row.priority], ['Start date', row.startOn && dateLabel(row.startOn)],
    ['Due date', row.dueOn && dateLabel(row.dueOn)], ['Assignee reminder', row.reminderOn && dateLabel(row.reminderOn)],
    ['Schedule', row.repeat === 'weekly' ? 'Weekly' : row.repeat === 'monthly' ? 'Monthly' : 'One-time'],
  ];
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Task details</h2><dl className="crm-details">{entries.filter(([, value]) => value).map(([key, value]) =>
      <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></section>
    <section className="panel"><h2>Description</h2>{row.description ? <p className="task-description">{row.description}</p> : <p className="crm-muted">No description yet.</p>}</section>
    {!!row.linkedContent?.length && <section className="panel"><h2>Linked content</h2><ul className="record-list">
      {row.linkedContent.map(item => <li key={item.id}><a className="task-record-link" href={contentUrl(item.id)}>{item.title}<ChevronRight size={16} /></a></li>)}
    </ul></section>}
  </div>;
}

function Plan({ row, expired, saved, editable }) {
  const [done, setDone] = useState(() => row.subtasks.filter(item => item.done).map(item => item.id));
  const action = useAction(expired);
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <form className="panel crm-section" onSubmit={event => {
      event.preventDefault();
      action.save(api(row.id), 'PATCH', { action: 'subtasks-progress', revision: row.revision, doneIds: done }, saved);
    }}>
      <h2>Subtasks</h2>
      {row.subtasks.length ? <ul className="crm-checklist">{row.subtasks.map(item => <li key={item.id}><label className="crm-check-label">
        <input type="checkbox" checked={done.includes(item.id)} disabled={!editable} onChange={event => setDone(previous =>
          event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{item.title}</label></li>)}</ul> : <p className="crm-muted">No subtasks yet.</p>}
      {editable && !!row.subtasks.length && <Actions action={action} label="Save progress" />}
    </form>
    <section className="panel crm-section"><h2>File links</h2>
      {row.attachments.length ? <ul className="project-checkpoints">{row.attachments.map(item => <li key={item.id}>
        {/^https?:\/\//i.test(item.url) ? <a className="crm-simple-link" href={item.url} target="_blank" rel="noreferrer">{item.title}</a> : item.title}
      </li>)}</ul> : <p className="crm-muted">No file links yet.</p>}
    </section>
  </div>;
}

function PlanEdit({ row, expired, saved, cancel }) {
  const [draft, setDraft] = useState({ subtasks: row.subtasks, attachments: row.attachments });
  const action = useAction(expired);
  const change = (key, id, patch) => setDraft(previous => ({
    ...previous, [key]: previous[key].map(item => item.id === id ? { ...item, ...patch } : item),
  }));
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault(); action.save(api(row.id), 'PATCH', { action: 'plan', revision: row.revision, ...draft }, saved);
  }}>{[['subtasks', 'Subtasks', 'Add subtask'], ['attachments', 'File links', 'Add file link']].map(([key, label, add]) =>
    <fieldset key={key}><legend>{label}</legend>
      {draft[key].map(item => <div className="project-plan-row" key={item.id}>
        <Field label="Name" value={item.title} set={title => change(key, item.id, { title })} maxLength={160} required />
        {key === 'attachments' ? <Field label="URL" value={item.url} set={url => change(key, item.id, { url })} maxLength={500} required /> :
          <label className="lead-reminder"><input type="checkbox" checked={item.done} onChange={event => change(key, item.id, { done: event.target.checked })} />Done</label>}
        <button className="icon-button" type="button" aria-label={'Remove ' + (item.title || label)} onClick={() => setDraft(previous => ({
          ...previous, [key]: previous[key].filter(row => row.id !== item.id),
        }))}><X size={15} /></button>
      </div>)}
      <button className="basic-button" type="button" onClick={() => setDraft(previous => ({
        ...previous, [key]: [...previous[key], { id: crypto.randomUUID(), title: '', url: '', done: false }],
      }))}><Plus size={15} /> {add}</button>
    </fieldset>
  )}<Actions action={action} label="Save plan" cancel={cancel} /></form>;
}

function Dependencies({ data, editable, expired, saved }) {
  const row = data.task;
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState(() => row.dependencies.map(item => item.id).filter(Boolean));
  const action = useAction(expired);
  const candidates = new Map(data.candidates.map(item => [item.id, item]));
  for (const item of row.dependencies) if (item.id && !candidates.has(item.id)) candidates.set(item.id, item);
  const canEdit = editable && row.dependencies.every(item => item.id);
  return <section className="panel crm-section">
    <div className="panel-heading"><div><h2>Prerequisite tasks</h2><p>These tasks must finish before this task starts.</p></div>
      {canEdit && !editing && <button className="basic-button" type="button" onClick={() => setEditing(true)}>Edit dependencies</button>}
    </div>
    {editing ? <form className="lead-log-form" onSubmit={event => {
      event.preventDefault();
      action.save(api(row.id) + '/dependencies', 'PATCH', { beforeIds: chosen, revision: row.revision }, result => { setEditing(false); saved(result); });
    }}>
      {candidates.size ? <div className="project-members">{[...candidates.values()].map(item => <label key={item.id}>
        <input type="checkbox" checked={chosen.includes(item.id)} onChange={event => setChosen(previous =>
          event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{item.title}
      </label>)}</div> : <p className="crm-muted">No other tasks in this project or client.</p>}
      <Actions action={action} label="Save dependencies" cancel={() => {
        setChosen(row.dependencies.map(item => item.id).filter(Boolean)); setEditing(false);
      }} />
    </form> : row.dependencies.length ? <ul className="project-checkpoints">{row.dependencies.map((item, index) => <li key={item.id || index}>
      {item.id ? <a className="crm-simple-link" href={taskUrl({ task: item.id })}>{item.title}</a> : <strong>{item.title}</strong>}
      <small>{item.done ? 'Completed' : 'Waiting'}</small>
    </li>)}</ul> : <p className="crm-muted">No prerequisites.</p>}
  </section>;
}

function Activity({ data, expired, saved, editable }) {
  const row = data.task;
  const [note, setNote] = useState('');
  const [mentions, setMentions] = useState([]);
  const action = useAction(expired);
  const names = new Map(data.mentionable.map(person => [person.id, person.name]));
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Comments</h2>
      {editable && <form className="lead-log-form" onSubmit={event => {
        event.preventDefault();
        action.save(api(row.id), 'PATCH', { action: 'comment', revision: row.revision, note, mentions }, result => {
          setNote(''); setMentions([]); saved(result, 'Comment added.');
        });
      }}>
        <Field label="Comment" value={note} set={setNote} type="textarea" maxLength={2500} required />
        {!!data.mentionable.length && <details className="crm-form-details"><summary>Mention a teammate</summary>
          <div className="project-members">{data.mentionable.map(person => <label key={person.id}>
            <input type="checkbox" checked={mentions.includes(person.id)} onChange={event => setMentions(previous => event.target.checked ?
              [...previous, person.id] : previous.filter(id => id !== person.id))} />{person.name}
          </label>)}</div>
        </details>}
        <Actions action={action} label="Add comment" />
      </form>}
      <ul className="crm-activity">{row.comments.map(entry => <li key={entry.id}><strong>{entry.actor}</strong>
        <small>{new Date(entry.at).toLocaleDateString('en-GB')}</small><p>{entry.note}</p>
        {!!entry.mentions?.length && <small>{entry.mentions.map(id => names.get(id)).filter(Boolean).map(name => '@' + name).join(' · ')}</small>}
      </li>)}</ul>
    </section>
    <section className="panel"><h2>Activity history</h2>
      {row.activity.length ? <ul className="crm-activity">{row.activity.map(entry => <li key={entry.id}><strong>{entry.title}</strong>
        <small>{entry.actor} · {new Date(entry.at).toLocaleDateString('en-GB')}</small></li>)}</ul> : <p className="crm-muted">No activity recorded.</p>}
    </section>
  </div>;
}

function Workspace({ id, user, expired }) {
  const state = useData(api(id), expired);
  const action = useAction(expired);
  const schedule = useAction(expired);
  const [tab, setTab] = useState('overview');
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [notice, setNotice] = useState('');
  const data = state.data;
  const row = data?.task;
  if (!row) return <><a className="crm-back" href={taskUrl()}><ArrowLeft size={16} /> Tasks</a><Loading state={state} /></>;
  const archived = row.status === 'archived';
  function saved(result, message = 'Changes saved.') {
    state.setData(result); setEditing(false); setArchiving(false); setNotice(message);
  }
  function archive() {
    action.save(api(id), 'PATCH', { action: archived ? 'restore' : 'archive', revision: row.revision },
      result => saved(result, archived ? 'Task restored.' : 'Task archived.'));
  }
  return <>
    <a className="crm-back" href={taskUrl()}><ArrowLeft size={16} /> Tasks</a>
    <div className="intro crm-intro"><div><h1>{row.title}</h1><div className="crm-profile-status"><Status value={row.status} labels={data.statuses} /></div></div>
      {canManage(user) && !editing && <div className="crm-actions">
        {!archived && ['overview', 'plan'].includes(tab) && <button className="action-button" onClick={() => setEditing(true)}>{tab === 'overview' ? 'Edit task' : 'Edit plan'}</button>}
        <button className="basic-button" onClick={() => setArchiving(value => !value)}>{archived ? 'Restore task' : 'Archive task'}</button>
      </div>}
    </div>
    {!archived && !editing && <div className="lead-workspace-toolbar project-toolbar">
      <ChoiceMenu compact label="Status" value={row.status} options={data.statuses} onChange={status => {
        if (status !== row.status && !action.busy) action.save(api(id), 'PATCH', { action: 'status', revision: row.revision, status }, saved);
      }} />
      {canManage(user) && row.repeat !== 'none' && <button className="basic-button" disabled={schedule.busy} onClick={() => {
        schedule.save(api(id) + '/next', 'POST', {}, result => location.assign(taskUrl({ task: result.id })));
      }}>{schedule.busy ? 'Opening next task…' : 'Generate next task'}</button>}
    </div>}
    {archiving && <form className="panel crm-archive" onSubmit={event => { event.preventDefault(); archive(); }}>
      <h2>{archived ? 'Restore this task?' : 'Archive this task?'}</h2>
      <p>{archived ? 'The task returns to its previous status.' : 'The task moves to the Archived filter.'}</p>
      <Actions action={action} label={archived ? 'Restore task' : 'Archive task'} cancel={() => setArchiving(false)} />
    </form>}
    {!archiving && !!action.error && <p className="auth-error" role="alert">{action.error}</p>}
    {!!schedule.error && <p className="auth-error" role="alert">{schedule.error}</p>}
    {!!notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    <nav className="crm-tabs" aria-label="Task workspace">{Object.entries({ overview: 'Overview', plan: 'Subtasks & files', dependencies: 'Dependencies', activity: 'Activity' }).map(([key, label]) =>
      <button key={key} type="button" disabled={editing} aria-current={tab === key ? 'page' : undefined} onClick={() => { setTab(key); setNotice(''); }}>{label}</button>)}</nav>
    {tab === 'overview' && (editing ? <TaskEdit data={data} expired={expired} saved={saved} cancel={() => setEditing(false)} /> : <Overview data={data} />)}
    {tab === 'plan' && (editing ? <PlanEdit row={row} expired={expired} saved={saved} cancel={() => setEditing(false)} /> : <Plan row={row} key={row.revision} expired={expired} saved={saved} editable={!archived} />)}
    {tab === 'dependencies' && <Dependencies key={row.revision} data={data} editable={!archived && canManage(user)} expired={expired} saved={saved} />}
    {tab === 'activity' && <Activity data={data} expired={expired} saved={saved} editable={!archived} />}
  </>;
}

export function Tasks({ user, expired, today }) {
  const [id, setId] = useState(() => query().get('task'));
  useEffect(() => {
    const change = () => setId(query().get('task'));
    window.addEventListener('popstate', change);
    return () => window.removeEventListener('popstate', change);
  }, []);
  function open() { history.pushState({ taskSheet: true }, '', taskUrl({ task: 'new' })); setId('new'); }
  function close() {
    if (history.state?.taskSheet) history.back();
    else { history.replaceState(null, '', taskUrl()); setId(null); }
  }
  if (id && id !== 'new') return <Workspace id={id} user={user} expired={expired} />;
  return <><Directory user={user} expired={expired} openTask={open} />
    {id === 'new' && canManage(user) && <NewTask expired={expired} close={close} focusFilter={query().get('focus')} today={today} />}
  </>;
}
