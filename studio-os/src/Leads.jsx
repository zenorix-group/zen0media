import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronLeft, ChevronRight, Plus, Search, Target, X,
  Briefcase, Camera, Globe, Mail, MessageCircle, PenLine, Phone, ShoppingBag, Users } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';

const sourceIcons = { instagram: Camera, website: Globe, whatsapp: MessageCircle, referral: Users, 'cold-email': Mail,
  linkedin: Briefcase, fiverr: ShoppingBag, 'direct-call': Phone, manual: PenLine };

function SourceChoices({ options, value, onChange }) {
  return <fieldset className="status-options source-options"><legend>Source</legend><div className="status-choices">
    {Object.entries(options).map(([key, label]) => {
      const Icon = sourceIcons[key] ?? PenLine;
      return <label key={key}><input className="sr-only" type="radio" name="source" value={key} checked={value === key} onChange={() => onChange(key)} />
        <span><Icon size={15} aria-hidden="true" />{label}</span></label>;
    })}
  </div></fieldset>;
}
import { SocialProfiles, WebsiteLink } from './Clients.jsx';

const followLabels = { all: 'Any follow-up', due: 'Due today', overdue: 'Overdue', upcoming: 'Upcoming', unscheduled: 'Unscheduled' };
const dateLabels = { '0': 'All time', '7': 'Last 7 days', '30': 'Last 30 days', '90': 'Last 90 days' };
const frequencies = { 'one-time': 'One time', monthly: 'Monthly', quarterly: 'Quarterly', annually: 'Annually', custom: 'Custom' };
const hasAdmin = user => ['super-admin', 'admin'].includes(user.role);
const clientLink = id => '/?view=clients&client=' + encodeURIComponent(id);

export function leadUrl(patch = {}) {
  const source = new URLSearchParams(window.location.search);
  const params = new URLSearchParams({ view: 'leads' });
  if (source.get('view') === 'leads') {
    for (const key of ['stage', 'q', 'follow', 'days', 'page']) if (source.get(key)) params.set(key, source.get(key));
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value != null && value !== '') params.set(key, value);
    else params.delete(key);
  }
  return '/?' + params;
}

function dateLabel(value) {
  return value ? new Date(value + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
}

const price = (minor, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
const stageNames = stages => Object.fromEntries(stages.map(({ id, label }) => [id, label]));
const toMinor = value => value === '' || value == null ? null : Math.round(Number(value) * 100);

async function requestLead(url, { method, data, signal } = {}) {
  const response = await fetch(url, {
    method, signal, ...(data && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Could not complete the request.'), { status: response.status });
  return result;
}

function useLeadData(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    requestLead(url, { signal: controller.signal }).then(setData).catch(failure => {
      if (failure.status === 401) expired();
      if (failure.name !== 'AbortError') setError(failure.message);
    });
    return () => controller.abort();
  }, [url, expired, attempt]);
  return { data, setData, error, retry: () => setAttempt(value => value + 1) };
}

function useLeadAction(expired) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(url, method, data, success) {
    setBusy(true);
    setError('');
    try {
      success(await requestLead(url, { method, data }));
    } catch (failure) {
      if (failure.status === 401) expired();
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

function Load({ error, retry }) {
  return <div className="panel crm-state">
    <p role={error ? 'alert' : 'status'}>{error || 'Loading leads…'}</p>
    {error && <button className="basic-button" onClick={retry}>Try again</button>}
  </div>;
}

function Field({ label, value, onChange, type = 'text', maxLength, required, inputRef }) {
  const props = { value: value ?? '', onChange: event => onChange(event.target.value), required };
  return <label className="crm-field"><span>{label}</span>{type === 'textarea' ?
    <textarea rows={3} maxLength={maxLength ?? 2000} {...props} /> :
    <input type={type} maxLength={maxLength} ref={inputRef} {...props} {...(type === 'number' && { min: 0, max: 1000000000, step: 0.01 })} />}</label>;
}

function Actions({ action, label, cancel }) {
  return <>
    {action.error && <p className="auth-error" role="alert">{action.error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : label}</button>
      {cancel && <button className="basic-button" type="button" disabled={action.busy} onClick={cancel}>Cancel</button>}</div>
  </>;
}

function StageBadge({ stage, labels }) {
  return <span className={'client-status' + (stage === 'won' ? ' client-status-active' : '')}>{labels[stage] ?? stage}</span>;
}

function LeadMatches({ title, email, skip = '', expired }) {
  const [matches, setMatches] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    setMatches([]);
    if (title.trim().length < 3 && !email.includes('@')) return () => controller.abort();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ title, email, skip });
        const result = await requestLead('/api/leads/matches?' + params, { signal: controller.signal });
        if (!controller.signal.aborted) setMatches(result.matches);
      } catch (failure) {
        if (failure.status === 401) expired();
      }
    }, 280);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [title, email, skip, expired]);

  if (!matches.length) return null;
  return <div className="lead-duplicates" aria-live="polite">
    <strong>Possible duplicate leads</strong>
    <ul>{matches.map(row => <li key={row.id}>
      <a className="crm-simple-link" href={leadUrl({ lead: row.id })} target="_blank" rel="noreferrer">{row.title}</a>
      <small>{[row.sameName && 'Same business name', row.sameEmail && 'Same contact email'].filter(Boolean).join(' · ')}</small>
    </li>)}</ul>
  </div>;
}

function filtersFromUrl() {
  const params = new URLSearchParams(location.search);
  return { stage: params.get('stage') ?? 'all', q: params.get('q') ?? '', follow: params.get('follow') ?? 'all', days: params.get('days') ?? '0', page: params.get('page') ?? '1' };
}

function Directory({ user, expired, openSheet }) {
  const [filters, setFilters] = useState(filtersFromUrl);
  const [search, setSearch] = useState(filters.q);
  const url = '/api/leads?' + new URLSearchParams(filters);
  const state = useLeadData(url, expired);
  const data = state.data;
  const labels = data ? stageNames(data.stages) : {};
  const noLeads = data?.total === 0 && !filters.q && filters.stage === 'all' && filters.follow === 'all' && filters.days === '0';

  function apply(patch, method = 'pushState') {
    const next = { ...filters, q: search.trim(), page: '1', ...patch };
    history[method](null, '', leadUrl(next));
    setFilters(next);
  }

  useEffect(() => {
    if (search.trim() === filters.q) return;
    const timer = setTimeout(() => {
      const next = { ...filters, q: search.trim(), page: '1' };
      history.replaceState(null, '', leadUrl(next));
      setFilters(next);
    }, 230);
    return () => clearTimeout(timer);
  }, [filters, search]);

  useEffect(() => {
    function restore() {
      const next = filtersFromUrl();
      setFilters(next);
      setSearch(next.q);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  function newLead(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (search.trim() !== filters.q) apply({}, 'replaceState');
    openSheet();
  }

  const newButton = label => <a className="action-button" href={leadUrl({ lead: 'new' })} onClick={newLead}><Plus size={17} /> {label}</a>;
  return <>
    <div className="intro crm-intro"><h1>Leads</h1>
      <div className="crm-actions">
        {hasAdmin(user) && <a className="basic-button" href={leadUrl({ lead: 'pipeline' })}>Pipeline settings</a>}
        {hasAdmin(user) && !noLeads && newButton('New lead')}
      </div>
    </div>
    {state.error ? <Load error={state.error} retry={state.retry} /> : !data ? <Load /> :
      <section className="lead-directory" aria-label="Lead pipeline">
        <div className="crm-filters lead-stage-filters" role="group" aria-label="Pipeline stage">
          {[['all', 'All leads'], ...data.stages.filter(stage => !stage.archived || filters.stage === stage.id).map(stage => [stage.id, stage.label])].map(([id, label]) =>
            <button type="button" key={id} aria-pressed={filters.stage === id} onClick={() => apply({ stage: id })}>{label}</button>)}
        </div>
        <div className="crm-toolbar lead-toolbar">
          <form className="crm-search" role="search" onSubmit={event => { event.preventDefault(); apply({}, 'replaceState'); }}>
            <Search size={17} aria-hidden="true" /><input type="search" aria-label="Search leads" placeholder="Search leads…" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
            {search && <button type="button" aria-label="Clear search" onClick={() => { setSearch(''); apply({ q: '' }, 'replaceState'); }}><X size={15} /></button>}
          </form>
          <div className="lead-filter-menu">
            <ChoiceMenu compact label="Follow-up" options={followLabels} value={filters.follow} onChange={follow => apply({ follow })} />
            <ChoiceMenu compact label="Added" options={dateLabels} value={filters.days} onChange={days => apply({ days })} />
          </div>
        </div>
        <section className="panel crm-results" aria-label="Lead results">
          {data.leads.length ? <div className="crm-table-wrap" role="region" aria-label="Lead table" tabIndex={0}><table className="crm-table lead-table">
            <thead><tr><th scope="col">Business</th><th scope="col">Stage</th><th scope="col">Contact</th><th scope="col">Owner</th><th scope="col">Follow-up</th><th scope="col">Estimate</th></tr></thead>
            <tbody>{data.leads.map(row => {
              const overdue = row.followUpOn && row.followUpOn < data.today && !['won', 'lost'].includes(row.stage);
              return <tr key={row.id}>
                <td><a href={leadUrl({ lead: row.id })}>{row.title}<ChevronRight size={14} aria-hidden="true" /></a><small>{[row.industry, data.sources[row.source], row.interest].filter(Boolean).join(' · ')}</small>
                  {row.notes && <details className="crm-social-profiles lead-row-notes"><summary>Notes</summary><p>{row.notes}</p></details>}
                </td>
                <td><StageBadge stage={row.stage} labels={labels} />{row.converted && <small>Converted</small>}</td>
                <td>{row.contact || '—'}<small>{row.email}</small><small>{row.phone}</small>
                  {row.website && <div className="lead-row-website"><WebsiteLink value={row.website} compact /></div>}
                  {row.socialProfiles && <SocialProfiles value={row.socialProfiles} compact />}
                </td>
                <td>{data.owners.find(owner => owner.id === row.assigneeId)?.name ?? 'Unassigned'}</td>
                <td className={overdue ? 'lead-overdue' : undefined}>{dateLabel(row.followUpOn)}{overdue && <small>Overdue</small>}
                  {row.lastContactOn && <small className="lead-last-contact">Last contact {dateLabel(row.lastContactOn)}</small>}
                </td>
                <td>{row.estimatedMinor == null ? '—' : <>{price(row.estimatedMinor, data.currency)}<small>{frequencies[row.basis]}</small></>}</td>
              </tr>;
            })}</tbody>
          </table></div> : <div className="crm-empty">
            <div className="crm-empty-mark" aria-hidden="true"><Target size={27} /></div>
            <h2>{noLeads ? 'No leads yet' : 'No leads match these filters'}</h2>
            {noLeads && hasAdmin(user) ? newButton('Add your first lead') : !noLeads &&
              <button className="crm-text-button" onClick={() => { setSearch(''); apply({ stage: 'all', follow: 'all', days: '0', q: '' }); }}>Clear filters</button>}
          </div>}
          {(data.total > 0 || data.page > 1) && <div className="crm-pagination">
            <span>{data.leads.length ? (data.page - 1) * data.pageSize + 1 + '–' + Math.min(data.page * data.pageSize, data.total) + ' of ' + data.total : 'No results on this page'}</span>
            <div>
              {data.page > 1 && <button className="icon-button" onClick={() => apply({ page: String(data.page - 1) })} aria-label="Previous page"><ChevronLeft size={16} /></button>}
              {data.page * data.pageSize < data.total && <button className="icon-button" onClick={() => apply({ page: String(data.page + 1) })} aria-label="Next page"><ChevronRight size={16} /></button>}
            </div>
          </div>}
        </section>
      </section>}
  </>;
}

function NewLead({ expired, close }) {
  const options = useLeadData('/api/leads/options', expired);
  const action = useLeadAction(expired);
  const dialog = useRef(null);
  const input = useRef(null);
  const [draft, setDraft] = useState({ title: '', source: 'manual', contact: '', email: '', phone: '', interest: '', enquiry: '' });
  const [contact, showContact] = useState(false);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => { if (options.data) input.current?.focus(); }, [options.data]);

  return <dialog className="client-sheet" ref={dialog} aria-labelledby="new-lead-title" onCancel={event => { event.preventDefault(); if (!action.busy) close(); }}>
    <header className="client-sheet-heading"><div className="client-sheet-icon"><Target size={24} /></div>
      <button className="icon-button" type="button" aria-label="Close new lead" onClick={close} disabled={action.busy}><X size={19} /></button>
      <h2 id="new-lead-title">New lead</h2><p>Only the business name is required.</p>
    </header>
    {options.data ? <form className="client-sheet-form" onSubmit={event => {
      event.preventDefault();
      action.save('/api/leads', 'POST', draft, result => location.replace(leadUrl({ lead: result.id })));
    }}>
      <div className="client-sheet-fields">
        <Field label="Business name" value={draft.title} onChange={set('title')} maxLength={160} inputRef={input} required />
        <LeadMatches title={draft.title} email={draft.email} expired={expired} />
        <SourceChoices options={options.data.sources} value={draft.source} onChange={set('source')} />
        <Field label="Interested services" value={draft.interest} onChange={set('interest')} />
        {contact ? <fieldset className="client-contact-fields"><legend>Contact details</legend>
          <Field label="Contact name" value={draft.contact} onChange={set('contact')} maxLength={100} required={!!(draft.email || draft.phone)} />
          <Field label="Email" value={draft.email} onChange={set('email')} type="email" maxLength={254} />
          <Field label="Phone" value={draft.phone} onChange={set('phone')} type="tel" maxLength={80} />
        </fieldset> : <button type="button" className="client-add-contact" onClick={() => showContact(true)}><Plus size={16} /> Add contact details</button>}
        <details className="crm-form-details"><summary>Enquiry details</summary><div>
          <Field label="What did the business ask for?" type="textarea" value={draft.enquiry} onChange={set('enquiry')} />
        </div></details>
      </div>
      <footer className="client-sheet-footer"><Actions action={action} label="Create lead" cancel={close} /></footer>
    </form> : <Load error={options.error} retry={options.retry} />}
  </dialog>;
}

function Details({ values }) {
  const present = values.filter(([, value]) => value != null && value !== '');
  return present.length ? <dl className="crm-details">{present.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p className="crm-muted">No details recorded.</p>;
}

function LeadForm({ data, user, expired, saved, cancel }) {
  const { lead, currency } = data;
  const [draft, setDraft] = useState(() => ({
    ...lead, estimatedMinor: lead.estimatedMinor == null ? '' : (lead.estimatedMinor / 100).toFixed(2),
    agreement: { ...lead.agreement, priceMinor: lead.agreement.priceMinor == null ? '' : (lead.agreement.priceMinor / 100).toFixed(2) },
  }));
  const action = useLeadAction(expired);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  const setAgreement = key => value => setDraft(previous => ({ ...previous, agreement: { ...previous.agreement, [key]: value } }));
  const text = (key, label, type = 'text') => <Field label={label} value={draft[key]} onChange={set(key)} type={type} required={key === 'title'} />;
  const ownerOptions = Object.fromEntries([['', 'Unassigned'], ...data.owners.map(owner => [owner.id, owner.name])]);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault();
    action.save('/api/leads/' + encodeURIComponent(lead.id), 'PATCH', {
      ...draft, activity: undefined, action: 'profile', estimatedMinor: toMinor(draft.estimatedMinor),
      agreement: { ...draft.agreement, priceMinor: toMinor(draft.agreement.priceMinor) },
    }, saved);
  }}>
    <fieldset><legend>Business and contact</legend><div className="crm-form-grid">
      {text('title', 'Business name')}{text('industry', 'Industry')}{text('contact', 'Contact name')}{text('email', 'Email', 'email')}
      {text('phone', 'Phone', 'tel')}{text('website', 'Website')}{text('socialProfiles', 'Social profiles', 'textarea')}
      <SourceChoices options={data.sources} value={draft.source} onChange={set('source')} />
      {hasAdmin(user) && <ChoiceMenu label="Lead owner" value={draft.assigneeId} options={ownerOptions} onChange={set('assigneeId')} />}
    </div><LeadMatches title={draft.title} email={draft.email} skip={lead.id} expired={expired} /></fieldset>
    <fieldset><legend>Interest and follow-up</legend><div className="crm-form-grid">
      {text('interest', 'Interested services')}{text('estimatedMinor', 'Estimated value (' + currency + ')', 'number')}
      <ChoiceMenu label="Estimate period" value={draft.basis} options={{ 'one-time': 'One time', monthly: 'Monthly' }} onChange={set('basis')} />
      {text('lastContactOn', 'Last contact date', 'date')}{text('followUpOn', 'Next follow-up date', 'date')}
      <label className="lead-reminder"><input type="checkbox" checked={draft.reminder} onChange={event => set('reminder')(event.target.checked)} /> Remind the lead owner on the dashboard</label>
    </div>{text('enquiry', 'Enquiry details', 'textarea')}{text('followUpNotes', 'Follow-up notes', 'textarea')}
      <Field label="Lead notes" value={draft.notes} maxLength={4000} type="textarea" onChange={set('notes')} />
    </fieldset>
    <details className="crm-form-details"><summary>Agreed service for conversion</summary>
      <div className="crm-form-grid">
        <Field label="Service name" value={draft.agreement.name} onChange={setAgreement('name')} maxLength={120} />
        <Field label="Package" value={draft.agreement.packageName} onChange={setAgreement('packageName')} maxLength={120} />
        <ChoiceMenu label="Billing frequency" options={{ '': 'Not set', ...frequencies }} value={draft.agreement.frequency} onChange={setAgreement('frequency')} />
        {user.role === 'super-admin' && <Field label={'Agreed price (' + currency + ')'} value={draft.agreement.priceMinor} onChange={setAgreement('priceMinor')} type="number" />}
        <Field label="Included deliverables" value={draft.agreement.deliverables} onChange={setAgreement('deliverables')} type="textarea" />
      </div>
    </details>
    {draft.stage === 'lost' && text('lostReason', 'Lost reason', 'textarea')}
    <Actions action={action} label="Save changes" cancel={cancel} />
  </form>;
}

function Conversion({ lead, expired, close }) {
  const url = '/api/leads/' + encodeURIComponent(lead.id) + '/conversion';
  const options = useLeadData(url, expired);
  const action = useLeadAction(expired);
  const [selected, setSelected] = useState('');
  const candidates = options.data?.candidates ?? [];
  const defaultMatch = candidates.length === 1 && candidates[0].exactName ? candidates[0].id : '';
  const clientId = selected || defaultMatch;
  const pending = options.data?.pending;
  const already = options.data?.clientId;
  return <section className="panel lead-conversion">
    <div className="panel-heading"><div><h2>Convert won lead</h2>
      <p>{already ? 'This lead is already linked to a client.' : pending ? 'Resume the saved conversion.' : candidates.length ? 'Choose the existing client to keep one record for this business.' : 'This will create a client and start onboarding.'}</p></div>
      <button className="icon-button" type="button" aria-label="Close conversion" onClick={close}><X size={17} /></button>
    </div>
    {!options.data ? <Load error={options.error} retry={options.retry} /> : already ?
      <a className="action-button" href={clientLink(already)}>Open client</a> :
      <form onSubmit={event => {
        event.preventDefault();
        action.save(url, 'POST', { clientId }, result => location.assign(clientLink(result.clientId)));
      }}>
        {!!candidates.length && !pending && <div className="lead-matches">{candidates.map(candidate => <label key={candidate.id}>
          <input type="radio" name="matched-client" checked={clientId === candidate.id} onChange={() => setSelected(candidate.id)} />
          <span><strong>{candidate.title}</strong><small>{[candidate.exactName && 'Business name', candidate.sameWebsite && 'Website', candidate.sameEmail && 'Contact email', candidate.status === 'archived' && 'Archived'].filter(Boolean).join(' · ')}</small></span>
        </label>)}</div>}
        {action.error && <p className="auth-error" role="alert">{action.error} <button type="button" className="crm-text-button" onClick={() => { setSelected(''); options.retry(); }}>Refresh matches</button></p>}
        <button type="submit" className="action-button" disabled={action.busy || (!!candidates.length && !clientId && !pending)}>
          {action.busy ? 'Converting…' : pending ? 'Resume conversion' : candidates.length ? 'Link existing client' : 'Create client'}
        </button>
      </form>}
  </section>;
}

function LeadWorkspace({ user, expired, id }) {
  const path = '/api/leads/' + encodeURIComponent(id);
  const state = useLeadData(path, expired);
  const action = useLeadAction(expired);
  const stageAction = useLeadAction(expired);
  const [edit, setEdit] = useState(false);
  const [convert, setConvert] = useState(false);
  const [log, setLog] = useState(false);
  const [contact, setContact] = useState({ contactOn: '', note: '' });
  const [notice, setNotice] = useState('');
  const data = state.data;
  const lead = data?.lead;
  if (!lead) return <><a className="crm-back" href={leadUrl()}><ArrowLeft size={16} /> Leads</a><Load error={state.error} retry={state.retry} /></>;
  const labels = stageNames(data.stages);
  const availableStages = stageNames(data.stages.filter(stage => !stage.archived || stage.id === lead.stage));
  const locked = lead.converted || lead.converting;
  function saved(response, note = 'Lead updated.') {
    state.setData(response);
    setEdit(false);
    setLog(false);
    setNotice(note);
  }
  return <>
    <a className="crm-back" href={leadUrl()}><ArrowLeft size={16} /> Leads</a>
    <div className="intro crm-intro">
      <div><h1>{lead.title}</h1><div className="crm-profile-status"><StageBadge stage={lead.stage} labels={labels} /> {lead.converted && <span className="client-status client-status-active">Converted</span>}</div></div>
      <div className="crm-actions">
        {!edit && !locked && <button type="button" className="basic-button" onClick={() => { setEdit(true); setNotice(''); }}>Edit lead</button>}
        {lead.client && <a className="action-button" href={clientLink(lead.client.id)}>Open client</a>}
        {!lead.converted && lead.stage === 'won' && hasAdmin(user) && !convert && <button type="button" className="action-button" onClick={() => setConvert(true)}>Convert to client</button>}
      </div>
    </div>
    {notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    {convert && <Conversion lead={lead} expired={expired} close={() => setConvert(false)} />}
    {edit ? <LeadForm data={data} user={user} expired={expired} saved={saved} cancel={() => setEdit(false)} /> : <>
      {!locked && <div className="lead-workspace-toolbar">
        <ChoiceMenu compact label="Pipeline stage" options={availableStages} value={lead.stage} onChange={stage => {
          if (!stageAction.busy && stage !== lead.stage) stageAction.save(path, 'PATCH', { action: 'stage', revision: lead.revision, stage, lostReason: lead.lostReason }, saved);
        }} />
        {stageAction.error && <p className="auth-error" role="alert">{stageAction.error}</p>}
      </div>}
      <div className="main-grid crm-workspace-grid lead-workspace-grid">
        <section className="panel"><h2>Company and contact</h2><Details values={[
          ['Industry', lead.industry], ['Contact', lead.contact], ['Email', lead.email], ['Phone', lead.phone], ['Website', lead.website && <WebsiteLink value={lead.website} />],
          ['Social profiles', lead.socialProfiles && <SocialProfiles value={lead.socialProfiles} />], ['Source', data.sources[lead.source]], ['Owner', data.owners.find(owner => owner.id === lead.assigneeId)?.name],
        ]} /></section>
        <section className="panel"><h2>Follow-up</h2><Details values={[
          ['Next follow-up', lead.followUpOn && dateLabel(lead.followUpOn)], ['Last contact', lead.lastContactOn && dateLabel(lead.lastContactOn)],
          ['Reminder', lead.reminder && 'Dashboard reminder on'], ['Notes', lead.followUpNotes],
        ].filter(([, value]) => value)} /></section>
        <section className="panel"><h2>Deal details</h2><Details values={[
          ['Enquiry', lead.enquiry], ['Interested services', lead.interest], ['Estimate', lead.estimatedMinor == null ? '' : price(lead.estimatedMinor, data.currency) + ' · ' + frequencies[lead.basis]],
          ['Agreed service', lead.agreement.name], ['Package', lead.agreement.packageName], ['Billing', frequencies[lead.agreement.frequency]],
          ['Agreed price', lead.agreement.priceMinor == null ? '' : price(lead.agreement.priceMinor, data.currency)], ['Deliverables', lead.agreement.deliverables],
          ['Notes', lead.notes], ['Lost reason', lead.stage === 'lost' ? lead.lostReason : ''],
        ]} /></section>
        <section className="panel">
          <div className="panel-heading"><h2>Activity</h2><button type="button" className="basic-button" onClick={() => {
            setLog(value => !value);
            setContact({ contactOn: data.today, note: '' });
          }}>Log contact</button></div>
          {log && <form className="lead-log-form" onSubmit={event => {
            event.preventDefault();
            action.save(path, 'PATCH', { action: 'contact', revision: lead.revision, ...contact }, result => saved(result, 'Contact logged.'));
          }}>
            <Field label="Contact date" type="date" value={contact.contactOn} onChange={contactOn => setContact({ ...contact, contactOn })} required />
            <Field label="Contact note" type="textarea" value={contact.note} maxLength={2500} onChange={note => setContact({ ...contact, note })} required />
            <Actions action={action} label="Save contact" cancel={() => setLog(false)} />
          </form>}
          {lead.activity.length ? <ul className="crm-activity">{lead.activity.map(entry => <li key={entry.id}><strong>{entry.title}</strong>
            <small>{entry.actor} · {entry.contactOn ? dateLabel(entry.contactOn) : new Date(entry.at).toLocaleDateString('en-GB')}</small>
            {entry.toStage && <p>{labels[entry.fromStage] ?? entry.fromStage} → {labels[entry.toStage] ?? entry.toStage}</p>}
            {entry.note && <p>{entry.note}</p>}
          </li>)}</ul> : <p className="crm-muted">No activity recorded.</p>}
        </section>
      </div>
    </>}
  </>;
}

function PipelineEditor({ stages, revision: initialRevision, expired }) {
  const [draft, setDraft] = useState(stages);
  const [revision, setRevision] = useState(initialRevision);
  const [saved, setSaved] = useState(false);
  const action = useLeadAction(expired);
  function move(index, by) {
    const next = [...draft];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setDraft(next);
    setSaved(false);
  }
  return <form className="panel crm-form lead-pipeline" onSubmit={event => {
    event.preventDefault();
    action.save('/api/leads/pipeline', 'PATCH', { stages: draft, revision }, result => {
      setDraft(result.stages); setRevision(result.pipelineRevision); setSaved(true);
    });
  }}>
    <p className="crm-muted">Rename or reorder stages and add your own. Archived stages keep their existing leads.</p>
    {draft.map((stage, index) => <div className="lead-pipeline-row" key={stage.id || stage.draftId}>
      <Field label={stage.id === 'won' || stage.id === 'lost' ? stage.id === 'won' ? 'Won stage label' : 'Lost stage label' : 'Stage ' + (index + 1)} value={stage.label} maxLength={45} required
        onChange={label => { setSaved(false); setDraft(previous => previous.map((row, position) => position === index ? { ...row, label } : row)); }} />
      <button className="icon-button" type="button" disabled={index === 0} aria-label={'Move ' + stage.label + ' up'} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
      <button className="icon-button" type="button" disabled={index === draft.length - 1} aria-label={'Move ' + stage.label + ' down'} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
      {stage.id?.startsWith('custom-') && <button className="crm-text-button" type="button" onClick={() => {
        setDraft(previous => previous.map((row, position) => position === index ? { ...row, archived: !row.archived } : row)); setSaved(false);
      }}>{stage.archived ? 'Restore stage' : 'Archive stage'}</button>}
      {!stage.id && <button className="crm-text-button" type="button" onClick={() => setDraft(previous => previous.filter((_, position) => position !== index))}>Remove new stage</button>}
    </div>)}
    <button className="basic-button" type="button" disabled={draft.length >= 30} onClick={() => {
      setDraft(previous => [...previous, { draftId: crypto.randomUUID(), label: '' }]); setSaved(false);
    }}><Plus size={15} /> Add stage</button>
    {saved && <p className="account-success" role="status"><Check size={14} /> Pipeline saved.</p>}
    <Actions action={action} label="Save pipeline" />
  </form>;
}

function Pipeline({ expired }) {
  const state = useLeadData('/api/leads/options', expired);
  return <><a className="crm-back" href={leadUrl()}><ArrowLeft size={16} /> Leads</a><div className="intro"><h1>Pipeline settings</h1></div>
    {state.data ? <PipelineEditor stages={state.data.stages} revision={state.data.pipelineRevision} expired={expired} /> : <Load error={state.error} retry={state.retry} />}</>;
}

export function Leads({ user, expired }) {
  const [id, setId] = useState(() => new URLSearchParams(location.search).get('lead'));
  useEffect(() => {
    function restored() { setId(new URLSearchParams(location.search).get('lead')); }
    window.addEventListener('popstate', restored);
    return () => window.removeEventListener('popstate', restored);
  }, []);
  function open() {
    history.pushState({ leadSheet: true }, '', leadUrl({ lead: 'new' }));
    setId('new');
  }
  function close() {
    if (history.state?.leadSheet) history.back();
    else { history.replaceState(null, '', leadUrl()); setId(null); }
  }
  if (id === 'pipeline' && hasAdmin(user)) return <Pipeline expired={expired} />;
  if (id && !['pipeline', 'new'].includes(id)) return <LeadWorkspace user={user} expired={expired} id={id} />;
  return <><Directory user={user} expired={expired} openSheet={open} />{id === 'new' && hasAdmin(user) && <NewLead expired={expired} close={close} />}</>;
}
