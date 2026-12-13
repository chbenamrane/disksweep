'use strict';
// Everything here runs on throwaway folders. No real system folder is read or modified.

const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { walk, deleteFile } = require('../src/core/fsafe');
const { buildCategories, protectedDirs } = require('../src/core/categories');
const engine = require('../src/core/engine');
const { handleJob } = require('../src/core/worker');
const { Session } = require('../src/main/session');
const { cleanEnv, windowsDir } = require('../src/core/paths');

// The creation date of a test file cannot be set, so the clock is moved forward instead.
const realNow = Date.now;
mock.method(Date, 'now', () => realNow() + 30 * 86_400_000);

let base;
let env;

const file = (p, content = 'data', ageDays = 30) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  const when = new Date(Date.now() - ageDays * 86_400_000);
  fs.utimesSync(p, when, when);
  return p;
};
const junction = (link, target) => {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, 'junction');
};

// Never touches the real machine: services and Windows tools are replaced.
const fakeSystem = () => {
  const calls = [];
  return {
    calls,
    stopServices: async (names) => (calls.push(['stop', ...names]), names),
    startServices: async (names) => calls.push(['start', ...names]),
    runAction: async (id) => calls.push(['action', id]),
    listRecycleBin: async () => ({ items: [] }),
  };
};

beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'disksweep-test-')));
  env = {
    LOCALAPPDATA: path.join(base, 'user', 'AppData', 'Local'),
    USERPROFILE: path.join(base, 'user'),
    SystemRoot: path.join(base, 'Windows'),
    SystemDrive: path.join(base, 'drive'),
    ProgramData: path.join(base, 'ProgramData'),
  };
});

// fs.rmSync removes a junction itself without entering it.
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const category = (id) => buildCategories(env).find((c) => c.id === id);

test('the scan does not go through junctions', async () => {
  const precious = file(path.join(base, 'user', 'Documents', 'thesis.docx'));
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  file(path.join(temp, 'junk.tmp'));
  junction(path.join(temp, 'trap'), path.dirname(precious));

  const found = await walk(temp);

  assert.deepEqual(found.files.map((f) => path.basename(f.path)), ['junk.tmp']);
  assert.equal(found.links, 1);
});

test('a category folder that is itself a junction is ignored', async () => {
  const documents = path.join(base, 'user', 'Documents');
  file(path.join(documents, 'thesis.docx'));
  junction(path.join(env.LOCALAPPDATA, 'Temp'), documents);

  const found = await engine.scanCategory(category('user-temp'), fakeSystem());

  assert.equal(found.items.length, 0);
  assert.equal(found.redirected.length, 1);
});

test('a junction higher up in the path is detected too', async () => {
  const real = path.join(base, 'elsewhere');
  file(path.join(real, 'Temp', 'a.tmp'));
  junction(env.LOCALAPPDATA, real);

  const found = await walk(path.join(env.LOCALAPPDATA, 'Temp'));

  assert.equal(found.files.length, 0);
  assert.equal(found.redirected, true);
});

test('a folder swapped for a junction after the scan is not followed', async () => {
  const precious = file(path.join(base, 'user', 'Documents', 'a.tmp'), 'precious');
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  const listed = file(path.join(temp, 'sub', 'a.tmp'));
  fs.rmSync(path.join(temp, 'sub'), { recursive: true });
  junction(path.join(temp, 'sub'), path.dirname(precious));

  const report = await engine.deleteCategoryFiles(category('user-temp'), [listed]);

  assert.equal(report.deleted, 0);
  assert.equal(fs.readFileSync(precious, 'utf8'), 'precious');
});

test('paths outside the category are refused', async () => {
  const outside = file(path.join(base, 'user', 'notes.txt'));
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  file(path.join(temp, 'x.tmp'));

  const report = await engine.deleteCategoryFiles(category('user-temp'), [outside, `${temp}\\..\\..\\..\\notes.txt`]);

  assert.equal(report.deleted, 0);
  assert.equal(report.skipped, 2);
  assert.ok(fs.existsSync(outside));
});

test('personal folders are protected even below a category root', async () => {
  const doc = file(path.join(base, 'user', 'Documents', 'report.tmp'));
  const res = await deleteFile(doc, base, { protectedDirs: protectedDirs(env) });
  assert.deepEqual(res, { ok: false, reason: 'protected' });
  assert.ok(fs.existsSync(doc));
});

test('recent temporary files are kept, even if they are requested', async () => {
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  const fresh = file(path.join(temp, 'fresh.tmp'), 'data', 0);
  const old = file(path.join(temp, 'old.tmp'));

  const found = await engine.scanCategory(category('user-temp'), fakeSystem());
  assert.deepEqual(found.items.map((i) => i.path), [old]);

  const report = await engine.deleteCategoryFiles(category('user-temp'), [fresh, old]);
  assert.equal(report.deleted, 1);
  assert.ok(fs.existsSync(fresh));
  assert.ok(!fs.existsSync(old));
});

test('emptied sub-folders are removed, the category folder stays', async () => {
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  const listed = file(path.join(temp, 'a', 'b', 'c.tmp'));

  const report = await engine.deleteCategoryFiles(category('user-temp'), [listed]);

  assert.deepEqual([report.deleted, report.freed], [1, 4]);
  assert.ok(!fs.existsSync(path.join(temp, 'a')));
  assert.ok(fs.existsSync(temp));
});

test('MEMORY.DMP is found without walking the Windows folder', async () => {
  const dump = file(path.join(env.SystemRoot, 'MEMORY.DMP'));
  const kernel = file(path.join(env.SystemRoot, 'System32', 'MEMORY.DMP'));

  const found = await engine.scanCategory(category('system-crashes'), fakeSystem());
  assert.deepEqual(found.items.map((i) => i.path), [dump]);

  await engine.deleteCategoryFiles(category('system-crashes'), [kernel]);
  assert.ok(fs.existsSync(kernel));
});

test('browser caches never include cookies or saved passwords', async () => {
  const profile = path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data', 'Default');
  file(path.join(profile, 'Cache', 'f_0001'));
  file(path.join(profile, 'Network', 'Cookies'));
  file(path.join(profile, 'Login Data'));

  const found = await engine.scanCategory(category('browser-cache'), fakeSystem());

  assert.deepEqual(found.items.map((i) => path.basename(i.path)), ['f_0001']);
});

test('personal files in an old installation are reported', async () => {
  file(path.join(env.SystemDrive, 'Windows.old', 'Users', 'ali', 'Documents', 'cv.docx'));

  const found = await engine.scanCategory(category('previous-windows'), fakeSystem());

  assert.match(found.note, /^1 fichier/);
});

test('the elevated worker only serves admin categories, inside their folders', async () => {
  const userTemp = file(path.join(env.LOCALAPPDATA, 'Temp', 'u.tmp'));
  const precious = file(path.join(base, 'user', 'Documents', 'x.doc'));
  const update = file(path.join(env.SystemRoot, 'SoftwareDistribution', 'Download', 'pkg', 'u.cab'));
  const sys = fakeSystem();
  const messages = [];

  await handleJob(
    { op: 'clean', requests: [{ id: 'user-temp', files: [userTemp] }, { id: 'update-download', files: [precious, update] }] },
    (m) => messages.push(m),
    { categories: buildCategories(env), protect: protectedDirs(env), sys },
  );

  const reports = messages.filter((m) => m.type === 'report').map((m) => m.report);
  assert.ok(reports[0].error);
  assert.deepEqual([reports[1].deleted, reports[1].skipped], [1, 1]);
  assert.ok(fs.existsSync(userTemp) && fs.existsSync(precious) && !fs.existsSync(update));
  assert.deepEqual(sys.calls, [['stop', 'wuauserv', 'bits'], ['start', 'wuauserv', 'bits']]);
});

test('nothing is planned unless it was scanned and selected', async () => {
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  file(path.join(temp, 'a.tmp'));
  file(path.join(temp, 'b.tmp'));
  const session = new Session(buildCategories(env));

  assert.deepEqual(session.plan([{ id: 'user-temp' }]), []);
  session.set('user-temp', await engine.scanCategory(category('user-temp'), fakeSystem()));
  assert.deepEqual(session.plan([]), []);
  assert.equal(session.plan([{ id: 'user-temp', excluded: [0] }])[0].items.length, 1);
  assert.deepEqual(session.plan([{ id: 'user-temp', excluded: [0, 1] }]), []);
});

test('emptying the recycle bin reports what was freed', async () => {
  const sys = fakeSystem();
  let items = [{ path: 'a', size: 10 }];
  sys.listRecycleBin = async () => ({ items });
  sys.runAction = async () => (items = []);

  const report = await engine.cleanCategory(category('recycle-bin'), {}, { sys });

  assert.equal(report.freed, 10);
});

test('an old modification date is not enough for a file created just now', async () => {
  const temp = path.join(env.LOCALAPPDATA, 'Temp');
  const unpacked = file(path.join(temp, 'unpacked.dll'), 'data', 400);
  const accept = category('user-temp').roots[0].accept;

  assert.equal(accept({ path: unpacked, mtimeMs: 0, birthtimeMs: Date.now() }), false);
});

test('Windows tools get an environment that cannot redirect them', () => {
  const result = cleanEnv({ SYSTEMROOT: 'X:\\evil', Path: 'X:\\evil', psmodulepath: 'X:\\evil', COR_PROFILER: 'x', KEEP: '1' });

  assert.equal(result.SystemRoot, windowsDir);
  assert.ok(!JSON.stringify(result).includes('evil'));
  assert.equal(result.COR_PROFILER, undefined);
  assert.equal(result.KEEP, '1');
});
