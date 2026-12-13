'use strict';
// Scanning and cleaning of categories. Runs in the app and in the elevated worker.

const fsp = require('node:fs/promises');
const path = require('node:path');
const { walk, deleteFile, removeEmptyParents, isInside, norm } = require('./fsafe');
const system = require('./system');

async function scanCategory(category, sys = system) {
  const out = { id: category.id, items: [], links: 0, errors: 0, redirected: [], note: '' };
  if (category.id === 'recycle-bin') {
    Object.assign(out, await sys.listRecycleBin());
    return out;
  }
  for (const root of category.roots) {
    const found = await walk(root.path, root);
    out.links += found.links;
    out.errors += found.errors;
    if (found.redirected) out.redirected.push(root.path);
    for (const f of found.files) out.items.push({ path: f.path, size: f.size });
  }
  if (category.id === 'previous-windows') out.note = await personalFilesNote(category);
  return out;
}

/** Warns when an old installation still holds files in its users' folders. */
async function personalFilesNote(category) {
  const users = path.join(category.roots[0].path, 'Users');
  const found = await walk(users, {
    accept: (f) => /[\\/](Desktop|Documents|Downloads|Pictures|Videos|Music|OneDrive[^\\/]*)[\\/]/i.test(f.path) && !/desktop\.ini$/i.test(f.path),
  });
  return found.files.length ? `${found.files.length} fichier(s) personnel(s) détecté(s) dans ${users}.` : '';
}

/**
 * Deletes the requested files of a "files" category. A requested path is honoured
 * only if it is below one of the category's own roots and passes that root's filter.
 */
async function deleteCategoryFiles(category, files, { protect = [], onProgress = () => {} } = {}) {
  const report = { id: category.id, deleted: 0, freed: 0, skipped: 0 };
  const done = new Map();
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const root = category.roots.find(
      (r) => isInside(file, r.path) && (r.recursive !== false || norm(path.dirname(file)) === norm(r.path)),
    );
    const res = root ? await deleteFile(file, root.path, { protectedDirs: protect, accept: root.accept }) : { ok: false };
    if (res.ok) {
      report.deleted++;
      report.freed += res.size;
      if (!done.has(root)) done.set(root, []);
      done.get(root).push(file);
    } else {
      report.skipped++;
    }
    if (i % 200 === 0) onProgress({ id: category.id, done: i + 1, total: files.length });
  }
  for (const [root, deleted] of done) await removeEmptyParents(deleted, root.path);
  return report;
}

async function sizeOfRoots(category) {
  let total = 0;
  for (const root of category.roots) {
    for (const f of (await walk(root.path, root)).files) total += f.size;
  }
  return total;
}

async function exists(p) {
  try {
    await fsp.lstat(p);
    return true;
  } catch (e) {
    return e.code !== 'ENOENT';
  }
}

/** Cleans one category, whatever its kind. */
async function cleanCategory(category, request, { protect, onProgress, sys = system } = {}) {
  if (category.kind === 'files') {
    const restart = await sys.stopServices(category.services || []);
    try {
      return await deleteCategoryFiles(category, request.files || [], { protect, onProgress });
    } finally {
      await sys.startServices(restart);
    }
  }
  // The recycle bin has no folder of its own to measure: ask the shell instead.
  const measure = async () =>
    category.id === 'recycle-bin'
      ? (await sys.listRecycleBin()).items.reduce((n, i) => n + i.size, 0)
      : sizeOfRoots(category);
  const before = await measure();
  await sys.runAction(category.id);
  const after = await measure();
  // null: Windows does not tell how much an unsized action freed.
  const freed = category.unsized ? null : Math.max(0, before - after);
  const report = { id: category.id, deleted: 0, freed, skipped: 0 };
  if (category.id === 'previous-windows') {
    for (const root of category.roots) {
      if (await exists(root.path)) report.error = `${root.path} existe encore : relancez après un redémarrage.`;
    }
  }
  return report;
}

module.exports = { scanCategory, deleteCategoryFiles, cleanCategory };
