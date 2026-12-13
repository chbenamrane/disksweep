'use strict';
// Where Windows really is. Environment variables can be overridden by any program
// running as the user and are inherited across UAC, so they are not trusted for this.

const fs = require('node:fs');
const path = require('node:path');

function findWindows() {
  try {
    return fs.realpathSync.native('\\\\?\\GLOBALROOT\\SystemRoot');
  } catch {
    return 'C:\\Windows';
  }
}

const windowsDir = findWindows();
const systemDrive = path.parse(windowsDir).root;
const system32 = path.join(windowsDir, 'System32');

/** A copy of `env` without the variables that could redirect or inject code into Windows tools. */
function cleanEnv(env = process.env) {
  const fixed = {
    SystemRoot: windowsDir,
    windir: windowsDir,
    SystemDrive: systemDrive.replace(/\\$/, ''),
    ProgramData: path.join(systemDrive, 'ProgramData'),
    PATH: [system32, windowsDir].join(';'),
    PSModulePath: path.join(system32, 'WindowsPowerShell', 'v1.0', 'Modules'),
  };
  const replaced = new Set(Object.keys(fixed).map((k) => k.toUpperCase()));
  const kept = Object.entries(env).filter(([k]) => !replaced.has(k.toUpperCase()) && !/^(COR|CORECLR)_/i.test(k));
  return { ...Object.fromEntries(kept), ...fixed };
}

module.exports = { windowsDir, system32, cleanEnv };
