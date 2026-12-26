import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowLeft, ArrowRight, Bell, BriefcaseBusiness, CalendarDays,
  ChevronLeft, ChevronRight, Clock3, FileCheck, FileText, Inbox,
  LayoutDashboard, ListChecks, LogOut, PanelLeft, Receipt, ScanEye, Shield, Target, Users, UsersRound, Wallet, X,
} from 'lucide-react';
import { Accounts, roleLabels } from './Accounts.jsx';
import { Clients, activeClientsUrl } from './Clients.jsx';
import { Leads, leadUrl } from './Leads.jsx';
import { Projects, activeProjectsUrl } from './Projects.jsx';
import { Tasks, taskUrl } from './Tasks.jsx';
import { AcceptTeamInvite, Team, teamMemberWorkloadUrl, teamWorkloadUrl } from './Team.jsx';
import { Calendar as StudioCalendar } from './Calendar.jsx';
import { Content, contentUrl } from './Content.jsx';
import { Invoices, invoiceUrl } from './Invoices.jsx';
import { Quotations, quotationUrl } from './Quotations.jsx';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import './styles.css';
import './theme.css';

const view = new URLSearchParams(window.location.search).get('view');
const leadPeriods = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 0: 'All time' };

// Pages kept out of the menu. They still open from the calendar and direct links.
const hiddenFromMenu = ['content'];

const sections = {
  clients: { title: 'Active clients', icon: Users, empty: 'No active clients.' },
  leads: { title: 'New leads', icon: Target, empty: 'No leads created in this period.' },
  projects: { title: 'Active projects', icon: BriefcaseBusiness, empty: 'No active projects.' },
  tasksToday: { title: 'Tasks due today', icon: ListChecks, empty: 'No tasks due today.' },
  tasksOverdue: { title: 'Overdue tasks', icon: Clock3, empty: 'No overdue tasks.' },
  internalReview: { title: 'Awaiting internal review', icon: ScanEye, empty: 'Nothing is awaiting internal review.' },
  clientApproval: { title: 'Awaiting client approval', icon: FileCheck, empty: 'Nothing is awaiting client approval.' },
  publishing: { title: 'Publishing schedule', icon: CalendarDays, empty: 'No content is scheduled.' },
  retainers: { title: 'Monthly recurring revenue', icon: Wallet, empty: 'No active retainers.' },
  invoicesDue: { title: 'Invoices due', icon: Receipt, empty: 'No upcoming invoice payments.' },
  invoicesOverdue: { title: 'Overdue invoices', icon: Clock3, empty: 'No overdue invoices.' },
  pendingPayments: { title: 'Pending payments', icon: Wallet, empty: 'No outstanding payments.' },
  alerts: { title: 'Notifications', icon: Bell, empty: 'You’re all caught up.' },
  myTasks: { title: 'My open tasks', icon: ListChecks, empty: 'You have no open tasks.' },
  invoiceRecord: { title: 'Invoice details' },
};

const cards = [
  { key: 'clients', color: 'lavender' },
  { key: 'leads', color: 'lime' },
  { key: 'projects', color: 'peach' },
  { key: 'retainers', color: 'lavender', amount: 'recurring' },
];
const focusRows = [
  'tasksOverdue', 'tasksToday', 'internalReview', 'clientApproval',
];

const dateValue = date => new Date(date + 'T12:00:00Z');
const addDays = (date, offset) => {
  const value = dateValue(date);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const formatDate = (date, options) => dateValue(date).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
const statusLabel = status => status?.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase());

function Empty({ icon: Icon = Inbox, title, detail }) {
  return <div className="empty"><span className="empty-icon"><Icon size={21} /></span><strong>{title}</strong>{detail && <p>{detail}</p>}</div>;
}

function Calendar({ data, weekOffset, setWeekOffset }) {
  const [selected, select] = useState(null);
  const mondayOffset = (dateValue(data.today).getUTCDay() + 6) % 7;
  const monday = addDays(data.today, weekOffset * 7 - mondayOffset);
  const dates = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const sunday = dates.at(-1);
  const currentDay = dates.includes(selected) ? selected : null;
  const events = data.lists.publishing.filter(item => currentDay
    ? item.publishOn === currentDay : item.publishOn >= monday && item.publishOn <= sunday);
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  const range = formatDate(monday, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })
    + ' – ' + formatDate(sunday, { day: 'numeric', month: 'short', year: 'numeric' });

  return <section className="panel calendar" id="publishing" aria-labelledby="publishing-title">
    <div className="panel-heading">
      <div><h2 id="publishing-title">Publishing schedule</h2><p>{range}</p></div>
      <div className="week-controls">
        <button className="icon-button" aria-label="Previous week" onClick={() => { setWeekOffset(weekOffset - 1); select(null); }}><ChevronLeft size={17} /></button>
        <button className="icon-button" aria-label="Next week" onClick={() => { setWeekOffset(weekOffset + 1); select(null); }}><ChevronRight size={17} /></button>
      </div>
    </div>
    <div className="week">
      {dates.map(date => <button key={date} className={'day ' + (date === data.today ? 'today' : '')}
        aria-label={formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}
        aria-pressed={currentDay === date} aria-current={date === data.today ? 'date' : undefined}
        onClick={() => select(currentDay === date ? null : date)}>
        <span>{formatDate(date, { weekday: 'short' })}</span>
        <strong>{formatDate(date, { day: 'numeric' })}</strong>
        {data.lists.publishing.some(item => item.publishOn === date) && <i />}
      </button>)}
    </div>
    {events.length ? <ul className="record-list schedule-list">{events.map(item => <li key={item.id}>
      <a className="task-record-link" href={contentUrl(item.id)}><span><strong>{item.title}</strong><small>{formatDate(item.publishOn, { day: 'numeric', month: 'short' })} · {item.platform ?? statusLabel(item.status)}</small></span><ChevronRight size={16} /></a>
    </li>)}</ul> : <Empty icon={CalendarDays} title={currentDay ? 'No posts for this day' : 'No posts on the calendar'} detail={currentDay ? undefined : 'Ready and scheduled content will appear here.'} />}
  </section>;
}

function RecordDetail({ item, money, openRelated }) {
  const values = [
    ['Status', statusLabel(item.status)],
    ['Client', item.client],
    ['Assignee', item.assignee],
    ['Platform', item.platform],
    ['Created', item.createdOn],
    ['Due', item.dueOn],
    ['Planned publication', item.publishOn],
    ['Monthly amount', item.monthlyMinor != null && money(item.monthlyMinor)],
    ['Outstanding', item.totalMinor != null && money(item.totalMinor - item.paidMinor)],
  ].filter(([, value]) => value);
  return <>
    {item.description && <p className="record-description">{item.description}</p>}
    {!!values.length && <dl className="record-detail">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {item.related && (item.recordType === 'task' ? <a className="crm-simple-link" href={taskUrl({ task: item.related.id })}>Open task</a> :
      item.recordType === 'content' ? <a className="crm-simple-link" href={contentUrl(item.related.id)}>Open content</a> :
      <button className="basic-button" onClick={() => openRelated('invoiceRecord', item.related)}>Open invoice</button>)}
    {item.totalMinor != null && <a className="crm-simple-link" href={invoiceUrl(item.id)}>View full invoice</a>}
    {item.leadId && <a className="crm-simple-link" href={leadUrl({ lead: item.leadId })}>Open lead</a>}
    {item.taskId && <a className="crm-simple-link" href={taskUrl({ task: item.taskId })}>Open task</a>}
  </>;
}

function Drawer({ selection, lists, money, close, open }) {
  const dialog = useRef(null);
  const heading = useRef(null);
  const label = selection && sections[selection.key];
  const item = selection?.item;
  useEffect(() => {
    if (selection && !dialog.current.open) dialog.current.showModal();
    if (!selection && dialog.current.open) dialog.current.close();
    if (selection) heading.current?.focus();
  }, [selection]);

  return <dialog className="drawer" ref={dialog} aria-labelledby="drawer-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
      if (event.target === dialog.current) {
        const bounds = dialog.current.getBoundingClientRect();
        if (event.clientX < bounds.left) close();
      }
    }}>
    {label && <>
      <div className="drawer-heading">
        <div>
          {item && <button className="back-button" onClick={() => selection.previous
            ? open(selection.previous.key, selection.previous.item, selection.previous.previous)
            : open(selection.key)}><ArrowLeft size={15} /> {selection.previous?.item?.title ?? label.title}</button>}
          <h2 id="drawer-title" tabIndex={-1} ref={heading}>{item?.title ?? label.title}</h2>
        </div>
        <button className="icon-button" aria-label="Close details" onClick={close}><X size={19} /></button>
      </div>
      {item ? <RecordDetail item={item} money={money} openRelated={(key, record) => open(key, record, selection)} /> :
        lists[selection.key].length ? <ul className="record-list">{lists[selection.key].map(row => <li key={row.id}>
          <button onClick={() => open(selection.key, row)}><span><strong>{row.title}</strong><small>{row.amount != null ? row.amount + ' open tasks' : row.client ?? statusLabel(row.status)}</small></span><ChevronRight size={16} /></button>
        </li>)}</ul> : <Empty icon={label.icon} title={label.empty} />}
    </>}
  </dialog>;
}

function Dashboard({ user, signOut, expired, signOutError }) {
  const superAdmin = user.role === 'super-admin';
  const manager = user.role === 'manager';
  const personal = user.role === 'team-member';
  const accountsPage = superAdmin && view === 'users';
  const clientsPage = !personal && view === 'clients';
  const leadsPage = !personal && view === 'leads';
  const projectsPage = view === 'projects';
  const tasksPage = view === 'tasks';
  const teamPage = view === 'team';
  const calendarPage = view === 'calendar';
  const contentPage = view === 'content';
  const invoicesPage = superAdmin && view === 'invoices';
  const quotationsPage = superAdmin && view === 'quotations';
  const navGroups = [
    ['Main menu', [['', 'Overview', LayoutDashboard], !personal && ['leads', 'Leads', Target], !personal && ['clients', 'Clients', Users],
      ['projects', 'Projects', BriefcaseBusiness], ['tasks', 'Tasks', ListChecks], ['calendar', 'Calendar', CalendarDays], ['content', 'Content Studio', FileCheck]].filter(Boolean)],
    ['Money', superAdmin ? [['quotations', 'Quotations', FileText], ['invoices', 'Invoices', Receipt]] : []],
    ['Studio', [['team', personal ? 'My profile' : 'Team', UsersRound], superAdmin && ['users', 'Users', Shield]].filter(Boolean)],
  ];
  const open_ = accountsPage ? 'users' : clientsPage ? 'clients' : leadsPage ? 'leads' : projectsPage ? 'projects' : tasksPage ? 'tasks' : teamPage ? 'team'
    : calendarPage ? 'calendar' : contentPage ? 'content' : invoicesPage ? 'invoices' : quotationsPage ? 'quotations' : '';
  const current = navGroups.flatMap(group => group[1]).find(link => link[0] === open_) ?? navGroups[0][1][0];
  const CurrentIcon = current[2];
  const [narrow, setNarrow] = useState(() => localStorage.getItem('zeno-sidebar') === 'narrow');
  const toggleSidebar = () => { localStorage.setItem('zeno-sidebar', narrow ? 'wide' : 'narrow'); setNarrow(!narrow); };
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selection, select] = useState(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const opener = useRef(null);

  useEffect(() => {
    if (!selection && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [selection]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    fetch('/api/dashboard?days=' + days, { signal: controller.signal })
      .then(response => {
        if (response.status === 401) {
          expired();
          throw new Error('Session expired');
        }
        if (!response.ok) throw new Error('Dashboard request failed');
        return response.json();
      })
      .then(snapshot => { setData(snapshot); setLoading(false); })
      .catch(error => {
        if (error.name !== 'AbortError') { setError(true); setLoading(false); }
      });
    return () => controller.abort();
  }, [days, retry, expired]);

  const open = (key, item, previous) => {
    if (!selection) opener.current = document.activeElement;
    select({ key, item, previous });
  };
  const money = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.currency, maximumFractionDigits: 2 })
    .format(amount / 100);
  const amount = key => data.lists[key].length;

  return <div className={'app-shell' + (narrow ? ' narrow' : '')}>
    <a className="skip-link" href="#main">Skip to main content</a>
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Zeno Studio OS">
        <span className="brand-icon"><img src="/zeno-media.svg" alt="" /></span>
        <strong>Zeno Studio OS</strong>
      </a>
      <button type="button" className="sidebar-toggle" aria-label={narrow ? 'Expand menu' : 'Collapse menu'} aria-pressed={narrow} onClick={toggleSidebar}><PanelLeft size={17} /></button>
      <nav aria-label="Workspace">
        {navGroups.map(([label, links]) => links.length > 0 && <div className="nav-group" key={label}>
          <p>{label}</p>
          {links.filter(([key]) => !hiddenFromMenu.includes(key)).map(([key, name, Icon]) => <a className="nav-link" key={key} title={name} href={key ? '/?view=' + key : '/'} aria-current={current[0] === key ? 'page' : undefined}><Icon size={17} /> <span>{name}</span></a>)}
        </div>)}
      </nav>
      <div className="sidebar-footer"><span className="studio-avatar">{Array.from(user.name)[0]?.toUpperCase()}</span><div><strong>{user.name}</strong><small>{roleLabels[user.role]}</small></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <span className="crumbs"><span>Zeno</span><ChevronRight size={13} aria-hidden="true" /><CurrentIcon size={15} aria-hidden="true" /><strong>{current[1]}</strong></span>
        {data && <span className="top-date">{formatDate(data.today, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>}
        <div className="topbar-actions">
          <button className="icon-button notification-button" title="Notifications" disabled={!data} onClick={() => open('alerts')} aria-label={data ? 'Notifications, ' + amount('alerts') + ' unread' : 'Notifications'}><Bell size={17} />{!!data?.lists.alerts.length && <i />}</button>
          <button className="icon-button sign-out" onClick={signOut}><LogOut size={16} /> Sign out</button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {signOutError && <p className="auth-error" role="alert">{signOutError}</p>}
        {accountsPage ? <Accounts expired={expired} /> : invoicesPage ? <Invoices expired={expired} /> : quotationsPage ? <Quotations expired={expired} /> : clientsPage ? <Clients user={user} expired={expired} /> : leadsPage ? <Leads user={user} expired={expired} /> : projectsPage ? <Projects key={user.email} user={user} expired={expired} /> : tasksPage ? <Tasks user={user} expired={expired} today={data?.today} /> : calendarPage ? <StudioCalendar expired={expired} /> : contentPage ? <Content user={user} expired={expired} /> : teamPage ? <Team user={user} expired={expired} /> : <>
        <div className="intro">
          <h1>{personal ? 'My overview' : manager ? 'Manager overview' : 'Overview'}</h1>
          {!personal && <ChoiceMenu compact label="New leads" value={days} options={leadPeriods} onChange={value => setDays(Number(value))} />}
        </div>
        {error ? <div className="panel state" role="alert"><Empty title="Dashboard unavailable" detail="The studio records could not be loaded." /><button className="basic-button" onClick={() => setRetry(retry + 1)}>Try again</button></div> :
          !data ? <div className="panel state" role="status"><Empty icon={Activity} title="Loading studio records…" /></div> :
          <>
            {personal ? <section className="panel personal-tasks" aria-labelledby="my-tasks-title">
              <div className="panel-heading"><h2 id="my-tasks-title"><a href={taskUrl({ focus: 'mine' })}>My open tasks</a></h2><a className="icon-button" href={taskUrl({ focus: 'mine' })} aria-label="View my open tasks"><ArrowRight size={17} /></a></div>
              {amount('myTasks') ? <ul className="record-list">{data.lists.myTasks.map(task => <li key={task.id}>
                <a className="task-record-link" href={taskUrl({ focus: 'mine', task: task.id })}><span><strong>{task.title}</strong><small>{task.dueOn ? 'Due ' + formatDate(task.dueOn, { day: 'numeric', month: 'short' }) : statusLabel(task.status)}</small></span><ChevronRight size={16} /></a>
              </li>)}</ul> : <Empty icon={ListChecks} title="You have no open tasks." />}
            </section> : <section className="metrics" aria-label="Studio metrics" aria-busy={loading}>
              {cards.filter(card => superAdmin || !card.amount).map(card => {
                const { title, icon: Icon } = sections[card.key];
                const contents = <>
                  <span className="metric-top"><span className={'tile ' + card.color}><Icon size={17} /></span><span className="metric-label">{title}</span><ChevronRight size={15} className="metric-arrow" /></span>
                  <strong className="metric-value">{card.amount ? money(data.amounts[card.amount]) : card.key === 'leads' && loading ? '…' : amount(card.key)}</strong>
                </>;
                return card.key === 'clients' ? <a className="metric" key={card.key} href={activeClientsUrl}>{contents}</a> :
                  card.key === 'leads' ? <a className="metric" key={card.key} href={leadUrl({ days })}>{contents}</a> :
                  card.key === 'projects' ? <a className="metric" key={card.key} href={activeProjectsUrl}>{contents}</a> :
                  <button className="metric" key={card.key} onClick={() => open(card.key)}>{contents}</button>;
              })}
            </section>}
            <div className="main-grid">
              <section className="panel focus" aria-labelledby="focus-title">
                <div className="panel-heading"><h2 id="focus-title">Needs attention</h2></div>
                {focusRows.every(key => amount(key) === 0) && <p className="quiet-status">No deadlines or reviews need attention.</p>}
                <div className="focus-list">{focusRows.map(key => {
                  const { title, icon: Icon } = sections[key];
                  const contents = <>
                    <Icon size={16} className="focus-icon" /><span className="row-label"><strong>{title}</strong></span><span className="row-count">{amount(key)}</span><ChevronRight size={16} className="row-arrow" />
                  </>;
                  const focus = key === 'tasksToday' ? 'today' : key === 'tasksOverdue' ? 'overdue' : '';
                  return focus ? <a className="focus-row" key={key} href={taskUrl({ focus })}>{contents}</a> :
                    <button className="focus-row" key={key} onClick={() => open(key)}>{contents}</button>;
                })}</div>
              </section>
              <Calendar data={data} weekOffset={weekOffset} setWeekOffset={setWeekOffset} />
            </div>
            {!personal && <div className={'main-grid lower-grid' + (superAdmin ? '' : ' single-column')}>
              {superAdmin && <section className="panel" id="finance" aria-labelledby="finance-title">
                <div className="panel-heading"><h2 id="finance-title">Finance snapshot</h2></div>
                <div className="finance-total"><span>Outstanding balance</span><strong>{money(data.amounts.outstanding)}</strong></div>
                <div className="finance-links">
                  {['invoicesDue', 'invoicesOverdue', 'pendingPayments'].map(key => <button key={key} onClick={() => open(key)}><span>{sections[key].title}</span><strong>{amount(key)}</strong><ChevronRight size={14} /></button>)}
                </div>
              </section>}
              <section className="panel" aria-labelledby="workload-title">
                <div className="panel-heading"><div><h2 id="workload-title"><a href={teamWorkloadUrl}>Team workload</a></h2><p>Open tasks by assignee</p></div>
                  <a className="icon-button" aria-label="View team workload" href={teamWorkloadUrl}><ArrowRight size={17} /></a></div>
                {data.lists.workload.length ? <ul className="record-list workload-list">{data.lists.workload.map(person => <li key={person.id}>
                  <a className="task-record-link" href={person.account ? teamMemberWorkloadUrl(person.id) : taskUrl({ assignee: person.id })}><span><strong>{person.title}</strong><small>{person.amount} open tasks</small></span><ChevronRight size={16} /></a>
                </li>)}</ul> : <Empty icon={Users} title="No active team members" detail="Assigned work will appear here as the team grows." />}
              </section>
            </div>}
          </>}
        </>}
      </main>
    </div>
    {data && <Drawer selection={selection} lists={data.lists} money={money} close={() => select(null)} open={open} />}
  </div>;
}

function SignIn({ onSuccess }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const response = await fetch('/api/auth/sign-in', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
      });
      const result = await response.json();
      if (response.ok) onSuccess(result.user);
      else setError(result.error);
    } catch {
      setError('Could not reach Studio OS. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-screen">
    <div className="auth-brand"><span className="brand-icon"><img src="/zeno-media.svg" alt="" /></span><strong>Zeno Studio OS</strong></div>
    <section className="auth-card" aria-labelledby="auth-title">
      <h1 id="auth-title">Sign in to Studio OS</h1>
      <p>Use your studio email and password to continue.</p>
      <form onSubmit={submit}>
        <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" maxLength={256} required /></label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></button>
      </form>
    </section>
  </main>;
}

function App() {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const refreshSession = React.useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/auth/session');
      if (!response.ok) throw new Error('Session request failed');
      setSession(await response.json());
    } catch {
      setError('Could not reach Studio OS.');
    }
  }, []);
  useEffect(() => { refreshSession(); }, [refreshSession]);
  useEffect(() => {
    const role = session?.user?.role;
    const page = !role ? 'Sign in' : view === 'users' && role === 'super-admin' ? 'Users' :
      view === 'invoices' && role === 'super-admin' ? 'Invoices' : view === 'quotations' && role === 'super-admin' ? 'Quotations' : view === 'content' ? 'Content Studio' : view === 'calendar' ? 'Calendar' : view === 'team' ? 'Team' : view === 'projects' ? 'Projects' : view === 'tasks' ? 'Tasks' : ['clients', 'leads'].includes(view) && role !== 'team-member' ? (view === 'clients' ? 'Clients' : 'Leads') : 'Overview';
    document.title = page + ' · Zeno Studio OS';
  }, [session]);

  async function signOut() {
    setError('');
    try {
      const response = await fetch('/api/auth/sign-out', { method: 'POST' });
      if (!response.ok) throw new Error('Sign-out failed');
      setSession({ user: null });
    } catch {
      setError('Could not sign out. Try again.');
    }
  }

  if (!session) return <main className="auth-screen"><section className="auth-card state">
    <Empty icon={Activity} title={error || 'Opening Studio OS…'} />
    {error && <button className="basic-button" onClick={refreshSession}>Try again</button>}
  </section></main>;
  return session.user ? <Dashboard user={session.user} expired={refreshSession} signOut={signOut} signOutError={error} /> :
    <SignIn onSuccess={user => setSession({ user })} />;
}

const invitation = new URLSearchParams(window.location.hash.slice(1)).get('invite');
if (invitation) document.title = 'Accept invitation · Zeno Studio OS';
createRoot(document.getElementById('root')).render(invitation ? <AcceptTeamInvite token={invitation} /> : <App />);
