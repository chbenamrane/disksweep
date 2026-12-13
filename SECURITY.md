# Security

Report a vulnerability privately to the repository owner rather than in a public issue.

## Design

- The interface runs sandboxed, without Node.js access. It refers to files by number and cannot request a path that was not listed.
- The elevated process receives its job over a randomly named pipe, authenticated by a random token. It only accepts system categories and checks every path against its own definitions.
- Windows tools are started by absolute path.

## Known limits

- Node.js cannot delete a file through a handle, so a very small window remains between the last link check and the deletion. A program already running on the PC could try to exploit it in a user-writable folder such as `C:\Windows\Temp` during an elevated cleaning.
- Run from source, the code and `node_modules` sit in a folder your account can modify, and they are executed with administrator rights after the UAC prompt. Keep that folder trusted. The installed version lives in `Program Files`, which only administrators can modify.
- The installer is not code signed.
