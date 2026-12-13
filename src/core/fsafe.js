'use strict';
// Filesystem primitives that never follow junctions, symbolic links or mount points.

const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');

const realpathNative = (p) =>
  new Promise((resolve, reject) => fs.realpath.native(p, (e, r) => (e ? reject(e) : resolve(r))));

const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

/** True when `child` is strictly below `parent`. */
function isInside(child, parent) {
  return norm(child).startsWith(norm(parent) + path.sep);
}

/**
 * True only for a real directory reached without crossing any reparse point.
 * lstat alone misses volume mount points, so the resolved path must match too.
 */
async function isPlainDirectory(dir) {
  try {
    const st = await fsp.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    return norm(await realpathNative(dir)) === norm(dir);
  } catch {
    return false;
  }
}

/**
 * Lists the regular files below `root`. Links are counted and left alone.
 * @returns {Promise<{files: {path:string,size:number,mtimeMs:number,birthtimeMs:number}[], links:number, errors:number, redirected:boolean}>}
 */
async function walk(root, { recursive = true, accept = () => true } = {}) {
  const result = { files: [], links: 0, errors: 0, redirected: false };
  try {
    await fsp.lstat(root);
  } catch (e) {
    if (e.code !== 'ENOENT') result.errors++;
    return result;
  }
  if (!(await isPlainDirectory(root))) {
    result.redirected = true;
    return result;
  }
  const queue = [path.resolve(root)];
  while (queue.length) {
    const dir = queue.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      result.errors++;
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      let st;
      try {
        st = await fsp.lstat(full);
      } catch {
        result.errors++;
        continue;
      }
      if (st.isSymbolicLink()) {
        result.links++;
      } else if (st.isDirectory()) {
        if (!recursive) continue;
        if (await isPlainDirectory(full)) queue.push(full);
        else result.links++;
      } else if (st.isFile()) {
        const file = { path: full, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs };
        if (accept(file)) result.files.push(file);
      }
    }
  }
  return result;
}

/**
 * Deletes one file, after checking again that it is still a regular file strictly
 * below `root`, outside the protected folders and reached through no link.
 */
async function deleteFile(file, root, { protectedDirs = [], accept = () => true } = {}) {
  const full = path.resolve(file);
  if (!isInside(full, root)) return { ok: false, reason: 'outside' };
  if (protectedDirs.some((d) => isInside(full, d) || norm(full) === norm(d))) {
    return { ok: false, reason: 'protected' };
  }
  try {
    const st = await fsp.lstat(full);
    if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: 'not-a-file' };
    if (!accept({ path: full, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs })) return { ok: false, reason: 'changed' };
    // Checked last, to keep the window for swapping a folder with a junction small.
    if (!(await isPlainDirectory(path.dirname(full)))) return { ok: false, reason: 'link' };
    await fsp.unlink(full);
    return { ok: true, size: st.size };
  } catch (e) {
    return { ok: false, reason: e.code === 'ENOENT' ? 'gone' : 'locked' };
  }
}

/** Removes the folders emptied by the deletion, never `root` itself. */
async function removeEmptyParents(files, root) {
  const dirs = new Set();
  for (const file of files) {
    let dir = path.dirname(path.resolve(file));
    while (isInside(dir, root)) {
      dirs.add(dir);
      dir = path.dirname(dir);
    }
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    if (!(await isPlainDirectory(dir))) continue;
    try {
      await fsp.rmdir(dir); // fails on a non-empty folder, which is what we want
    } catch {
      /* still in use or not empty */
    }
  }
}

module.exports = { isInside, isPlainDirectory, walk, deleteFile, removeEmptyParents, norm };
