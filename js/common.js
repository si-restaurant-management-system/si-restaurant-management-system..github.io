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
