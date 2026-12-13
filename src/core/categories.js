'use strict';
// What can be cleaned. Every path comes from here, never from the user interface.

const fs = require('node:fs');
const path = require('node:path');
const { cleanEnv } = require('./paths');

const DAY = 24 * 60 * 60 * 1000;
// Both dates must be old: an archive unpacked a minute ago keeps its original modification date.
const olderThan = (ms) => (file) => Date.now() - Math.max(file.mtimeMs, file.birthtimeMs) >= ms;
const named = (re) => (file) => re.test(path.basename(file.path));
const all = (...tests) => (file) => tests.every((t) => t(file));

function subdirs(dir, filter = () => true) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && filter(e.name))
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

function browserCacheRoots(local) {
  const chromium = [
    path.join(local, 'Google', 'Chrome', 'User Data'),
    path.join(local, 'Microsoft', 'Edge', 'User Data'),
    path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data'),
  ];
  const roots = [];
  for (const base of chromium) {
    for (const profile of subdirs(base, (n) => n === 'Default' || n.startsWith('Profile '))) {
      for (const cache of ['Cache', 'Code Cache', 'GPUCache']) roots.push({ path: path.join(profile, cache) });
    }
  }
  for (const profile of subdirs(path.join(local, 'Mozilla', 'Firefox', 'Profiles'))) {
    roots.push({ path: path.join(profile, 'cache2') });
  }
  return roots;
}

/** Folders holding personal files: nothing below them is ever deleted. */
function protectedDirs(env = process.env) {
  const home = env.USERPROFILE;
  if (!home) return [];
  const names = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'Favorites', 'Contacts'];
  const cloud = subdirs(home, (n) => /^(OneDrive|Dropbox|Google Drive)/i.test(n));
  return [...names.map((n) => path.join(home, n)), ...cloud];
}

/**
 * kind "files": the listed files are deleted one by one.
 * kind "action": Windows' own tool does the work, all or nothing.
 */
function buildCategories(env = cleanEnv()) {
  const local = env.LOCALAPPDATA;
  const windir = env.SystemRoot || 'C:\\Windows';
  const drive = (env.SystemDrive || 'C:') + '\\';
  const programData = env.ProgramData || path.join(drive, 'ProgramData');
  const wer = (base) => ['ReportArchive', 'ReportQueue'].map((n) => ({ path: path.join(base, 'Microsoft', 'Windows', 'WER', n) }));

  return [
    {
      id: 'user-temp',
      label: 'Fichiers temporaires',
      description: 'Dossier Temp de votre compte (fichiers de plus de 24 h).',
      kind: 'files',
      roots: [{ path: path.join(local, 'Temp'), accept: olderThan(DAY) }],
    },
    {
      id: 'browser-cache',
      label: 'Caches des navigateurs',
      description: 'Chrome, Edge, Brave, Firefox. Ni cookies, ni mots de passe, ni historique. Fermez les navigateurs avant.',
      kind: 'files',
      roots: browserCacheRoots(local),
    },
    {
      id: 'thumbnails',
      label: 'Cache des miniatures',
      description: 'Miniatures et icônes, recréées automatiquement par Windows.',
      kind: 'files',
      roots: [{ path: path.join(local, 'Microsoft', 'Windows', 'Explorer'), recursive: false, accept: named(/^(thumb|icon)cache_.*\.db$/i) }],
    },
    {
      id: 'shader-cache',
      label: 'Cache des shaders DirectX',
      description: 'Recréé automatiquement par les jeux et applications.',
      kind: 'files',
      roots: [{ path: path.join(local, 'D3DSCache') }],
    },
    {
      id: 'user-crashes',
      label: "Rapports d'erreurs de votre compte",
      description: 'Vidages mémoire et rapports envoyés ou en attente.',
      kind: 'files',
      roots: [{ path: path.join(local, 'CrashDumps') }, ...wer(local)],
    },
    {
      id: 'dev-cache',
      label: 'Caches de développement',
      description: 'npm, pip, Yarn. Les paquets seront retéléchargés au besoin.',
      kind: 'files',
      roots: [
        { path: path.join(local, 'npm-cache', '_cacache') },
        { path: path.join(local, 'pip', 'Cache') },
        { path: path.join(local, 'Yarn', 'Cache') },
      ],
    },
    {
      id: 'recycle-bin',
      label: 'Corbeille',
      description: 'Vide la corbeille de votre compte sur tous les disques. Ce sont vos fichiers : vérifiez la liste.',
      kind: 'action',
      warning: 'La corbeille contient des fichiers que vous avez supprimés. Après vidage, ils sont perdus.',
      roots: [],
    },
    {
      id: 'windows-temp',
      label: 'Fichiers temporaires de Windows',
      description: 'C:\\Windows\\Temp (fichiers de plus de 24 h).',
      kind: 'files',
      admin: true,
      roots: [{ path: path.join(windir, 'Temp'), accept: olderThan(DAY) }],
    },
    {
      id: 'update-download',
      label: 'Résidus de Windows Update',
      description: 'Paquets de mise à jour déjà téléchargés (SoftwareDistribution\\Download). Le service est arrêté le temps du nettoyage.',
      kind: 'files',
      admin: true,
      services: ['wuauserv', 'bits'],
      roots: [{ path: path.join(windir, 'SoftwareDistribution', 'Download') }],
    },
    {
      id: 'delivery-optimization',
      label: 'Optimisation de la distribution',
      description: 'Copies des mises à jour conservées pour le partage entre PC.',
      kind: 'action',
      admin: true,
      roots: [{ path: path.join(windir, 'ServiceProfiles', 'NetworkService', 'AppData', 'Local', 'Microsoft', 'Windows', 'DeliveryOptimization', 'Cache') }],
    },
    {
      id: 'previous-windows',
      label: 'Ancienne installation de Windows',
      description: "Windows.old et dossiers d'installation, supprimés par le Nettoyage de disque de Windows.",
      kind: 'action',
      admin: true,
      warning:
        "Windows.old peut contenir des fichiers personnels de l'ancienne installation (Windows.old\\Users). Récupérez-les avant. Le retour à la version précédente de Windows ne sera plus possible.",
      roots: ['Windows.old', '$Windows.~BT', '$Windows.~WS'].map((n) => ({ path: path.join(drive, n) })),
    },
    {
      id: 'component-store',
      label: 'Anciens composants Windows (WinSxS)',
      description: 'Versions remplacées des composants, retirées par DISM. Taille inconnue avant exécution ; peut durer longtemps.',
      kind: 'action',
      admin: true,
      unsized: true,
      roots: [],
    },
    {
      id: 'system-logs',
      label: 'Journaux système',
      description: 'Journaux CBS et DISM de plus de 7 jours.',
      kind: 'files',
      admin: true,
      roots: ['CBS', 'DISM'].map((n) => ({ path: path.join(windir, 'Logs', n), accept: all(olderThan(7 * DAY), named(/\.(log|cab|etl)$/i)) })),
    },
    {
      id: 'system-crashes',
      label: "Vidages et rapports d'erreurs système",
      description: 'Minidump, MEMORY.DMP et rapports communs à tous les comptes.',
      kind: 'files',
      admin: true,
      roots: [
        { path: path.join(windir, 'Minidump') },
        { path: windir, recursive: false, accept: named(/^memory\.dmp$/i) },
        ...wer(programData),
      ],
    },
  ];
}

module.exports = { buildCategories, protectedDirs };
