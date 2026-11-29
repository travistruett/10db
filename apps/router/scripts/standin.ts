import { startStandin } from '../test/standin.ts';

// Runs the router's stand-in on a loopback port until it is stopped, and prints one JSON line:
// `{ "url": <the control API's origin>, "setupKey": <the setup key> }`.

const standin = await startStandin();
process.stdout.write(`${JSON.stringify({ url: standin.url, setupKey: standin.setupKey })}\n`);

const stop = () => {
  void standin.close().finally(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
