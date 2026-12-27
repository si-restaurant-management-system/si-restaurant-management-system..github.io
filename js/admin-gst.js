// Owner-only GST settings. They are stored with the menu and applied to every new bill.
import { backend } from './backend.js';
import { $, computeBill, money, normaliseMenu, toast } from './common.js';

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function initGst({ onError }) {
  const form = $('#gst-form');
  const fields = form.elements;
  let dirty = false;

  const readForm = () => ({
    enabled: fields.enabled.checked,
    gstin: fields.gstin.value.trim().toUpperCase(),
    rate: fields.rate.valueAsNumber,
    included: fields.pricing.value === 'included'
  });

  function preview() {
    const settings = readForm();
    const bill = computeBill([{ price: 100, qty: 1 }], { ...settings, rate: settings.rate || 0 });
    $('#gst-preview').textContent = bill.gst
      ? `A ₹100 order: CGST ${money(bill.gst.cgst)} + SGST ${money(bill.gst.sgst)}${settings.included ? ' (inside the price)' : ''}. Customer pays ${money(bill.total)}.`
      : 'GST is off. A ₹100 order: customer pays ₹100.';
  }

  function showError(message) {
    $('#gst-error').textContent = message;
    $('#gst-error').hidden = !message;
  }

  form.addEventListener('input', () => { dirty = true; showError(''); preview(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const gst = readForm();
    if (!(gst.rate > 0 && gst.rate <= 28)) return showError('Enter a GST rate between 0 and 28.');
    if (gst.enabled && !GSTIN_PATTERN.test(gst.gstin)) return showError('Enter your 15-character GSTIN, for example 29ABCDE1234F1Z5.');
    try {
      await backend.updateMenu((current) => ({ ...normaliseMenu(current), gst }));
      dirty = false;
      toast(gst.enabled ? 'GST will be added to new bills.' : 'GST is off.');
    } catch (error) {
      onError(error, 'GST settings were not saved.');
    }
  });

  return {
    setMenu({ gst }) {
      // Don't overwrite what the owner is in the middle of typing.
      if (dirty) return;
      fields.enabled.checked = gst.enabled;
      fields.gstin.value = gst.gstin;
      fields.rate.value = gst.rate;
      fields.pricing.value = gst.included ? 'included' : 'extra';
      preview();
    }
  };
}
