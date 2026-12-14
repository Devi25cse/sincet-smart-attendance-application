const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const { Worker } = require('worker_threads');

/**
 * bcrypt is deliberately slow (~85 ms of pure CPU per check). Done on the main
 * thread it freezes the whole server while a morning rush of students logs in.
 * This pool moves the work to worker threads: the server stays responsive, and
 * login throughput scales with the number of CPU cores.
 *
 * PASSWORD_WORKERS in .env: number of threads (default: cores - 1, between 1 and 8).
 * Set it to 0 to disable the pool and check passwords inline (old behaviour).
 */
function poolSize() {
  if (process.env.PASSWORD_WORKERS !== undefined && process.env.PASSWORD_WORKERS !== '') {
    const n = parseInt(process.env.PASSWORD_WORKERS, 10);
    return Number.isNaN(n) ? 1 : Math.max(0, Math.min(32, n));
  }
  return Math.max(1, Math.min(8, os.cpus().length - 1));
}

const SIZE = poolSize();
const workers = []; // { worker, busy, job }
const queue = [];
let nextId = 1;

function spawn() {
  const worker = new Worker(path.join(__dirname, 'passwordWorker.js'));
  const slot = { worker, busy: false, job: null };

  worker.on('message', ({ id, ok }) => {
    if (slot.job && slot.job.id === id) {
      const { resolve } = slot.job;
      slot.job = null;
      slot.busy = false;
      resolve(ok);
      dispatch();
    }
  });

  const recover = (err) => {
    if (slot.job) {
      const { reject } = slot.job;
      slot.job = null;
      reject(err || new Error('Password worker stopped.'));
    }
    const idx = workers.indexOf(slot);
    if (idx !== -1) workers.splice(idx, 1);
    workers.push(spawn()); // replace the dead worker
    dispatch();
  };
  worker.on('error', recover);
  worker.on('exit', (code) => { if (code !== 0) recover(); });
  worker.unref(); // idle workers must never keep the process alive
  return slot;
}

function dispatch() {
  for (const slot of workers) {
    if (queue.length === 0) return;
    if (!slot.busy) {
      const job = queue.shift();
      slot.busy = true;
      slot.job = job;
      slot.worker.postMessage({ id: job.id, password: job.password, hash: job.hash });
    }
  }
}

for (let i = 0; i < SIZE; i++) workers.push(spawn());

/** Resolves true/false. Never blocks the main thread when the pool is enabled. */
function verifyPassword(password, hash) {
  if (SIZE === 0) return Promise.resolve(bcrypt.compareSync(password, hash));
  return new Promise((resolve, reject) => {
    queue.push({ id: nextId++, password, hash, resolve, reject });
    dispatch();
  });
}

module.exports = { verifyPassword, poolSize: SIZE };
