import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BriefcaseBusiness, CalendarDays, ChevronLeft, ChevronRight, List, ListChecks, Plus, Search, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { projectTasksUrl } from './Tasks.jsx';

const statusFilters = { all: 'All projects', active: 'Active', planning: 'Planning', 'not-started': 'Not started', 'in-progress': 'In progress', 'on-hold': 'On hold', 'under-review': 'Under review', completed: 'Completed', cancelled: 'Cancelled' };
const views = { list: 'List', board: 'Board', calendar: 'Calendar' };
const viewIcons = { list: List, board: BriefcaseBusiness, calendar: CalendarDays };
const initialProfile = { title: '', description: '', scope: '', type: 'one-time', typeLabel: '', clientId: '', managerId: '', memberIds: [], status: 'planning', priority: 'normal', recurrence: 'none', startOn: '', dueOn: '', templateId: '' };
const canPlan = user => user.role !== 'team-member';
const isAdmin = user => ['admin', 'super-admin'].includes(user.role);
const canFinance = user => user.role === 'super-admin';
const currencyText = (amount, currency) => amount == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount / 100);
const urlParams = () => new URLSearchParams(window.location.search);

export const activeProjectsUrl = '/?view=projects&status=active';
export const clientProjectsUrl = id => '/?view=projects&client=' + encodeURIComponent(id);

function projectUrl(patch = {}) {
  const params = new URLSearchParams({ view: 'projects' });
  const current = urlParams();
  if (current.get('view') === 'projects') {
    for (const key of ['client', 'status', 'q', 'page', 'layout', 'month']) if (current.get(key)) params.set(key, current.get(key));
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value == null || value === '') params.delete(key);
    else params.set(key, value);
  }
  return '/?' + params;
}

const projectPath = id => '/api/projects/' + encodeURIComponent(id);
const clientUrl = id => '/?view=clients&client=' + encodeURIComponent(id);

function dateLabel(value) {
  if (!value) return '—';
  return new Date(value + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

async function request(url, { method, body, signal } = {}) {
  const result = await fetch(url, { method, signal, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await result.json();
  if (!result.ok) throw Object.assign(new Error(data.error || 'Could not complete the request.'), { code: result.status });
  return data;
}

function useProjectData(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request(url, { signal: controller.signal }).then(setData).catch(failure => {
      if (failure.code === 401) expired();
      if (failure.name !== 'AbortError') setError(failure.message);
    });
    return () => controller.abort();
  }, [url, expired, attempt]);
  return { data, setData, error, retry: () => setAttempt(value => value + 1) };
}

function useAction(expired) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(url, method, body, success) {
    setBusy(true);
    setError('');
    try { success(await request(url, { method, body })); }
    catch (failure) {
      if (failure.code === 401) expired();
      setError(failure.message);
    } finally { setBusy(false); }
  }
  return { busy, error, save };
}

function Status({ value }) {
  const emphasis = ['in-progress', 'under-review', 'completed'].includes(value);
  return <span className={'client-status' + (emphasis ? ' client-status-active' : '')}>{statusFilters[value] ?? value}</span>;
}

function Loading({ state }) {
  return <div className="panel crm-state"><p role={state.error ? 'alert' : 'status'}>{state.error || 'Loading projects…'}</p>
    {state.error && <button className="basic-button" onClick={state.retry}>Try again</button>}</div>;
}

function Field({ label, value, set, type = 'text', required, maxLength = 4000, inputRef }) {
  const props = { value: value ?? '', required, onChange: event => set(event.target.value) };
  return <label className="crm-field"><span>{label}</span>
    {type === 'textarea' ? <textarea rows={3} maxLength={maxLength} {...props} /> :
      <input type={type} maxLength={maxLength} ref={inputRef} {...props} {...(type === 'number' && { min: 0, max: 1000000000, step: 0.01 })} />}
  </label>;
}

function Actions({ action, label, cancel }) {
  return <>
    {action.error && <p role="alert" className="auth-error">{action.error}</p>}
    <div className="crm-actions">
      <button className="action-button" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : label}</button>
      {cancel && <button className="basic-button" type="button" disabled={action.busy} onClick={cancel}>Cancel</button>}
    </div>
  </>;
}

function projectName(row, config) {
  return row.type === 'other' ? row.typeLabel || config.types.other : config.types[row.type] ?? row.type;
}

function projectTypeOptions(data, current) {
  const available = data.availableTypes ?? data.types;
  return current && !Object.hasOwn(available, current) && Object.hasOwn(data.types, current)
    ? { ...available, [current]: data.types[current] + ' (archived)' } : available;
}

function periodLabel(value) {
  return value ? new Date(value + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
}

function DirectoryTable({ data }) {
  return <div className="crm-table-wrap" role="region" aria-label="Project table" tabIndex={0}>
    <table className="crm-table"><thead><tr>
      <th scope="col">Project</th><th scope="col">Status</th><th scope="col">Client</th><th scope="col">Manager</th><th scope="col">Priority</th><th scope="col">Deadline</th>
    </tr></thead><tbody>{data.projects.map(row => <tr key={row.id}>
      <td><a href={projectUrl({ project: row.id })}>{row.title}<ChevronRight size={14} aria-hidden="true" /></a><small>{[projectName(row, data), periodLabel(row.period)].filter(Boolean).join(' · ')}</small></td>
      <td><Status value={row.status} /></td><td>{row.client || 'Internal'}</td><td>{row.manager || 'Unassigned'}</td>
      <td>{data.priorities[row.priority] ?? row.priority}</td><td>{dateLabel(row.dueOn)}</td>
    </tr>)}</tbody></table>
  </div>;
}

function BoardMove({ project, statuses, expired, saved, close }) {
  const [status, setStatus] = useState(project.status);
  const sheet = useRef(null);
  const action = useAction(expired);
  useEffect(() => {
    const element = sheet.current;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={sheet} className="project-move-dialog" aria-labelledby="board-move-title" onCancel={event => {
    event.preventDefault();
    if (!action.busy) close();
  }}>
    <h2 id="board-move-title">Move project</h2><p>{project.title}</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (status === project.status) return close();
      action.save(projectPath(project.id), 'PATCH', { action: 'status', revision: project.revision, status }, saved);
    }}>
      <ChoiceMenu label="Move to" value={status} options={statuses} onChange={setStatus} />
      <Actions action={action} label="Move project" cancel={close} />
    </form>
  </dialog>;
}

function Board({ data, status, user, expired, reload }) {
  const [moving, setMoving] = useState(null);
  const columns = Object.entries(data.statuses).filter(([id]) => status === 'all' || (status === 'active'
    ? ['planning', 'not-started', 'in-progress', 'under-review'].includes(id) : status === id));
  return <><div className="project-board" role="region" aria-label="Projects by status" tabIndex={0}>
    {columns.map(([id, label]) => {
      const rows = data.projects.filter(project => project.status === id);
      return <section className="project-lane" key={id} aria-label={label}>
        <h2>{label}<span>{rows.length}</span></h2>
        {rows.map(project => <article className="project-board-card" key={project.id}>
          <a href={projectUrl({ project: project.id })}><strong>{project.title}</strong></a><small>{[project.client || 'Internal', periodLabel(project.period)].filter(Boolean).join(' · ')}</small>
          {!!project.dueOn && <small>Due {dateLabel(project.dueOn)}</small>}
          {canPlan(user) && <button type="button" className="crm-text-button" aria-label={'Move ' + project.title} onClick={() => setMoving(project)}>Move</button>}
        </article>)}
        {!rows.length && <p className="crm-muted">No projects</p>}
      </section>;
    })}
  </div>{moving && <BoardMove project={moving} statuses={data.statuses} expired={expired}
    close={() => setMoving(null)} saved={() => { setMoving(null); reload(); }} />}</>;
}

function shiftMonth(value, offset) {
  const date = new Date(value + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

function Calendar({ data, month }) {
  const [selected, setSelected] = useState('');
  const start = new Date(month + '-01T00:00:00Z');
  const monthTitle = start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const offset = (start.getUTCDay() + 6) % 7;
  const last = new Date(start);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const days = Array.from({ length: last.getUTCDate() }, (_, index) => month + '-' + String(index + 1).padStart(2, '0'));
  const events = new Map();
  for (const row of data.projects) {
    const entries = [
      { date: row.startOn, title: row.title, type: 'Starts' }, { date: row.dueOn, title: row.title, type: 'Project due' },
      ...row.milestones.map(item => ({ date: item.dueOn, title: item.title, type: 'Milestone' })),
      ...row.deliverables.map(item => ({ date: item.dueOn, title: item.title, type: 'Deliverable' })),
    ];
    for (const entry of entries) {
      if (!entry.date?.startsWith(month + '-')) continue;
      const list = events.get(entry.date) ?? [];
      list.push({ ...entry, project: row.id });
      events.set(entry.date, list);
    }
  }
  const display = selected || (days.includes(data.today) ? data.today : [...events.keys()].sort()[0]) || days[0];
  return <section className="panel project-calendar">
    <div className="panel-heading"><h2>{monthTitle}</h2><div className="crm-actions">
      <a className="icon-button" aria-label="Previous month" href={projectUrl({ month: shiftMonth(month, -1), page: null })}><ChevronLeft size={16} /></a>
      <a className="icon-button" aria-label="Next month" href={projectUrl({ month: shiftMonth(month, 1), page: null })}><ChevronRight size={16} /></a>
    </div></div>
    <div className="project-month">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day}>{day}</span>)}
      {Array.from({ length: offset }, (_, index) => <i key={index} />)}
      {days.map(day => <button key={day} aria-label={dateLabel(day) + (events.has(day) ? ', ' + events.get(day).length + ' events' : '')}
        aria-current={day === data.today ? 'date' : undefined} aria-pressed={day === display} onClick={() => setSelected(day)}>
        {Number(day.slice(-2))}{events.has(day) && <small>{events.get(day).length}</small>}
      </button>)}
    </div>
    <section className="project-calendar-events" aria-label={'Events for ' + dateLabel(display)}>
      <h3>{dateLabel(display)}</h3>
      {events.has(display) ? <ul>{events.get(display).map((event, index) => <li key={index}>
        <a href={projectUrl({ project: event.project })}>{event.title}</a><small>{event.type}</small>
      </li>)}</ul> : <p className="crm-muted">No project dates on this day.</p>}
    </section>
  </section>;
}

function Directory({ user, expired, openSheet }) {
  const params = urlParams();
  const status = params.get('status') ?? 'all';
  const layout = Object.hasOwn(views, params.get('layout')) ? params.get('layout') : 'list';
  const initialMonth = params.get('month') || '';
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [filter, setFilter] = useState(query);
  const [page, setPage] = useState(params.get('page') ?? '1');
  const [month, setMonth] = useState(initialMonth);
  const client = params.get('client') ?? '';
  const requestParams = new URLSearchParams({ status, q: filter, page, ...(client && { client }), ...(layout === 'calendar' && month && { month }) });
  const state = useProjectData('/api/projects?' + requestParams, expired);
  const data = state.data;
  const empty = data?.total === 0 && !filter && status === 'all' && layout === 'list' && Number(page) === 1;
  const newButton = label => <a className="action-button" href={projectUrl({ project: 'new' })} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openSheet();
  }}><Plus size={17} /> {label}</a>;

  useEffect(() => {
    if (layout === 'calendar' && !month && data?.today) setMonth(data.today.slice(0, 7));
  }, [layout, month, data?.today]);

  function submitSearch(event) {
    event.preventDefault();
    applySearch(query.trim());
  }

  function applySearch(trimmed) {
    const sheet = urlParams().get('project');
    history.replaceState(history.state, '', projectUrl({ q: trimmed, page: null, project: sheet }));
    setPage('1');
    setFilter(trimmed);
  }

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === filter) return;
    const timer = setTimeout(() => applySearch(trimmed), 240);
    return () => clearTimeout(timer);
  }, [query, filter]);

  return <>
    {data?.client && <a className="crm-back" href={clientUrl(data.client.id)}><ArrowLeft size={16} /> {data.client.title}</a>}
    <div className="intro crm-intro">
      <h1>{!canPlan(user) ? 'My projects' : 'Projects'}</h1>
      <div className="crm-actions">
        {isAdmin(user) && <a className="basic-button" href={projectUrl({ project: 'templates' })}>Project settings</a>}
        {canPlan(user) && !empty && data?.client?.status !== 'archived' && newButton('New project')}
      </div>
    </div>
    {state.error || !data ? <Loading state={state} /> : <section className="lead-directory" aria-label="Project directory">
      <div className="crm-toolbar">
        <div className="crm-filters" role="group" aria-label="Project status">
          {['all', 'active', 'on-hold', 'completed', 'cancelled'].map(value =>
            <a key={value} href={projectUrl({ status: value === 'all' ? null : value, page: null })} aria-current={status === value ? 'true' : undefined}>{statusFilters[value]}</a>)}
        </div>
        <div className="crm-filters project-view-menu" role="group" aria-label="Project view">
          {Object.entries(views).map(([id, label]) => {
            const Icon = viewIcons[id];
            return <a key={id} aria-current={layout === id ? 'true' : undefined} href={projectUrl({ layout: id === 'list' ? null : id, page: null })}><Icon size={15} />{label}</a>;
          })}
        </div>
      </div>
      <div className="crm-toolbar lead-toolbar">
        <form className="crm-search" role="search" onSubmit={submitSearch}><Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search projects" placeholder="Search projects…" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} />
        </form>
        <ChoiceMenu compact label="Status" value={status} options={statusFilters} onChange={value => location.assign(projectUrl({ status: value === 'all' ? null : value, q: query.trim(), page: null }))} />
        {!!filter && <a className="crm-simple-link" href={projectUrl({ q: null, page: null })}>Clear search</a>}
      </div>
      {layout === 'calendar' && month ? <Calendar key={month} data={data} month={month} /> :
        layout === 'board' ? <Board data={data} status={status} user={user} expired={expired} reload={state.retry} /> :
        <div className="panel crm-results">
          {data.projects.length ? <DirectoryTable data={data} /> : <div className="crm-empty">
            <div className="crm-empty-mark" aria-hidden="true"><BriefcaseBusiness size={26} /></div>
            <h2>{empty ? 'No projects yet' : 'No projects match these filters'}</h2>
            {empty && canPlan(user) && data.client?.status !== 'archived' ? newButton('Add your first project') : !empty &&
              <a className="crm-simple-link" href={projectUrl({ status: null, q: null, page: null })}>Clear filters</a>}
          </div>}
        </div>}
      {(data.total > data.pageSize || data.page > 1) && <div className="crm-pagination"><span>Page {data.page} · {data.total} projects</span><div>
        {data.page > 1 && <a href={projectUrl({ page: data.page - 1 })} aria-label="Previous page"><ChevronLeft size={16} /></a>}
        {data.page * data.pageSize < data.total && <a href={projectUrl({ page: data.page + 1 })} aria-label="Next page"><ChevronRight size={16} /></a>}
      </div></div>}
    </section>}
  </>;
}

function ProjectFields({ draft, set, data, user, quick, focus }) {
  const setField = key => value => set(previous => ({ ...previous, [key]: value }));
  const clientOptions = Object.fromEntries([['', 'Internal project'], ...data.clients.map(row => [row.id, row.title])]);
  if (draft.clientId && !clientOptions[draft.clientId] && draft.client) clientOptions[draft.clientId] = draft.client;
  const managerOptions = Object.fromEntries([['', 'Unassigned'], ...data.people.filter(row => row.role === 'manager').map(row => [row.id, row.name])]);
  const client = data.clients.find(row => row.id === draft.clientId);
  const planningFields = <>
    <div className="crm-form-grid">
      <ChoiceMenu label="Project type" value={draft.type} options={projectTypeOptions(data, draft.type)} onChange={setField('type')} />
      <ChoiceMenu label="Status" value={draft.status} options={data.statuses} onChange={setField('status')} />
      {draft.type === 'other' && <Field label="Custom type name" value={draft.typeLabel} set={setField('typeLabel')} maxLength={80} />}
      <Field label="Start date" value={draft.startOn} set={setField('startOn')} type="date" required={draft.recurrence === 'monthly'} />
      <Field label="Deadline" value={draft.dueOn} set={setField('dueOn')} type="date" />
      <ChoiceMenu label="Priority" value={draft.priority} options={data.priorities} onChange={setField('priority')} />
      <ChoiceMenu label="Repeat" value={draft.recurrence} options={{ none: 'One-time', monthly: 'Monthly' }} onChange={setField('recurrence')} />
      {!quick && isAdmin(user) && <ChoiceMenu label="Project manager" value={draft.managerId} options={managerOptions} onChange={setField('managerId')} />}
    </div>
    {!quick && <Field label="Description" value={draft.description} set={setField('description')} type="textarea" />}
    <Field label="Scope" value={draft.scope} set={setField('scope')} type="textarea" />
    {client?.packageScope && <button className="crm-text-button" type="button" onClick={() => setField('scope')(client.packageScope)}>Use client package scope</button>}
  </>;
  return <>
    <Field label="Project name" value={draft.title} set={setField('title')} maxLength={160} required inputRef={focus} />
    <ChoiceMenu label="Client" value={draft.clientId} options={clientOptions} onChange={setField('clientId')} />
    {quick && <ChoiceMenu label="Template" value={draft.templateId} options={Object.fromEntries([['', 'Start from scratch'], ...data.templates.filter(template => Object.hasOwn(data.availableTypes, template.type)).map(template => [template.id, template.title])])}
      onChange={id => set(previous => {
        const template = data.templates.find(row => row.id === id);
        const prior = data.templates.find(row => row.id === previous.templateId);
        const scope = !previous.scope || previous.scope === prior?.scope ? template?.scope ?? '' : previous.scope;
        return { ...previous, templateId: id, scope, ...(template && { type: template.type }) };
      })} />}
    {quick ? <details className="crm-form-details">
      <summary>Planning details</summary><div className="project-extra-fields">{planningFields}</div>
    </details> : planningFields}
    {!quick && !!data.people.length && <fieldset><legend>Team members</legend><div className="project-members">
      {data.people.map(person => <label key={person.id}><input type="checkbox" checked={draft.memberIds.includes(person.id)}
        onChange={event => setField('memberIds')(event.target.checked ? [...draft.memberIds, person.id] : draft.memberIds.filter(id => id !== person.id))} />{person.name}</label>)}
    </div></fieldset>}
  </>;
}

function NewProject({ user, expired, close }) {
  const client = urlParams().get('client') ?? '';
  const state = useProjectData('/api/projects/options' + (client ? '?client=' + encodeURIComponent(client) : ''), expired);
  const action = useAction(expired);
  const dialog = useRef(null);
  const focus = useRef(null);
  const [draft, setDraft] = useState(() => ({ ...initialProfile, clientId: client }));
  useEffect(() => { const sheet = dialog.current; sheet.showModal(); return () => sheet.close(); }, []);
  useEffect(() => { if (state.data) focus.current?.focus(); }, [state.data]);

  return <dialog className="client-sheet" ref={dialog} aria-labelledby="new-project-title" onCancel={event => { event.preventDefault(); if (!action.busy) close(); }}>
    <header className="client-sheet-heading"><div className="client-sheet-icon"><BriefcaseBusiness size={23} /></div>
      <button className="icon-button" type="button" aria-label="Close new project" disabled={action.busy} onClick={close}><X size={18} /></button>
      <h2 id="new-project-title">New project</h2>
    </header>
    {!state.data ? <Loading state={state} /> : <form className="client-sheet-form" onSubmit={event => {
      event.preventDefault();
      action.save('/api/projects', 'POST', draft, result => location.replace(projectUrl({ project: result.id })));
    }}>
      <div className="client-sheet-fields"><ProjectFields draft={draft} set={setDraft} data={state.data} user={user} quick focus={focus} /></div>
      <footer className="client-sheet-footer"><Actions action={action} label="Create project" cancel={close} /></footer>
    </form>}
  </dialog>;
}

function ProjectEdit({ data, user, expired, saved, cancel }) {
  const [draft, setDraft] = useState(() => ({ ...initialProfile, ...data.project }));
  const action = useAction(expired);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    const details = Object.fromEntries(Object.keys(initialProfile).map(key => [key, draft[key]]));
    action.save(projectPath(draft.id), 'PATCH', { ...details, action: 'profile', revision: draft.revision }, saved);
  }}>
    <ProjectFields draft={draft} set={setDraft} data={data} user={user} />
    <Actions action={action} label="Save project" cancel={cancel} />
  </form>;
}

function Details({ rows }) {
  const present = rows.filter(([, value]) => value);
  return present.length ? <dl className="crm-details">{present.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> :
    <p className="crm-muted">No details recorded.</p>;
}

function Overview({ data }) {
  const row = data.project;
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Project details</h2><Details rows={[
      ['Client', row.client ? row.canOpenClient ? <a className="crm-simple-link" href={clientUrl(row.clientId)}>{row.client}</a> : row.client : 'Internal'],
      ['Type', projectName(row, data)], ['Priority', data.priorities[row.priority]], ['Start date', row.startOn && dateLabel(row.startOn)],
      ['Deadline', row.dueOn && dateLabel(row.dueOn)], ['Repeat', row.recurrence === 'monthly' ? 'Monthly' : 'One-time'], ['Work period', periodLabel(row.period)],
    ]} /></section>
    <section className="panel"><h2>Team</h2><Details rows={[
      ['Project manager', row.manager || 'Unassigned'], ['Team members', row.members.map(person => person.name).join(', ')],
    ]} /></section>
    <section className="panel crm-wide"><h2>Scope</h2><Details rows={[[ 'Description', row.description ], ['Agreed scope', row.scope]]} /></section>
  </div>;
}

function PlanEditor({ row, expired, saved, cancel }) {
  const [draft, setDraft] = useState(() => ({ milestones: row.milestones, deliverables: row.deliverables, attachments: row.attachments }));
  const action = useAction(expired);
  const sections = [
    ['milestones', 'Milestones', 'Add milestone'], ['deliverables', 'Deliverables', 'Add deliverable'], ['attachments', 'File links', 'Add file link'],
  ];
  function change(key, index, patch) {
    setDraft(previous => ({ ...previous, [key]: previous[key].map((item, position) => position === index ? { ...item, ...patch } : item) }));
  }
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    action.save(projectPath(row.id), 'PATCH', { ...draft, action: 'plan', revision: row.revision }, saved);
  }}>
    {sections.map(([key, label, add]) => <fieldset key={key}>
      <legend>{label}</legend>
      {draft[key].map((item, index) => <div className="project-plan-row" key={item.id}>
        <Field label="Name" value={item.title} set={title => change(key, index, { title })} required maxLength={160} />
        {key === 'attachments' ? <Field label="URL" value={item.url} set={url => change(key, index, { url })} required maxLength={500} /> : <>
          <Field label="Due date" value={item.dueOn} set={dueOn => change(key, index, { dueOn })} type="date" />
          <label className="lead-reminder"><input type="checkbox" checked={item.done} onChange={event => change(key, index, { done: event.target.checked })} /> Done</label>
        </>}
        <button className="icon-button" type="button" aria-label={'Remove ' + (item.title || label.toLowerCase() + ' item ' + (index + 1))}
          onClick={() => setDraft(previous => ({ ...previous, [key]: previous[key].filter((_, position) => position !== index) }))}><X size={15} /></button>
      </div>)}
      <button className="basic-button" type="button" onClick={() => setDraft(previous => ({
        ...previous, [key]: [...previous[key], { id: crypto.randomUUID(), title: '', dueOn: '', url: '', done: false }],
      }))}><Plus size={15} /> {add}</button>
    </fieldset>)}
    <Actions action={action} label="Save plan" cancel={cancel} />
  </form>;
}

function Plan({ row }) {
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    {[['milestones', 'Milestones'], ['deliverables', 'Deliverables'], ['attachments', 'File links']].map(([key, label]) =>
      <section className={'panel' + (key === 'attachments' ? ' crm-wide' : '')} key={key}>
        <h2>{label}</h2>
        {row[key].length ? <ul className="project-checkpoints">{row[key].map(item => <li key={item.id}>
          {key === 'attachments' ? /^https?:\/\//i.test(item.url) ? <a className="crm-simple-link" href={item.url} target="_blank" rel="noreferrer">{item.title}</a> : item.title :
            <><strong>{item.title}</strong><small>{item.done ? 'Done' : 'Open'}{item.dueOn ? ' · ' + dateLabel(item.dueOn) : ''}</small></>}
        </li>)}</ul> : <p className="crm-muted">No {label.toLowerCase()} yet.</p>}
      </section>)}
  </div>;
}

const budgetFields = [['revenueMinor', 'Agreed revenue'], ['staffMinor', 'Allocated staff cost'], ['productionMinor', 'Production cost'], ['otherMinor', 'Other direct costs']];

function BudgetEditor({ data, expired, saved, cancel }) {
  const row = data.project;
  const [draft, setDraft] = useState(() => ({
    ...Object.fromEntries(budgetFields.map(([key]) => [key, row.budget[key] == null ? '' : (row.budget[key] / 100).toFixed(2)])),
    method: row.budget.method,
  }));
  const action = useAction(expired);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    const budget = Object.fromEntries(budgetFields.map(([key]) => [key, draft[key] === '' ? null : Math.round(Number(draft[key]) * 100)]));
    action.save(projectPath(row.id), 'PATCH', { action: 'budget', revision: row.revision, budget: { ...budget, method: draft.method } }, saved);
  }}>
    <div className="crm-form-grid">{budgetFields.map(([key, label]) => <Field key={key} label={label + ' (' + data.currency + ')'} value={draft[key]} type="number"
      set={value => setDraft(previous => ({ ...previous, [key]: value }))} />)}</div>
    <Field label="Cost allocation method" value={draft.method} set={method => setDraft(previous => ({ ...previous, method }))} type="textarea" maxLength={2000} />
    <Actions action={action} label="Save budget" cancel={cancel} />
  </form>;
}

function Budget({ data }) {
  const budget = data.project.budget;
  const missingCosts = budget.revenueMinor != null && budgetFields.slice(1).some(([key]) => budget[key] == null);
  return <section className="panel crm-section"><h2>Project budget</h2>
    <Details rows={[...budgetFields.map(([key, label]) => [label, currencyText(budget[key], data.currency)]),
      ['Contribution before overhead and tax', currencyText(budget.contributionMinor, data.currency)], ['Cost allocation method', budget.method]]} />
    {missingCosts && <p className="crm-muted project-budget-note">Contribution uses the costs entered so far.</p>}
  </section>;
}

function Activity({ row, expired, saved }) {
  const [note, setNote] = useState('');
  const action = useAction(expired);
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Comments</h2>
      <form className="lead-log-form" onSubmit={event => {
        event.preventDefault();
        action.save(projectPath(row.id), 'PATCH', { action: 'comment', revision: row.revision, note }, result => { setNote(''); saved(result, 'Comment added.'); });
      }}>
        <Field label="Comment" value={note} set={setNote} type="textarea" maxLength={2500} required />
        <Actions action={action} label="Add comment" />
      </form>
      <ul className="crm-activity">{row.comments.map(entry => <li key={entry.id}><strong>{entry.actor}</strong><small>{new Date(entry.at).toLocaleDateString('en-GB')}</small><p>{entry.note}</p></li>)}</ul>
    </section>
    <section className="panel"><h2>Activity history</h2>
      {row.activity.length ? <ul className="crm-activity">{row.activity.map(entry => <li key={entry.id}><strong>{entry.title}</strong>
        <small>{entry.actor} · {new Date(entry.at).toLocaleDateString('en-GB')}</small></li>)}</ul> : <p className="crm-muted">No activity recorded.</p>}
    </section>
  </div>;
}

function Workspace({ id, user, expired }) {
  const state = useProjectData(projectPath(id), expired);
  const action = useAction(expired);
  const recurring = useAction(expired);
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('tab') === 'plan' ? 'plan' : 'overview');
  const [edit, setEdit] = useState(false);
  const [notice, setNotice] = useState('');
  const data = state.data;
  const row = data?.project;
  if (!row) return <><a className="crm-back" href={projectUrl()}><ArrowLeft size={16} /> Projects</a><Loading state={state} /></>;
  const tabs = { overview: 'Overview', plan: 'Plan', activity: 'Activity', ...(row.budget && { budget: 'Budget' }) };
  function saved(response, message = 'Changes saved.') {
    state.setData(response);
    setEdit(false);
    setNotice(message);
  }
  return <>
    <a className="crm-back" href={projectUrl()}><ArrowLeft size={16} /> Projects</a>
    <div className="intro crm-intro">
      <div><h1>{row.title}</h1><div className="crm-profile-status"><Status value={row.status} /></div></div>
      <div className="crm-actions">
        {!edit && <a className="basic-button" href={projectTasksUrl(row.id)}><ListChecks size={15} /> Tasks</a>}
        {!edit && (tab === 'budget' ? canFinance(user) : canPlan(user) && tab !== 'activity') &&
          <button className="action-button" type="button" onClick={() => { setNotice(''); setEdit(true); }}>{tab === 'overview' ? 'Edit project' : tab === 'plan' ? 'Edit plan' : 'Edit budget'}</button>}
      </div>
    </div>
    {canPlan(user) && !edit && <div className="lead-workspace-toolbar project-toolbar">
      <ChoiceMenu compact label="Status" value={row.status} options={data.statuses} onChange={status => {
        if (!action.busy && status !== row.status) action.save(projectPath(row.id), 'PATCH', { action: 'status', revision: row.revision, status }, saved);
      }} />
      {row.recurrence === 'monthly' && <button className="basic-button" type="button" disabled={recurring.busy} onClick={() => {
        recurring.save(projectPath(row.id) + '/next-period', 'POST', {}, result => location.assign(projectUrl({ project: result.id })));
      }}>{recurring.busy ? 'Opening next period…' : 'Generate next month'}</button>}
    </div>}
    {(action.error || recurring.error) && <p className="auth-error" role="alert">{action.error || recurring.error}</p>}
    {notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    <nav className="crm-tabs" aria-label="Project workspace">{Object.entries(tabs).map(([key, label]) =>
      <button type="button" key={key} aria-current={tab === key ? 'page' : undefined} disabled={edit} onClick={() => { setTab(key); setNotice(''); }}>{label}</button>)}</nav>
    {tab === 'overview' && (edit ? <ProjectEdit data={data} user={user} expired={expired} saved={saved} cancel={() => setEdit(false)} /> : <Overview data={data} />)}
    {tab === 'plan' && (edit ? <PlanEditor row={row} expired={expired} saved={saved} cancel={() => setEdit(false)} /> : <Plan row={row} />)}
    {tab === 'activity' && <Activity row={row} expired={expired} saved={saved} />}
    {tab === 'budget' && row.budget && (edit ? <BudgetEditor data={data} expired={expired} saved={saved} cancel={() => setEdit(false)} /> : <Budget data={data} />)}
  </>;
}

function TemplateEditor({ template, data, expired, cancel }) {
  const [draft, setDraft] = useState(() => ({
    ...template, milestones: (template.milestones ?? []).join('\n'), deliverables: (template.deliverables ?? []).join('\n'),
  }));
  const action = useAction(expired);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  const lines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    const payload = { ...draft, milestones: lines(draft.milestones), deliverables: lines(draft.deliverables) };
    action.save('/api/projects/templates' + (template.id ? '/' + encodeURIComponent(template.id) : ''), template.id ? 'PATCH' : 'POST', payload,
      () => location.assign(projectUrl({ project: 'templates' })));
  }}>
    <Field label="Template name" value={draft.title} set={set('title')} required maxLength={160} />
    <ChoiceMenu label="Project type" value={draft.type} options={projectTypeOptions(data, template.type)} onChange={set('type')} />
    <Field label="Default scope" value={draft.scope} set={set('scope')} type="textarea" />
    <Field label="Milestones (one per line)" value={draft.milestones} set={set('milestones')} type="textarea" />
    <Field label="Deliverables (one per line)" value={draft.deliverables} set={set('deliverables')} type="textarea" />
    <Actions action={action} label="Save template" cancel={cancel} />
  </form>;
}

function ProjectSettingsNav({ current }) {
  return <nav className="crm-filters project-settings-nav" aria-label="Project settings">
    <a href={projectUrl({ project: 'templates' })} aria-current={current === 'templates' ? 'page' : undefined}>Templates</a>
    <a href={projectUrl({ project: 'types' })} aria-current={current === 'types' ? 'page' : undefined}>Project types</a>
  </nav>;
}

function Templates({ expired }) {
  const state = useProjectData('/api/projects/options', expired);
  const [selected, setSelected] = useState(null);
  return <>
    <a className="crm-back" href={projectUrl()}><ArrowLeft size={16} /> Projects</a>
    <div className="intro crm-intro"><h1>Project templates</h1>
      {state.data && !selected && <button className="action-button" onClick={() => setSelected({ title: '', scope: '', type: 'one-time' })}><Plus size={16} /> New template</button>}
    </div>
    <ProjectSettingsNav current="templates" />
    {!state.data ? <Loading state={state} /> : selected ?
      <TemplateEditor template={selected} data={state.data} expired={expired} cancel={() => setSelected(null)} /> :
      <div className="panel"><ul className="record-list">{state.data.templates.map(template => <li key={template.id}>
        <button onClick={() => setSelected(template)}><span><strong>{template.title}</strong><small>{state.data.types[template.type]}</small></span><ChevronRight size={16} /></button>
      </li>)}</ul></div>}
  </>;
}

function TypeEditor({ type, expired, saved, cancel }) {
  const [label, setLabel] = useState(type.label);
  const [archived, setArchived] = useState(type.archived ?? false);
  const action = useAction(expired);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    const url = '/api/projects/types' + (type.id ? '/' + encodeURIComponent(type.id) : '');
    action.save(url, type.id ? 'PATCH' : 'POST', { label, archived, revision: type.revision }, saved);
  }}>
    <Field label="Project type name" value={label} set={setLabel} maxLength={80} required />
    {type.id && <label className="lead-reminder"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} /> Archive this type for new projects</label>}
    <Actions action={action} label="Save project type" cancel={cancel} />
  </form>;
}

function ProjectTypes({ expired }) {
  const state = useProjectData('/api/projects/options', expired);
  const [selected, setSelected] = useState(null);
  return <>
    <a className="crm-back" href={projectUrl()}><ArrowLeft size={16} /> Projects</a>
    <div className="intro crm-intro"><h1>Project types</h1>
      {state.data && !selected && <button className="action-button" onClick={() => setSelected({ label: '' })}><Plus size={16} /> New project type</button>}
    </div>
    <ProjectSettingsNav current="types" />
    {!state.data ? <Loading state={state} /> : selected ? <TypeEditor type={selected} expired={expired}
      saved={() => { setSelected(null); state.retry(); }} cancel={() => setSelected(null)} /> : <div className="panel crm-section">
      <h2>Custom types</h2>
      {state.data.customTypes.length ? <ul className="record-list">{state.data.customTypes.map(type => <li key={type.id}>
        <button onClick={() => setSelected(type)}><span><strong>{type.label}</strong>{type.archived && <small>Archived</small>}</span><ChevronRight size={16} /></button>
      </li>)}</ul> : <p className="crm-muted">No custom types yet.</p>}
    </div>}
  </>;
}

export function Projects({ user, expired }) {
  const [id, setId] = useState(() => urlParams().get('project'));
  useEffect(() => {
    const change = () => setId(urlParams().get('project'));
    window.addEventListener('popstate', change);
    return () => window.removeEventListener('popstate', change);
  }, []);
  function open() { history.pushState({ projectSheet: true }, '', projectUrl({ project: 'new' })); setId('new'); }
  function close() {
    if (history.state?.projectSheet) history.back();
    else { history.replaceState(null, '', projectUrl()); setId(null); }
  }
  if (id === 'templates' && isAdmin(user)) return <Templates expired={expired} />;
  if (id === 'types' && isAdmin(user)) return <ProjectTypes expired={expired} />;
  if (id && !['templates', 'types', 'new'].includes(id)) return <Workspace user={user} expired={expired} id={id} />;
  return <><Directory user={user} expired={expired} openSheet={open} />{id === 'new' && canPlan(user) && <NewProject expired={expired} user={user} close={close} />}</>;
}
