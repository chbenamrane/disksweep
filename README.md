<img src="src/renderer/logo.svg" alt="" width="96">

# DiskSweep

[![CI](https://github.com/chbenamrane/disksweep/actions/workflows/ci.yml/badge.svg)](https://github.com/chbenamrane/disksweep/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**A disk space cleaner for Windows that shows what it is about to delete, deletes only what you tick and confirm, and never follows junctions or symbolic links.**

**[Download the Windows installer](https://github.com/chbenamrane/disksweep/releases/latest)** (not code signed)

[Version française](README.fr.md) · The user interface is in French.

![DiskSweep listing browser cache files before deletion (demo data)](docs/screenshot.png)

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [What gets cleaned](#what-gets-cleaned)
- [Safety rules](#safety-rules)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security](#security)
- [Contributing](#contributing)
- [License](#license)

## Features

- Scan by category with the reclaimable size of each.
- Nothing is selected by default. Files can be reviewed, filtered and unticked one by one.
- **Tout sélectionner** ticks every category that can be cleaned, then **Lancer le nettoyage** runs it.
- A native confirmation dialog before any deletion.
- UAC elevation only for system folders.

## Tech stack

Electron, plain JavaScript, Node's built-in test runner. No runtime dependency.

## Quick start

Requirements: Windows 10 or 11, Node.js 22 or later, Git.

```powershell
git clone https://github.com/chbenamrane/disksweep.git
```

```powershell
cd disksweep
```

```powershell
npm install
```

```powershell
npm start
```

Then:

1. Click **Analyser** to scan.
2. Optionally click **Analyser les dossiers système** (UAC prompt) to size the folders that need administrator rights.
3. Click a category to see its files, then tick the categories to clean.
4. Or tick **Tout sélectionner**. Click **Lancer le nettoyage…** and confirm. Windows asks for administrator rights if a system category is ticked.

## Configuration

There is nothing to configure: no environment variable, no settings file. Folder locations come from the standard Windows variables.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Run the application |
| `npm test` | Run the tests on throwaway folders |
| `npm run dist` | Build the installer |

## Project structure

```text
src/core/      categories, link-safe filesystem code, Windows tools, elevated worker
src/main/      Electron main process, preload, UAC elevation
src/renderer/  user interface
test/          tests
```

## What gets cleaned

| Category | Admin | How |
| --- | --- | --- |
| Temporary files (user `Temp`, created and modified more than 24 h ago) | no | file by file |
| Browser caches (Chrome, Edge, Brave, Firefox) | no | file by file, never cookies, passwords or history |
| Thumbnail and icon caches | no | file by file |
| DirectX shader cache | no | file by file |
| Crash dumps and error reports of the account | no | file by file |
| npm, pip and Yarn caches | no | file by file |
| Recycle bin | no | `Clear-RecycleBin`, all or nothing |
| `C:\Windows\Temp` (older than 24 h) | yes | file by file |
| Windows Update downloads | yes | file by file, update services stopped meanwhile |
| Delivery Optimization cache | yes | `Delete-DeliveryOptimizationCache` |
| `Windows.old`, `$Windows.~BT`, `$Windows.~WS` | yes | Windows Disk Cleanup (`cleanmgr`) |
| Superseded components (WinSxS) | yes | `DISM /Online /Cleanup-Image /StartComponentCleanup` |
| CBS and DISM logs (older than 7 days) | yes | file by file |
| System minidumps, `MEMORY.DMP`, machine error reports | yes | file by file |

`Windows.old` may hold personal files from the previous installation. DiskSweep warns when it finds some; copy them elsewhere first. Removing it also removes the option to roll back Windows.

## Safety rules

- Junctions, symbolic links and volume mount points are never followed, and links found inside a cleaned folder are left in place.
- A category folder that is redirected by a link is skipped.
- Every file is checked again just before deletion: still a regular file, still inside its category, not reached through a link, still matching the age and name filters.
- Desktop, Documents, Downloads, Pictures, Videos, Music, Favorites, Contacts and cloud sync folders are never touched by file-by-file deletion. The recycle bin and `Windows.old` can contain personal files, hence their warnings.
- Files in use are skipped.
- Windows tools are located and started without trusting environment variables.

Deletion is permanent. Read the list before you confirm. The software comes without any warranty, see the [license](LICENSE).

## Testing

```powershell
npm test
```

The tests build fake folder trees (including real junctions) under the temporary directory. Services and Windows tools are replaced by fakes, so nothing on the system is cleaned. The UAC prompt and the Windows tools themselves are not covered and have to be checked by hand.

## Deployment

Build the Windows installer:

```powershell
npm run dist
```

It is written to `dist/DiskSweep-Setup-<version>.exe`. It installs for all users under `Program Files` (UAC prompt) and can be removed from the Windows settings. The installer is not code signed, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**, only for a file you built or trust.

## Security

See [SECURITY.md](SECURITY.md).

## Contributing

Open an issue before a large change. Keep `npm test` green, and add a test for any change to what gets deleted.

## License

[MIT](LICENSE)
