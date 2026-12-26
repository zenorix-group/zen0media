import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, Plus, Printer, X } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';
import { DocumentSheet, ItemTable, figure, longDate, symbol } from './Document.jsx';
import { Loading, request, toMinor, useRead } from './Invoices.jsx';

const path = '/api/quotations';
export const quotationUrl = id => '/?view=quotations' + (id ? '&item=' + encodeURIComponent(id) : '');
const stateOf = (row, today) => row.status === 'accepted' ? 'Accepted' : row.status === 'rejected' ? 'Rejected' :
  row.dueOn < today ? 'Expired' : 'Open';
const key = () => crypto.randomUUID();
const blankItem = () => ({ key: key(), description: '', quantity: '1', rate: '' });

function Directory({ expired }) {
  const { data, error } = useRead(path, expired);
  return <>
    <div className="intro crm-intro"><h1>Quotations</h1><a className="action-button" href={quotationUrl('new')}><Plus size={16} /> New quotation</a></div>
    {!data ? <Loading error={error} /> : data.items.length ? <div className="panel crm-table-wrap"><table className="crm-table">
      <thead><tr><th scope="col">Quotation</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Valid until</th><th scope="col">Total</th></tr></thead>
      <tbody>{data.items.map(row => <tr key={row.id}>
        <td><a href={quotationUrl(row.id)}>{row.number}<ChevronRight size={14} aria-hidden="true" /></a><small>{row.client}</small></td>
        <td>{longDate(row.issuedOn)}</td><td><span className="client-status">{stateOf(row, data.today)}</span></td>
        <td>{longDate(row.dueOn)}</td><td>{symbol(row.currency) + figure(row.totalMinor)}</td>
      </tr>)}</tbody></table></div> : <div className="panel crm-state"><FileText size={22} aria-hidden="true" /><p>No quotations yet.</p></div>}
  </>;
}

function Form({ row, options, expired, saved, cancel }) {
  const [draft, setDraft] = useState(() => row ? { ...row, taxPercent: String(row.taxPercent) } : {
    clientId: '', billTo: '', from: options.from, priceNote: options.priceNote, note: options.note, terms: options.terms,
    issuedOn: options.today, dueOn: '', taxPercent: '0',
  });
  const [items, setItems] = useState(() => row ? row.items.map(line => ({
    key: key(), description: line.description, quantity: String(line.quantity), rate: String(line.rateMinor / 100),
  })) : [blankItem()]);
  const [addOns, setAddOns] = useState(() => (row?.addOns ?? []).map(entry => ({ key: key(), name: entry.name, notes: entry.notes, rate: String(entry.rateMinor / 100) })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (name, value) => setDraft(previous => ({ ...previous, [name]: value }));
  const edit = (set, id, name, value) => set(previous => previous.map(line => line.key === id ? { ...line, [name]: value } : line));
  const clientChoices = Object.fromEntries([['', 'Not a client yet'], ...options.clients.map(client => [client.id, client.title])]);
  if (row?.clientId && !clientChoices[row.clientId]) clientChoices[row.clientId] = row.client;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      ...draft, action: 'edit', taxPercent: Number(draft.taxPercent || 0),
      items: items.map(line => ({ description: line.description, quantity: Number(line.quantity), rateMinor: toMinor(line.rate) })),
      addOns: addOns.map(entry => ({ name: entry.name, notes: entry.notes, rateMinor: toMinor(entry.rate) })),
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
  const area = (name, label, maxLength, rows = 4) => <label className="crm-field"><span>{label}</span>
    <textarea rows={rows} maxLength={maxLength} value={draft[name]} onChange={e => change(name, e.target.value)} /></label>;
  const cell = (set, line, name, label, props) => <label className="crm-field"><span>{label}</span>
    <input value={line[name]} onChange={e => edit(set, line.key, name, e.target.value)} {...props} /></label>;
  const remove = (set, line, disabled) => <button type="button" className="icon-button" aria-label="Remove line" disabled={disabled}
    onClick={() => set(previous => previous.filter(entry => entry.key !== line.key))}><X size={16} /></button>;
  const money = { type: 'number', required: true, min: '0', step: '0.01' };

  return <form className="panel content-form" onSubmit={submit}>
    <section><h2>Details</h2><div className="crm-form-grid">
      <ChoiceMenu label="Client" value={draft.clientId} options={clientChoices} onChange={value => setDraft(previous => ({
        ...previous, clientId: value, billTo: options.clients.find(client => client.id === value)?.billTo ?? previous.billTo,
      }))} />
      <div />
      {input('issuedOn', 'Date', { type: 'date', required: true })}
      {input('dueOn', 'Valid until', { type: 'date', required: true, min: draft.issuedOn })}
      {area('from', 'From', 600)}
      {area('billTo', 'To (name first, then place or contact)', 600)}
    </div></section>
    <section><h2>Confirmed work</h2>
      {items.map(line => <div className="invoice-line" key={line.key}>
        {cell(setItems, line, 'description', 'Item', { required: true, maxLength: 300 })}
        {cell(setItems, line, 'quantity', 'Quantity', { type: 'number', required: true, min: '0.01', step: '0.01' })}
        {cell(setItems, line, 'rate', 'Rate', money)}
        {remove(setItems, line, items.length === 1)}
      </div>)}
      <div className="crm-actions"><button type="button" className="basic-button" onClick={() => setItems(previous => [...previous, blankItem()])}><Plus size={14} /> Add item</button></div>
    </section>
    <section><h2>Optional add-ons</h2>
      {addOns.map(line => <div className="invoice-line" key={line.key}>
        {cell(setAddOns, line, 'name', 'Add-on', { required: true, maxLength: 200 })}
        {cell(setAddOns, line, 'rate', 'Rate each', money)}
        {cell(setAddOns, line, 'notes', 'Notes', { maxLength: 300 })}
        {remove(setAddOns, line)}
      </div>)}
      <div className="crm-actions"><button type="button" className="basic-button" onClick={() => setAddOns(previous => [...previous, { key: key(), name: '', notes: '', rate: '' }])}><Plus size={14} /> Add add-on</button></div>
    </section>
    <section><h2>Note and terms</h2>
      {input('taxPercent', 'GST % added to the total (0 for none)', { type: 'number', min: 0, max: 100, step: '0.01' })}
      {area('priceNote', 'Line under the prices', 600, 2)}
      {area('note', 'Note', 2000)}
      {area('terms', 'Terms, one per line (Heading: text)', 5000, 10)}
    </section>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <div className="crm-actions"><button className="action-button" type="submit" disabled={busy}>{row ? 'Save changes' : 'Create quotation'}</button>
      {row ? <button type="button" className="basic-button" onClick={cancel}>Cancel</button> : <a className="basic-button" href={quotationUrl()}>Cancel</a>}</div>
  </form>;
}

function Sheet({ row }) {
  const unit = symbol(row.currency);
  return <DocumentSheet title="Quotation" from={row.from} to={row.billTo}
    meta={['Quotation no.: ' + row.number, 'Date: ' + longDate(row.issuedOn), 'Valid until: ' + longDate(row.dueOn)]}>
    <section><h4>Confirmed work</h4><ItemTable row={row} totalLabel="Total (confirmed)" /></section>
    {(row.addOns.length > 0 || row.priceNote) && <section>
      {row.addOns.length > 0 && <><h4>Optional add-ons</h4><table className="doc-addons">
        <thead><tr><th scope="col">Add-on</th><th scope="col">Rate ({unit})</th><th scope="col">Notes</th></tr></thead>
        <tbody>{row.addOns.map((entry, index) => <tr key={index}><td>{entry.name}</td><td>{figure(entry.rateMinor)} each</td><td>{entry.notes}</td></tr>)}</tbody>
      </table></>}
      {row.priceNote && <p className="doc-small">{row.priceNote}</p>}
    </section>}
    {row.note && <section><h4>Note</h4><p>{row.note}</p></section>}
    {row.terms && <section><h4>Terms</h4><ul>{row.terms.split('\n').filter(line => line.trim()).map((line, index) => {
      const colon = line.indexOf(':');
      return <li key={index}>{colon > 0 && colon < 40 ? <><strong>{line.slice(0, colon + 1)}</strong>{line.slice(colon + 1)}</> : line}</li>;
    })}</ul></section>}
  </DocumentSheet>;
}

function Workspace({ id, expired }) {
  const { data, setData, error } = useRead(path + '/' + encodeURIComponent(id), expired);
  const options = useRead(path + '/options', expired);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const row = data?.item;
  useEffect(() => { if (row) document.title = 'Quotation Zeno Media for ' + row.client; }, [row]);
  if (!row) return <Loading error={error} />;

  async function act(action) {
    setBusy(true);
    setFailure('');
    try {
      setData(await request(path + '/' + encodeURIComponent(id), expired,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, revision: row.revision }) }));
    } catch (problem) { setFailure(problem.message); }
    finally { setBusy(false); }
  }

  if (editing) return options.data ? <Form row={row} options={options.data} expired={expired} cancel={() => setEditing(false)}
    saved={result => { setData(result); setEditing(false); }} /> : <Loading error={options.error} />;
  const button = (label, onClick) => <button type="button" className="basic-button" onClick={onClick} disabled={busy}>{label}</button>;
  return <>
    <div className="crm-actions invoice-actions">
      <button type="button" className="action-button" onClick={() => window.print()}><Printer size={15} /> Download PDF</button>
      <span className="client-status">{stateOf(row, data.today)}</span>
      {row.status === 'sent' ? <>{button('Mark accepted', () => act('accepted'))}{button('Mark rejected', () => act('rejected'))}{button('Edit', () => setEditing(true))}</> :
        button('Reopen', () => act('reopen'))}
    </div>
    {failure && <p className="auth-error" role="alert">{failure}</p>}
    <Sheet row={row} />
  </>;
}

function Create({ expired }) {
  const { data, error } = useRead(path + '/options', expired);
  return <><div className="intro crm-intro"><h1>New quotation</h1></div>
    {!data ? <Loading error={error} /> : <Form options={data} expired={expired} saved={result => location.assign(quotationUrl(result.item.id))} />}</>;
}

export function Quotations({ expired }) {
  const id = new URLSearchParams(location.search).get('item');
  if (!id) return <Directory expired={expired} />;
  return <><a className="crm-back" href={quotationUrl()}><ArrowLeft size={16} /> Quotations</a>
    {id === 'new' ? <Create expired={expired} /> : <Workspace id={id} expired={expired} />}</>;
}
