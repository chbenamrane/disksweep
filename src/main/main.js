'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { buildCategories, protectedDirs } = require('../core/categories');
const engine = require('../core/engine');
const system = require('../core/system');
const { runWorker } = require('../core/worker');
const { runElevated } = require('./elevate');
const { Session } = require('./session');

const argument = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

const workerPipe = argument('worker');
if (workerPipe) {
  // Elevated instance: no window, one job, then exit.
  app.disableHardwareAcceleration();
  runWorker(workerPipe, argument('token'))
    .then(() => app.exit(0))
    .catch(() => app.exit(1));
} else {
  startApp();
}

function startApp() {
  let session = new Session(buildCategories());
  let window = null;
  let busy = false;

  const formatSize = (n) => {
    const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
    let u = 0;
    while (n >= 1024 && u < units.length - 1) {
      n /= 1024;
      u++;
    }
    return `${n.toFixed(u ? 1 : 0)} ${units[u]}`;
  };

  const progress = (text) => window?.webContents.send('progress', text);
  const elevation = () => ({ execPath: process.execPath, appArgs: app.isPackaged ? [] : [app.getAppPath()] });

  /** Runs one operation at a time. */
  async function exclusive(task) {
    if (busy) throw new Error('Une opération est déjà en cours.');
    busy = true;
    try {
      return await task();
    } finally {
      busy = false;
      progress('');
    }
  }

  async function scan() {
    session = new Session(buildCategories());
    for (const category of session.categories) {
      progress(`Analyse : ${category.label}…`);
      session.set(category.id, await engine.scanCategory(category));
    }
    return session.summaries();
  }

  async function scanAsAdmin() {
    const categories = session.categories.filter((c) => c.admin);
    const found = new Map(categories.map((c) => [c.id, []]));
    progress('Analyse avec droits administrateur…');
    const failures = [];
    await runElevated(
      { op: 'scan', requests: categories.map((c) => ({ id: c.id })) },
      (m) => {
        if (m.type === 'items') for (const item of m.items) found.get(m.id).push(item);
        if (m.type === 'scanned') session.set(m.summary.id, { ...m.summary, items: found.get(m.summary.id) });
        if (m.type === 'report' && m.report.error) failures.push(m.report.error);
      },
      elevation(),
    );
    if (failures.length) throw new Error(`Analyse incomplète : ${failures.join(' ; ')}`);
    return session.summaries();
  }

  async function confirm(plan) {
    const lines = plan.map(
      ({ category, items, size }) =>
        `• ${category.label} : ${category.unsized ? 'taille inconnue' : `${items.length} fichier(s), ${formatSize(size)}`}`,
    );
    const warnings = plan.flatMap(({ category }) => [category.warning, session.summary(category).note].filter(Boolean));
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: ['Annuler', 'Supprimer définitivement'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Confirmer la suppression',
      message: 'Supprimer définitivement ces éléments ?',
      detail: [...lines, ...(warnings.length ? ['', ...warnings.map((w) => `⚠ ${w}`)] : [])].join('\n'),
    });
    return response === 1;
  }

  async function clean(selection) {
    const plan = session.plan(selection);
    if (!plan.length || !(await confirm(plan))) return { cancelled: true };

    // The system API empties the whole bin: refuse if it changed since it was listed.
    const bin = plan.find((p) => p.category.id === 'recycle-bin');
    if (bin) {
      const now = await system.listRecycleBin();
      const key = (items) => items.map((i) => `${i.path}|${i.size}`).sort().join('\n');
      if (key(now.items) !== key(bin.items)) {
        throw new Error('La corbeille a changé depuis l’analyse. Relancez l’analyse.');
      }
    }

    const reports = [];
    const request = ({ category, items }) => ({ id: category.id, files: category.kind === 'files' ? items.map((i) => i.path) : [] });
    const protect = protectedDirs();
    for (const entry of plan.filter((p) => !p.category.admin)) {
      progress(`Nettoyage : ${entry.category.label}…`);
      try {
        reports.push(await engine.cleanCategory(entry.category, request(entry), { protect }));
      } catch (e) {
        reports.push({ id: entry.category.id, error: e.message });
      }
    }

    const admin = plan.filter((p) => p.category.admin);
    if (admin.length) {
      progress('Nettoyage avec droits administrateur… (peut durer plusieurs minutes)');
      try {
        await runElevated(
          { op: 'clean', requests: admin.map(request) },
          (m) => {
            if (m.type === 'report') reports.push(m.report);
            if (m.type === 'progress') progress(`Nettoyage : ${m.done} / ${m.total}`);
          },
          elevation(),
        );
      } catch (e) {
        for (const { category } of admin) {
          if (!reports.some((r) => r.id === category.id)) reports.push({ id: category.id, error: e.message });
        }
      }
    }

    // Drop stale lists: a new scan is needed before deleting anything else.
    for (const { category } of plan) session.results.delete(category.id);
    return {
      reports: reports.map((r) => ({ ...r, label: session.categories.find((c) => c.id === r.id)?.label })),
      categories: session.summaries(),
    };
  }

  function handle(channel, fn) {
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== window?.webContents) throw new Error('Unexpected sender');
      return fn(...args);
    });
  }

  app.whenReady().then(() => {
    handle('list', () => session.summaries());
    handle('scan', () => exclusive(scan));
    handle('scan-admin', () => exclusive(scanAsAdmin));
    handle('items', (id, offset, limit, query) => session.page(String(id), offset | 0, Math.min(limit | 0, 500), String(query)));
    handle('clean', (selection) => exclusive(() => clean(selection)));

    window = new BrowserWindow({
      width: 1100,
      height: 760,
      minWidth: 800,
      minHeight: 560,
      title: 'DiskSweep',
      icon: path.join(__dirname, '..', 'renderer', 'icon.png'),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  });

  app.on('window-all-closed', () => app.quit());
}
