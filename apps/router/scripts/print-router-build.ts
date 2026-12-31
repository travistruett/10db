import { buildShell } from './build-shell.ts';
import { routerBuild } from './router-build.ts';

// Prints, as one JSON line, the build a deploy of this checkout would send. The daemon's build keeps it beside
// the bundle, and a daemon run from source asks for it.

process.stdout.write(`${JSON.stringify(await routerBuild(await buildShell()))}\n`);
