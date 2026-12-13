'use strict';
// Calls to Windows tools, always by absolute path so that PATH cannot redirect them.

const { execFile } = require('node:child_process');
const path = require('node:path');
const { system32, cleanEnv } = require('./paths');

const POWERSHELL = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: cleanEnv(), ...options }, (error, stdout, stderr) => {
      // 3010: success, a restart is needed to finish.
      if (error && error.code !== 3010) reject(new Error((stderr || stdout || error.message).trim().slice(0, 500)));
      else resolve(stdout);
    });
  });
}

function powershell(script) {
  const full = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`;
  return run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')]);
}

async function listRecycleBin() {
  const script = `
    $items = (New-Object -ComObject Shell.Application).NameSpace(10).Items()
    $list = @(foreach ($i in $items) {
      $from = [string]$i.ExtendedProperty('System.Recycle.DeletedFrom')
      $p = if ($from) { Join-Path $from $i.Name } else { [string]$i.Name }
      [pscustomobject]@{ path = $p; size = [long]$i.ExtendedProperty('System.Size') }
    })
    ConvertTo-Json -Compress -InputObject $list`;
  try {
    const out = (await powershell(script)).trim();
    return { items: out ? JSON.parse(out) : [] };
  } catch (e) {
    return { items: [], errors: 1, note: `Corbeille illisible : ${e.message}` };
  }
}

async function stopServices(names) {
  const sc = path.join(system32, 'sc.exe');
  const net = path.join(system32, 'net.exe');
  const stopped = [];
  for (const name of names) {
    // State 4 is RUNNING; the number is the same in every Windows language.
    const state = await run(sc, ['query', name]).catch(() => '');
    if (!/:\s*4\s/.test(state)) continue;
    await run(net, ['stop', name, '/y']).catch(() => {});
    stopped.push(name);
  }
  return stopped;
}

async function startServices(names) {
  for (const name of names) await run(path.join(system32, 'net.exe'), ['start', name]).catch(() => {});
}

const actions = {
  'recycle-bin': () => powershell('Clear-RecycleBin -Force'),
  'delivery-optimization': () => powershell('Delete-DeliveryOptimizationCache -Force'),
  'component-store': () => run(path.join(system32, 'Dism.exe'), ['/Online', '/Cleanup-Image', '/StartComponentCleanup']),
  // Windows.old belongs to TrustedInstaller and is full of junctions: leave it to Disk Cleanup.
  'previous-windows': () =>
    powershell(`
      $base = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VolumeCaches'
      $keys = 'Previous Installations', 'Temporary Setup Files' | ForEach-Object { Join-Path $base $_ } | Where-Object { Test-Path $_ }
      if (-not $keys) { throw 'Disk Cleanup has no previous installation category on this PC.' }
      $keys | ForEach-Object { New-ItemProperty -Path $_ -Name StateFlags0777 -Value 2 -PropertyType DWord -Force | Out-Null }
      try { Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\\cleanmgr.exe') -ArgumentList '/sagerun:777' -Wait }
      finally { $keys | ForEach-Object { Remove-ItemProperty -Path $_ -Name StateFlags0777 -ErrorAction SilentlyContinue } }`),
};

async function runAction(id) {
  if (!Object.hasOwn(actions, id)) throw new Error(`Unknown action: ${id}`);
  await actions[id]();
}

module.exports = { run, powershell, listRecycleBin, stopServices, startServices, runAction };
