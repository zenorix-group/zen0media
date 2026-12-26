import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Plus, Printer, Receipt, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { DocumentSheet, ItemTable, figure, longDate, symbol } from './Document.jsx';

const path = '/api/invoices';
export const invoiceUrl = id => '/?view=invoices' + (id ? '&item=' + encodeURIComponent(id) : '');
const money = (minor, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
const dateLabel = day => day && new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
});
const isOpen = row => row.status === 'issued' || row.status === 'partially-paid';
const stateOf = (row, today) => isOpen(row) ? (row.dueOn < today ? 'Overdue' : row.paidMinor ? 'Part paid' : 'Unpaid') : row.status === 'paid' ? 'Paid' : 'Cancelled';
export const toMinor = value => Math.round(Number(value) * 100);

export async function request(url, expired, init) {
  const response = await fetch(url, init);
  if (response.status === 401) expired();
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load invoices.');
  return data;
}

export function useRead(url, expired) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request(url, expired, { signal: controller.signal }).then(setData).catch(error => {
      if (error.name !== 'AbortError') setError(error.message);
    });
    return () => controller.abort();
  }, [url, expired]);
  return { data, setData, error };
}

export const Loading = ({ error }) => <div className="panel crm-state"><p role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p></div>;

function Directory({ expired }) {
  const { data, error } = useRead(path, expired);
  const open = data?.items.filter(isOpen) ?? [];
  return <>
    <div className="intro crm-intro"><div><h1>Invoices</h1>
      {data && <p>{money(open.reduce((sum, row) => sum + row.totalMinor - row.paidMinor, 0), data.currency)} outstanding</p>}</div>
      <a className="action-button" href={invoiceUrl('new')}><Plus size={16} /> New invoice</a></div>
    {!data ? <Loading error={error} /> : data.items.length ? <div className="panel crm-table-wrap"><table className="crm-table">
      <thead><tr><th scope="col">Invoice</th><th scope="col">Invoice date</th><th scope="col">Status</th><th scope="col">Due date</th><th scope="col">Total</th><th scope="col">Balance due</th></tr></thead>
      <tbody>{data.items.map(row => <tr key={row.id}>
        <td><a href={invoiceUrl(row.id)}>{row.number}<ChevronRight size={14} aria-hidden="true" /></a><small>{row.client}</small></td>
        <td>{dateLabel(row.issuedOn) || '—'}</td>
        <td><span className="client-status">{stateOf(row, data.today)}</span></td>
        <td>{dateLabel(row.dueOn) || '—'}</td>
        <td>{money(row.totalMinor, row.currency ?? data.currency)}</td>
        <td>{isOpen(row) ? money(row.totalMinor - row.paidMinor, row.currency ?? data.currency) : '—'}</td>
      </tr>)}</tbody></table></div> : <div className="panel crm-state"><Receipt size={22} aria-hidden="true" /><p>No invoices yet.</p></div>}
  </>;
}

const blankLine = () => ({ key: crypto.randomUUID(), description: '', quantity: '1', rate: '' });

function Form({ row, options, expired, saved, cancel }) {
  const [draft, setDraft] = useState(() => row ? { ...row, taxPercent: String(row.taxPercent) } :
    { clientId: '', from: options.from, billTo: '', notes: options.notes, issuedOn: options.today, dueOn: '', taxPercent: '0' });
  const [lines, setLines] = useState(() => row ? row.items.map(line => ({
    key: crypto.randomUUID(), description: line.description, quantity: String(line.quantity), rate: String(line.rateMinor / 100),
  })) : [blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (name, value) => setDraft(previous => ({ ...previous, [name]: value }));
  const changeLine = (key, name, value) => setLines(previous => previous.map(line => line.key === key ? { ...line, [name]: value } : line));
  const subtotal = lines.reduce((sum, line) => sum + Math.round((Number(line.quantity) || 0) * toMinor(line.rate || 0)), 0);
  const total = subtotal + Math.round(subtotal * (Number(draft.taxPercent) || 0) / 100);
  const currency = row?.currency ?? options.currency;
  const clientChoices = Object.fromEntries([['', 'Choose a client'], ...options.clients.map(client => [client.id, client.title])]);
  if (row && !clientChoices[row.clientId]) clientChoices[row.clientId] = row.client;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      ...draft, action: 'edit', taxPercent: Number(draft.taxPercent || 0),
      items: lines.map(line => ({ description: line.description, quantity: Number(line.quantity), rateMinor: toMinor(line.rate) })),
    };
    try {
      saved(await request(row ? path + '/' + encodeURIComponent(row.id) : path, expired,
        { method: row ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  const input = (name, label, props) => <label className="crm-field"><span>{label}</span>
    <input value={draft[name]} onChange={e => change(name, e.target.value)} {...props} /></label>;
  const area = (name, label, maxLength) => <label className="crm-field"><span>{label}</span>
    <textarea rows={4} maxLength={maxLength} value={draft[name]} onChange={e => change(name, e.target.value)} /></label>;

  return <form className="panel content-form" onSubmit={submit}>
    <section><h2>Details</h2><div className="crm-form-grid">
      <ChoiceMenu label="Client" value={draft.clientId} options={clientChoices} onChange={value => setDraft(previous => ({
        ...previous, clientId: value, billTo: options.clients.find(client => client.id === value)?.billTo ?? '',
      }))} />
      <div />
      {input('issuedOn', 'Invoice date', { type: 'date', required: true })}
      {input('dueOn', 'Due date', { type: 'date', required: true, min: draft.issuedOn })}
      {area('from', 'From (your business name, address, GSTIN)', 600)}
      {area('billTo', 'Bill to', 600)}
    </div></section>
    <section><h2>Line items</h2>
      {lines.map((line, index) => <div className="invoice-line" key={line.key}>
        <label className="crm-field"><span>Description</span><input required maxLength={300} value={line.description} onChange={e => changeLine(line.key, 'description', e.target.value)} /></label>
        <label className="crm-field"><span>Quantity</span><input type="number" required min="0.01" max="100000" step="0.01" value={line.quantity} onChange={e => changeLine(line.key, 'quantity', e.target.value)} /></label>
        <label className="crm-field"><span>Rate ({currency})</span><input type="number" required min="0" step="0.01" value={line.rate} onChange={e => changeLine(line.key, 'rate', e.target.value)} /></label>
        <button type="button" className="icon-button" aria-label={'Remove line ' + (index + 1)} disabled={lines.length === 1}
          onClick={() => setLines(previous => previous.filter(entry => entry.key !== line.key))}><X size={16} /></button>
      </div>)}
      <div className="crm-actions"><button type="button" className="basic-button" disabled={lines.length >= 50} onClick={() => setLines(previous => [...previous, blankLine()])}><Plus size={14} /> Add line</button></div>
    </section>
    <section><h2>Total</h2><div className="crm-form-grid">
      {input('taxPercent', 'Tax % (0 for none)', { type: 'number', min: 0, max: 100, step: '0.01' })}
      <p className="invoice-total">{money(total, currency)}</p>
    </div>{area('notes', 'Payment details and notes', 2000)}</section>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={busy || !draft.clientId}>{row ? 'Save changes' : 'Create invoice'}</button>
      {row ? <button type="button" className="basic-button" onClick={cancel}>Cancel</button> : <a className="basic-button" href={invoiceUrl()}>Cancel</a>}</div>
  </form>;
}

function Sheet({ row, today }) {
  return <DocumentSheet title="Invoice" from={row.from} to={row.billTo || row.client}
    meta={['Invoice no.: ' + row.number, 'Date: ' + longDate(row.issuedOn), 'Due: ' + longDate(row.dueOn),
      row.status === 'paid' ? 'Paid: ' + longDate(row.paidOn) : row.status === 'cancelled' && 'Cancelled']}>
    <section><ItemTable row={row} totalLabel="Total" /></section>
    {row.payments.length > 0 && <section><h4>Payments received</h4><table className="doc-payments"><tbody>
      {row.payments.map((payment, index) => <tr key={index}><td>{longDate(payment.paidOn)}{payment.method && ' · ' + payment.method}</td><td>{symbol(row.currency) + figure(payment.amountMinor)}</td></tr>)}
      <tr className="doc-balance"><td>Balance due</td><td>{symbol(row.currency) + figure(row.totalMinor - row.paidMinor)}</td></tr>
    </tbody></table></section>}
    {row.notes && <section><h4>Payment details and notes</h4><p>{row.notes}</p></section>}
  </DocumentSheet>;
}

function PaymentForm({ row, today, busy, save, close }) {
  const [draft, setDraft] = useState({ amount: '', paidOn: today, method: '' });
  const balance = (row.totalMinor - row.paidMinor) / 100;
  const input = (name, label, props) => <label className="crm-field"><span>{label}</span>
    <input value={draft[name]} onChange={e => setDraft(previous => ({ ...previous, [name]: e.target.value }))} {...props} /></label>;
  return <form className="panel content-form payment-form" onSubmit={event => {
    event.preventDefault();
    save({ amountMinor: toMinor(draft.amount), paidOn: draft.paidOn, method: draft.method });
  }}>
    <div className="crm-form-grid">
      {input('amount', 'Amount received (balance ' + money(row.totalMinor - row.paidMinor, row.currency) + ')', { type: 'number', required: true, min: '0.01', max: balance, step: '0.01', autoFocus: true })}
      {input('paidOn', 'Date received', { type: 'date', required: true, max: today })}
      {input('method', 'How it was paid (optional)', { maxLength: 100, placeholder: 'UPI, bank transfer, cash' })}
    </div>
    <div className="crm-actions">
      <button type="submit" className="action-button" disabled={busy}>Save payment</button>
      <button type="button" className="basic-button" onClick={() => setDraft(previous => ({ ...previous, amount: String(balance) }))}>Full balance</button>
      <button type="button" className="basic-button" onClick={close}>Close</button>
    </div>
  </form>;
}

function Workspace({ id, expired }) {
  const { data, setData, error } = useRead(path + '/' + encodeURIComponent(id), expired);
  const options = useRead(path + '/options', expired);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [paying, setPaying] = useState(false);
  const row = data?.item;
  // The browser uses the page title as the suggested PDF file name.
  useEffect(() => { if (row) document.title = row.number + ' · ' + row.client; }, [row]);
  if (!row) return <Loading error={error} />;

  async function act(action, values) {
    if (action === 'cancel' && !window.confirm('Cancel ' + row.number + '? It cannot be reopened.')) return;
    setBusy(true);
    setFailure('');
    try {
      setData(await request(path + '/' + encodeURIComponent(id), expired,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, action, revision: row.revision }) }));
      setPaying(false);
    } catch (problem) { setFailure(problem.message); }
    finally { setBusy(false); }
  }

  if (editing) return options.data ? <Form row={row} options={options.data} expired={expired} cancel={() => setEditing(false)}
    saved={result => { setData(result); setEditing(false); }} /> : <Loading error={options.error} />;
  const button = (label, onClick, className = 'basic-button') => <button type="button" className={className} onClick={onClick} disabled={busy}>{label}</button>;
  return <>
    <div className="crm-actions invoice-actions">
      {button(<><Printer size={15} /> Download PDF</>, () => window.print(), 'action-button')}
      <span className="client-status">{stateOf(row, data.today)}</span>
      {isOpen(row) && <>{button('Record payment', () => setPaying(true))}{button('Edit', () => setEditing(true))}</>}
      {row.status === 'issued' && button('Cancel invoice', () => act('cancel'))}
      {row.paidMinor > 0 && button('Undo last payment', () => window.confirm('Remove the last payment from ' + row.number + '?') && act('undo-payment'))}
    </div>
    {failure && <p className="auth-error" role="alert">{failure}</p>}
    {paying && isOpen(row) && <PaymentForm row={row} today={data.today} busy={busy} close={() => setPaying(false)} save={values => act('payment', values)} />}
    <Sheet row={row} today={data.today} />
  </>;
}

function Create({ expired }) {
  const { data, error } = useRead(path + '/options', expired);
  return <><div className="intro crm-intro"><h1>New invoice</h1></div>
    {!data ? <Loading error={error} /> : data.clients.length ?
      <Form options={data} expired={expired} saved={result => location.assign(invoiceUrl(result.item.id))} /> :
      <div className="panel crm-state"><p>Add a client before creating an invoice.</p><a className="action-button" href="/?view=clients">Go to Clients</a></div>}</>;
}

export function Invoices({ expired }) {
  const id = new URLSearchParams(location.search).get('item');
  if (!id) return <Directory expired={expired} />;
  return <><a className="crm-back" href={invoiceUrl()}><ArrowLeft size={16} /> Invoices</a>
    {id === 'new' ? <Create expired={expired} /> : <Workspace id={id} expired={expired} />}</>;
}
