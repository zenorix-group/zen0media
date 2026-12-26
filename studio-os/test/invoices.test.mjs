import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { invoiceTotals, newPayment, paymentState } from '../server/invoices.mjs';
import { closeDatabase } from '../server/database.mjs';

after(closeDatabase);

test('invoice totals are calculated in hundredths', () => {
  const result = invoiceTotals([{ description: 'Reels', quantity: 2.5, rateMinor: 100001 }], 18);
  assert.equal(result.subtotalMinor, 250003);
  assert.equal(result.taxMinor, 45001);
  assert.equal(result.totalMinor, 295004);
});

test('invoice totals reject empty or invalid lines', () => {
  assert.throws(() => invoiceTotals([], 0));
  assert.throws(() => invoiceTotals([{ description: 'Free', quantity: 1, rateMinor: 0 }], 0));
  assert.throws(() => invoiceTotals([{ description: 'Bad', quantity: -1, rateMinor: 100 }], 0));
  assert.throws(() => invoiceTotals([{ description: 'Bad', quantity: 1, rateMinor: 100 }], 101));
});

test('advance payments move an invoice from unpaid to part paid to paid', () => {
  const row = { totalMinor: 400000, paidMinor: 0 };
  const advance = newPayment(row, { amountMinor: 150000, paidOn: '2026-12-20', method: 'UPI' }, '2026-12-23');
  assert.equal(paymentState(400000, [advance]).status, 'partially-paid');
  const rest = newPayment({ totalMinor: 400000, paidMinor: 150000 }, { amountMinor: 250000, paidOn: '2026-12-23', method: '' }, '2026-12-23');
  assert.deepEqual([paymentState(400000, [advance, rest]).status, paymentState(400000, [advance, rest]).paidOn], ['paid', '2026-12-23']);
  assert.equal(paymentState(400000, []).status, 'issued');
  assert.throws(() => newPayment(row, { amountMinor: 400001, paidOn: '2026-12-20', method: '' }, '2026-12-23'));
  assert.throws(() => newPayment(row, { amountMinor: 100, paidOn: '2026-12-24', method: '' }, '2026-12-23'));
});
