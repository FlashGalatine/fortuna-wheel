// Shared by verify, verify:render and shots. Only manage our own ChildProcess
// handles. A listener found on a test port is never a substitute for our mock.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

const children = new Set();
const alive = (child) => child.exitCode === null && child.signalCode === null;
export function assertRunning(child, name) {
  if (!child?.pid || !alive(child)) throw new Error(name + ' exited unexpectedly');
}

function stopAll() {
  for (const child of children) if (alive(child)) child.kill('SIGKILL');
}
process.once('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => process.exit(1));
}

export async function stopChild(child) {
  if (!child || !children.has(child) || !alive(child)) return;
  const ended = once(child, 'exit');
  child.kill('SIGKILL');
  await ended;
}

export function spawnTracked(args, { env, stdio }) {
  // The IPC close also releases the servers if the parent is killed on Windows.
  const child = spawn(process.execPath, ['--import', new URL('./test-parent.mjs', import.meta.url).href, ...args],
    { env, stdio: [...stdio, 'ipc'], windowsHide: true });
  children.add(child);
  child.once('error', (err) => {
    console.error('Test process error:', err.message);
    process.exitCode = 1;
  });
  child.once('exit', () => children.delete(child));
  return child;
}

async function checkPort(port) {
  const server = createServer();
  try {
    server.listen({ host: '127.0.0.1', port, exclusive: true });
    await once(server, 'listening');
  } catch (err) {
    throw new Error('Test port ' + port + (err.code === 'EADDRINUSE' ? ' already in use' : ' unavailable: ' + err.message));
  } finally {
    if (server.listening) await new Promise((done) => server.close(done));
  }
}

export function mockMessage(child, type, data = {}) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.off('message', message);
      child.off('exit', early);
      child.off('error', error);
    };
    const error = (err) => { cleanup(); reject(err); };
    const early = () => error(new Error('Mock exited before ' + type));
    const timer = setTimeout(() => error(new Error('Mock timeout waiting for ' + type)), 5000);
    const message = (reply) => {
      if (reply?.type !== type) return;
      cleanup();
      resolve(reply);
    };
    child.on('message', message);
    child.once('exit', early);
    child.once('error', error);
    if (type !== 'ready') child.send({ type, ...data });
  });
}

export async function startMock(http, ws, guard) {
  for (const port of [http, ws, guard]) if (port !== undefined) await checkPort(port);
  const script = fileURLToPath(new URL('../mock-sb-server.mjs', import.meta.url));
  const child = spawnTracked([script], {
    env: { ...process.env, SB_HTTP_PORT: String(http), SB_WS_PORT: String(ws) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    await mockMessage(child, 'ready');
    assertRunning(child, 'Mock');
    return child;
  } catch (err) {
    await stopChild(child);
    throw err;
  }
}
