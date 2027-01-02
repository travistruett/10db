import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

// Builds 10db's dictation helper, a small app of its own so that only it holds the microphone:
//
//   build-dictation-helper.ts              -> src-tauri/target/dictation-helper/10db Dictation.app
//   build-dictation-helper.ts --dev <id>   -> src-tauri/target/dictation-helper/<id>/10db Dictation Dev.app
//
// Both are signed ad hoc; scripts/release/sign-app.sh signs the one a release bundles. The engine
// needs the macOS 26 SDK or later, which is chosen for swiftc alone: the app itself links with the
// default tools. With no such SDK nothing is built, and the app uses Apple's Dictation instead.

const OLDEST_SDK = 26;

class HelperBuildError extends Error {
  override name = 'HelperBuildError';
}

const tauri = resolve(import.meta.dirname, '../src-tauri');
const sources = resolve(tauri, 'dictation-helper');
const out = resolve(tauri, 'target/dictation-helper');

interface Sdk {
  version: number;
  path: string;
  env: NodeJS.ProcessEnv;
}

function sdkOf(developerDir?: string): Sdk | undefined {
  const env = developerDir ? { ...process.env, DEVELOPER_DIR: developerDir } : process.env;
  const ask = (question: string): string =>
    execFileSync('xcrun', ['--sdk', 'macosx', question], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  try {
    return {
      version: Number.parseFloat(ask('--show-sdk-version')),
      path: ask('--show-sdk-path'),
      env,
    };
  } catch {
    // Tools that are not installed or not set up have no SDK to offer.
    return undefined;
  }
}

/** The Xcodes installed beside the selected one; none where a sandbox hides what is installed. */
function otherXcodes(): string[] {
  try {
    return readdirSync('/Applications')
      .filter((name) => /^Xcode_.*\.app$/.test(name))
      .map((name) => `/Applications/${name}/Contents/Developer`);
  } catch {
    return [];
  }
}

function newestSdk(): Sdk | undefined {
  return [sdkOf(), ...otherXcodes().map((directory) => sdkOf(directory))]
    .filter((sdk) => sdk !== undefined)
    .filter((sdk) => sdk.version >= OLDEST_SDK)
    .toSorted((a, b) => b.version - a.version)[0];
}

/** The helper's program, compiled again only when its sources or the SDK changed. */
function compile(sdk: Sdk): string {
  const files = readdirSync(sources)
    .filter((name) => name.endsWith('.swift'))
    .toSorted()
    .map((name) => resolve(sources, name));
  const architecture = process.arch === 'x64' ? 'x86_64' : 'arm64';
  const flags = ['-O', '-target', `${architecture}-apple-macos15.0`, '-sdk', sdk.path];
  const hash = createHash('sha256').update(JSON.stringify([flags, sdk.version]));
  for (const file of files) hash.update(readFileSync(file));
  const stamp = hash.digest('hex');
  const program = resolve(out, 'dictation');
  const stampFile = resolve(out, 'dictation.stamp');
  if (!existsSync(program) || !existsSync(stampFile) || readFileSync(stampFile, 'utf8') !== stamp) {
    mkdirSync(out, { recursive: true });
    // swiftc's own module cache is outside the repository, where a sandboxed build can't write.
    const cache = ['-module-cache-path', resolve(out, 'modules')];
    execFileSync(
      'xcrun',
      ['--sdk', 'macosx', 'swiftc', ...flags, ...cache, '-o', program, ...files],
      { env: sdk.env, stdio: 'inherit' },
    );
    writeFileSync(stampFile, stamp);
  }
  return program;
}

function bundle(program: string, devId?: string): string {
  const name = devId === undefined ? '10db Dictation' : '10db Dictation Dev';
  const app = resolve(out, devId ?? '', `${name}.app`);
  let info = readFileSync(resolve(sources, 'Info.plist'), 'utf8');
  if (devId !== undefined) {
    info = info
      .replace('<string>app.10db.desktop.dictation</string>', `<string>${devId}</string>`)
      .replace('<string>10db Dictation</string>', `<string>${name}</string>`);
  }
  rmSync(app, { recursive: true, force: true });
  mkdirSync(resolve(app, 'Contents/MacOS'), { recursive: true });
  writeFileSync(resolve(app, 'Contents/Info.plist'), info);
  const executable = resolve(app, 'Contents/MacOS/dictation');
  copyFileSync(program, executable);
  chmodSync(executable, 0o755);
  // Ad hoc and not hardened, so the microphone needs no entitlement in a local build.
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'inherit' });
  return app;
}

function devIdFrom(args: string[]): string | undefined {
  if (args.length === 0) return undefined;
  const [flag, id] = args;
  // Under the prefix the helper accepts without a signing team; anything else would refuse everyone.
  if (
    args.length !== 2 ||
    flag !== '--dev' ||
    !/^app\.10db\.desktop\.dictation\.dev(?:\.[\w-]+)*$/.test(id ?? '')
  ) {
    throw new HelperBuildError(
      'usage: build-dictation-helper.ts [--dev app.10db.desktop.dictation.dev…]',
    );
  }
  return id;
}

const devId = devIdFrom(process.argv.slice(2));
const sdk = newestSdk();
if (sdk === undefined) {
  console.log(
    `No macOS ${String(OLDEST_SDK)} SDK or later, so no dictation helper: 10db will use Apple's Dictation.`,
  );
} else {
  console.log(`Dictation helper ready: ${bundle(compile(sdk), devId)}`);
}
