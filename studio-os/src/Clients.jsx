import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowLeft, BriefcaseBusiness, ChevronDown, ChevronLeft, ChevronRight, ContactRound, ListChecks, Plus, Search, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { clientProjectsUrl } from './Projects.jsx';
import { clientTasksUrl } from './Tasks.jsx';
import { Calendar } from './Calendar.jsx';

const statusNames = { all: 'All except archived', onboarding: 'Onboarding', active: 'Active', paused: 'Paused', completed: 'Completed', archived: 'Archived' };
const profileStatuses = { onboarding: 'Onboarding', active: 'Active', paused: 'Paused', completed: 'Completed' };
const frequencyNames = { 'one-time': 'One time', monthly: 'Monthly', quarterly: 'Quarterly', annually: 'Annually', custom: 'Custom' };
const contractNames = { 'not-started': 'Not started', draft: 'Draft', signed: 'Signed', expired: 'Expired' };
const brandFields = [
  ['colors', 'Brand colours'], ['typography', 'Typography'], ['logos', 'Logo variation links'],
  ['voice', 'Brand voice'], ['audience', 'Target audience'], ['guidelines', 'Brand guidelines'],
  ['contentRequirements', 'Content requirements'], ['competitors', 'Competitors'], ['references', 'References'],
  ['instructions', 'Special instructions'],
];
const initialContact = { name: '', role: '', email: '', phone: '' };
const initialProfile = { title: '', industry: '', website: '', description: '', socialProfiles: '', startOn: '', status: 'onboarding', contacts: [], managerIds: [], brand: {} };
const initialService = { name: '', packageName: '', frequency: '', startOn: '', endOn: '', renewalOn: '', deliverables: '', exclusions: '', contractStatus: '', priceMinor: null };
const canAdminister = user => ['super-admin', 'admin'].includes(user.role);
const workspaceTabs = { overview: 'Overview', calendar: 'Content calendar', services: 'Services', onboarding: 'Onboarding', activity: 'Activity' };

export const activeClientsUrl = '/?view=clients&status=active';

function crmUrl(changes = {}) {
  const current = new URLSearchParams(window.location.search);
  const params = new URLSearchParams({ view: 'clients' });
  for (const key of ['status', 'q', 'page']) {
    if (current.has(key)) params.set(key, current.get(key));
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  return '/?' + params;
}

function money(amount, currency) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount / 100);
}

function dateText(date) {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}

async function request(url, options, expired) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (response.status === 401) expired();
  if (!response.ok) throw new Error(result.error || 'Could not complete the request.');
  return result;
}

function useClientData(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    request(url, { signal: controller.signal }, expired).then(setData)
      .catch(failure => { if (failure.name !== 'AbortError') setError(failure.message); });
    return () => controller.abort();
  }, [url, expired, retry]);
  return { data, setData, error, retry: () => setRetry(value => value + 1) };
}

function LoadState({ error, retry }) {
  return <div className="panel crm-state">
    <p role={error ? 'alert' : 'status'}>{error || 'Loading client records…'}</p>
    {error && <button type="button" className="basic-button" onClick={retry}>Try again</button>}
  </div>;
}

function Status({ status }) {
  return <span className={'client-status' + (status === 'active' ? ' client-status-active' : '')}>{statusNames[status] ?? status}</span>;
}

export function WebsiteLink({ value, compact }) {
  if (!/^https?:\/\//i.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.username || url.password) return value;
  return <a className="crm-simple-link" href={url.href} target="_blank" rel="noreferrer">{compact ? url.hostname.replace(/^www\./, '') : value}</a>;
}

export function SocialProfiles({ value, compact = false }) {
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const profiles = <ul className="crm-social-links">{lines.map((line, index) => <li key={index}><WebsiteLink value={line} compact={compact} /></li>)}</ul>;
  return compact ? <details className="crm-social-profiles"><summary>Social profiles</summary>{profiles}</details> : profiles;
}

function readFilters(query) {
  return {
    status: Object.hasOwn(statusNames, query.get('status')) ? query.get('status') : 'all',
    term: query.get('q') ?? '', page: query.get('page') ?? '1',
  };
}

function saveFilterUrl(filters, method = 'replaceState') {
  window.history[method](null, '', crmUrl({
    status: filters.status === 'all' ? null : filters.status,
    q: filters.term, page: filters.page === '1' ? null : filters.page,
  }));
}

function Directory({ user, expired, query, openCreate }) {
  const [filters, setFilters] = useState(() => readFilters(query));
  const { status, term, page } = filters;
  const [draft, setDraft] = useState(term);
  const params = new URLSearchParams({ status, q: term, page });
  const { data, error, retry } = useClientData('/api/clients?' + params, expired);
  const admin = canAdminister(user);
  const finance = user.role === 'super-admin';
  const firstClient = admin && data?.total === 0 && status === 'all' && !term && page === '1';

  function changeFilters(next, method) {
    setFilters(next);
    saveFilterUrl(next, method);
  }

  function searchNow() {
    if (draft.trim() !== term) changeFilters({ status, term: draft.trim(), page: '1' });
  }

  function startNewClient(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    searchNow();
    openCreate();
  }

  useEffect(() => {
    const termToSearch = draft.trim();
    if (termToSearch === term) return;
    const timer = window.setTimeout(() => {
      const next = { status, term: termToSearch, page: '1' };
      setFilters(next);
      saveFilterUrl(next);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [draft, status, term]);

  useEffect(() => {
    function restoreFilters() {
      const next = readFilters(new URLSearchParams(window.location.search));
      setFilters(next);
      setDraft(next.term);
    }
    window.addEventListener('popstate', restoreFilters);
    return () => window.removeEventListener('popstate', restoreFilters);
  }, []);

  return <>
    <div className="intro crm-intro">
      <h1>Clients</h1>
      {admin && !firstClient && <a className="action-button" href={crmUrl({ client: 'new' })} onClick={startNewClient}><Plus size={17} /> New client</a>}
    </div>
    <section className="crm-directory" aria-label="Client directory">
      <div className="crm-toolbar">
        <div className="crm-filters" role="group" aria-label="Filter by status">
          {Object.entries(statusNames).map(([key, label]) => <button key={key} type="button" aria-pressed={status === key}
            title={key === 'all' ? label : undefined}
            onClick={() => {
              if (status !== key || term !== draft.trim()) changeFilters({ status: key, term: draft.trim(), page: '1' }, 'pushState');
            }}>{key === 'all' ? 'All clients' : label}</button>)}
        </div>
        <form className="crm-search" role="search" onSubmit={event => { event.preventDefault(); searchNow(); }}>
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search clients" value={draft} onChange={event => setDraft(event.target.value)}
            placeholder="Search clients…" maxLength={120} />
          {draft && <button type="button" aria-label="Clear search" onClick={() => {
            setDraft(''); changeFilters({ status, term: '', page: '1' });
          }}><X size={15} /></button>}
        </form>
      </div>
      <div className="panel crm-results" aria-busy={!data && !error}>
      {!data ? <LoadState error={error} retry={retry} /> : <>
        {data.clients.length ? <div className="crm-table-wrap" role="region" aria-label="Clients table" tabIndex={0}><table className="crm-table">
          <thead><tr><th scope="col">Business</th><th scope="col">Status</th><th scope="col">Primary contact</th><th scope="col">Online</th><th scope="col">Services</th><th scope="col">Manager</th>{finance && <th scope="col">Package value</th>}</tr></thead>
          <tbody>{data.clients.map(client => <tr key={client.id}>
            <td><a href={crmUrl({ client: client.id })}>{client.title} <ChevronRight size={14} aria-hidden="true" /></a>
              <small>{[client.industry, client.startOn && 'Started ' + dateText(client.startOn)].filter(Boolean).join(' · ')}</small></td>
            <td><Status status={client.status} /></td>
            <td>{client.contact.name || '—'}<small>{client.contact.email}</small><small>{client.contact.phone}</small></td>
            <td>{client.website ? <WebsiteLink value={client.website} compact /> : !client.socialProfiles && '—'}
              {client.socialProfiles && <SocialProfiles value={client.socialProfiles} compact />}</td>
            <td>{client.services.join(', ') || '—'}</td>
            <td>{client.managers.join(', ') || '—'}</td>
            {finance && <td>{client.packageValues?.length ? <ul className="crm-package-values">{client.packageValues.map((value, index) => <li key={index}>
              {money(value.amountMinor, data.currency)}<small>{frequencyNames[value.frequency] ?? value.label}</small>
            </li>)}</ul> : '—'}</td>}
          </tr>)}</tbody>
        </table></div> : <div className="crm-empty">
          <div className="crm-empty-mark" aria-hidden="true">{term ? <Search size={27} /> : <ContactRound size={28} />}</div>
          <h2>{term ? 'No matching clients' : status === 'all' ? 'No clients yet' : 'No ' + statusNames[status].toLowerCase() + ' clients'}</h2>
          {term ? <p>Try another name, contact, or status.</p> : firstClient ? <>
            <p>Start with a business name. You can add contacts and services later.</p>
            <a className="action-button" href={crmUrl({ client: 'new' })} onClick={startNewClient}><Plus size={17} /> Add your first client</a>
          </> : status !== 'all' && <button type="button" className="crm-text-button" onClick={() => changeFilters({ status: 'all', term: '', page: '1' }, 'pushState')}>Show all clients</button>}
        </div>}
        {(data.total > 0 || data.page > 1) && <div className="crm-pagination">
          <span>{data.clients.length ? (data.page - 1) * data.pageSize + 1 + '–' + Math.min(data.page * data.pageSize, data.total) + ' of ' + data.total : 'No results on this page'}</span>
          <div>
            {data.page > 1 && <a href={crmUrl({ page: data.page - 1 })} aria-label="Previous page"><ChevronLeft size={16} /></a>}
            {data.page * data.pageSize < data.total && <a href={crmUrl({ page: data.page + 1 })} aria-label="Next page"><ChevronRight size={16} /></a>}
          </div>
        </div>}
      </>}
      </div>
    </section>
  </>;
}

function Field({ label, value, set, type = 'text', textarea = false, required, max = 2000, options, placeholder, inputRef }) {
  if (options) return <ChoiceMenu label={label} value={value ?? ''} options={required ? options : { '': 'Not set', ...options }} onChange={set} />;
  return <label className="crm-field"><span>{label}</span>
    {textarea ? <textarea rows={3} value={value ?? ''} onChange={event => set(event.target.value)} maxLength={max} required={required} /> :
      <input type={type} value={value ?? ''} onChange={event => set(event.target.value)} required={required} maxLength={max} placeholder={placeholder} ref={inputRef}
        {...(type === 'number' && { min: 0, max: 1000000000, step: 0.01 })} />}
  </label>;
}

function useSave(url, expired) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save(method, data, onSuccess) {
    setSaving(true);
    setError('');
    try {
      const result = await request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }, expired);
      onSuccess(result);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }
  return { error, saving, save };
}

function FormActions({ state, dismiss, label = 'Save changes' }) {
  return <>
    {state.error && <p role="alert" className="auth-error">{state.error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={state.saving}>{state.saving ? 'Saving…' : label}</button>
      {dismiss && <button className="basic-button" type="button" onClick={dismiss} disabled={state.saving}>Cancel</button>}
    </div>
  </>;
}

function StatusOptions({ value, set }) {
  return <fieldset className="status-options">
    <legend>Status</legend>
    <div className="status-choices">
      {Object.entries(profileStatuses).map(([key, label]) => <label key={key}>
        <input type="radio" className="sr-only" name="client-status" value={key} checked={value === key} onChange={() => set(key)} />
        <span><i className={'status-dot status-dot-' + key} aria-hidden="true" />{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

function ProfileForm({ client, managers, user, expired, dismiss, saved }) {
  const [draft, setDraft] = useState(() => ({ ...Object.fromEntries(Object.keys(initialProfile).map(key => [key, client[key]])), revision: client.revision }));
  const state = useSave('/api/clients/' + encodeURIComponent(client.id), expired);
  const admin = canAdminister(user);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  const businessFields = [
    ['title', 'Business name', 'text', 160], ['industry', 'Industry', 'text', 100],
    ['website', 'Website', 'text', 300], ['startOn', 'Start date', 'date', 10],
  ];
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    state.save('PATCH', { ...draft, action: 'profile' }, saved);
  }}>
    <fieldset>
      <legend>Business details</legend>
      <div className="crm-form-grid">
        {businessFields.map(([key, label, type, max]) => <Field key={key} label={label} type={type} max={max} value={draft[key]} set={set(key)} required={key === 'title'} />)}
      </div>
      {admin && <StatusOptions value={draft.status} set={set('status')} />}
    </fieldset>
    {admin && managers.length > 0 && <fieldset>
      <legend>Assigned managers</legend>
      <div className="crm-checks">{managers.map(manager => <label key={manager.id}>
        <input type="checkbox" checked={draft.managerIds.includes(manager.id)} onChange={event => set('managerIds')(event.target.checked ? [...draft.managerIds, manager.id] : draft.managerIds.filter(id => id !== manager.id))} />
        {manager.name} <small>{manager.email}</small>
      </label>)}</div>
    </fieldset>}
    <fieldset>
      <legend>Contacts</legend>
      {draft.contacts.map((contact, index) => <fieldset className="crm-subform" key={index}>
        <legend>{index === 0 ? 'Primary contact' : 'Contact ' + (index + 1)}</legend>
        <div className="crm-form-grid">
          {[['name', 'Name', 'text', 100], ['role', 'Job title', 'text', 100], ['email', 'Email', 'email', 254], ['phone', 'Phone', 'tel', 80]].map(([key, label, type, max]) =>
            <Field key={key} label={label} type={type} max={max} value={contact[key]} required={key === 'name'} set={value => set('contacts')(draft.contacts.map((row, position) => position === index ? { ...row, [key]: value } : row))} />)}
        </div>
        <div className="crm-actions">
          {index !== 0 && <button type="button" className="crm-text-button" onClick={() => set('contacts')([contact, ...draft.contacts.filter((_, position) => position !== index)])}>Make primary</button>}
          <button type="button" className="crm-text-button" onClick={() => set('contacts')(draft.contacts.filter((_, position) => position !== index))}>Remove contact</button>
        </div>
      </fieldset>)}
      <button className="basic-button" type="button" onClick={() => set('contacts')([...draft.contacts, { ...initialContact }])}><Plus size={14} /> Add contact</button>
    </fieldset>
    <details className="crm-form-details" open={!!(client.socialProfiles || client.description)}>
      <summary><span>Social profiles and notes</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="crm-form-grid">
        <Field label="Social profiles (one link or handle per line)" value={draft.socialProfiles} set={set('socialProfiles')} textarea />
        <Field label="Business notes" value={draft.description} set={set('description')} textarea />
      </div>
    </details>
    <details className="crm-form-details">
      <summary><span>Brand information</span><ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="crm-form-grid">
        {brandFields.map(([key, label]) => <Field key={key} label={label} value={draft.brand[key]} set={value => set('brand')({ ...draft.brand, [key]: value })} textarea />)}
      </div>
    </details>
    <FormActions state={state} dismiss={dismiss} />
  </form>;
}

function ServiceForm({ client, user, currency, expired, saved, dismiss }) {
  const [services, setServices] = useState(() => client.services.map(service => ({
    ...service, price: service.priceMinor != null ? (service.priceMinor / 100).toFixed(2) : '',
  })));
  const state = useSave('/api/clients/' + encodeURIComponent(client.id), expired);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    state.save('PATCH', { action: 'services', revision: client.revision, services: services.map(({ price, ...service }) => ({
      ...service, priceMinor: price ? Math.round(Number(price) * 100) : null,
    })) }, saved);
  }}>
    {services.map((service, index) => {
      const set = key => value => setServices(previous => previous.map((row, position) => position === index ? { ...row, [key]: value } : row));
      return <fieldset className="crm-subform" key={service.id ?? index}>
        <legend>{service.name || 'New service'}</legend>
        <div className="crm-form-grid">
          <Field label="Service name" required value={service.name} max={120} set={set('name')} />
          <Field label="Package" value={service.packageName} max={120} set={set('packageName')} />
          <Field label="Billing frequency" options={frequencyNames} value={service.frequency} set={set('frequency')} />
          {user.role === 'super-admin' && <Field label={'Price (' + currency + ')'} type="number" value={service.price} set={set('price')} />}
          <Field label="Start date" type="date" value={service.startOn} set={set('startOn')} />
          <Field label="End date" type="date" value={service.endOn} set={set('endOn')} />
          <Field label="Renewal date" type="date" value={service.renewalOn} set={set('renewalOn')} />
          <Field label="Contract status" options={contractNames} value={service.contractStatus} set={set('contractStatus')} />
        </div>
        <Field label="Included deliverables" textarea value={service.deliverables} set={set('deliverables')} />
        <Field label="Exclusions and scope limits" textarea value={service.exclusions} set={set('exclusions')} />
        <button type="button" className="crm-text-button" onClick={() => setServices(previous => previous.filter((_, position) => position !== index))}>Remove service</button>
      </fieldset>;
    })}
    <div><button className="basic-button" type="button" onClick={() => setServices(previous => [...previous, { ...initialService, price: '' }])}><Plus size={14} /> Add service</button></div>
    <FormActions state={state} dismiss={dismiss} />
  </form>;
}

function Details({ rows }) {
  const present = rows.filter(([, value]) => value);
  return present.length ? <dl className="crm-details">{present.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl> : <p className="crm-muted">No details recorded.</p>;
}

function Overview({ client, managers }) {
  return <div className="main-grid crm-workspace-grid">
    <section className="panel"><h2>Business details</h2>
      <Details rows={[
        ['Industry', client.industry], ['Website', client.website && <WebsiteLink value={client.website} />],
        ['Start date', client.startOn && dateText(client.startOn)], ['Social profiles', client.socialProfiles && <SocialProfiles value={client.socialProfiles} />],
        ['Managers', managers.filter(manager => client.managerIds.includes(manager.id)).map(manager => manager.name).join(', ')],
        ['Notes', client.description],
      ]} />
    </section>
    <section className="panel"><h2>Contacts</h2>
      {client.contacts.length ? <ul className="crm-contacts">{client.contacts.map((contact, index) => <li key={index}>
        <strong>{contact.name}</strong>{index === 0 && <small>Primary contact</small>}
        <Details rows={[[ 'Job title', contact.role], ['Email', contact.email], ['Phone', contact.phone]]} />
      </li>)}</ul> : <p className="crm-muted">No contacts recorded.</p>}
    </section>
    <section className="panel crm-wide"><h2>Brand information</h2>
      <Details rows={brandFields.map(([key, label]) => [label, client.brand[key]])} />
    </section>
  </div>;
}

function Services({ services, currency }) {
  return <section className="panel crm-section"><h2>Services and packages</h2>
    {services.length ? <ul className="crm-service-list">{services.map((service, index) => <li key={service.id ?? index}>
      <h3>{service.name}</h3>
      <Details rows={[
        ['Package', service.packageName], ['Billing frequency', frequencyNames[service.frequency]],
        ['Price', service.priceMinor != null && money(service.priceMinor, currency)],
        ['Start date', service.startOn && dateText(service.startOn)], ['End date', service.endOn && dateText(service.endOn)],
        ['Renewal date', service.renewalOn && dateText(service.renewalOn)], ['Contract status', contractNames[service.contractStatus]],
        ['Included deliverables', service.deliverables], ['Exclusions and scope limits', service.exclusions],
      ]} />
    </li>)}</ul> : <p className="crm-muted">No services have been added.</p>}
  </section>;
}

function Onboarding({ client, expired, saved, editable }) {
  const [items, setItems] = useState(client.checklist);
  const [editing, setEditing] = useState(false);
  const state = useSave('/api/clients/' + encodeURIComponent(client.id), expired);
  const completed = items.filter(item => item.done).length;
  const setItem = (index, change) => setItems(previous => previous.map((row, position) => position === index ? { ...row, ...change } : row));
  return <form className="panel crm-section" onSubmit={event => {
    event.preventDefault();
    state.save('PATCH', { action: 'checklist', revision: client.revision, checklist: items }, saved);
  }}>
    <div className="panel-heading">
      <div><h2>Onboarding checklist</h2><p>{completed} of {items.length} complete</p></div>
      {editable && <button className="basic-button" type="button" aria-pressed={editing} onClick={() => setEditing(value => !value)}>{editing ? 'Done editing' : 'Edit checklist'}</button>}
    </div>
    {items.length ? <ul className="crm-checklist">{items.map((item, index) => <li key={item.id ?? index}>
      <label className="crm-check-label"><input type="checkbox" checked={item.done} disabled={!editable} aria-label={editing ? 'Complete item ' + (index + 1) : undefined}
        onChange={event => setItem(index, { done: event.target.checked })} />{!editing && item.title}</label>
      {editing && <><input className="crm-check-title" aria-label={'Checklist item ' + (index + 1)} value={item.title} required maxLength={160}
        onChange={event => setItem(index, { title: event.target.value })} />
        <button type="button" className="icon-button" aria-label={'Remove checklist item ' + (index + 1)} onClick={() => setItems(previous => previous.filter((_, position) => position !== index))}><X size={15} /></button></>}
    </li>)}</ul> : <p className="crm-muted">No checklist items.</p>}
    {editing && <button className="basic-button" type="button" onClick={() => setItems(previous => [...previous, { title: '', done: false }])}><Plus size={14} /> Add item</button>}
    {editable && <FormActions state={state} label="Save checklist" />}
  </form>;
}

function Workspace({ user, expired, id }) {
  const { data, setData, error, retry } = useClientData('/api/clients/' + encodeURIComponent(id), expired);
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return Object.hasOwn(workspaceTabs, requested) ? requested : 'overview';
  });
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const archive = useSave('/api/clients/' + encodeURIComponent(id), expired);
  const admin = canAdminister(user);
  const client = data?.client;
  const readOnly = client?.status === 'archived';

  function saved(result, message = 'Changes saved.') {
    setData(result);
    setEditing(false);
    setConfirm(false);
    setNotice(message);
  }

  return <>
    <a className="crm-back" href={crmUrl()}><ArrowLeft size={16} /> Clients</a>
    {!client ? <LoadState error={error} retry={retry} /> : <>
      <div className="intro crm-intro">
        <div><h1>{client.title}</h1><div className="crm-profile-status"><Status status={client.status} /></div></div>
        <div className="crm-actions">
          {!editing && <><a className="basic-button" href={clientProjectsUrl(client.id)}><BriefcaseBusiness size={15} /> Projects</a>
            <a className="basic-button" href={clientTasksUrl(client.id)}><ListChecks size={15} /> Tasks</a></>}
          {!editing && !readOnly && tab === 'overview' && <button className="action-button" onClick={() => { setEditing(true); setNotice(''); }}>Edit client</button>}
          {!editing && !readOnly && tab === 'services' && admin && <button className="action-button" onClick={() => { setEditing(true); setNotice(''); }}>Edit services</button>}
          {admin && !editing && <button className="basic-button" onClick={() => { setConfirm(value => !value); setNotice(''); }}><Archive size={15} /> {readOnly ? 'Restore client' : 'Archive client'}</button>}
        </div>
      </div>
      {confirm && <form className="panel crm-archive" onSubmit={event => {
        event.preventDefault();
        archive.save('PATCH', { revision: client.revision, action: readOnly ? 'restore' : 'archive' },
          result => saved(result, readOnly ? 'Client restored.' : 'Client archived.'));
      }}>
        <h2>{readOnly ? 'Restore this client?' : 'Archive this client?'}</h2>
        <p>{readOnly ? 'The client will return to its previous status.' : 'The client will move to the Archived directory filter.'}</p>
        <FormActions state={archive} label={readOnly ? 'Restore client' : 'Archive client'} dismiss={() => setConfirm(false)} />
      </form>}
      {notice && <p className="account-success crm-notice" role="status">{notice}</p>}
      {!!data.sourceLeads?.length && <div className="crm-source-leads"><span>Converted leads</span>{data.sourceLeads.map(lead =>
        <a key={lead.id} className="crm-simple-link" href={'/?view=leads&lead=' + encodeURIComponent(lead.id)}>{lead.title}</a>)}</div>}
      <nav className="crm-tabs" aria-label="Client workspace">
        {Object.entries(workspaceTabs).map(([key, label]) =>
          <button type="button" key={key} aria-current={key === tab ? 'page' : undefined} disabled={editing} onClick={() => {
            setTab(key); setConfirm(false); setNotice('');
            window.history.replaceState(window.history.state, '', crmUrl({ client: id, tab: key === 'overview' ? null : key }));
          }}>{label}</button>)}
      </nav>
      {tab === 'calendar' && <section aria-label="Client content calendar"><Calendar clientId={client.id} expired={expired} /></section>}
      {tab === 'overview' && (editing
        ? <ProfileForm client={client} managers={data.managers} user={user} expired={expired} saved={saved} dismiss={() => setEditing(false)} />
        : <Overview client={client} managers={data.managers} />)}
      {tab === 'services' && (editing
        ? <ServiceForm client={client} user={user} currency={data.currency} expired={expired} saved={saved} dismiss={() => setEditing(false)} />
        : <Services services={client.services} currency={data.currency} />)}
      {tab === 'onboarding' && <Onboarding key={client.revision} client={client} expired={expired} editable={!readOnly} saved={saved} />}
      {tab === 'activity' && <section className="panel crm-section"><h2>Activity history</h2>
        {client.activity.length ? <ul className="crm-activity">{client.activity.map(event => <li key={event.id}>
          <strong>{event.title}</strong><small>{event.actor} · {new Date(event.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: data.timeZone })}</small>
        </li>)}</ul> : <p className="crm-muted">No activity recorded.</p>}
      </section>}
    </>}
  </>;
}

function CreateClientSheet({ expired, onDismiss }) {
  const dialog = useRef(null);
  const nameInput = useRef(null);
  const [draft, setDraft] = useState(initialProfile);
  const [contact, setContact] = useState(initialContact);
  const [addContact, setAddContact] = useState(false);
  const state = useSave('/api/clients', expired);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  const setContactField = key => value => setContact(previous => ({ ...previous, [key]: value }));

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    nameInput.current?.focus();
    return () => { element.close(); };
  }, []);

  function dismiss() {
    if (!state.saving) onDismiss();
  }

  return <dialog className="client-sheet" ref={dialog} aria-labelledby="new-client-title" onCancel={event => {
    event.preventDefault(); dismiss();
  }}>
    <header className="client-sheet-heading">
      <div className="client-sheet-icon"><ContactRound size={24} aria-hidden="true" /></div>
      <button className="icon-button" type="button" aria-label="Close new client" disabled={state.saving} onClick={dismiss}><X size={19} /></button>
      <h2 id="new-client-title">New client</h2>
      <p>Only the business name is required.</p>
    </header>
    <form className="client-sheet-form" onSubmit={event => {
      event.preventDefault();
      const contacts = addContact && Object.values(contact).some(value => value.trim()) ? [contact] : [];
      state.save('POST', { ...draft, contacts }, result => window.location.replace(crmUrl({ client: result.id })));
    }}>
      <div className="client-sheet-fields">
        <Field label="Business name" value={draft.title} set={set('title')} max={160} required inputRef={nameInput} placeholder="Enter business name" />
        <StatusOptions value={draft.status} set={set('status')} />
        <details className="crm-form-details">
          <summary><span>Business details <small>Optional</small></span><ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="client-extra-fields">
            <Field label="Industry" value={draft.industry} set={set('industry')} max={100} />
            <Field label="Website" value={draft.website} set={set('website')} max={300} placeholder="example.com" />
            <Field label="Start date" value={draft.startOn} set={set('startOn')} type="date" />
          </div>
        </details>
        {addContact ? <fieldset className="client-contact-fields">
          <legend>Primary contact</legend>
          <Field label="Contact name" value={contact.name} set={setContactField('name')} max={100} required={!!(contact.email || contact.phone)} />
          <Field label="Email" value={contact.email} set={setContactField('email')} max={254} type="email" />
          <Field label="Phone" value={contact.phone} set={setContactField('phone')} max={80} type="tel" />
          <button className="crm-text-button" type="button" onClick={() => { setAddContact(false); setContact(initialContact); }}>Remove contact</button>
        </fieldset> : <button className="client-add-contact" type="button" onClick={() => setAddContact(true)}><Plus size={16} /> Add a primary contact</button>}
      </div>
      <footer className="client-sheet-footer"><FormActions state={state} dismiss={dismiss} label="Create client" /></footer>
    </form>
  </dialog>;
}

export function Clients({ user, expired }) {
  const query = new URLSearchParams(window.location.search);
  const [id, setId] = useState(() => query.get('client'));
  const opener = useRef(null);

  useEffect(() => {
    function onNavigate() { setId(new URLSearchParams(window.location.search).get('client')); }
    window.addEventListener('popstate', onNavigate);
    return () => window.removeEventListener('popstate', onNavigate);
  }, []);

  useEffect(() => {
    if (id !== 'new' && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [id]);

  function openCreate() {
    opener.current = document.activeElement;
    window.history.pushState({ crmCreateSheet: true }, '', crmUrl({ client: 'new' }));
    setId('new');
  }

  function dismissCreate() {
    if (window.history.state?.crmCreateSheet) window.history.back();
    else {
      window.history.replaceState(null, '', crmUrl());
      setId(null);
    }
  }

  if (id && id !== 'new') return <Workspace key={id} user={user} expired={expired} id={id} />;
  return <><Directory user={user} expired={expired} query={query} openCreate={openCreate} />
    {id === 'new' && canAdminister(user) && <CreateClientSheet expired={expired} onDismiss={dismissCreate} />}
  </>;
}
