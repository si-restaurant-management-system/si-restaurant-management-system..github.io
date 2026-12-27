import { firebaseConfig } from './firebase-config.js';

export const DEMO = firebaseConfig.apiKey.startsWith('REPLACE_');
export const FIREBASE_CDN = 'https://www.gstatic.com/firebasejs/13.5.1';
export const DIETS = { veg: 'Veg', nonveg: 'Non-Veg', egg: 'Egg' };

export const $ = (selector, root = document) => root.querySelector(selector);

// Builds DOM nodes without innerHTML, so menu and order text is never parsed as markup.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const dietDot = (vegType) =>
  el('span', { class: `dot dot-${vegType}`, role: 'img', 'aria-label': DIETS[vegType], title: DIETS[vegType] });

export const money = (amount, currency = '₹') => currency + Number(amount).toLocaleString('en-IN', {
  minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2, maximumFractionDigits: 2
});

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

// CGST and SGST are each half the rate. "included" means menu prices already contain GST.
export function computeBill(lines, gst, parcelFee = 0) {
  const itemsSubtotal = round2(lines.reduce((sum, l) => sum + l.price * l.qty, 0));
  const pFee = round2(Math.max(0, parcelFee));
  const subtotal = round2(itemsSubtotal + pFee);
  if (!gst?.enabled) return { itemsSubtotal, parcelFee: pFee, subtotal, gst: null, total: subtotal };
  const { rate, included, gstin } = gst;
  const taxable = included ? (subtotal * 100) / (100 + rate) : subtotal;
  const half = round2((taxable * rate) / 200);
  return {
    itemsSubtotal,
    parcelFee: pFee,
    subtotal,
    gst: { rate, included, gstin, cgst: half, sgst: half },
    total: included ? subtotal : round2(subtotal + 2 * half)
  };
}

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

export function normaliseMenu(data) {
  const items = data?.items ?? [];
  return {
    restaurantName: data?.restaurantName || 'Restaurant Name',
    tagline: data?.tagline || '',
    timings: data?.timings || '',
    currency: data?.currency || '₹',
    tableCount: Math.min(100, Math.max(1, Number(data?.tableCount) || 20)),
    parcel: {
      mode: ['none', 'fixed', 'custom'].includes(data?.parcel?.mode) ? data.parcel.mode : 'none',
      fee: Math.max(0, Number(data?.parcel?.fee) || 0)
    },
    updatedAt: data?.updatedAt ?? null,
    categories: [...new Set([...(data?.categories ?? []), ...items.map((i) => i.category)])],
    items,
    gst: {
      enabled: data?.gst?.enabled === true,
      rate: Number(data?.gst?.rate) || 5,
      included: data?.gst?.included === true,
      gstin: data?.gst?.gstin || ''
    }
  };
}
