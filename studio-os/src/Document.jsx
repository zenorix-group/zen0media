import React from 'react';

export const longDate = day => day && new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', {
  timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
});
export const symbol = currency => new Intl.NumberFormat('en-IN', { style: 'currency', currency })
  .formatToParts(0).find(part => part.type === 'currency').value;
export const figure = minor => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);

export function DocumentSheet({ title, meta, from, to, children }) {
  return <article className="doc">
    <div className="doc-body">
      <header><img src="/zeno-media.svg" alt="Zeno Media" /><div><h2>{title}</h2>{meta.filter(Boolean).map(line => <p key={line}>{line}</p>)}</div></header>
      <div className="doc-parties"><div><h3>From</h3><p>{from || '—'}</p></div><div><h3>To</h3><p>{to}</p></div></div>
      {children}
    </div>
    <div className="doc-stripe" aria-hidden="true" />
  </article>;
}

export function ItemTable({ row, totalLabel }) {
  const unit = symbol(row.currency);
  const sum = (label, minor, strong) => <tr className={strong ? 'doc-total' : ''}><td colSpan={3}>{label}</td><td>{figure(minor)}</td></tr>;
  return <table className="doc-items">
    <thead><tr><th scope="col">Item</th><th scope="col">Rate ({unit})</th><th scope="col">Qty</th><th scope="col">Amount ({unit})</th></tr></thead>
    <tbody>
      {row.items.map((line, index) => <tr key={index}><td>{line.description}</td><td>{figure(line.rateMinor)}</td><td>{line.quantity}</td><td>{figure(line.amountMinor)}</td></tr>)}
      {row.taxPercent > 0 && <>{sum('Subtotal', row.subtotalMinor)}{sum('GST (' + row.taxPercent + '%)', row.taxMinor)}</>}
      {sum(totalLabel, row.totalMinor, true)}
    </tbody>
  </table>;
}
