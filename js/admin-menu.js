// Owner-only menu editing: availability, dishes, photos, restaurant details and bulk import.
import { backend } from './backend.js';
import { $, DIETS, el, group, money, normaliseMenu, refocusGroup, toast } from './common.js';

const NEW_CATEGORY = '__new__';
const PHOTO_WIDTH = 500;
const STOCK_PATH = './assets/stock/';

const newId = () => `item_${crypto.getRandomValues(new Uint32Array(2)).join('')}`;
const isText = (value) => typeof value === 'string' && value.trim() !== '';

// Validates pasted JSON. Unknown starter photos become text-only rows instead of broken images.
export function validateMenu(data, stockFiles) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { errors: ['The JSON must be an object with "categories" and "items".'] };
  }
  const categories = Array.isArray(data.categories) && data.categories.every(isText)
    ? data.categories.map((c) => c.trim()) : null;
  if (!categories?.length) errors.push('"categories" must be a list of category names.');
  if (!Array.isArray(data.items) || !data.items.length) errors.push('"items" must be a list with at least one dish.');
  if (errors.length) return { errors };

  const ids = new Set();
  let droppedPhotos = 0;
  const items = data.items.map((raw, index) => {
    const item = raw ?? {};
    const label = `Item ${index + 1}${isText(item.name) ? ` (${item.name})` : ''}`;
    const vegType = String(item.vegType ?? '').toLowerCase().replace(/[^a-z]/g, '');
    const category = String(item.category ?? '').trim();
    if (!isText(item.name)) errors.push(`${label}: "name" is required.`);
    if (!categories.includes(category)) errors.push(`${label}: category "${category}" is not listed in "categories".`);
    if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0) {
      errors.push(`${label}: "price" must be a number, without ₹ or quotes.`);
    }
    if (!Object.hasOwn(DIETS, vegType)) errors.push(`${label}: "vegType" must be "veg", "nonveg" or "egg".`);

    let image = null;
    if (isText(item.image)) {
      const stock = item.image.match(/(?:^|\/)assets\/stock\/([^/]+)$/)?.[1];
      if (stock && stockFiles.includes(stock)) image = STOCK_PATH + stock;
      else if (item.image.startsWith('https://')) image = item.image;
      else droppedPhotos++;
    }

    let id = isText(item.id) ? item.id : newId();
    if (ids.has(id)) id = newId();
    ids.add(id);

    return {
      id,
      name: String(item.name ?? '').trim(),
      description: String(item.description ?? '').trim(),
      category,
      price: item.price,
      vegType,
      available: item.available !== false,
      image
    };
  });

  if (errors.length) return { errors };
  const details = {};
  for (const key of ['restaurantName', 'tagline', 'timings', 'currency']) {
    if (isText(data[key])) details[key] = data[key].trim();
  }
  return { errors, droppedPhotos, menu: { ...details, categories, items } };
}

// Resizes in the browser so uploads stay small. Safari can't encode WebP, so it falls back to JPEG.
async function compressPhoto(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_WIDTH / bitmap.width);
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.75));
  const webp = await encode('image/webp');
  return webp?.type === 'image/webp' ? webp : encode('image/jpeg');
}

export function initMenuManager({ onError }) {
  let menu = normaliseMenu(null);
  let stock = [];
  const pending = new Set();
  const view = { search: '', soldOutOnly: false, open: new Set() };
  const dialog = $('#dish-dialog');
  const form = $('#dish-form');
  const fields = form.elements;
  let editing = null;
  let photo = { mode: 'none', stock: null, custom: null, blob: null };

  const stockReady = fetch(`${STOCK_PATH}manifest.json`)
    .then((response) => response.json())
    .then((list) => { stock = list; })
    .catch((error) => console.error('Could not load the starter photo list.', error));

  const save = (change) => backend.updateMenu((current) => change(normaliseMenu(current)));

  // ---------- Inventory list ----------

  async function toggleSoldOut(item) {
    pending.add(item.id);
    renderRows();
    try {
      const available = item.available === false;
      await save((m) => ({ ...m, items: m.items.map((i) => (i.id === item.id ? { ...i, available } : i)) }));
    } catch (error) {
      onError(error, 'Availability was not changed.');
    } finally {
      pending.delete(item.id);
      renderRows();
      $(`#menu-groups [data-switch="${CSS.escape(item.id)}"]`)?.focus({ preventScroll: true });
    }
  }

  function row(item) {
    const soldOut = item.available === false;
    return el('li', { class: 'menu-row' },
      el('span', { class: 'row-name' },
        el('span', { class: `dot dot-${item.vegType}`, role: 'img', 'aria-label': DIETS[item.vegType] }), item.name),
      el('strong', { class: 'row-price' }, money(item.price, menu.currency)),
      el('span', { class: 'row-toggle' },
        el('button', {
          type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(soldOut), 'data-switch': item.id,
          'aria-label': `${item.name} sold out`, disabled: pending.has(item.id), onclick: () => toggleSoldOut(item)
        }, el('span')),
        el('span', { class: soldOut ? 'sold-out-label' : '' }, soldOut ? 'Sold Out' : 'Available')),
      el('button', {
        type: 'button', class: 'btn btn-outline btn-small', 'aria-label': `Edit ${item.name}`, onclick: () => openDialog(item)
      }, 'Edit'));
  }

  // Categories with the dishes that match the search and the Sold Out filter.
  function sections() {
    const term = view.search.trim().toLowerCase();
    return menu.categories
      .map((name) => ({
        name,
        dishes: menu.items.filter((i) => i.category === name && i.name.toLowerCase().includes(term) &&
          (!view.soldOutOnly || i.available === false))
      }))
      .filter((s) => s.dishes.length);
  }

  function renderRows() {
    const filtering = Boolean(view.search.trim()) || view.soldOutOnly;
    const visible = sections();
    $('#menu-groups').replaceChildren(...visible.map(({ name, dishes }) => {
      const open = filtering || view.open.has(name);
      const soldOut = dishes.filter((i) => i.available === false).length;
      const onToggle = () => {
        if (filtering) return;
        if (!view.open.delete(name)) view.open.add(name);
        renderRows();
        refocusGroup($('#menu-groups'), name);
      };
      const meta = `${dishes.length} ${dishes.length === 1 ? 'dish' : 'dishes'}${soldOut ? ` · ${soldOut} sold out` : ''}`;
      return group({ key: name, title: name, meta, open, onToggle },
        open && el('ul', { class: 'menu-rows' }, dishes.map(row)));
    }));
    if (!visible.length) {
      $('#menu-groups').append(el('p', { class: 'empty' },
        !menu.items.length ? 'No dishes yet.' : view.soldOutOnly ? 'Nothing is sold out.' : 'No dishes match.'));
    }
    $('#dish-count').textContent = `${menu.items.length} ${menu.items.length === 1 ? 'dish' : 'dishes'}`;
    const allOpen = menu.categories.every((c) => view.open.has(c));
    $('#expand-all').textContent = allOpen ? 'Collapse all' : 'Expand all';
    $('#expand-all').disabled = filtering;
  }

  function render() {
    // A single category has nothing to hide behind.
    if (menu.categories.length === 1) view.open.add(menu.categories[0]);
    renderRows();

    const empty = menu.items.length === 0;
    $('#setup-banner').hidden = !empty;
    $('#settings-summary').textContent = empty ? 'Initial setup' : 'Advanced settings';
    $('#settings').classList.toggle('highlight', empty);
  }

  // ---------- Add / edit dialog ----------

  function renderPhoto() {
    for (const button of $('#photo-modes').children) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === photo.mode));
    }
    dialog.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== photo.mode; });

    const term = $('#gallery-search').value.trim().toLowerCase();
    $('#gallery').replaceChildren(...stock.filter((s) => s.name.toLowerCase().includes(term)).map((s) => {
      const path = STOCK_PATH + s.file;
      const selected = photo.stock === path;
      return el('button', {
        type: 'button', 'aria-pressed': String(selected),
        onclick: () => { photo.stock = path; renderPhoto(); }
      }, el('img', { src: path, alt: '', loading: 'lazy' }), el('span', {}, selected ? `${s.name}  ✓` : s.name));
    }));

    const preview = $('#upload-preview');
    const source = photo.blob ? photo.previewUrl : photo.custom;
    preview.hidden = !source;
    if (source) preview.src = source;
  }

  function showError(message) {
    $('#dish-error').textContent = message;
    $('#dish-error').hidden = !message;
  }

  async function openDialog(item = null) {
    editing = item;
    form.reset();
    showError('');
    $('#dialog-title').textContent = item ? 'Edit dish' : 'Add dish';
    $('#save-dish').textContent = item ? 'Save changes' : 'Add dish';
    $('#delete-dish').hidden = !item;

    fields.category.replaceChildren(
      ...menu.categories.map((c) => el('option', { value: c }, c)),
      el('option', { value: NEW_CATEGORY }, '+ New category'));
    fields.category.value = item?.category ?? menu.categories[0] ?? NEW_CATEGORY;
    $('#new-category-field').hidden = fields.category.value !== NEW_CATEGORY;
    fields.name.value = item?.name ?? '';
    fields.description.value = item?.description ?? '';
    fields.vegType.value = item?.vegType ?? 'veg';
    fields.price.value = item?.price ?? '';
    fields.available.checked = item?.available !== false;

    const isStock = item?.image?.startsWith(STOCK_PATH);
    photo = {
      mode: !item || isStock ? 'stock' : item.image ? 'upload' : 'none',
      stock: isStock ? item.image : null,
      custom: item?.image && !isStock ? item.image : null,
      blob: null
    };
    dialog.showModal();
    await stockReady;
    renderPhoto();
  }

  async function submit(event) {
    event.preventDefault();
    const name = fields.name.value.trim();
    const category = fields.category.value === NEW_CATEGORY ? fields.newCategory.value.trim() : fields.category.value;
    const price = fields.price.valueAsNumber;
    if (!name) return showError('Enter the dish name.');
    if (!category) return showError('Enter a category name.');
    if (!Number.isFinite(price) || price < 0) return showError('Enter a price of 0 or more.');
    if (photo.mode === 'upload' && !photo.blob && !photo.custom) return showError('Choose a photo to upload, or select No Photo.');

    const id = editing?.id ?? newId();
    showError('');
    $('#save-dish').disabled = true;
    try {
      let image = null;
      if (photo.mode === 'stock') image = photo.stock;
      if (photo.mode === 'upload') image = photo.blob ? await backend.uploadPhoto(id, photo.blob) : photo.custom;
      const dish = {
        id, name, category, price, image,
        description: fields.description.value.trim(),
        vegType: fields.vegType.value,
        available: fields.available.checked
      };
      const isNew = !editing;
      view.open.add(category);
      await save((m) => ({
        ...m,
        categories: m.categories.includes(category) ? m.categories : [...m.categories, category],
        items: isNew ? [...m.items, dish] : m.items.map((i) => (i.id === id ? dish : i))
      }));
      dialog.close();
      toast(isNew ? `${name} added.` : `${name} updated.`);
    } catch (error) {
      console.error(error);
      showError(error.code?.startsWith('storage/')
        ? 'The photo could not be uploaded. Check that Firebase Storage is enabled.'
        : 'Could not save the dish. Check your connection and try again.');
    } finally {
      $('#save-dish').disabled = false;
    }
  }

  async function remove() {
    const { id, name } = editing;
    if (!confirm(`Delete ${name} from the menu?`)) return;
    try {
      await save((m) => ({ ...m, items: m.items.filter((i) => i.id !== id) }));
      dialog.close();
      toast(`${name} deleted.`);
    } catch (error) {
      onError(error, 'The dish was not deleted.');
    }
  }

  // ---------- Restaurant details and bulk import ----------

  function aiPrompt() {
    return `Read the attached photo of a restaurant menu and reply with JSON only, in this shape:
{
  "restaurantName": "Name from the menu",
  "categories": ["Tiffin", "Dosas"],
  "items": [
    { "name": "Masala Dosa", "description": "Short description", "category": "Dosas", "price": 85, "vegType": "veg", "available": true, "image": "./assets/stock/masala-dosa.webp" }
  ]
}
Rules: every item "category" must appear in "categories". "price" is a plain number. "vegType" is "veg", "nonveg" or "egg".
"image" must be null unless the dish clearly matches one of these files in ./assets/stock/: ${stock.map((s) => s.file).join(', ')}.`;
  }

  async function importMenu(event) {
    event.preventDefault();
    const errorList = $('#import-errors');
    const button = event.submitter;
    const showErrors = (errors) => {
      errorList.replaceChildren(...errors.slice(0, 10).map((e) => el('li', {}, e)),
        ...(errors.length > 10 ? [el('li', {}, `…and ${errors.length - 10} more.`)] : []));
      errorList.hidden = !errors.length;
    };
    showErrors([]);

    let data;
    try {
      // AI tools often wrap JSON in a Markdown code fence.
      data = JSON.parse($('#import-json').value.trim().replace(/^```\w*\s*|\s*```$/g, ''));
    } catch (error) {
      return showErrors([`This is not valid JSON: ${error.message}`]);
    }
    await stockReady;
    const result = validateMenu(data, stock.map((s) => s.file));
    if (result.errors.length) return showErrors(result.errors);
    if (menu.items.length && !confirm(`Replace all ${menu.items.length} dishes with ${result.menu.items.length} imported dishes?`)) return;

    button.disabled = true;
    try {
      await save((m) => ({ ...m, ...result.menu }));
      $('#import-json').value = '';
      $('#settings').open = false;
      const dropped = result.droppedPhotos;
      toast(`Menu published: ${result.menu.items.length} dishes.` +
        (dropped ? ` ${dropped} unknown ${dropped === 1 ? 'photo was' : 'photos were'} left out.` : ''));
    } catch (error) {
      onError(error, 'The menu was not published.');
    } finally {
      button.disabled = false;
    }
  }

  function fillDetails() {
    const details = $('#details-form');
    if (details.contains(document.activeElement)) return;
    for (const key of ['restaurantName', 'tagline', 'timings']) details.elements[key].value = menu[key];
  }

  // ---------- Events ----------

  $('#menu-search').addEventListener('input', (e) => { view.search = e.target.value; renderRows(); });
  $('#sold-out-only').addEventListener('change', (e) => { view.soldOutOnly = e.target.checked; renderRows(); });
  $('#expand-all').addEventListener('click', () => {
    const allOpen = menu.categories.every((c) => view.open.has(c));
    view.open = new Set(allOpen ? [] : menu.categories);
    renderRows();
  });
  // Category headers stick just below the toolbar, whatever its height.
  new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty('--toolbar-height', `${entry.target.offsetHeight}px`);
  }).observe($('#menu-toolbar'));
  $('#add-dish').addEventListener('click', () => openDialog());
  form.addEventListener('submit', submit);
  dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
  $('#delete-dish').addEventListener('click', remove);
  fields.category.addEventListener('change', () => {
    $('#new-category-field').hidden = fields.category.value !== NEW_CATEGORY;
  });
  $('#photo-modes').addEventListener('click', (event) => {
    const button = event.target.closest('[data-mode]');
    if (!button) return;
    photo.mode = button.dataset.mode;
    renderPhoto();
  });
  $('#gallery-search').addEventListener('input', renderPhoto);
  // Enter in the photo search must not submit the dish.
  $('#gallery-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('#photo-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    showError('');
    $('#save-dish').disabled = true;
    try {
      photo.blob = await compressPhoto(file);
      URL.revokeObjectURL(photo.previewUrl);
      photo.previewUrl = URL.createObjectURL(photo.blob);
      renderPhoto();
    } catch (error) {
      console.error(error);
      showError('That file could not be read as a photo.');
    } finally {
      $('#save-dish').disabled = false;
    }
  });
  $('#details-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.target)].map(([k, v]) => [k, v.trim()]));
    if (!values.restaurantName) return toast('Enter the restaurant name.');
    try {
      await save((m) => ({ ...m, ...values }));
      toast('Restaurant details saved.');
    } catch (error) {
      onError(error, 'Details were not saved.');
    }
  });
  $('#import-form').addEventListener('submit', importMenu);
  $('#copy-prompt').addEventListener('click', async () => {
    await stockReady;
    try {
      await navigator.clipboard.writeText(aiPrompt());
      toast('AI prompt copied.');
    } catch {
      $('#import-json').value = aiPrompt();
      toast('Copy the prompt from the box, then clear it.');
    }
  });

  return {
    setMenu(next) {
      const wasEmpty = menu.items.length === 0;
      menu = next;
      render();
      fillDetails();
      // Open the import panel for a blank menu; keep it tucked away once live.
      if (menu.items.length === 0) $('#settings').open = true;
      else if (wasEmpty) $('#settings').open = false;
    }
  };
}
