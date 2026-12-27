// "Bills & sales": the day's totals and the list of paid bills.
import { backend } from './backend.js';
import { $, el, money } from './common.js';
import { dayKey, formatDate, formatTime } from './portal-common.js';
import { billNo, orderLabel, printReceipt } from './receipt.js';

export function initHistory({ onError, getMenu, onToday }) {
  let todayBills = [];
  // Set only while the owner is looking at an earlier day.
  let past = null;
  let stopToday = null;
  let stopPast = null;

  const price = (amount) => money(amount, getMenu().currency);
  const watch = (date, apply) => backend.watchBills(date, apply, (error) => onError(error, 'Could not load bills.'));

  function render() {
    const bills = past ? past.bills : todayBills;
    const parcels = bills.filter((b) => b.orderType === 'Parcel').length;
    const gst = bills.reduce((sum, b) => sum + (b.gst ? b.gst.cgst + b.gst.sgst : 0), 0);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    $('#sales-title').textContent = past ? `Sales on ${formatDate(past.date)}` : 'Today’s sales';
    $('#recent-title').textContent = past ? 'Bills' : 'Recent bills';
    $('#sales-total').textContent = price(bills.reduce((sum, b) => sum + b.total, 0));
    $('#sales-count').textContent = `${plural(bills.length, 'bill')} closed`;
    $('#sales-split').textContent = `${plural(bills.length - parcels, 'table order')}  ·  ${plural(parcels, 'parcel order')}`;
    $('#sales-gst').textContent = `GST in these bills: ${price(Math.round(gst * 100) / 100)}`;
    $('#sales-gst').hidden = !gst;
    $('#bill-rows').replaceChildren(...bills.map((bill) => el('tr', {},
      el('td', {}, el('strong', {}, billNo(bill.billNumber))),
      el('td', {}, orderLabel(bill)),
      el('td', {}, formatTime(bill.createdAt)),
      el('td', { class: 'num' }, el('strong', {}, price(bill.total))),
      el('td', { class: 'num' }, el('button', {
        type: 'button', class: 'btn btn-outline btn-small', 'aria-label': `Re-print bill ${bill.billNumber}`,
        onclick: () => printReceipt(bill, { menu: getMenu() })
      }, 'Print')))));
    if (!bills.length) {
      $('#bill-rows').append(el('tr', {}, el('td', { colspan: 5, class: 'empty' }, past ? 'No bills on this day.' : 'No bills yet today.')));
    }
  }

  function showDay(value) {
    stopPast?.();
    stopPast = null;
    past = null;
    if (value && value !== dayKey()) {
      const date = new Date(`${value}T00:00:00`);
      past = { date, bills: [] };
      stopPast = watch(date, (bills) => { past.bills = bills; render(); });
    }
    render();
  }

  $('#bill-date').addEventListener('change', (e) => showDay(e.target.value));

  return {
    render,
    bills: () => todayBills,
    start() {
      stopToday?.();
      $('#bill-date').max = dayKey();
      $('#bill-date').value = dayKey();
      showDay(null);
      stopToday = watch(new Date(), (bills) => {
        todayBills = bills;
        render();
        onToday();
      });
    }
  };
}
