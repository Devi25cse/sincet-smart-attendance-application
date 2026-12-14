// Runs inside a worker thread: checks a password against a bcrypt hash off the main thread.
const { parentPort } = require('worker_threads');
const bcrypt = require('bcryptjs');

parentPort.on('message', ({ id, password, hash }) => {
  let ok = false;
  try {
    ok = bcrypt.compareSync(password, hash);
  } catch (err) {
    ok = false;
  }
  parentPort.postMessage({ id, ok });
});
