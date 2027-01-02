import { firebaseConfig } from './firebase-config.js';
import { $, DEMO, FIREBASE_CDN, computeBill, dietDot, el, money, normaliseMenu } from './common.js';
import qrcode from './qrcode.js';

// Scoped to the project: GitHub Pages sites under one account share localStorage.
const CACHE_KEY = `rbs.menu-cache.${firebaseConfig.projectId}`;
const CART_STORAGE_KEY = `rbs.customer-cart.${firebaseConfig.projectId}`;
const state = {
  menu: null,
  diet: 'all',
  search: '',
  table: '',
  cart: new Map(),
  orderedRounds: [],
  ready: false,
  lastKnownItemCount: 0
};
const list = $('#dish-list');
const tabs = $('#tabs');
let shownJson = null;

async function fetchMenu() {
  if (DEMO) {
    const { readDemoMenu } = await import('./demo-data.js');
    return readDemoMenu();
  }
  // Firestore Lite keeps the public page small: one read, no listeners.
  const [{ initializeApp }, { getFirestore, doc, getDoc }] = await Promise.all([
    import(`${FIREBASE_CDN}/firebase-app.js`),
    import(`${FIREBASE_CDN}/firebase-firestore-lite.js`)
  ]);
  const snapshot = await getDoc(doc(getFirestore(initializeApp(firebaseConfig)), 'config', 'menu'));
  return snapshot.exists() ? snapshot.data() : null;
}

function changeQuantity(item, delta) {
  const current = state.cart.get(item.id);
  const nextQty = (current ? current.qty : 0) + delta;
  if (nextQty <= 0) {
    state.cart.delete(item.id);
  } else {
    state.cart.set(item.id, { id: item.id, name: item.name, price: item.price, qty: nextQty });
  }
  // When cart changes, reset ready status so new QR is generated
  state.ready = false;
  persistCart();
  updateCartUI();
  updateDishControls();
  if ($('#customer-order-dialog').open) {
    renderCartDrawer();
  }
}

function persistCart() {
  try {
    const data = {
      table: state.table,
      ready: state.ready,
      items: Array.from(state.cart.values()),
      orderedRounds: state.orderedRounds,
      lastKnownItemCount: state.lastKnownItemCount
    };
    sessionStorage.setItem(CART_STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn(e);
  }
}

function restorePersistedCart() {
  try {
    const raw = sessionStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.table && !state.table) state.table = data.table;
    if (Array.isArray(data.items)) {
      state.cart = new Map(data.items.map((i) => [i.id, i]));
    }
    if (Array.isArray(data.orderedRounds)) {
      state.orderedRounds = data.orderedRounds;
    }
    state.ready = Boolean(data.ready);
    state.lastKnownItemCount = Number(data.lastKnownItemCount) || 0;
  } catch (e) {
    console.warn(e);
  }
}

function confirmCurrentRound(roundNum) {
  const currentItems = Array.from(state.cart.values());
  if (!currentItems.length && !state.ready) return;

  const roundIndex = roundNum || (state.orderedRounds.length + 1);
  if (currentItems.length) {
    state.orderedRounds.push({
      round: roundIndex,
      items: currentItems,
      time: new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    });
  }

  // Clear live active cart so user can immediately order the next round
  state.cart.clear();
  state.ready = false;
  persistCart();
  updateDishControls();
  updateCartUI();

  // Reset QR dialog view
  $('#qr-display-view').hidden = true;
  $('#cart-review-view').hidden = false;
  closeCartDialog();

  // Show friendly notification banner
  showOrderAcceptedBanner(roundIndex);
}

function showOrderAcceptedBanner(roundNum) {
  const msg = `🎉 Round ${roundNum} accepted by server! Your food is being prepared in the kitchen. Add dishes below for your next round.`;
  alertNotification(msg);
}

function alertNotification(msg) {
  let note = $('#order-accepted-notification');
  if (!note) {
    note = el('div', { id: 'order-accepted-notification', class: 'order-accepted-toast' });
    document.body.appendChild(note);
  }
  note.textContent = msg;
  note.classList.add('visible');
  clearTimeout(note._timer);
  note._timer = setTimeout(() => {
    note.classList.remove('visible');
  }, 6000);
}

function dishRow(item) {
  const soldOut = item.available === false;
  const inCart = state.cart.get(item.id);
  const qty = inCart ? inCart.qty : 0;
  const heading = el('h3', {}, dietDot(item.vegType), item.name);
  const priceEl = el('strong', { class: 'dish-unit-price' }, money(item.price, state.menu.currency));

  let actionEl;
  if (soldOut) {
    actionEl = el('div', { class: 'dish-action' }, priceEl, el('span', { class: 'badge' }, 'Sold Out'));
  } else {
    const addBtn = el('button', {
      type: 'button',
      class: 'btn-dish-add',
      onclick: () => changeQuantity(item, 1)
    }, '+ Add');

    const stepperEl = el('div', { class: 'stepper stepper-small' },
      el('button', { type: 'button', 'aria-label': `Remove one ${item.name}`, onclick: () => changeQuantity(item, -1) }, '−'),
      el('span', {}, String(qty)),
      el('button', { type: 'button', 'aria-label': `Add one ${item.name}`, onclick: () => changeQuantity(item, 1) }, '+')
    );

    actionEl = el('div', { class: 'dish-action', 'data-action-dish': item.id },
      priceEl,
      qty > 0 ? stepperEl : addBtn
    );
  }

  // src is set last so the loading and decoding hints apply to the request.
  return el('article', { class: `dish${item.image ? ' has-photo' : ''}${soldOut ? ' sold-out' : ''}`, 'data-dish-id': item.id },
    item.image && el('img', {
      class: 'dish-photo', alt: item.name, width: 72, height: 72, loading: 'lazy', decoding: 'async', src: item.image
    }),
    item.description ? el('div', { class: 'dish-details' }, heading, el('p', {}, item.description)) : heading,
    actionEl
  );
}

function updateDishControls() {
  for (const article of list.querySelectorAll('.dish[data-dish-id]')) {
    const id = article.dataset.dishId;
    const item = state.menu.items.find((i) => i.id === id);
    if (!item || item.available === false) continue;
    const container = article.querySelector('.dish-action');
    if (!container) continue;

    const inCart = state.cart.get(id);
    const qty = inCart ? inCart.qty : 0;
    const priceEl = el('strong', { class: 'dish-unit-price' }, money(item.price, state.menu.currency));

    if (qty > 0) {
      container.replaceChildren(priceEl, el('div', { class: 'stepper stepper-small' },
        el('button', { type: 'button', 'aria-label': `Remove one ${item.name}`, onclick: () => changeQuantity(item, -1) }, '−'),
        el('span', {}, String(qty)),
        el('button', { type: 'button', 'aria-label': `Add one ${item.name}`, onclick: () => changeQuantity(item, 1) }, '+')
      ));
    } else {
      container.replaceChildren(priceEl, el('button', {
        type: 'button',
        class: 'btn-dish-add',
        onclick: () => changeQuantity(item, 1)
      }, '+ Add'));
    }
  }
}

function cartTotals() {
  const items = Array.from(state.cart.values());
  const count = items.reduce((sum, i) => sum + i.qty, 0);
  const bill = computeBill(items, state.menu?.gst || { enabled: false });
  return { items, count, bill };
}

function updateCartUI() {
  const { count, bill } = cartTotals();
  const bar = $('#cart-bar');
  if (count > 0) {
    bar.hidden = false;
    $('#cart-bar-count').textContent = String(count);
    $('#cart-bar-summary').textContent = `${count} ${count === 1 ? 'item' : 'items'}`;
    $('#cart-bar-total').textContent = money(bill.total, state.menu?.currency);
    document.body.classList.add('has-cart-bar');
  } else {
    bar.hidden = true;
    document.body.classList.remove('has-cart-bar');
  }
}

function visibleSections() {
  const term = state.search.trim().toLowerCase();
  const matches = (item) =>
    (state.diet === 'all' || item.vegType === state.diet) &&
    (!term || `${item.name} ${item.description ?? ''}`.toLowerCase().includes(term));

  return state.menu.categories
    .map((name, index) => ({ name, index, items: state.menu.items.filter((i) => i.category === name && matches(i)) }))
    .filter((section) => section.items.length);
}

function render() {
  const sections = visibleSections();

  tabs.replaceChildren(...sections.map((s) =>
    el('button', { type: 'button', 'data-target': `category-${s.index}`, onclick: () => jumpTo(`category-${s.index}`) }, s.name)));

  const content = sections.map((s) =>
    el('section', { class: 'menu-section', id: `category-${s.index}` },
      el('div', { class: 'section-heading' },
        el('h2', {}, s.name),
        el('span', { class: 'rule' }),
        el('span', { class: 'section-number' }, String(s.index + 1).padStart(2, '0'))),
      s.items.map(dishRow)));

  if (!content.length) {
    content.push(el('p', { class: 'empty' },
      state.menu.items.length ? 'No dishes match your search.' : 'The menu is being prepared. Please check back soon.'));
  }
  list.replaceChildren(...content);
  highlightTab();
}

function jumpTo(id) {
  document.getElementById(id).scrollIntoView({ behavior: 'smooth' });
}

function highlightTab() {
  const sections = [...list.querySelectorAll('.menu-section')];
  if (!sections.length) return;
  const offset = $('#controls').offsetHeight + 24;
  const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2 && window.scrollY > 0;
  const current = atBottom ? sections.at(-1) : sections.filter((s) => s.getBoundingClientRect().top <= offset).at(-1) ?? sections[0];
  for (const tab of tabs.children) tab.classList.toggle('active', tab.dataset.target === current.id);
}

function showHeader() {
  const { restaurantName, tagline, timings, gst } = state.menu;
  $('#gst-note').textContent = !gst.enabled ? '' : gst.included ? ' (INCL. GST)' : ` + ${gst.rate}% GST`;
  document.title = `${restaurantName} — Menu`;
  $('#restaurant-name').textContent = restaurantName;
  for (const [id, text] of [['#tagline', tagline], ['#timings', timings]]) {
    $(id).textContent = text;
    $(id).hidden = !text;
  }
}

$('#search').addEventListener('input', (event) => {
  state.search = event.target.value;
  if (state.menu) render();
});

$('#diet-filters').addEventListener('click', (event) => {
  const button = event.target.closest('[data-diet]');
  if (!button) return;
  state.diet = button.dataset.diet;
  for (const other of $('#diet-filters').children) other.setAttribute('aria-pressed', String(other === button));
  if (state.menu) render();
});

window.addEventListener('scroll', highlightTab, { passive: true });
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--controls-height', `${entry.target.offsetHeight}px`);
}).observe($('#controls'));

function initTablePicker() {
  const select = $('#customer-table-select');
  if (!select) return;
  const count = state.menu.tableCount || 20;
  const tables = Array.from({ length: count }, (_, i) => `Table ${String(i + 1).padStart(2, '0')}`);

  // URL override: ?table=Table%2004 or ?t=4
  const params = new URLSearchParams(window.location.search);
  const paramTable = params.get('table');
  const paramT = params.get('t');
  if (paramTable) {
    state.table = paramTable;
  } else if (paramT) {
    state.table = `Table ${String(paramT).padStart(2, '0')}`;
  } else if (!state.table) {
    state.table = tables[0];
  }

  select.replaceChildren(...tables.map((t) => el('option', { value: t, selected: t === state.table }, t)));
  select.onchange = (e) => {
    state.table = e.target.value;
    syncCustomerTable(state.table);
    persistCart();
    if (state.ready) generateOrderQR();
  };
}

function renderCartDrawer() {
  const { items, bill } = cartTotals();
  const listEl = $('#customer-cart-list');
  const subtotalEl = $('#customer-cart-subtotal');
  const gstHintEl = $('#customer-gst-hint');
  const alreadyOrderedSection = $('#already-ordered-section');
  const orderedListEl = $('#ordered-rounds-list');
  const grandTotalBox = $('#cart-grand-total-box');
  const grandTotalEl = $('#customer-cart-grand-total');
  const readyBtn = $('#ready-to-order-btn');

  // Render Already Ordered rounds if any
  if (state.orderedRounds.length > 0) {
    alreadyOrderedSection.hidden = false;
    orderedListEl.replaceChildren(...state.orderedRounds.map((rd) => {
      return el('li', { class: 'ordered-round-item' },
        el('div', { class: 'ordered-round-head' },
          el('strong', {}, `Round ${rd.round}`),
          el('span', { class: 'tag-inkitchen' }, 'In Kitchen')
        ),
        el('ul', { class: 'ordered-round-subitems' },
          rd.items.map((i) => el('li', {}, `${i.qty} × ${i.name}`, el('span', {}, money(i.price * i.qty, state.menu?.currency))))
        )
      );
    }));

    // Calculate grand total across all rounds + current cart
    const allOrderedItems = state.orderedRounds.flatMap((r) => r.items);
    const grandBill = computeBill([...allOrderedItems, ...items], state.menu?.gst || { enabled: false });
    grandTotalBox.hidden = false;
    grandTotalEl.textContent = money(grandBill.total, state.menu?.currency);
    $('#current-cart-heading').textContent = `ROUND ${state.orderedRounds.length + 1} (NEW ITEMS)`;
    $('#cart-summary-label').textContent = `Round ${state.orderedRounds.length + 1} Subtotal`;
    readyBtn.textContent = `Ready to Order Round ${state.orderedRounds.length + 1} ➔`;
  } else {
    alreadyOrderedSection.hidden = true;
    grandTotalBox.hidden = true;
    $('#current-cart-heading').textContent = 'ITEMS IN THIS ORDER';
    $('#cart-summary-label').textContent = 'Subtotal';
    readyBtn.textContent = 'Ready to Order ➔';
  }

  if (!items.length) {
    listEl.replaceChildren(el('li', { class: 'empty' },
      state.orderedRounds.length > 0
        ? 'Your current round is empty. Tap dishes on the menu to add your next round!'
        : 'Your cart is empty. Tap dishes on the menu to order!'
    ));
    readyBtn.disabled = true;
    subtotalEl.textContent = money(0, state.menu?.currency);
    gstHintEl.textContent = '';
    return;
  }

  readyBtn.disabled = false;
  subtotalEl.textContent = money(bill.total, state.menu?.currency);
  const gst = state.menu?.gst;
  if (gst && gst.enabled) {
    gstHintEl.textContent = gst.included ? 'Total includes applicable GST.' : `GST (${gst.rate}%) calculated on bill.`;
  } else {
    gstHintEl.textContent = '';
  }

  listEl.replaceChildren(...items.map((line) => {
    return el('li', { class: 'cart-line' },
      el('div', { class: 'cart-line-info' },
        el('strong', {}, line.name),
        el('small', {}, `${money(line.price, state.menu?.currency)} each`)
      ),
      el('div', { class: 'stepper stepper-small' },
        el('button', { type: 'button', 'aria-label': `Remove one ${line.name}`, onclick: () => changeQuantity(line, -1) }, '−'),
        el('span', {}, String(line.qty)),
        el('button', { type: 'button', 'aria-label': `Add one ${line.name}`, onclick: () => changeQuantity(line, 1) }, '+')
      ),
      el('strong', { class: 'cart-line-total' }, money(line.price * line.qty, state.menu?.currency))
    );
  }));
}

function generateOrderQR() {
  const { items, bill } = cartTotals();
  if (!items.length) return;

  const table = state.table || 'Table 01';
  const tableNum = table.replace(/\D/g, '').replace(/^0+/, '') || '1';
  const roundNum = state.orderedRounds.length + 1;

  $('#qr-table-num').textContent = table;
  $('#order-status-badge').textContent = `● READY TO ORDER (ROUND ${roundNum})`;
  $('#qr-round-summary-heading').textContent = `ROUND ${roundNum} SUMMARY`;
  $('#qr-order-total-amount').textContent = money(bill.total, state.menu?.currency);

  const summaryList = $('#qr-summary-list');
  summaryList.replaceChildren(...items.map((line) => el('li', {},
    el('span', {}, `${line.qty} × ${line.name}`),
    el('strong', {}, money(line.price * line.qty, state.menu?.currency))
  )));

  // Build ultra-compact QR payload:
  // e.g. "https://domain.com/admin.html#o=3:item_002*1,item_004*2"
  // Length is only ~45-60 chars -> QR Version 3 (very large blocks, instant scan!)
  const itemsSpec = items.map((i) => `${i.id}*${i.qty}`).join(',');
  // Resolved against this page, so it works whatever the menu page is called.
  const compactUrl = `${new URL('admin.html', window.location.href).href}#o=${tableNum}:${itemsSpec}`;

  try {
    const qr = qrcode(0, 'M');
    qr.addData(compactUrl);
    qr.make();
    // Render clean SVG tag
    const svgTag = qr.createSvgTag({ cellSize: 5, margin: 4, scalable: true });
    const container = $('#qr-code-container');
    container.innerHTML = svgTag;
  } catch (err) {
    console.error('QR generation error:', err);
    $('#qr-code-container').textContent = 'Could not generate QR code.';
  }
}

function openCartDialog() {
  const dialog = $('#customer-order-dialog');
  initTablePicker();
  if (state.ready && state.cart.size > 0) {
    $('#cart-review-view').hidden = true;
    $('#qr-display-view').hidden = false;
    generateOrderQR();
  } else {
    $('#cart-review-view').hidden = false;
    $('#qr-display-view').hidden = true;
    renderCartDrawer();
  }
  dialog.showModal();
}

function closeCartDialog() {
  const dialog = $('#customer-order-dialog');
  if (dialog.open) dialog.close();
}

$('#open-cart-btn')?.addEventListener('click', openCartDialog);

document.querySelectorAll('[data-close-cart]').forEach((btn) => {
  btn.addEventListener('click', closeCartDialog);
});

$('#ready-to-order-btn')?.addEventListener('click', () => {
  if (!state.cart.size) return;
  state.ready = true;
  persistCart();
  $('#cart-review-view').hidden = true;
  $('#qr-display-view').hidden = false;
  generateOrderQR();
});

$('#edit-order-btn')?.addEventListener('click', () => {
  state.ready = false;
  persistCart();
  $('#qr-display-view').hidden = true;
  $('#cart-review-view').hidden = false;
  renderCartDrawer();
});

$('#confirm-next-round-btn')?.addEventListener('click', () => {
  confirmCurrentRound();
});

let unsubscribeTable = null;

function syncCustomerTable(tableName) {
  if (unsubscribeTable) {
    unsubscribeTable();
    unsubscribeTable = null;
  }
  if (!tableName) return;

  if (DEMO) {
    const checkDemoTable = () => {
      try {
        const raw = localStorage.getItem('rbs.demo.tables');
        if (!raw) return;
        const tables = JSON.parse(raw);
        const tbl = tables[tableName];
        if (tbl && (tbl.status === 'open' || tbl.status === 'bill_requested')) {
          const count = tbl.items ? tbl.items.length : 0;
          if (count > state.lastKnownItemCount) {
            state.lastKnownItemCount = count;
            if (state.ready && state.cart.size > 0) {
              confirmCurrentRound(tbl.rounds || (state.orderedRounds.length + 1));
            }
          }
        } else if (tbl && tbl.status === 'free') {
          state.orderedRounds = [];
          state.lastKnownItemCount = 0;
          persistCart();
        }
      } catch (e) {
        console.warn(e);
      }
    };
    window.addEventListener('storage', checkDemoTable);
    unsubscribeTable = () => window.removeEventListener('storage', checkDemoTable);
    checkDemoTable();
  } else {
    Promise.all([
      import(`${FIREBASE_CDN}/firebase-app.js`),
      import(`${FIREBASE_CDN}/firebase-firestore.js`)
    ]).then(([{ initializeApp }, { getFirestore, doc, onSnapshot }]) => {
      const db = getFirestore(initializeApp(firebaseConfig));
      unsubscribeTable = onSnapshot(doc(db, 'tables', tableName), (snap) => {
        const data = snap.data();
        if (data && (data.status === 'open' || data.status === 'bill_requested')) {
          const count = data.items ? data.items.length : 0;
          if (count > state.lastKnownItemCount) {
            state.lastKnownItemCount = count;
            if (state.ready && state.cart.size > 0) {
              confirmCurrentRound(data.rounds || (state.orderedRounds.length + 1));
            }
          }
        } else if (data && data.status === 'free') {
          state.orderedRounds = [];
          state.lastKnownItemCount = 0;
          persistCart();
        }
      }, (err) => console.warn('Table sync error:', err));
    }).catch((e) => console.warn(e));
  }
}

function show(data) {
  state.menu = normaliseMenu(data);
  restorePersistedCart();
  showHeader();
  initTablePicker();
  syncCustomerTable(state.table);
  render();
  updateCartUI();
}

// Caching is best effort: storage can be blocked or full.
function saveCache(json) {
  try {
    if (json) localStorage.setItem(CACHE_KEY, json);
    else localStorage.removeItem(CACHE_KEY);
  } catch (error) {
    console.warn(error);
  }
}

function showCached() {
  try {
    const json = localStorage.getItem(CACHE_KEY);
    if (!json) return;
    show(JSON.parse(json));
    shownJson = json;
  } catch (error) {
    console.warn(error);
  }
}

async function load() {
  try {
    const data = await fetchMenu();
    const json = JSON.stringify(data);
    if (json !== shownJson) {
      show(data);
      shownJson = json;
      saveCache(data && json);
    }
  } catch (error) {
    console.error(error);
    // A cached menu is more useful than an error message.
    if (shownJson !== null) return;
    list.replaceChildren(el('p', { class: 'empty' }, 'Could not load the menu. ',
      el('button', { type: 'button', class: 'btn btn-outline', onclick: load }, 'Try again')));
  }
}

$('#demo-note').hidden = !DEMO;
showCached();
load();
