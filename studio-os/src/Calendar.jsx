import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Flag, ListChecks, Plus, Target, Users, FileText } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';

const views = { month: 'Month', week: 'Week', day: 'Day', agenda: 'Agenda' };
const kinds = { task: 'Task deadline', milestone: 'Project milestone', availability: 'Team availability',
  'follow-up': 'Lead follow-up', internal: 'Internal event', content: 'Content publishing' };
const shortKinds = { task: 'Tasks', milestone: 'Milestones', availability: 'Availability', 'follow-up': 'Follow-ups', internal: 'Events', content: 'Content' };
const icons = { task: ListChecks, milestone: Flag, availability: Users, 'follow-up': Target, internal: CalendarDays, content: FileText };
const availabilityLabels = { available: 'Available', limited: 'Limited availability', away: 'Away' };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const asDate = day => new Date(day + 'T12:00:00Z');
const iso = value => value.toISOString().slice(0, 10);
const format = (day, options) => asDate(day).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
const fullDate = day => format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = day => format(day, { day: 'numeric', month: 'short' });
const weekOffset = day => (asDate(day).getUTCDay() + 6) % 7;

function shift(day, amount) {
  const value = asDate(day);
  value.setUTCDate(value.getUTCDate() + amount);
  return iso(value);
}

function moveMonth(day, amount) {
  const start = asDate(day.slice(0, 7) + '-01');
  start.setUTCMonth(start.getUTCMonth() + amount);
  return iso(start);
}

function rangeFor(day, view) {
  if (view === 'day') return [day, day];
  if (view === 'week') {
    const start = shift(day, -weekOffset(day));
    return [start, shift(start, 6)];
  }
  return [day.slice(0, 7) + '-01', shift(moveMonth(day, 1), -1)];
}

function eventLink(event) {
  if (event.kind === 'task') return '/?view=tasks&task=' + encodeURIComponent(event.id);
  if (event.kind === 'milestone') return '/?view=projects&project=' + encodeURIComponent(event.project) + '&tab=plan';
  if (event.kind === 'follow-up') return '/?view=leads&lead=' + encodeURIComponent(event.id);
  if (event.kind === 'content') return '/?view=content&item=' + encodeURIComponent(event.id);
  return '/?view=team&member=' + encodeURIComponent(event.id);
}

function eventTime(event) {
  return event.startTime ? [event.startTime, event.endTime].filter(Boolean).join('–') : 'All day';
}

function EventList({ entries, projects, clients, heading, openEvent, statuses, clientCalendar }) {
  return <section className="studio-calendar-events" aria-label={heading}>
    <h3>{heading}</h3>
    {entries.length ? <ul className="record-list">{entries.map(event => {
      const Icon = icons[event.kind];
      const internal = event.kind === 'internal';
      const detail = [kinds[event.kind], internal ? eventTime(event) : event.kind === 'availability' ? availabilityLabels[event.status] :
        event.kind === 'content' ? clients[event.client] : projects[event.project],
        ...(event.kind === 'content' ? [event.platform, Object.hasOwn(statuses, event.status) ? statuses[event.status] : event.status] : []),
        event.done ? 'Completed' : ''].filter(Boolean).join(' · ');
      const content = <>
        <span className={'calendar-mark calendar-' + event.kind}><Icon size={17} aria-hidden="true" /></span>
        <span><strong>{event.title}</strong><small>{detail}</small></span>
        <ChevronRight className="calendar-event-arrow" size={16} aria-hidden="true" />
      </>;
      return <li key={event.kind + event.id}>{internal ?
        <button type="button" className="studio-calendar-event" onClick={() => openEvent(event)}>{content}</button> :
        <a className="studio-calendar-event" href={eventLink(event)}>{content}</a>}</li>;
    })}</ul> : <div className="studio-calendar-empty"><CalendarDays size={20} aria-hidden="true" />
      <p>{clientCalendar ? 'No content matches this view.' : 'No events match this view.'}</p></div>}
  </section>;
}

const options = (rows, all) => Object.fromEntries([['', all], ...rows.map(row => [row.id, row.name])]);
const defaultFilters = { kind: '', project: '', client: '', member: '', platform: '', contentStatus: '' };

function InternalEvent({ event, data, close, saved, expired }) {
  const [editing, setEditing] = useState(!event.id);
  const [cancelEvent, setCancelEvent] = useState(false);
  const [draft, setDraft] = useState({ title: event.title ?? '', date: event.date, startTime: event.startTime ?? '',
    endTime: event.endTime ?? '', notes: event.notes ?? '', audience: event.audience ?? 'studio', memberIds: event.members ?? [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const headingRef = useRef(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const change = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
  const people = new Map([...data.members, ...data.eventPeople].map(row => [row.id, row.name]));

  async function save(archive = false) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/calendar/events' + (event.id ? '/' + encodeURIComponent(event.id) : ''), {
        method: event.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(archive ? { archive: true, revision: event.revision } : { ...draft, revision: event.revision }),
      });
      if (response.status === 401) expired();
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not save the event.');
      saved(archive ? event.date : draft.date, archive ? 'Event cancelled.' : 'Event saved.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const field = (name, label, type = 'text', required = false, maxLength) => <label className="crm-field">
    <span>{label}</span><input type={type} required={required} maxLength={maxLength} value={draft[name]} onChange={e => change(name, e.target.value)} />
  </label>;
  return <section className="panel calendar-editor" aria-labelledby="internal-event-title">
    <div className="studio-calendar-head">
      <h2 ref={headingRef} tabIndex={-1} id="internal-event-title">{event.id ? editing ? 'Edit internal event' : event.title : 'New internal event'}</h2>
      <button type="button" className="basic-button" onClick={close} disabled={busy}>Close</button>
    </div>
    {editing ? <form onSubmit={e => { e.preventDefault(); save(); }}>
      {field('title', 'Event title', 'text', true, 160)}
      <div className="calendar-event-dates">
        {field('date', 'Date', 'date', true)}
        {field('startTime', 'Start time', 'time')}
        {field('endTime', 'End time', 'time')}
      </div>
      <small className="crm-muted">Times use the studio time zone ({data.timeZone}). Leave times blank for an all-day event.</small>
      <ChoiceMenu label="Audience" value={draft.audience} options={{ studio: 'Everyone in the studio', participants: 'Selected team members' }} onChange={value => change('audience', value)} />
      {draft.audience === 'participants' && <fieldset><legend>Team members</legend>
        <div className="project-members calendar-event-members">
          {[...people].filter(([id]) => data.eventPeople.some(row => row.id === id) || draft.memberIds.includes(id)).map(([id, name]) =>
            <label key={id}><input type="checkbox" checked={draft.memberIds.includes(id)} onChange={e =>
              change('memberIds', e.target.checked ? [...draft.memberIds, id] : draft.memberIds.filter(value => value !== id))} />{name}</label>)}
        </div>
      </fieldset>}
      <label className="crm-field"><span>Notes</span><textarea rows={3} maxLength={2000} value={draft.notes} onChange={e => change('notes', e.target.value)} /></label>
      <button className="action-button" type="submit" disabled={busy}>Save event</button>
    </form> : <>
      <p>{fullDate(event.date)} · {eventTime(event)}{event.startTime && ' · ' + data.timeZone}</p>
      <p className="crm-muted">{event.audience === 'studio' ? 'Everyone in the studio' :
        data.canManageEvents ? event.members.map(id => people.get(id)).filter(Boolean).join(', ') : 'Selected team members'}</p>
      {event.notes && <p className="calendar-event-notes">{event.notes}</p>}
      {data.canManageEvents && (cancelEvent ? <div className="crm-actions">
        <button type="button" className="action-button" onClick={() => save(true)} disabled={busy}>Confirm cancellation</button>
        <button type="button" className="basic-button" onClick={() => setCancelEvent(false)} disabled={busy}>Keep event</button>
      </div> : <div className="crm-actions">
        <button type="button" className="basic-button" onClick={() => { setError(''); setEditing(true); }}>Edit event</button>
        <button type="button" className="crm-text-button" onClick={() => setCancelEvent(true)}>Cancel event</button>
      </div>)}
    </>}
    {error && <p className="auth-error" role="alert">{error}</p>}
  </section>;
}

export function Calendar({ expired, clientId }) {
  const clientCalendar = Boolean(clientId);
  const [anchor, setAnchor] = useState('');
  const [view, setView] = useState('month');
  const [filters, setFilters] = useState(defaultFilters);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [event, openEvent] = useState(null);
  const [notice, setNotice] = useState('');
  const date = anchor || result?.today || '';
  const [start, end] = date ? rangeFor(date, view) : ['', ''];
  const endpoint = clientCalendar ? '/api/clients/' + encodeURIComponent(clientId) + '/calendar' : '/api/calendar';
  const path = endpoint + (date && (anchor || view === 'week' || view === 'day') ? '?' + new URLSearchParams({ start, end }) : '');

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch(path, { signal: controller.signal }).then(async response => {
      if (response.status === 401) expired();
      if (!response.ok) throw new Error('Could not load the calendar.');
      setResult(await response.json());
    }).catch(failure => { if (failure.name !== 'AbortError') setError(failure.message); });
    return () => controller.abort();
  }, [path, expired, attempt]);

  const data = result;
  const ready = data && data.start === start && data.end === end;
  const events = new Map();
  for (const event of ready ? data.events : []) {
    if ((filters.kind && event.kind !== filters.kind) || (filters.project && event.project !== filters.project) ||
        (filters.client && event.client !== filters.client) || (filters.member && !event.members.includes(filters.member)) ||
        (filters.platform && event.platform !== filters.platform) || (filters.contentStatus && (event.kind !== 'content' || event.status !== filters.contentStatus))) continue;
    if (!events.has(event.date)) events.set(event.date, []);
    events.get(event.date).push(event);
  }
  const filter = (key, value) => setFilters(previous => ({
    ...previous, [key]: value,
    ...(key === 'kind' && value !== 'content' && { platform: '', contentStatus: '' }),
    ...(['platform', 'contentStatus'].includes(key) && value && { kind: 'content' }),
  }));
  const platformChoices = [...new Set((data?.events ?? []).filter(event => event.kind === 'content').map(event => event.platform)
    .concat(filters.platform).filter(Boolean))].sort();
  const projectLabels = Object.fromEntries((data?.projects ?? []).map(row => [row.id, row.name]));
  const clientLabels = Object.fromEntries((data?.clients ?? []).map(row => [row.id, row.name]));
  const contentStatusChoices = Object.fromEntries(Object.entries(data?.contentStatuses ?? {}).filter(([key]) => key !== 'archived'));
  const changePeriod = amount => {
    setAnchor(view === 'day' || view === 'week' ? shift(date, amount * (view === 'week' ? 7 : 1)) : moveMonth(date, amount));
  };
  const title = !date ? '' : view === 'day' ? fullDate(date) : view === 'week' ? shortDate(start) + ' – ' +
    format(end, { day: 'numeric', month: 'short', year: 'numeric' }) : format(date, { month: 'long', year: 'numeric' });
  const grid = view === 'month' || view === 'week';
  const days = grid && ready ? Array.from({ length: Math.round((asDate(end) - asDate(start)) / 86400000) + 1 }, (_, index) => shift(start, index)) : [];

  return <>
    {!clientCalendar && <div className="intro crm-intro"><h1>Calendar</h1>
      {data?.canManageEvents && !event && <button type="button" className="action-button" onClick={() => { setNotice(''); openEvent({ date }); }}>
        <Plus size={16} /> New event</button>}
    </div>}
    {notice && <p className="account-success crm-notice" role="status">{notice}</p>}
    {event && <InternalEvent key={event.id ?? 'new'} event={event} data={data} expired={expired} close={() => openEvent(null)} saved={(savedDate, message) => {
      openEvent(null);
      setFilters({ ...defaultFilters, kind: 'internal' });
      setAnchor(savedDate);
      setNotice(message);
      retry(value => value + 1);
    }} />}
    <nav className="crm-tabs" aria-label="Calendar view">{Object.entries(clientCalendar ? { month: 'Month', week: 'Week', agenda: 'List' } : views).map(([key, label]) =>
      <button type="button" key={key} aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}>{label}</button>)}</nav>
    <div className="panel studio-calendar">
      {data && <div className="studio-calendar-head">
        <h2>{title}</h2>
        <div className="crm-actions">
          <button type="button" className="icon-button" aria-label="Previous period" onClick={() => changePeriod(-1)}><ChevronLeft size={17} /></button>
          <button type="button" className="basic-button" onClick={() => setAnchor(data.today)}>Today</button>
          <button type="button" className="icon-button" aria-label="Next period" onClick={() => changePeriod(1)}><ChevronRight size={17} /></button>
        </div>
      </div>}
      {data && <div className="studio-calendar-filters">
        {!clientCalendar && <div className="kind-pills" role="group" aria-label="Event type">{Object.entries({ '': 'All', ...shortKinds }).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={filters.kind === key} onClick={() => filter('kind', key)}>{label}</button>)}</div>}
        {!clientCalendar && [
          ['project', 'Project', data.projects, 'All projects'],
          ['client', 'Client', data.clients, 'All clients'],
          ['member', 'Team member', data.members, 'Everyone'],
        ].map(([key, label, rows, all]) => (rows.length > 0 || filters[key]) && <ChoiceMenu key={key} compact label={label} value={filters[key]}
          options={{ ...options(rows, all), ...(filters[key] && !rows.some(row => row.id === filters[key]) && { [filters[key]]: 'Selected ' + label.toLowerCase() }) }}
          onChange={value => filter(key, value)} />)}
        {(clientCalendar || ((!filters.kind || filters.kind === 'content') && (platformChoices.length > 0 || filters.kind === 'content'))) && <>
          <ChoiceMenu compact label="Platform" value={filters.platform} options={options(platformChoices.map(name => ({ id: name, name })), 'All platforms')} onChange={value => filter('platform', value)} />
          <ChoiceMenu compact label="Content status" value={filters.contentStatus} options={{ '': 'All content statuses', ...contentStatusChoices }} onChange={value => filter('contentStatus', value)} />
        </>}
        {Object.values(filters).some(Boolean) && <button type="button" className="crm-text-button" onClick={() => setFilters(defaultFilters)}>Clear filters</button>}
      </div>}
      {error ? <div role="alert"><p>{error}</p><button className="basic-button" onClick={() => retry(attempt + 1)}>Try again</button></div> :
        !ready ? <p className="crm-muted" role="status">Loading calendar…</p> : <>
          {grid && <div className={'project-month studio-calendar-grid' + (view === 'week' ? ' studio-calendar-week' : '')}>
            {weekdays.map(day => <span key={day}>{day}</span>)}
            {Array.from({ length: weekOffset(start) }, (_, index) => <i key={index} />)}
            {days.map(day => {
              const entries = events.get(day) ?? [];
              const noun = clientCalendar ? 'post' : 'event';
              return <button type="button" key={day} aria-label={fullDate(day) + ', ' + entries.length + ' ' + noun + (entries.length === 1 ? '' : 's')}
                aria-current={day === data.today ? 'date' : undefined} aria-pressed={day === date} onClick={() => setAnchor(day)}>
                <span>{Number(day.slice(-2))}</span>
                {!!entries.length && <span className="day-events" aria-hidden="true">
                  {entries.slice(0, view === 'week' ? 12 : 3).map(entry => <span className={'chip chip-' + entry.kind} key={entry.kind + entry.id}>
                    <b>{entry.title}</b>{view === 'week' && <small>{entry.kind === 'internal' ? eventTime(entry) : shortKinds[entry.kind]}</small>}</span>)}
                  {entries.length > (view === 'week' ? 12 : 3) && <small>+{entries.length - (view === 'week' ? 12 : 3)} more</small>}
                </span>}
              </button>;
            })}
          </div>}
          {view === 'agenda' && events.size ? [...events].map(([day, entries]) =>
            <EventList key={day} heading={fullDate(day)} entries={entries} projects={projectLabels} clients={clientLabels} openEvent={openEvent} statuses={data.contentStatuses} clientCalendar={clientCalendar} />) :
            <EventList heading={view === 'agenda' ? title : fullDate(date)} entries={events.get(date) ?? []} projects={projectLabels} clients={clientLabels} openEvent={openEvent} statuses={data.contentStatuses} clientCalendar={clientCalendar} />}
        </>}
    </div>
  </>;
}
