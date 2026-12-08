// The ports `pnpm dev` and the dev window use, so several worktrees can run them at once.
//
//   node scripts/dev-ports.mjs NAME:preferred ...
//     Prints NAME=port for each. A variable NAME that is set wins, and is refused when its port is in use.
//     Otherwise the preferred port is kept when it is free, else the OS names a free one. 0 asks for any.
//   node scripts/dev-ports.mjs --tauri-config <ui port> <checkout>
//     Prints the `tauri dev --config` override that opens the dev window on that UI port, or nothing when the
//     port is the one tauri.conf.json names.
import { createHash } from 'node:crypto';
import { connect, createServer } from 'node:net';

const TAURI_UI_PORT = 1420;
// Vite listens on `localhost`, which can be either, and the daemon on 127.0.0.1.
const LOOPBACK = ['127.0.0.1', '::1'];

class DevPortError extends Error {
  name = 'DevPortError';
}

function portNumber(text) {
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65535) throw new DevPortError(`Not a port: ${text}`);
  return port;
}

// A connection finds a server on a wildcard address, beside which macOS lets a loopback address bind.
const answers = (port, host) =>
  new Promise((resolve) => {
    const socket = connect({ port, host });
    const done = (answered) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(1000, () => done(true));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

/** The port a throwaway server got on `host`, or null when it can't bind there. */
const bind = (port, host) =>
  new Promise((resolve) => {
    const server = createServer();
    // A Mac or container without IPv6 has no ::1 to hold anything.
    server.once('error', (error) => resolve(error.code === 'EADDRNOTAVAIL' ? port : null));
    server.listen(port, host, () => {
      const bound = server.address().port;
      server.close(() => resolve(bound));
    });
  });

async function isFree(port) {
  for (const host of LOOPBACK) {
    if ((await answers(port, host)) || (await bind(port, host)) === null) return false;
  }
  return true;
}

async function anyFreePort(taken) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const port = await bind(0, '127.0.0.1');
    if (port !== null && !taken.has(port) && (await isFree(port))) return port;
  }
  throw new DevPortError('Found no free port');
}

async function pick(wanted) {
  const requests = wanted.map((argument) => {
    const [, name, preferred] = /^([A-Z][A-Z0-9_]*):(\d+)$/.exec(argument) ?? [];
    if (name === undefined) throw new DevPortError(`Expected NAME:port, got ${argument}`);
    // `NAME=` means unset, as it does for the daemon's own environment.
    const set = process.env[name] ? portNumber(process.env[name]) : null;
    return { name, preferred: portNumber(preferred), set };
  });
  // The ports a variable names are spoken for before any other is chosen.
  const taken = new Set(requests.flatMap(({ set }) => (set ? [set] : [])));
  for (const { name, preferred, set } of requests) {
    let port = set;
    if (port === null) {
      const usePreferred = !taken.has(preferred) && (await isFree(preferred));
      port = usePreferred ? preferred : await anyFreePort(taken);
    } else if (port === 0) {
      port = await anyFreePort(taken);
    } else if (!(await isFree(port))) {
      throw new DevPortError(`${name}=${port} is in use. Unset ${name} to pick a free port.`);
    }
    taken.add(port);
    console.log(`${name}=${port}`);
  }
}

// The single-instance plugin goes by the bundle identifier, so a second window would only raise the first.
// A window on another port takes an identifier of its own, the same for this checkout every time.
function tauriConfig(uiPort, checkout) {
  if (uiPort === TAURI_UI_PORT) return;
  const own = createHash('sha256').update(checkout).digest('hex').slice(0, 8);
  console.log(
    JSON.stringify({
      identifier: `app.10db.desktop.dev.${own}`,
      build: { devUrl: `http://localhost:${uiPort}` },
    }),
  );
}

try {
  const [first, ...rest] = process.argv.slice(2);
  if (first === '--tauri-config') tauriConfig(portNumber(rest[0] ?? ''), rest[1] ?? '');
  else await pick(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof DevPortError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
