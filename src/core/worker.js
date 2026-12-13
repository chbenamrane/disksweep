'use strict';
// Protocol between the app (normal rights) and the elevated worker: JSON lines on a
// named pipe. The worker accepts category ids and file paths only, for admin
// categories only, and checks every path against its own category definitions.

const net = require('node:net');
const { buildCategories, protectedDirs } = require('./categories');
const engine = require('./engine');

const CHUNK = 5000;

function onLines(socket, handler) {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (data) => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return socket.destroy(); // not our protocol
      }
      handler(message);
    }
  });
}

const send = (socket, message) => socket.write(JSON.stringify(message) + '\n');

/** Runs one job and reports through `emit`. */
async function handleJob(job, emit, { categories = buildCategories(), protect = protectedDirs(), sys } = {}) {
  const admin = new Map(categories.filter((c) => c.admin).map((c) => [c.id, c]));
  for (const request of job.requests) {
    const category = admin.get(request.id);
    if (!category) {
      emit({ type: 'report', report: { id: request.id, error: 'Catégorie refusée.' } });
      continue;
    }
    try {
      if (job.op === 'scan') {
        const { items, ...summary } = await engine.scanCategory(category, sys);
        for (let i = 0; i < items.length; i += CHUNK) emit({ type: 'items', id: category.id, items: items.slice(i, i + CHUNK) });
        emit({ type: 'scanned', summary });
      } else if (job.op === 'clean') {
        const report = await engine.cleanCategory(category, request, {
          protect,
          sys,
          onProgress: (p) => emit({ type: 'progress', ...p }),
        });
        emit({ type: 'report', report });
      }
    } catch (e) {
      emit({ type: 'report', report: { id: category.id, error: e.message } });
    }
  }
}

/** Elevated side: connect to the app's pipe, take the job, stream the results. */
function runWorker(pipe, token) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe, () => send(socket, { type: 'hello', token }));
    socket.on('error', reject);
    onLines(socket, async (message) => {
      if (message.type !== 'job') return;
      await handleJob(message.job, (m) => send(socket, m));
      send(socket, { type: 'done' });
      socket.end(resolve);
    });
  });
}

module.exports = { handleJob, runWorker, onLines, send };
