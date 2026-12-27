// Printed bill and kitchen ticket (KOT).
import { $, el, money } from './common.js';
import { formatDate, formatTime, mergeLines } from './portal-common.js';

export const billNo = (number) => `#${String(number).padStart(3, '0')}`;
export const orderLabel = (bill) => (bill.orderType === 'Parcel' ? 'Parcel' : bill.table || 'Dine-In');

// kind: "bill" (paid), "unpaid" (for the customer to check) or "kot" (kitchen).
export function printReceipt(bill, { kind = 'bill', menu }) {
  const price = (amount) => money(amount, menu.currency);
  const kot = kind === 'kot';
  const gst = kot ? null : bill.gst;
  const when = bill.createdAt ?? new Date();
  const heading = [bill.billNumber && `Bill ${billNo(bill.billNumber)}`, orderLabel(bill), bill.round && `Round ${bill.round}`];
  const sum = (label, amount, className = 'receipt-sum') => el('p', { class: className }, el('span', {}, label), el('span', {}, price(amount)));
  const taxes = () => [sum(`CGST ${gst.rate / 2}%`, gst.cgst), sum(`SGST ${gst.rate / 2}%`, gst.sgst)];

  const parcelLine = !kot && bill.parcelFee > 0 && sum('Parcel charge', bill.parcelFee);

  $('#receipt').replaceChildren(...[
    el('h1', {}, kot ? 'KITCHEN ORDER' : menu.restaurantName),
    gst && el('p', { class: 'receipt-meta' }, `${kind === 'bill' ? 'TAX INVOICE · ' : ''}GSTIN ${gst.gstin}`),
    kind === 'unpaid' && el('p', { class: 'receipt-meta' }, 'NOT PAID — PLEASE CHECK'),
    el('p', { class: 'receipt-meta' }, heading.filter(Boolean).join('  ·  ')),
    el('p', { class: 'receipt-meta' }, `${formatDate(when)}, ${formatTime(when)}`),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Item'), el('th', {}, 'Qty'), !kot && el('th', {}, 'Amount'))),
      el('tbody', {}, mergeLines(bill.items).map((l) => el('tr', {},
        el('td', {}, l.name, !kot && el('small', {}, `${price(l.price)} each`)),
        el('td', {}, String(l.qty)),
        !kot && el('td', {}, price(l.price * l.qty)))))),
    parcelLine,
    gst && !gst.included && [sum('Subtotal', bill.subtotal), ...taxes()],
    !kot && sum('TOTAL', bill.total, 'receipt-total'),
    gst?.included && [el('p', { class: 'receipt-meta' }, 'Total includes GST'), ...taxes()],
    kind === 'bill' && el('p', { class: 'receipt-thanks' }, 'Thank you! Visit again.')
  ].flat().filter(Boolean));
  window.print();
}
