import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Copy, Mail, Plus, Search, Users, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { roleLabels } from './Accounts.jsx';

const statuses = { active: 'Active', invited: 'Invited', inactive: 'Inactive', all: 'All accounts' };
const availabilityLabels = { available: 'Available', limited: 'Limited', away: 'Away' };
const categories = [['assigned', 'Assigned'], ['open', 'Open'], ['completed', 'Completed'], ['overdue', 'Overdue']];
const isSuper = user => user.role === 'super-admin';
const teamApi = id => '/api/team/' + encodeURIComponent(id);
const taskDetails = id => '/?view=tasks&task=' + encodeURIComponent(id);
const tasksFor = id => '/?view=tasks&assignee=' + encodeURIComponent(id);
const clientLink = id => '/?view=clients&client=' + encodeURIComponent(id);
const projectLink = id => '/?view=projects&project=' + encodeURIComponent(id);

export const teamWorkloadUrl = '/?view=team&mode=workload';
export const teamMemberWorkloadUrl = id => '/?view=team&member=' + encodeURIComponent(id) + '&tab=workload';

function url(changes = {}) {
  const here = new URLSearchParams(location.search);
  const params = new URLSearchParams({ view: 'team' });
  if (here.get('view') === 'team') {
    for (const key of ['mode', 'status', 'role', 'q', 'page']) if (here.get(key)) params.set(key, here.get(key));
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value == null || value === '') params.delete(key);
    else params.set(key, value);
  }
  return '/?' + params;
}

function date(value) {
  if (!value) return '';
  return new Date(value + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function initials(name) {
  return name?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() || '?';
}

async function request(path, { method, body, signal } = {}) {
  const result = await fetch(path, { method, signal, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await result.json();
  if (!result.ok) throw Object.assign(new Error(data.error || 'Could not complete the request.'), { status: result.status });
  return data;
}

function useRead(path, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request(path, { signal: controller.signal }).then(setData).catch(failure => {
      if (failure.status === 401) expired();
      if (failure.name !== 'AbortError') setError(failure.message);
    });
    return () => controller.abort();
  }, [path, expired, version]);
  return { data, setData, error, refresh: () => setVersion(value => value + 1) };
}

function useWrite(expired) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(path, method, body, saved) {
    setBusy(true);
    setError('');
    try { saved(await request(path, { method, body })); }
    catch (failure) {
      if (failure.status === 401) expired();
      setError(failure.message);
    } finally { setBusy(false); }
  }
  return { busy, error, run };
}

function Load({ state }) {
  return <div className="panel crm-state"><p role={state.error ? 'alert' : 'status'}>{state.error || 'Loading team…'}</p>
    {!!state.error && <button className="basic-button" onClick={state.refresh}>Try again</button>}</div>;
}

function Field({ label, value, set, type = 'text', required, maxLength, inputRef }) {
  const props = { value: value ?? '', required, maxLength, onChange: event => set(event.target.value) };
  return <label className="crm-field"><span>{label}</span>
    {type === 'textarea' ? <textarea rows={3} {...props} /> : <input type={type} ref={inputRef} {...props} />}
  </label>;
}

function Actions({ action, label, cancel }) {
  return <>
    {!!action.error && <p className="auth-error" role="alert">{action.error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : label}</button>
      {cancel && <button className="basic-button" type="button" disabled={action.busy} onClick={cancel}>Cancel</button>}</div>
  </>;
}

function AccountBadge({ status }) {
  return <span className={'client-status' + (status === 'active' ? ' client-status-active' : '')}>{statuses[status] ?? status}</span>;
}

function Availability({ status }) {
  return <span className={'team-availability team-' + status}><i aria-hidden="true" />{availabilityLabels[status] ?? status}</span>;
}

function Directory({ user, expired, openInvite }) {
  const query = new URLSearchParams(location.search);
  const workload = query.get('mode') === 'workload';
  const status = query.get('status') ?? 'active';
  const role = query.get('role') ?? '';
  const [draft, setDraft] = useState(query.get('q') ?? '');
  const [term, setTerm] = useState(draft);
  const page = query.get('page') ?? '1';
  const state = useRead('/api/team?' + new URLSearchParams({ q: term, role, status, page }), expired);
  const data = state.data;

  useEffect(() => {
    const value = draft.trim();
    if (value === term) return;
    const timer = setTimeout(() => {
      history.replaceState(history.state, '', url({ q: value, page: null, member: new URLSearchParams(location.search).get('member') }));
      setTerm(value);
    }, 240);
    return () => clearTimeout(timer);
  }, [draft, term]);

  return <>
    <div className="intro crm-intro"><h1>{workload ? 'Team workload' : 'Team'}</h1>
      <div className="crm-actions">
        <a className="basic-button" href={url({ mode: workload ? null : 'workload', page: null })}>{workload ? 'Directory' : 'Workload'}</a>
        {isSuper(user) && <a className="action-button" href={url({ member: 'invite' })} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); openInvite();
        }}><Plus size={16} /> Invite member</a>}
      </div>
    </div>
    {state.error || !data ? <Load state={state} /> : <section className="lead-directory" aria-label={workload ? 'Team workload' : 'Team directory'}>
      <div className="crm-toolbar task-toolbar">
        <div className="crm-filters" role="group" aria-label="Account status">
          {Object.entries(statuses).map(([value, label]) => <a key={value} href={url({ status: value === 'active' ? null : value, q: draft.trim(), page: null })}
            aria-current={status === value ? 'true' : undefined}>{label}</a>)}
        </div>
        <form className="crm-search" role="search" onSubmit={event => { event.preventDefault(); setTerm(draft.trim()); history.replaceState(history.state, '', url({ q: draft.trim(), page: null })); }}>
          <Search size={16} aria-hidden="true" /><input type="search" aria-label="Search team" placeholder="Search name or skill…" value={draft} maxLength={120} onChange={event => setDraft(event.target.value)} />
          {!!draft && <button type="button" aria-label="Clear team search" onClick={() => setDraft('')}><X size={15} /></button>}
        </form>
        <ChoiceMenu compact label="Role" value={role} options={{ '': 'Any role', ...roleLabels }} onChange={value => location.assign(url({ role: value, q: draft.trim(), page: null }))} />
      </div>
      <section className="panel crm-results">
        {data.members.length ? <div className="crm-table-wrap" role="region" aria-label="Team table" tabIndex={0}><table className="crm-table team-table">
          <thead><tr><th scope="col">Team member</th><th scope="col">Role</th>{workload ? categories.map(([key, label]) => <th scope="col" key={key}>{label}</th>) :
            <><th scope="col">Availability</th><th scope="col">Open tasks</th><th scope="col">Status</th></>}</tr></thead>
          <tbody>{data.members.map(member => <tr key={member.id}>
            <td><div className="team-person"><span className="studio-avatar" aria-hidden="true">{initials(member.name)}</span><span>
              <a href={url({ member: member.id, tab: workload ? 'workload' : null })}>{member.name}<ChevronRight size={14} aria-hidden="true" /></a>
              <small>{member.email}</small></span></div></td>
            <td>{roleLabels[member.role]}</td>
            {workload ? categories.map(([key]) => <td key={key}>{member.workload[key]}</td>) : <>
              <td><Availability status={member.availability} /></td>
              <td><a href={url({ member: member.id, tab: 'workload' })} aria-label={'Workload for ' + member.name}>{member.workload.open}</a></td>
              <td><AccountBadge status={member.status} /></td>
            </>}
          </tr>)}</tbody>
        </table></div> : <div className="crm-empty"><div className="crm-empty-mark" aria-hidden="true"><Users size={25} /></div><h2>No matching team members</h2></div>}
        {workload && !!data.members.length && <p className="task-workload-note">Counts show assigned work. Consider task complexity, deadlines, and availability when allocating work.</p>}
        {(data.page > 1 || data.total > data.pageSize) && <div className="crm-pagination"><span>Page {data.page} · {data.total} people</span><div>
          {data.page > 1 && <a href={url({ page: data.page - 1 })} aria-label="Previous page"><ChevronLeft size={16} /></a>}
          {data.page * data.pageSize < data.total && <a href={url({ page: data.page + 1 })} aria-label="Next page"><ChevronRight size={16} /></a>}
        </div></div>}
      </section>
    </section>}
  </>;
}

function InviteLink({ invite }) {
  const shareUrl = location.origin + '/#invite=' + encodeURIComponent(invite.token);
  const [notice, setNotice] = useState('');
  return <div className="team-invite-link">
    <label className="crm-field"><span>Invitation link</span><input readOnly value={shareUrl} onFocus={event => event.target.select()} /></label>
    <button className="basic-button" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(shareUrl); setNotice('Copied.'); }
      catch { setNotice('Select and copy the invitation link.'); }
    }}><Copy size={15} /> Copy link</button>
    <p className="crm-muted">Send this one-time link to the invited member. It expires {new Date(invite.expiresAt).toLocaleDateString('en-GB')}.</p>
    {!!notice && <p className="account-success" role="status">{notice}</p>}
  </div>;
}

function Invite({ close, expired }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const action = useWrite(expired);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('team-member');
  const [invite, setInvite] = useState(null);
  useEffect(() => {
    const sheet = dialog.current;
    sheet.showModal();
    input.current?.focus();
    return () => sheet.close();
  }, []);
  return <dialog ref={dialog} className="client-sheet" aria-labelledby="team-invite-title" onCancel={event => { event.preventDefault(); if (!action.busy) close(); }}>
    <header className="client-sheet-heading"><div className="client-sheet-icon"><Mail size={22} /></div>
      <button className="icon-button" type="button" aria-label="Close invitation" disabled={action.busy} onClick={close}><X size={18} /></button>
      <h2 id="team-invite-title">{invite ? 'Invitation ready' : 'Invite a team member'}</h2>
    </header>
    {invite ? <div className="client-sheet-fields">
      <InviteLink invite={invite} /><a className="action-button" href={url({ member: invite.id })}>Open member profile</a>
    </div> : <form className="client-sheet-form" onSubmit={event => {
      event.preventDefault(); action.run('/api/team/invite', 'POST', { name, email, role }, setInvite);
    }}>
      <div className="client-sheet-fields">
        <Field label="Full name" value={name} set={setName} maxLength={80} inputRef={input} required />
        <Field label="Email address" value={email} set={setEmail} type="email" maxLength={254} required />
        <ChoiceMenu label="Role" value={role} options={roleLabels} onChange={setRole} />
      </div>
      <footer className="client-sheet-footer"><Actions action={action} label="Create invitation" cancel={close} /></footer>
    </form>}
  </dialog>;
}

function Details({ rows }) {
  const present = rows.filter(([, value]) => value);
  return present.length ? <dl className="crm-details">{present.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> :
    <p className="crm-muted">No details recorded.</p>;
}

function EditProfile({ data, user, expired, saved, cancel }) {
  const member = data.member;
  const [draft, setDraft] = useState(member);
  const action = useWrite(expired);
  const set = key => value => setDraft(previous => ({ ...previous, [key]: value }));
  const admin = ['super-admin', 'admin'].includes(user.role);
  return <form className="panel crm-form" onSubmit={event => {
    event.preventDefault(); action.run(teamApi(member.id), 'PATCH', { ...draft, action: 'profile' }, saved);
  }}>
    <div className="crm-form-grid">
      {admin && <Field label="Full name" value={draft.name} set={set('name')} maxLength={80} required />}
      <Field label="Phone" value={draft.phone} set={set('phone')} type="tel" maxLength={80} />
      {admin && <ChoiceMenu label="Engagement type" value={draft.engagement} options={{ '': 'Not set', ...data.engagementNames }} onChange={set('engagement')} />}
      {admin && <Field label="Start date" value={draft.startOn} set={set('startOn')} type="date" />}
      <ChoiceMenu label="Availability" value={draft.availability} options={data.availabilityNames} onChange={set('availability')} />
      <Field label="Available from" value={draft.availableOn} set={set('availableOn')} type="date" />
    </div>
    <Field label="Skills" value={draft.skills} set={set('skills')} type="textarea" maxLength={2000} />
    <Field label="Availability notes" value={draft.availabilityNote} set={set('availabilityNote')} type="textarea" maxLength={2000} />
    {isSuper(user) && <Field label="Private notes (Super Admins)" value={draft.internalNotes} set={set('internalNotes')} type="textarea" maxLength={2000} />}
    <Actions action={action} label="Save profile" cancel={cancel} />
  </form>;
}

function Overview({ data }) {
  const person = data.member;
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <section className="panel"><h2>Profile</h2><Details rows={[
      ['Email', person.email], ['Phone', person.phone], ['Role', roleLabels[person.role]],
      ['Engagement', data.engagementNames[person.engagement]], ['Start date', date(person.startOn)], ['Skills', person.skills],
    ]} /></section>
    <section className="panel"><h2>Availability</h2><Details rows={[
      ['Availability', <Availability status={person.availability} />], ['Available from', date(person.availableOn)], ['Notes', person.availabilityNote],
    ]} /></section>
    {person.internalNotes && <section className="panel crm-wide"><h2>Private notes</h2><p className="task-description">{person.internalNotes}</p></section>}
  </div>;
}

function Workload({ data }) {
  const member = data.member;
  return <>
    <div className="metrics team-metrics" aria-label="Member task workload">
      {categories.map(([key, label]) => <div className="metric" key={key}><span className="metric-label">{label}</span><strong className="metric-value">{data.workload[key]}</strong></div>)}
    </div>
    <section className="panel crm-section">
      <div className="panel-heading"><h2>Open assigned tasks</h2><a className="action-button" href={tasksFor(member.id)}>View assigned tasks <ArrowRight size={16} /></a></div>
      {data.tasks.length ? <ul className="record-list">{data.tasks.map(task => <li key={task.id}>
        <a className="task-record-link" href={taskDetails(task.id)}><span><strong>{task.title}</strong>{task.dueOn && <small>Due {date(task.dueOn)}</small>}</span><ChevronRight size={16} /></a>
      </li>)}</ul> : <p className="crm-muted">No open tasks assigned to {member.name}.</p>}
    </section>
  </>;
}

function Assignments({ data, expired, saved }) {
  const action = useWrite(expired);
  const [kind, setKind] = useState('project');
  const [target, setTarget] = useState('');
  const [confirm, setConfirm] = useState(null);
  const rows = kind === 'client' ? data.clientOptions : data.projectOptions;
  const options = Object.fromEntries([['', 'Choose an assignment'], ...rows.filter(row =>
    !data.assignments[kind === 'client' ? 'clients' : 'projects'].some(item => item.id === row.id &&
      (kind === 'client' ? (data.member.role === 'manager' ? item.manager : item.direct) : data.member.role === 'manager' ? item.manager : item.member || item.manager)),
  ).map(row => [row.id, row.title])]);
  function change(kindToSave, id, assigned) {
    action.run(teamApi(data.member.id) + '/assignments', 'PATCH', { kind: kindToSave, targetId: id, assigned }, result => {
      setTarget(''); setConfirm(null); saved(result, assigned ? 'Assignment saved.' : 'Assignment removed.');
    });
  }
  return <>
    {data.canAssign && data.member.status !== 'inactive' && <form className="panel team-assignment-form" onSubmit={event => {
      event.preventDefault(); if (target) change(kind, target, true);
    }}><h2>Add assignment</h2><div className="crm-form-grid">
      <ChoiceMenu label="Type" value={kind} options={{ project: 'Project', client: 'Client' }} onChange={value => { setKind(value); setTarget(''); }} />
      <ChoiceMenu label="Assignment" value={target} options={options} onChange={setTarget} />
    </div><button type="submit" className="action-button" disabled={!target || action.busy}>Assign member</button></form>}
    {!!action.error && <p className="auth-error" role="alert">{action.error}</p>}
    {confirm && <section className="panel crm-archive"><h2>Remove {confirm.title}?</h2><p>This removes the direct assignment.</p>
      <div className="crm-actions"><button className="action-button" type="button" disabled={action.busy} onClick={() => change(confirm.kind, confirm.id, false)}>Remove assignment</button>
        <button className="basic-button" type="button" onClick={() => setConfirm(null)}>Cancel</button></div>
    </section>}
    <div className="main-grid crm-workspace-grid lead-workspace-grid">
      {[[ 'client', 'Clients', data.assignments.clients ], ['project', 'Projects', data.assignments.projects]].map(([key, title, items]) =>
        <section className="panel" key={key}><h2>{title}</h2>
          {items.length ? <ul className="project-checkpoints">{items.map(item => <li className="team-assignment-row" key={item.id}>
            <div>{key === 'project' || item.canOpen ? <a className="crm-simple-link" href={key === 'project' ? projectLink(item.id) : clientLink(item.id)}>{item.title}</a> : <strong>{item.title}</strong>}
              <small>{item.manager ? 'Manager' : key === 'client' && !item.direct ? 'Via project' : 'Assigned'}</small></div>
            {data.canAssign && (key === 'client' ? item.direct : item.member || item.manager) && <button type="button" className="crm-text-button" aria-label={'Remove ' + item.title}
              onClick={() => setConfirm({ kind: key, id: item.id, title: item.title })}>Remove</button>}
          </li>)}</ul> : <p className="crm-muted">No {title.toLowerCase()} assigned.</p>}
        </section>)}
    </div>
  </>;
}

function Account({ data, expired, saved }) {
  const person = data.member;
  const [role, setRole] = useState(person.role);
  const [status, setStatus] = useState(person.status);
  const [invite, setInvite] = useState(null);
  const action = useWrite(expired);
  return <div className="main-grid crm-workspace-grid lead-workspace-grid">
    <form className="panel team-assignment-form" onSubmit={event => {
      event.preventDefault(); setInvite(null); action.run(teamApi(person.id), 'PATCH', { action: 'account', role, status, revision: person.revision }, saved);
    }}>
      <h2>Access</h2>
      <ChoiceMenu label="Role" value={role} options={roleLabels} onChange={setRole} />
      <ChoiceMenu label="Account status" value={status} options={person.status === 'invited' ? { invited: 'Invited', inactive: 'Inactive' } :
        person.inviteOnly ? { inactive: 'Inactive' } : { active: 'Active', inactive: 'Inactive' }} onChange={setStatus} />
      {status === 'inactive' && person.status !== 'inactive' && <p className="crm-muted">This ends access immediately and keeps the member’s work history.</p>}
      <Actions action={action} label="Save access" />
    </form>
    {person.inviteOnly && <section className="panel"><h2>Invitation</h2>
      {person.inviteExpiresAt && <p className="crm-muted">Expires {new Date(person.inviteExpiresAt).toLocaleDateString('en-GB')}.</p>}
      <button className="basic-button team-reissue" type="button" disabled={action.busy} onClick={() => {
        action.run(teamApi(person.id) + '/invite', 'POST', {}, result => {
          setInvite(result); setStatus('invited');
          saved({ ...data, member: { ...person, status: 'invited', revision: person.revision + 1, inviteExpiresAt: result.expiresAt } }, 'New invitation created.');
        });
      }}>Generate a new link</button>
      {invite && <InviteLink invite={invite} />}
    </section>}
  </div>;
}

function Member({ id, user, expired }) {
  const state = useRead(teamApi(id), expired);
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('tab') || 'overview');
  const [edit, setEdit] = useState(false);
  const [notice, setNotice] = useState('');
  const data = state.data;
  if (!data) return <><a className="crm-back" href={url()}><ArrowLeft size={16} /> Team</a><Load state={state} /></>;
  const person = data.member;
  const tabs = { overview: 'Overview', workload: 'Workload', assignments: 'Assignments', ...(data.canManageAccount && { account: 'Account' }) };
  const selected = Object.hasOwn(tabs, tab) ? tab : 'overview';
  function saved(result, message = 'Changes saved.') { state.setData(result); setEdit(false); setNotice(message); }
  return <>
    {user.role !== 'team-member' && <a className="crm-back" href={url()}><ArrowLeft size={16} /> Team</a>}
    <div className="intro crm-intro"><div className="team-profile-heading"><span className="studio-avatar" aria-hidden="true">{initials(person.name)}</span>
      <div><h1>{person.name}</h1><div className="team-profile-labels"><span>{roleLabels[person.role]}</span><AccountBadge status={person.status} /></div></div>
    </div>{selected === 'overview' && !edit && data.canEdit && <button className="action-button" onClick={() => { setEdit(true); setNotice(''); }}>Edit profile</button>}</div>
    {!!notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    <nav className="crm-tabs" aria-label="Team member workspace">{Object.entries(tabs).map(([key, label]) =>
      <button type="button" key={key} disabled={edit} aria-current={selected === key ? 'page' : undefined} onClick={() => {
        setTab(key); setNotice(''); history.replaceState(history.state, '', url({ member: id, tab: key === 'overview' ? null : key }));
      }}>{label}</button>)}</nav>
    {selected === 'overview' && (edit ? <EditProfile data={data} user={user} expired={expired} saved={saved} cancel={() => setEdit(false)} /> : <Overview data={data} />)}
    {selected === 'workload' && <Workload data={data} />}
    {selected === 'assignments' && <Assignments data={data} expired={expired} saved={saved} />}
    {selected === 'account' && <Account data={data} expired={expired} saved={saved} />}
  </>;
}

export function Team({ user, expired }) {
  const [id, setId] = useState(() => new URLSearchParams(location.search).get('member'));
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const change = () => setId(new URLSearchParams(location.search).get('member'));
    window.addEventListener('popstate', change);
    return () => window.removeEventListener('popstate', change);
  }, []);
  function open() { history.pushState({ teamInvite: true }, '', url({ member: 'invite' })); setId('invite'); }
  function close() {
    setRefresh(value => value + 1);
    if (history.state?.teamInvite) history.back();
    else { history.replaceState(null, '', url()); setId(null); }
  }
  if (user.role === 'team-member') return <Member id={id && id !== 'invite' ? id : 'me'} user={user} expired={expired} />;
  if (id && id !== 'invite') return <Member id={id} user={user} expired={expired} />;
  return <><Directory key={refresh} user={user} expired={expired} openInvite={open} />
    {id === 'invite' && isSuper(user) && <Invite close={close} expired={expired} />}</>;
}

export function AcceptTeamInvite({ token }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const action = useWrite(() => {});
  return <main className="auth-screen">
    <div className="auth-brand"><span className="brand-icon"><img src="/zeno-media.svg" alt="" /></span><strong>Zeno Studio OS</strong></div>
    <section className="auth-card" aria-labelledby="team-accept-title">
      <h1 id="team-accept-title">{done ? 'Invitation accepted' : 'Accept your invitation'}</h1>
      {done ? <p><a className="crm-simple-link" href="/">Sign in to Studio OS</a></p> : <>
        <p>Set a password for your invited workspace account.</p>
        <form onSubmit={event => {
          event.preventDefault(); setError('');
          if (password !== confirmation) return setError('The passwords do not match.');
          action.run('/api/auth/accept-invite', 'POST', { token, password }, () => setDone(true));
        }}>
          <label>New password<input type="password" minLength={12} maxLength={256} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required />
            <small>Use at least 12 characters.</small></label>
          <label>Confirm password<input type="password" minLength={12} maxLength={256} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
          {(error || action.error) && <p className="auth-error" role="alert">{error || action.error}</p>}
          <button className="auth-submit" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Accept invitation'}<ArrowRight size={17} /></button>
        </form>
      </>}
    </section>
  </main>;
}
