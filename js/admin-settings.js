// Owner-only Settings (Restaurant details, table count, parcel charges, GST).
import { backend } from './backend.js';
import { $, money, normaliseMenu } from './common.js';
import { computeBill, toast } from './portal-common.js';

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function initSettings({ onError }) {
  const form = $('#settings-tab-form');
  const fields = form.elements;
  let dirty = false;

  const readForm = () => {
    const parcelMode = fields.parcelMode.value;
    return {
      restaurantName: fields.restaurantName.value.trim(),
      tagline: fields.tagline.value.trim(),
      timings: fields.timings.value.trim(),
      tableCount: fields.tableCount.valueAsNumber || 20,
      parcel: {
        mode: parcelMode,
        fee: fields.parcelFee.valueAsNumber || 0
      },
      gst: {
        enabled: fields.gstEnabled.checked,
        gstin: fields.gstin.value.trim().toUpperCase(),
        rate: fields.gstRate.valueAsNumber || 0,
        included: fields.gstPricing.value === 'included'
      }
    };
  };

  function preview() {
    const settings = readForm();
    const parcelBox = $('#parcel-fee-field');
    if (parcelBox) parcelBox.hidden = settings.parcel.mode === 'none';

    const bill = computeBill([{ price: 100, qty: 1 }], settings.gst, settings.parcel.mode !== 'none' ? settings.parcel.fee : 0);
    const gstInfo = bill.gst
      ? `CGST ${money(bill.gst.cgst)} + SGST ${money(bill.gst.sgst)}${settings.gst.included ? ' (included)' : ''}`
      : 'GST off';
    const parcelInfo = settings.parcel.mode !== 'none' ? ` + Parcel charge ${money(settings.parcel.fee)}` : '';
    $('#gst-preview').textContent = `Example ₹100 order: ${gstInfo}${parcelInfo}. Final Total: ${money(bill.total)}.`;
  }

  function showError(message) {
    $('#settings-error').textContent = message;
    $('#settings-error').hidden = !message;
  }

  form.addEventListener('input', () => { dirty = true; showError(''); preview(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = readForm();
    if (!data.restaurantName) return showError('Enter the restaurant name.');
    if (!data.tableCount || data.tableCount < 1 || data.tableCount > 100) return showError('Enter a valid table count (1 to 100).');
    if (data.parcel.mode !== 'none' && (data.parcel.fee < 0 || isNaN(data.parcel.fee))) return showError('Enter a valid parcel fee.');
    if (data.gst.enabled) {
      if (!(data.gst.rate > 0 && data.gst.rate <= 28)) return showError('Enter a GST rate between 0 and 28.');
      if (!GSTIN_PATTERN.test(data.gst.gstin)) return showError('Enter your 15-character GSTIN, for example 29ABCDE1234F1Z5.');
    }

    try {
      await backend.updateMenu((current) => ({
        ...normaliseMenu(current),
        restaurantName: data.restaurantName,
        tagline: data.tagline,
        timings: data.timings,
        tableCount: data.tableCount,
        parcel: data.parcel,
        gst: data.gst
      }));
      dirty = false;
      toast('Settings saved.');
    } catch (error) {
      onError(error, 'Settings were not saved.');
    }
  });

  return {
    setMenu(menu) {
      if (dirty) return;
      fields.restaurantName.value = menu.restaurantName || '';
      fields.tagline.value = menu.tagline || '';
      fields.timings.value = menu.timings || '';
      fields.tableCount.value = menu.tableCount || 20;
      fields.parcelMode.value = menu.parcel?.mode || 'none';
      fields.parcelFee.value = menu.parcel?.fee || 0;
      fields.gstEnabled.checked = menu.gst?.enabled === true;
      fields.gstin.value = menu.gst?.gstin || '';
      fields.gstRate.value = menu.gst?.rate || 5;
      fields.gstPricing.value = menu.gst?.included ? 'included' : 'extra';
      preview();
    }
  };
}
