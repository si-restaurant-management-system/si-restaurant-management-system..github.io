// Billing, table and portal helpers. Kept out of common.js so the public menu never downloads them.
import { $, computeBill, el } from './common.js';
export { computeBill };

// Combines the same dish ordered in different rounds.
export function mergeLines(lines) {
  const merged = new Map();
  for (const { id, name, price, qty } of lines) {
    const key = `${id}|${price}`;
    if (merged.has(key)) merged.get(key).qty += qty;
    else merged.set(key, { id, name, price, qty });
  }
  return [...merged.values()];
}

export function removeOne(items, line) {
  const index = items.findLastIndex((i) => i.id === line.id && i.price === line.price);
  if (index < 0) return items;
  const remaining = items[index].qty - 1;
  return items.flatMap((item, i) => (i !== index ? [item] : remaining ? [{ ...item, qty: remaining }] : []));
}

// ---------- Table sessions (shared by both backends) ----------

export function withRound(current, lines) {
  const active = current?.status === 'open' || current?.status === 'bill_requested';
  const round = active ? current.rounds + 1 : 1;
  return {
    status: 'open',
    sessionId: active ? current.sessionId : String(crypto.getRandomValues(new Uint32Array(2)).join('-')),
    rounds: round,
    items: [...(active ? current.items : []), ...lines.map((l) => ({ ...l, round }))]
  };
}

export const orderSignature = (items) => items.map((i) => `${i.id}:${i.price}:${i.qty}`).join(',');

export function assertTableUnchanged(table, expected) {
  if ((table?.status === 'open' || table?.status === 'bill_requested') && (expected === undefined || orderSignature(table.items) === expected)) return;
  throw Object.assign(new Error('This table changed on another device. Check the bill and try again.'), { code: 'table-changed' });
}

// A collapsible section. Pass content only when it is open.
export function group({ key, title, meta, open, onToggle }, content) {
  return el('section', { class: 'group' },
    el('button', { type: 'button', class: 'group-head', 'data-group': key, 'aria-expanded': String(open), onclick: onToggle },
      el('span', { class: 'group-title' }, title),
      el('span', { class: 'group-meta' }, meta),
      el('span', { class: 'chevron', 'aria-hidden': 'true' }, '▾')),
    open && content);
}

// Re-rendering replaces the header buttons, so put focus back where the user was.
export function refocusGroup(container, key) {
  const head = [...container.querySelectorAll('.group-head')].find((h) => h.dataset.group === key);
  head?.focus({ preventScroll: true });
  head?.scrollIntoView({ block: 'nearest' });
}

export function dayKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayRange(date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return [start, end];
}

export const formatDate = (date, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  date.toLocaleDateString('en-IN', options);

export const formatTime = (date) => date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

let toastTimer;
export function toast(message) {
  const box = $('#toast');
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4500);
}
