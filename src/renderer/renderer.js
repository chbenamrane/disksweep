'use strict';

const PAGE = 200;
const $ = (id) => document.getElementById(id);

let categories = [];
let current = null;
let offset = 0;
let busy = false;
let systemScanned = false;
const chosen = new Set(); // category ids, empty until the user ticks one
const excluded = new Map(); // category id -> Map(item number -> size)

// File names come from the disk: they only ever go through textContent.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function formatSize(n) {
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${n.toFixed(u ? 1 : 0)} ${units[u]}`;
}

function selectable(c) {
  return c.scanned && (c.count > 0 || c.unsized);
}

function selectedSize(c) {
  let size = c.size || 0;
  for (const s of excluded.get(c.id)?.values() || []) size -= s;
  return size;
}

function renderTotal() {
  const picked = categories.filter((c) => chosen.has(c.id) && selectable(c));
  const size = picked.reduce((n, c) => n + selectedSize(c), 0);
  const found = categories.reduce((n, c) => n + (c.size || 0), 0);
  let text = `Récupérable : ${formatSize(found)} — sélection : ${formatSize(size)} (${picked.length} catégorie(s))`;
  if (categories.some((c) => c.scanned) && !systemScanned) text += ' — dossiers système pas encore analysés';
  $('total').textContent = text;
  $('clean').disabled = busy || !picked.length;

  const all = categories.filter(selectable);
  const complete = all.length > 0 && all.every((c) => chosen.has(c.id) && selectedSize(c) === (c.size || 0));
  $('select-all').disabled = busy || !all.length;
  $('select-all').checked = complete;
  $('select-all').indeterminate = !complete && picked.length > 0;
}

function renderCategories() {
  $('categories').replaceChildren(
    ...categories.map((c) => {
      const box = el('input', { type: 'checkbox', checked: chosen.has(c.id), disabled: busy || !selectable(c) });
      box.setAttribute('aria-label', `Sélectionner ${c.label}`);
      box.addEventListener('click', (e) => e.stopPropagation());
      box.addEventListener('change', () => {
        if (box.checked) chosen.add(c.id);
        else chosen.delete(c.id);
        renderTotal();
      });
      let size = 'non analysé';
      if (c.scanned) size = c.unsized ? 'taille inconnue' : formatSize(c.size);
      const card = el(
        'div',
        { className: `card${current === c.id ? ' active' : ''}` },
        box,
        el('button', { className: 'name', textContent: `${c.admin ? '🛡 ' : ''}${c.label}` }),
        el('span', { className: 'size', textContent: size }),
        el('small', { textContent: c.description }),
      );
      const notes = [c.warning, c.note];
      if (c.errors && c.admin) notes.push('Accès partiel : utilisez « Analyser les dossiers système ».');
      if (c.redirected?.length) notes.push(`Ignoré (dossier redirigé par un lien) : ${c.redirected.join(', ')}`);
      for (const text of notes.filter(Boolean)) card.append(el('small', { className: 'warn', textContent: text }));
      card.addEventListener('click', () => show(c.id));
      return card;
    }),
  );
  renderTotal();
}

async function show(id) {
  current = id;
  offset = 0;
  $('search').value = '';
  renderCategories();
  await renderItems(true);
}

async function renderItems(reset) {
  const c = categories.find((x) => x.id === current);
  if (!c) return;
  const query = $('search').value;
  const { rows, matches } = await window.cleaner.items(c.id, offset, PAGE, query);
  if (c.id !== current || query !== $('search').value) return;
  $('detail-title').textContent = c.label;
  let info = 'Analysez d’abord cette catégorie.';
  if (c.scanned) {
    info = `${matches} élément(s).`;
    if (c.kind === 'action') info += ' Tout ou rien : ces éléments ne peuvent pas être choisis un par un.';
    if (c.unsized) info = 'Windows choisit les composants à retirer : pas de liste disponible.';
    if (c.links) info += ` ${c.links} lien(s) ou jonction(s) laissé(s) intacts.`;
    if (c.errors) info += ` ${c.errors} élément(s) inaccessible(s).`;
  }
  $('detail-info').textContent = info;
  $('search').hidden = !c.scanned || c.unsized;
  const nodes = rows.map((row) => {
    const path = el('span', { className: 'path', textContent: row.path });
    const size = el('span', { className: 'size', textContent: formatSize(row.size) });
    if (c.kind !== 'files') return el('li', {}, path, size);
    const skip = excluded.get(c.id) || new Map();
    excluded.set(c.id, skip);
    const box = el('input', { type: 'checkbox', checked: !skip.has(row.n), disabled: busy });
    box.addEventListener('change', () => {
      if (box.checked) skip.delete(row.n);
      else skip.set(row.n, row.size);
      renderTotal();
    });
    return el('li', {}, box, path, size);
  });
  if (reset) $('items').replaceChildren(...nodes);
  else $('items').append(...nodes);
  $('more').hidden = offset + rows.length >= matches;
}

async function operation(task) {
  busy = true;
  for (const id of ['scan', 'scan-admin', 'clean']) $(id).disabled = true;
  renderCategories();
  try {
    await task();
  } catch (e) {
    alert(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally {
    busy = false;
    $('scan').disabled = false;
    $('scan-admin').disabled = !categories.some((c) => c.scanned);
    renderCategories();
    if (current) await show(current);
  }
}

$('scan').addEventListener('click', () =>
  operation(async () => {
    chosen.clear();
    excluded.clear();
    systemScanned = false;
    categories = await window.cleaner.scan();
    current ||= categories[0].id;
  }),
);

$('scan-admin').addEventListener('click', () =>
  operation(async () => {
    // Item numbers change with a new list, so the choices on these categories are reset.
    for (const c of categories.filter((x) => x.admin)) {
      chosen.delete(c.id);
      excluded.delete(c.id);
    }
    categories = await window.cleaner.scanAdmin();
    systemScanned = true;
  }),
);

// Everything that can be cleaned, every file included. Nothing is deleted before the confirmation.
$('select-all').addEventListener('change', async () => {
  const checked = $('select-all').checked;
  chosen.clear();
  excluded.clear();
  if (checked) for (const c of categories.filter(selectable)) chosen.add(c.id);
  renderCategories();
  if (current) await show(current);
});

$('clean').addEventListener('click', () =>
  operation(async () => {
    const selection = categories
      .filter((c) => chosen.has(c.id) && selectable(c))
      .map((c) => ({ id: c.id, excluded: [...(excluded.get(c.id)?.keys() || [])] }));
    const result = await window.cleaner.clean(selection);
    if (result.cancelled) return;
    for (const { id } of selection) {
      chosen.delete(id);
      excluded.delete(id);
    }
    categories = result.categories;
    const lines = result.reports.map((r) => {
      if (r.error) return `${r.label} : ${r.error}`;
      const skipped = r.skipped ? `, ${r.skipped} ignoré(s) (en cours d’utilisation ou modifiés)` : '';
      if (r.freed === null) return `${r.label} : terminé`;
      return `${r.label} : ${formatSize(r.freed)} libérés${skipped}`;
    });
    alert(`Terminé.\n\n${lines.join('\n')}\n\nRelancez l’analyse pour actualiser.`);
  }),
);

$('search').addEventListener('input', () => {
  offset = 0;
  renderItems(true);
});
$('more').addEventListener('click', () => {
  offset += PAGE;
  renderItems(false);
});

window.cleaner.onProgress((text) => ($('status').textContent = text));
window.cleaner.list().then((list) => {
  categories = list;
  renderCategories();
});
