// Quick billing: tables, order taking in rounds and payment.
import { backend } from './backend.js';
import { $, dietDot, el, money, normaliseMenu } from './common.js';
import { computeBill, group, mergeLines, orderSignature, refocusGroup, removeOne, toast } from './portal-common.js';
import { initHistory } from './admin-billing-history.js';
import { billNo, printReceipt } from './receipt.js';
import jsQR from './jsqr.js';

const POPULAR = '★popular';
const POPULAR_SIZE = 8;

export function initBilling({ onError }) {
  const state = {
    role: 'staff',
    menu: normaliseMenu(null),
    pane: 'tables',
    // A table name, "Parcel", or "" for a counter order without a table.
    target: '',
    // Items not yet sent or saved, kept separately for every target.
    carts: new Map(),
    tables: new Map(),
    search: '',
    customParcelFee: null,
    // null until the user opens or closes a category.
    openGroup: null,
    saving: false,
    menuLoaded: false,
    // A scanned order waiting for the menu.
    pendingImport: null
  };
  let stopTables = null;

  const price = (amount) => money(amount, state.menu.currency);
  const tablesList = () => Array.from({ length: state.menu.tableCount || 20 }, (_, i) => `Table ${String(i + 1).padStart(2, '0')}`);
  const isTable = (target = state.target) => tablesList().includes(target);
  const cartOf = (target = state.target) => state.carts.get(target) ?? new Map();
  const pending = () => [...cartOf().values()];
  const session = () => (isTable() ? state.tables.get(state.target) : undefined);
  const countOf = (lines) => lines.reduce((sum, l) => sum + l.qty, 0);
  const items = (n) => `${n} ${n === 1 ? 'item' : 'items'}`;
  const targetName = () => state.target === 'Parcel' ? 'Parcel order' : state.target || 'Counter order';

  function getParcelFee(target = state.target) {
    if (target !== 'Parcel') return 0;
    const { mode, fee } = state.menu.parcel || {};
    if (mode === 'none') return 0;
    if (mode === 'custom' && state.customParcelFee !== null) return state.customParcelFee;
    return fee || 0;
  }

  const history = initHistory({
    onError,
    getMenu: () => state.menu,
    onToday: () => { renderBill(); if (state.openGroup === null) renderCatalog(); }
  });
  const nextNumber = () => Math.max(0, ...history.bills().map((b) => b.billNumber)) + 1;

  // ---------- Navigation ----------

  function showPane(pane) {
    if (state.role === 'staff' && pane === 'bills') pane = 'tables';
    state.pane = pane;
    closeSheet();
    for (const button of $('#billing-tabs').children) button.setAttribute('aria-pressed', String(button.dataset.pane === pane));
    document.querySelectorAll('[data-pane-view]').forEach((view) => { view.hidden = view.dataset.paneView !== pane; });
    $('#view-billing').dataset.activePane = pane;
  }

  function choose(target) {
    if (state.saving) return;
    state.target = target;
    state.search = '';
    state.customParcelFee = null;
    $('#catalog-search').value = '';
    renderCatalog();
    renderBill();
    showPane('order');
  }

  const openSheet = () => $('#order-pane').classList.add('sheet-open');
  const closeSheet = () => $('#order-pane').classList.remove('sheet-open');

  // ---------- Tables ----------

  function tableTile(name) {
    const open = state.tables.get(name);
    const unsent = countOf([...cartOf(name).values()]);
    const amount = open ? price(computeBill(open.items, state.menu.gst, getParcelFee(name)).total) : '';
    const isRequested = open?.status === 'bill_requested';
    const statusText = isRequested ? 'Bill Requested' : open ? 'Occupied' : 'Empty';

    return el('button', {
      type: 'button',
      class: `table-tile${open ? ' occupied' : ''}${isRequested ? ' bill-requested' : ''}`,
      onclick: () => choose(name)
    },
      el('strong', {}, name.replace('Table ', 'T')),
      el('span', {}, statusText),
      open && el('span', { class: 'table-amount' }, amount),
      unsent > 0 && el('em', {}, `${unsent} not sent`));
  }

  function renderFloor() {
    const list = tablesList();
    $('#floor-grid').replaceChildren(...list.map(tableTile));
    const occupied = list.filter((t) => state.tables.has(t)).length;
    const requested = list.filter((t) => state.tables.get(t)?.status === 'bill_requested').length;
    const summaryText = `${occupied} occupied${requested ? ` (${requested} bill requested)` : ''} · ${list.length - occupied} empty`;
    $('#floor-summary').textContent = summaryText;
  }

  // ---------- Catalog ----------

  function changeQuantity(item, delta) {
    if (state.saving) return;
    const cart = new Map(cartOf());
    const qty = (cart.get(item.id)?.qty ?? 0) + delta;
    if (qty <= 0) cart.delete(item.id);
    else cart.set(item.id, { id: item.id, name: item.name, price: item.price, qty });
    state.carts.set(state.target, cart);
    renderBill();
  }

  function dishTile(item) {
    const soldOut = item.available === false;
    return el('button', {
      type: 'button', class: 'tile', disabled: soldOut, 'data-dish': item.id, onclick: () => changeQuantity(item, 1)
    },
      el('span', { class: 'tile-name' }, dietDot(item.vegType), item.name),
      el('span', { class: 'tile-price' }, price(item.price), soldOut && el('small', {}, 'Sold out')),
      el('span', { class: 'tile-qty', hidden: true }));
  }

  function updateBadges() {
    const cart = cartOf();
    for (const tile of $('#catalog-groups').querySelectorAll('[data-dish]')) {
      const qty = cart.get(tile.dataset.dish)?.qty;
      const badge = tile.querySelector('.tile-qty');
      badge.hidden = !qty;
      badge.textContent = qty ? `× ${qty}` : '';
    }
  }

  // The dishes sold most today, so regular orders need no browsing.
  function popularItems() {
    const sold = new Map();
    for (const line of history.bills().flatMap((b) => b.items)) sold.set(line.id, (sold.get(line.id) ?? 0) + line.qty);
    return [...sold.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => state.menu.items.find((i) => i.id === id && i.available !== false))
      .filter(Boolean)
      .slice(0, POPULAR_SIZE);
  }

  function renderCatalog() {
    const { menu } = state;
    const term = state.search.trim().toLowerCase();
    const sections = menu.categories
      .map((name) => ({
        key: name, title: name,
        dishes: menu.items.filter((i) => i.category === name && i.name.toLowerCase().includes(term))
      }))
      .filter((s) => s.dishes.length);
    const popular = term ? [] : popularItems();
    if (popular.length) sections.unshift({ key: POPULAR, title: 'Popular today', dishes: popular });

    const openKey = state.openGroup ?? sections[0]?.key;
    $('#catalog-groups').replaceChildren(...sections.map(({ key, title, dishes }) => {
      // While searching every match is shown; otherwise one category is open at a time.
      const open = Boolean(term) || key === openKey;
      const onToggle = () => {
        if (term) return;
        state.openGroup = open ? '' : key;
        renderCatalog();
        refocusGroup($('#catalog-groups'), key);
      };
      return group({ key, title, meta: items(dishes.length), open, onToggle },
        open && el('div', { class: 'dish-grid' }, dishes.map(dishTile)));
    }));
    if (!sections.length) $('#catalog-groups').append(el('p', { class: 'empty' }, 'No dishes found.'));
    updateBadges();
  }

  // ---------- Current bill ----------

  function stepButton(label, symbol, onclick) {
    return el('button', { type: 'button', 'aria-label': label, onclick }, symbol);
  }

  function billLine(line, controls) {
    return el('li', {},
      el('div', { class: 'line-name' }, el('strong', {}, line.name), el('small', {}, `${price(line.price)} each`)),
      controls,
      el('strong', { class: 'line-total' }, price(line.price * line.qty)));
  }

  const newLine = (line) => billLine(line, el('div', { class: 'stepper' },
    stepButton(`Remove one ${line.name}`, '−', () => changeQuantity(line, -1)),
    el('span', {}, String(line.qty)),
    stepButton(`Add one ${line.name}`, '+', () => changeQuantity(line, 1))));

  const sentLine = (line) => billLine(line, el('div', { class: 'sent-qty' },
    el('span', {}, `× ${line.qty}`),
    state.role === 'owner' && el('button', {
      type: 'button', class: 'remove-sent', 'aria-label': `Remove ordered ${line.name}`, onclick: () => removeSent(line)
    }, '−')));

  function sums(totals) {
    const row = (label, amount, className) => el('div', { class: className }, el('dt', {}, label), el('dd', {}, price(amount)));
    const { gst, itemsSubtotal, parcelFee } = totals;
    const taxes = gst ? [row(`CGST ${gst.rate / 2}%`, gst.cgst), row(`SGST ${gst.rate / 2}%`, gst.sgst)] : [];
    return [
      parcelFee > 0 && row('Items subtotal', itemsSubtotal),
      parcelFee > 0 && row('Parcel charge', parcelFee),
      gst && !gst.included && row('Subtotal', totals.subtotal),
      ...(gst && !gst.included ? taxes : []),
      row('Total', totals.total, 'grand'),
      gst?.included && el('div', { class: 'sum-note' }, el('dt', {}, 'Includes GST'), el('dd', {}, price(gst.cgst + gst.sgst)))
    ].filter(Boolean);
  }

  function renderBill() {
    const fresh = pending();
    const open = session();
    const table = isTable();
    const sent = mergeLines(open?.items ?? []);
    const all = [...(open?.items ?? []), ...fresh];
    const parcelFee = getParcelFee();
    const totals = computeBill(all, state.menu.gst, parcelFee);
    const rounds = open ? `${open.rounds} ${open.rounds === 1 ? 'round' : 'rounds'}` : '';

    const isRequested = open?.status === 'bill_requested';
    let numberText = table
      ? (open ? (isRequested ? 'BILL REQUESTED' : `OCCUPIED · ${rounds.toUpperCase()}`) : 'EMPTY')
      : `BILL ${billNo(nextNumber())}`;

    $('#bill-title').textContent = targetName();
    $('#bill-number').textContent = numberText;
    $('#bill-number').classList.toggle('tag-warning', isRequested);

    const parcelBox = $('#parcel-charge-box');
    const showParcelInput = state.target === 'Parcel' && state.menu.parcel.mode === 'custom';
    parcelBox.hidden = !showParcelInput;
    if (showParcelInput && document.activeElement !== $('#custom-parcel-input')) {
      $('#custom-parcel-input').value = parcelFee;
    }

    $('#sent-section').hidden = !open;
    $('#sent-lines').replaceChildren(...sent.map(sentLine));
    $('#new-label').textContent = open ? 'NEW ROUND' : 'ITEMS';
    $('#bill-lines').replaceChildren(...(fresh.length
      ? fresh.map(newLine)
      : [el('li', { class: 'empty' }, open ? 'Tap dishes to add another round.' : 'Tap a dish to add it.')]));
    $('#bill-sums').replaceChildren(...sums(totals));

    $('#send-order').hidden = !table;
    $('#send-order').disabled = !fresh.length || state.saving;
    $('#send-order').textContent = open ? 'Add round & print KOT' : 'Send order & print KOT';

    // Primary action button: Staff vs Owner for occupied table
    const isStaffTable = state.role === 'staff' && table && open && !fresh.length;
    if (isStaffTable) {
      $('#save-bill').hidden = false;
      $('#save-bill').disabled = isRequested || state.saving;
      $('#save-bill').className = isRequested ? 'btn btn-outline btn-block btn-large' : 'btn btn-primary btn-block btn-large';
      $('#save-bill span').textContent = isRequested ? 'Bill Requested 🔔' : 'Request Bill →';
    } else {
      $('#save-bill').hidden = false;
      $('#save-bill').disabled = !all.length || state.saving;
      $('#save-bill').className = 'btn btn-primary btn-block btn-large';
      $('#save-bill span').textContent = state.saving ? 'Saving…' : table ? 'Bill paid · Print' : 'Save & Print Bill';
    }

    $('#print-unpaid').hidden = !table;
    $('#print-unpaid').disabled = !all.length;
    $('#print-kot').hidden = table;
    $('#print-kot').disabled = !fresh.length;
    $('#clear-bill').disabled = !fresh.length || state.saving;

    $('#view-bill').textContent = `${targetName()} · ${items(countOf(all))} · ${price(totals.total)} · View bill ▴`;
    updateBadges();
    renderFloor();
  }

  // ---------- Actions ----------

  // The current order as a bill, with GST & parcel charge as configured right now.
  function draft(lines, target = state.target) {
    const parcelFee = getParcelFee(target);
    return {
      orderType: target === 'Parcel' ? 'Parcel' : 'Dine-In',
      table: isTable(target) ? target : '',
      items: lines.map((l) => ({ ...l })),
      ...computeBill(lines, state.menu.gst, parcelFee)
    };
  }

  const print = (bill, kind) => printReceipt(bill, { kind, menu: state.menu });

  async function whileSaving(failure, work) {
    state.saving = true;
    renderBill();
    try {
      await work();
    } catch (error) {
      if (error.code === 'table-changed') toast(error.message);
      else onError(error, failure);
    } finally {
      state.saving = false;
      renderBill();
    }
  }

  function sendOrder() {
    const { target } = state;
    const lines = pending();
    if (!lines.length || state.saving) return;
    whileSaving('The order was not sent.', async () => {
      const table = await backend.addRound(target, lines);
      state.tables.set(target, table);
      state.carts.delete(target);
      toast(`${target}: order sent.`);
      print({ orderType: 'Dine-In', table: target, items: lines, round: table.rounds }, 'kot');
      showPane('tables');
    });
  }

  function requestBill() {
    const { target } = state;
    const open = session();
    if (state.saving || !open || open.status === 'bill_requested') return;
    whileSaving('Could not request bill.', async () => {
      const updated = await backend.requestTableBill(target);
      state.tables.set(target, updated);
      toast(`Bill requested for ${target}.`);
      showPane('tables');
    });
  }

  function payBill() {
    const { target } = state;
    const open = session();
    const fresh = pending();
    if (state.saving || (!open && !fresh.length)) return;
    if (open && fresh.length && !confirm(`${items(countOf(fresh))} not sent to the kitchen yet. Include in this bill?`)) return;

    whileSaving('The bill was not saved.', async () => {
      const saved = open
        ? await backend.settleTable({
          name: target, extra: fresh, expected: orderSignature(open.items),
          makeBill: (lines) => draft(lines, target), firstNumber: nextNumber()
        })
        : await backend.createBill(draft(fresh, target), nextNumber());
      state.carts.delete(target);
      if (open) state.tables.delete(target);
      toast(`Bill ${billNo(saved.billNumber)} saved.`);
      print(saved, 'bill');
      if (isTable(target)) showPane('tables');
      else closeSheet();
    });
  }

  function removeSent(line) {
    const { target } = state;
    if (state.saving || !confirm(`Remove one ${line.name} from ${target}?`)) return;
    whileSaving('The item was not removed.', () => backend.editTable(target, (list) => removeOne(list, line)));
  }

  // ---------- QR Order Import & Camera Scanner ----------

  let scannerStream = null;
  let scannerAnimId = null;

  function parseOrderPayload(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let str = raw.trim();

    // Check for compact URL parameter e.g. #o=... or ?o=...
    const compactMatch = str.match(/[#?]o=([^&#]+)/);
    if (compactMatch) {
      str = decodeURIComponent(compactMatch[1]);
    }

    // Check for legacy import_order=...
    if (str.includes('import_order=')) {
      const match = str.match(/import_order=([^&#]+)/);
      if (match) {
        try {
          str = decodeURIComponent(escape(atob(decodeURIComponent(match[1]))));
        } catch {
          str = decodeURIComponent(match[1]);
        }
      }
    }

    // Format A: Compact format: "RBS:<tableNum>:<id1>*<qty1>,..." or "<tableNum>:<id1>*<qty1>,..."
    // e.g. "RBS:3:item_002*1,item_004*2" or "3:item_002*1,item_004*2" or "Table 03:item_002*1,item_004*2"
    if (str.startsWith('RBS:')) {
      str = str.slice(4);
    }
    if (str.includes(':') && !str.startsWith('{')) {
      const parts = str.split(':');
      if (parts.length >= 2) {
        let tablePart = parts[0].trim();
        // If table is just a number like "3", normalize to "Table 03"
        if (/^\d+$/.test(tablePart)) {
          tablePart = `Table ${tablePart.padStart(2, '0')}`;
        }
        const itemSpecs = parts.slice(1).join(':').split(',');
        const items = [];
        for (const spec of itemSpecs) {
          const [id, qtyStr] = spec.trim().split('*');
          if (id) {
            const qty = parseInt(qtyStr, 10) || 1;
            items.push({ id, qty });
          }
        }
        if (items.length) {
          return { table: tablePart, items };
        }
      }
    }

    // Format B: JSON format
    try {
      const parsed = JSON.parse(str);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length) {
        let table = parsed.table || 'Table 01';
        if (/^\d+$/.test(String(table))) {
          table = `Table ${String(table).padStart(2, '0')}`;
        }
        return { table, items: parsed.items };
      }
    } catch (e) {
      console.warn('Could not parse order payload:', e);
    }
    return null;
  }

  function importCustomerOrder(raw) {
    const order = parseOrderPayload(raw);
    if (!order) {
      toast('Invalid or unreadable order QR code.');
      return false;
    }

    // A camera link can open the portal before the menu arrives.
    if (!state.menuLoaded) {
      state.pendingImport = raw;
      return true;
    }

    // Anyone can make a QR, so take only the dish ID and quantity from it.
    const accepted = order.items.flatMap((item) => {
      const dish = state.menu.items.find((m) => m.id === item?.id);
      const qty = item?.qty ?? 1;
      return dish && dish.available !== false && Number.isInteger(qty) && qty > 0 ? [{ dish, qty }] : [];
    });
    if (!accepted.length) {
      toast('Nothing in this QR can be ordered from the menu.');
      return false;
    }

    const tableList = tablesList();
    let targetTable = order.table;
    if (!tableList.includes(targetTable)) {
      targetTable = tableList[0] || 'Table 01';
    }

    const cart = cartOf(targetTable);
    let countAdded = 0;
    for (const { dish, qty } of accepted) {
      const prev = cart.get(dish.id)?.qty || 0;
      cart.set(dish.id, { id: dish.id, name: dish.name, price: dish.price, qty: prev + qty });
      countAdded += qty;
    }
    state.carts.set(targetTable, cart);

    choose(targetTable);
    openSheet();
    const skipped = order.items.length - accepted.length;
    toast(`Loaded order from Customer QR for ${targetTable} (${countAdded} items).`
      + (skipped ? ` Skipped ${skipped} not available on the menu.` : ''));
    return true;
  }

  async function openScannerModal() {
    const dialog = $('#scanner-dialog');
    if (!dialog) return;
    dialog.showModal();
    const video = $('#scanner-video');
    const statusText = $('#scanner-status');
    statusText.textContent = 'Starting camera…';

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera not supported in this browser.');
      }
      scannerStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } }
      });
      video.srcObject = scannerStream;
      await video.play();
      statusText.textContent = 'Align customer QR in frame';
      startScanLoop();
    } catch (err) {
      console.warn('Camera error:', err);
      statusText.textContent = 'Camera unavailable. Use manual paste below.';
    }
  }

  function closeScannerModal() {
    if (scannerAnimId) {
      cancelAnimationFrame(scannerAnimId);
      scannerAnimId = null;
    }
    if (scannerStream) {
      scannerStream.getTracks().forEach((track) => track.stop());
      scannerStream = null;
    }
    const dialog = $('#scanner-dialog');
    if (dialog && dialog.open) dialog.close();
  }

  function startScanLoop() {
    const video = $('#scanner-video');
    const canvas = $('#scanner-canvas');
    if (!video || !canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        detector = new BarcodeDetector({ formats: ['qr_code'] });
      } catch (e) {
        detector = null;
      }
    }

    async function tick() {
      if (!scannerStream || video.readyState !== video.HAVE_ENOUGH_DATA) {
        scannerAnimId = requestAnimationFrame(tick);
        return;
      }

      if (detector) {
        try {
          const codes = await detector.detect(video);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            if (importCustomerOrder(codes[0].rawValue)) {
              closeScannerModal();
              return;
            }
          }
        } catch (e) {
          // Fallback to jsQR below
        }
      }

      // Fallback decode with jsQR
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'dontInvert'
      });

      if (code && code.data) {
        if (importCustomerOrder(code.data)) {
          closeScannerModal();
          return;
        }
      }

      scannerAnimId = requestAnimationFrame(tick);
    }

    scannerAnimId = requestAnimationFrame(tick);
  }

  // ---------- Events ----------

  $('#billing-tabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-pane]');
    if (button) showPane(button.dataset.pane);
  });
  document.querySelectorAll('[data-target]').forEach((b) => b.addEventListener('click', () => choose(b.dataset.target)));
  $('#change-table').addEventListener('click', () => showPane('tables'));
  $('#catalog-search').addEventListener('input', (e) => { state.search = e.target.value; renderCatalog(); });
  $('#view-bill').addEventListener('click', openSheet);
  $('#close-bill').addEventListener('click', closeSheet);
  $('#sheet-backdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  $('#send-order').addEventListener('click', sendOrder);
  $('#save-bill').addEventListener('click', () => {
    const open = session();
    const fresh = pending();
    if (state.role === 'staff' && isTable() && open && !fresh.length) {
      requestBill();
    } else {
      payBill();
    }
  });
  $('#custom-parcel-input')?.addEventListener('input', (e) => {
    state.customParcelFee = e.target.valueAsNumber || 0;
    renderBill();
  });
  $('#print-unpaid').addEventListener('click', () => print(draft([...(session()?.items ?? []), ...pending()]), 'unpaid'));
  $('#print-kot').addEventListener('click', () => print(draft(pending()), 'kot'));
  $('#clear-bill').addEventListener('click', () => { state.carts.delete(state.target); renderBill(); });

  $('#scan-qr-btn')?.addEventListener('click', openScannerModal);
  $('#scan-qr-btn-wide')?.addEventListener('click', openScannerModal);
  $('#close-scanner-btn')?.addEventListener('click', closeScannerModal);
  $('#scanner-dialog')?.addEventListener('close', closeScannerModal);
  $('#scanner-manual-submit')?.addEventListener('click', () => {
    const val = $('#scanner-manual-text')?.value;
    if (importCustomerOrder(val)) {
      $('#scanner-manual-text').value = '';
      closeScannerModal();
    }
  });

  // Check URL on startup for direct camera scan (e.g. #o=... or ?import_order=...)
  function checkUrlOrderImport() {
    try {
      const fullUrl = window.location.href;
      if (fullUrl.includes('#o=') || fullUrl.includes('?o=') || fullUrl.includes('import_order=')) {
        // Clear param/hash from URL without reload
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, '', cleanUrl);
        importCustomerOrder(fullUrl);
      }
    } catch (e) {
      console.warn('URL order import error:', e);
    }
  }

  renderBill();
  showPane('tables');
  setTimeout(checkUrlOrderImport, 150);

  return {
    setMenu(menu) {
      state.menu = menu;
      // Keep unsent items in step with price and Sold Out changes made elsewhere.
      const removed = new Set();
      for (const cart of state.carts.values()) {
        for (const [id, line] of cart) {
          const item = menu.items.find((i) => i.id === id);
          if (!item || item.available === false) {
            cart.delete(id);
            removed.add(line.name);
          } else {
            cart.set(id, { ...line, name: item.name, price: item.price });
          }
        }
      }
      if (removed.size) toast(`Removed from the order (no longer available): ${[...removed].join(', ')}`);
      renderCatalog();
      renderBill();
      history.render();
      state.menuLoaded = true;
      if (state.pendingImport) {
        const raw = state.pendingImport;
        state.pendingImport = null;
        importCustomerOrder(raw);
      }
    },
    // Called after sign-in and again when the date changes.
    start(role) {
      state.role = role;
      history.start();
      stopTables?.();
      stopTables = backend.watchTables((tables) => {
        state.tables = tables;
        renderBill();
      }, (error) => onError(error, 'Could not load tables. Check that the latest firestore.rules are published.'));
    }
  };
}
