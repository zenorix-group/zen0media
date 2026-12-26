import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, Plus, Search } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';

const path = '/api/content';
const query = new URLSearchParams(location.search);
const canPlan = user => user.role !== 'team-member';
const canConfigure = user => ['admin', 'super-admin'].includes(user.role);
const production = ['idea', 'planning', 'assigned', 'in-production'];
export const contentUrl = id => '/?view=content' + (id ? '&item=' + encodeURIComponent(id) : '');
const empty = { title: '', clientId: '', projectId: '', taskId: '', assigneeId: '', campaign: '', platform: '', format: '',
  objective: '', concept: '', caption: '', hashtags: '', brief: '', references: '', publishOn: '', status: 'idea',
  approval: 'pending', approvalNote: '', publishedOn: '', publishedUrl: '' };
const pick = (values, label) => Object.fromEntries([['', label], ...values.map(value => [value, value])]);
const dateLabel = day => day && new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
});
const keep = (choices, value, label) => value && !Object.hasOwn(choices, value) ? { ...choices, [value]: label || value } : choices;

async function request(url, expired, init) {
  const response = await fetch(url, init);
  if (response.status === 401) expired();
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load Content Studio.');
  return data;
}

function useRead(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    setError('');
    request(url, expired, { signal: controller.signal }).then(setData).catch(error => {
      if (error.name !== 'AbortError') setError(error.message);
    });
    return () => controller.abort();
  }, [url, expired, version]);
  return { data, setData, error, retry: () => refresh(value => value + 1) };
}

function useWrite(expired) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(url, method, values, done) {
    setBusy(true);
    setError('');
    try { done(await request(url, expired, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return { busy, error, save };
}

function Loading({ state }) {
  return <div className="panel crm-state"><p role={state.error ? 'alert' : 'status'}>{state.error || 'Loading content…'}</p>
    {state.error && <button type="button" className="basic-button" onClick={state.retry}>Try again</button>}</div>;
}

function Directory({ user, expired }) {
  const [filters, setFilters] = useState(() => ({
    status: query.get('status') ?? '', platform: query.get('platform') ?? '', q: query.get('q') ?? '', page: query.get('page') ?? '1',
  }));
  const [term, setTerm] = useState(filters.q);
  const state = useRead(path + '?' + new URLSearchParams(filters), expired);
  const data = state.data;
  function change(key, value) {
    const next = { ...filters, [key]: value, ...(key !== 'page' && { page: '1' }) };
    setFilters(next);
    const url = new URLSearchParams({ view: 'content', ...Object.fromEntries(Object.entries(next).filter(([, entry]) => entry)) });
    history.replaceState(null, '', '/?' + url);
  }
  return <>
    <div className="intro crm-intro"><h1>Content Studio</h1><div className="crm-actions">
      {canConfigure(user) && <a className="basic-button" href={contentUrl('settings')}>Workflow settings</a>}
      {canPlan(user) && <a className="action-button" href={contentUrl('new')}><Plus size={16} /> New content</a>}
    </div></div>
    {state.error || !data ? <Loading state={state} /> : <section className="lead-directory" aria-label="Content directory">
      <div className="panel lead-workspace-toolbar content-filters">
        <form className="content-search" onSubmit={e => { e.preventDefault(); change('q', term.trim()); }}>
          <label className="crm-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search content"
            placeholder="Search title or campaign…" value={term} maxLength={120} onChange={e => setTerm(e.target.value)} /></label>
          <button className="basic-button" type="submit">Search</button>
        </form>
        <ChoiceMenu compact label="Status" value={filters.status} options={{ '': 'Current content', ...data.statuses }} onChange={value => change('status', value)} />
        <ChoiceMenu compact label="Platform" value={filters.platform} options={pick(data.platforms, 'All platforms')} onChange={value => change('platform', value)} />
      </div>
      {data.items.length ? <div className="panel crm-table-wrap">
        <table className="crm-table"><thead><tr><th scope="col">Content</th><th scope="col">Platform</th><th scope="col">Status</th>
          <th scope="col">Publishing date</th><th scope="col">Creator</th></tr></thead>
          <tbody>{data.items.map(row => <tr key={row.id}>
            <td><a href={contentUrl(row.id)}>{row.title}<ChevronRight size={14} aria-hidden="true" /></a>
              <small>{[row.client, row.campaign].filter(Boolean).join(' · ')}</small></td>
            <td>{row.platform || '—'}<small>{row.format}</small></td>
            <td><span className="client-status">{data.statuses[row.status] ?? row.status}</span></td>
            <td>{dateLabel(row.publishOn) || '—'}</td><td>{row.creator || 'Unassigned'}</td>
          </tr>)}</tbody></table>
      </div> : <div className="panel crm-state"><FileText size={22} aria-hidden="true" /><p>No content matches this view.</p></div>}
      {data.total > data.pageSize && <div className="crm-actions">
        <button type="button" className="basic-button" disabled={data.page <= 1} onClick={() => change('page', String(data.page - 1))}>Previous</button>
        <span>Page {data.page} of {Math.ceil(data.total / data.pageSize)}</span>
        <button type="button" className="basic-button" disabled={data.page * data.pageSize >= data.total} onClick={() => change('page', String(data.page + 1))}>Next</button>
      </div>}
    </section>}
  </>;
}

function Form({ row, data, user, expired, saved, cancel }) {
  const [draft, setDraft] = useState({ ...empty, ...row });
  const state = useRead(canPlan(user) ? path + '/options' : '', expired);
  const action = useWrite(expired);
  const choices = canPlan(user) ? state.data : data;
  if (!choices || state.error) return <Loading state={state} />;
  const change = (name, value) => setDraft(previous => ({ ...previous, [name]: value,
    ...(name === 'clientId' && { projectId: '', taskId: '' }), ...(name === 'projectId' && { taskId: '' }) }));
  const field = (name, label, { type = 'text', required, maxLength } = {}) => {
    const props = { value: draft[name], required, maxLength, onChange: e => change(name, e.target.value) };
    return <label className="crm-field"><span>{label}</span>{type === 'area' ? <textarea rows={3} {...props} /> : <input type={type} {...props} />}</label>;
  };
  const select = (name, label, options) => <ChoiceMenu label={label} value={draft[name]} options={options} onChange={value => change(name, value)} />;
  const linked = (name, label, collection, placeholder, savedLabel) => select(name, label, keep(Object.fromEntries([
    ['', placeholder], ...collection.map(entry => [entry.id, entry.title]),
  ]), draft[name], savedLabel));
  return <form className="panel content-form" onSubmit={event => {
    event.preventDefault();
    action.save(row ? path + '/' + encodeURIComponent(row.id) : path, row ? 'PATCH' : 'POST', draft, saved);
  }}>
    {canPlan(user) && <>
      <section><h2>Plan</h2><div className="crm-form-grid">
        {field('title', 'Content title', { required: true, maxLength: 160 })}
        {field('campaign', 'Campaign', { maxLength: 120 })}
        {linked('clientId', 'Client', choices.clients, 'Choose a client', row?.client)}
        {linked('projectId', 'Project', choices.projects.filter(entry => !entry.clientId || draft.clientId === entry.clientId), 'No project', row?.project)}
        {select('platform', 'Platform', keep(pick(choices.platforms, 'Choose a platform'), draft.platform))}
        {select('format', 'Format', keep(pick(choices.formats, 'Choose a format'), draft.format))}
        {linked('assigneeId', 'Creator', choices.creators, 'Unassigned', row?.creator)}
        {linked('taskId', 'Production task', choices.tasks.filter(entry => (!entry.projectId || entry.projectId === draft.projectId) &&
          (!entry.clientId || entry.clientId === draft.clientId)), 'No linked task', row?.task)}
      </div>{field('objective', 'Objective', { type: 'area', maxLength: 2000 })}</section>
    </>}
    <section><h2>Creative brief</h2><div className="crm-form-grid">
      {field('concept', 'Topic or concept', { type: 'area', maxLength: 4000 })}
      {field('brief', 'Creative direction', { type: 'area', maxLength: 8000 })}
      {field('caption', 'Caption', { type: 'area', maxLength: 8000 })}
      {field('hashtags', 'Hashtags', { maxLength: 1000 })}
    </div>{field('references', 'Reference links, one per line', { type: 'area', maxLength: 6000 })}</section>
    <section><h2>Publishing</h2><div className="crm-form-grid">
      {select('status', 'Status', canPlan(user) ? choices.statuses : Object.fromEntries(
        [...new Set([row.status, 'in-production', 'internal-review'])].map(key => [key, choices.statuses[key] ?? key])))}
      {canPlan(user) && <>
        {select('approval', 'Approval state', choices.approvals)}
        {field('publishOn', 'Planned publishing date', { type: 'date', required: ['ready-to-publish', 'scheduled'].includes(draft.status) })}
        {field('publishedOn', 'Actual publishing date', { type: 'date',
          required: draft.status === 'published' && (row?.status !== 'published' || Boolean(row?.publishedOn)) })}
        {field('publishedUrl', 'Published URL')}
        {field('approvalNote', 'Client sign-off note', { type: 'area', maxLength: 1000 })}
      </>}
    </div></section>
    {action.error && <p className="auth-error" role="alert">{action.error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={action.busy}>{row ? 'Save changes' : 'Create content'}</button>
      {row ? <button type="button" className="basic-button" onClick={cancel} disabled={action.busy}>Cancel</button> :
        <a className="basic-button" href={contentUrl()}>Cancel</a>}</div>
  </form>;
}

function safeLink(raw) {
  try { return ['https:', 'http:'].includes(new URL(raw).protocol) ? raw : ''; } catch { return ''; }
}

function Details({ row, data }) {
  const references = row.references.split(/\r?\n/).map(safeLink).filter(Boolean);
  const lastApproval = row.approvalHistory?.at(-1);
  const values = [['Client', row.client], ['Campaign', row.campaign], ['Platform', row.platform], ['Format', row.format],
    ['Project', row.project], ['Creator', row.creator], ['Planned publishing date', dateLabel(row.publishOn)],
    ['Actual publishing date', dateLabel(row.publishedOn)], ['Approval', data.approvals[row.approval]],
    ['Client sign-off', row.approvalNote],
    ['Approval recorded by', lastApproval && lastApproval.actor + ' · ' + new Date(lastApproval.at).toLocaleString('en-GB')],
    ['Production task', row.task && <a className="crm-simple-link" href={'/?view=tasks&task=' + encodeURIComponent(row.taskId)}>{row.task}</a>],
    ['Published URL', safeLink(row.publishedUrl) && <a className="crm-simple-link" href={row.publishedUrl} target="_blank" rel="noreferrer">Open published content</a>]];
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Plan and publishing</h2><dl className="record-detail">{values.filter(([, value]) => value).map(([key, value]) =>
      <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></section>
    <section className="panel"><h2>Creative brief</h2><dl className="record-detail content-details">{[
      ['Objective', row.objective], ['Topic or concept', row.concept], ['Creative direction', row.brief], ['Caption', row.caption], ['Hashtags', row.hashtags],
    ].filter(([, value]) => value).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {!!references.length && <ul>{references.map((url, index) => <li key={url + index}><a className="crm-simple-link" href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>}
  </section></div>;
}

function Workspace({ id, user, expired }) {
  const state = useRead(path + '/' + encodeURIComponent(id), expired);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const row = state.data?.item;
  const data = state.data;
  if (!row || state.error) return <Loading state={state} />;
  const editable = canPlan(user) || production.includes(row.status);
  return <>
    <div className="intro crm-intro"><div><h1>{row.title}</h1><span className="client-status">{data.statuses[row.status] ?? row.status}</span></div>
      {editable && !editing && <button className="action-button" type="button" onClick={() => { setEditing(true); setNotice(''); }}>Edit content</button>}</div>
    {notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    {editing ? <Form row={row} data={data} user={user} expired={expired} saved={result => {
      state.setData(result); setEditing(false); setNotice('Content saved.');
    }} cancel={() => setEditing(false)} /> : <Details row={row} data={data} />}
  </>;
}

function SettingsForm({ data, expired }) {
  const [labels, setLabels] = useState(Object.values(data.statuses));
  const [formats, setFormats] = useState(data.formats.filter(value => !['Static post', 'Carousel', 'Reel / Short video', 'Story', 'Other'].includes(value)).join('\n'));
  const action = useWrite(expired);
  const [notice, setNotice] = useState('');
  return <form className="panel content-form" onSubmit={event => {
    event.preventDefault(); setNotice('');
    action.save(path + '/settings', 'PATCH', { stageLabels: labels.join('\n'), customFormats: formats }, () => setNotice('Workflow settings saved.'));
  }}><div className="crm-form-grid">{Object.keys(data.statuses).map((key, index) => <label key={key} className="crm-field">
    <span>{key.replaceAll('-', ' ')}</span><input required maxLength={60} value={labels[index]} onChange={e =>
      setLabels(previous => previous.map((label, position) => position === index ? e.target.value : label))} /></label>)}</div>
    <label className="crm-field"><span>Additional formats, one per line</span><textarea rows={4} value={formats} onChange={e => setFormats(e.target.value)} /></label>
    {action.error && <p className="auth-error" role="alert">{action.error}</p>}
    {notice && <p className="account-success" role="status">{notice}</p>}
    <button type="submit" className="action-button" disabled={action.busy}>Save settings</button>
  </form>;
}

function Settings({ expired }) {
  const state = useRead(path + '/options', expired);
  return <><div className="intro crm-intro"><h1>Workflow settings</h1></div>
    {state.data && !state.error ? <SettingsForm data={state.data} expired={expired} /> : <Loading state={state} />}</>;
}

export function Content({ user, expired }) {
  const id = query.get('item');
  if (!id || (id === 'new' && !canPlan(user)) || (id === 'settings' && !canConfigure(user))) return <Directory user={user} expired={expired} />;
  return <><a className="crm-back" href={contentUrl()}><ArrowLeft size={16} /> Content Studio</a>
    {id === 'new' ? <><div className="intro crm-intro"><h1>New content</h1></div>
      <Form user={user} expired={expired} saved={result => location.assign(contentUrl(result.id))} /></> :
      id === 'settings' ? <Settings expired={expired} /> : <Workspace id={id} user={user} expired={expired} />}
  </>;
}
