'use strict';
// Starts the elevated worker through the UAC prompt and talks to it.

const net = require('node:net');
const crypto = require('node:crypto');
const { powershell } = require('../core/system');
const { onLines, send } = require('../core/worker');

const quote = (s) => `'${s.replace(/'/g, "''")}'`;

/**
 * @param {string[]} appArgs arguments that make the executable load this app
 * @param {boolean} runAs false only in an end-to-end check, to run without a UAC prompt
 */
function runElevated(job, onMessage, { execPath, appArgs, runAs = true }) {
  const pipe = `\\\\.\\pipe\\disksweep-${crypto.randomBytes(16).toString('hex')}`;
  const token = crypto.randomBytes(32).toString('hex');

  return new Promise((resolve, reject) => {
    let client = null;
    let finished = false;
    const end = (error) => {
      if (finished) return;
      finished = true;
      server.close();
      if (client) client.destroy();
      if (error) reject(error);
      else resolve();
    };

    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      onLines(socket, (message) => {
        if (!client) {
          if (message.type !== 'hello' || message.token !== token) return socket.destroy();
          client = socket;
          socket.on('close', () => end(new Error("Le processus administrateur s'est arrêté avant la fin.")));
          return send(socket, { type: 'job', job });
        }
        if (socket !== client) return undefined;
        if (message.type === 'done') return end();
        return onMessage(message);
      });
    });

    server.on('error', end);
    server.listen(pipe, async () => {
      // One string, each argument double-quoted, so that paths with spaces survive.
      const argLine = [...appArgs, `--worker=${pipe}`, `--token=${token}`].map((a) => `"${a}"`).join(' ');
      try {
        await powershell(`Start-Process -FilePath ${quote(execPath)} -ArgumentList ${quote(argLine)}${runAs ? ' -Verb RunAs' : ''} -Wait`);
        // -Wait returned: the worker is gone. Leave time for the last messages.
        setTimeout(() => end(new Error("Le processus administrateur n'a pas répondu.")), 3000);
      } catch {
        end(new Error('Droits administrateur refusés ou indisponibles.'));
      }
    });
  });
}

module.exports = { runElevated };
