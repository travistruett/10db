import { describe, expect, it } from 'vitest';
import { cargoDependencies, npmDependencies } from './notices-set.ts';

interface Lock {
  daemon?: string;
  daemonDev?: string;
  snapshots?: string;
}

/** A pnpm lockfile as pnpm writes it: its own tools' document first, then the workspace's. */
function pnpmLock({ daemon = '', daemonDev = '', snapshots = '' }: Lock = {}): string {
  return `---
lockfileVersion: '9.0'
importers:
  .:
    packageManagerDependencies:
      pnpm: { specifier: 1.0.0, version: 1.0.0 }
packages:
  pnpm@1.0.0: {}
snapshots:
  pnpm@1.0.0: {}
---
lockfileVersion: '9.0'
ignoredOptionalDependencies:
  - vendor-binary
importers:
  apps/daemon:
    dependencies:
      '@10db/db': { specifier: 'workspace:*', version: link:../../packages/db }
      peered: { specifier: 1.0.0, version: 1.0.0(zod@4.0.0) }
      renamed: { specifier: 'npm:real@3.0.0', version: real@3.0.0 }
${daemon}
    devDependencies:
      compiler: { specifier: 1.0.0, version: 1.0.0 }
${daemonDev}
  apps/desktop: {}
  apps/router:
    dependencies:
      router-only: { specifier: 1.0.0, version: 1.0.0 }
  packages/agent-skill: {}
  packages/contracts: {}
  packages/db:
    dependencies:
      '@scope/orm': { specifier: 2.0.0, version: 2.0.0 }
  packages/harness: {}
packages:
  linux-only@1.0.0: { os: [linux] }
  intel-only@1.0.0: { cpu: [x64] }
  mac-only@1.0.0: { os: [darwin], cpu: [arm64] }
  not-windows@1.0.0: { os: ['!win32'] }
snapshots:
  '@scope/orm@2.0.0': {}
  peered@1.0.0(zod@4.0.0):
    dependencies:
      zod: 4.0.0
    optionalDependencies:
      linux-only: 1.0.0
      intel-only: 1.0.0
      mac-only: 1.0.0
      not-windows: 1.0.0
      vendor-binary: 1.0.0
  real@3.0.0: {}
  zod@4.0.0: {}
  linux-only@1.0.0: {}
  intel-only@1.0.0: {}
  mac-only@1.0.0: {}
  not-windows@1.0.0: {}
  compiler@1.0.0: {}
  router-only@1.0.0: {}
  added@1.0.0: {}
${snapshots}
`;
}

function cargoLock(app: string, crates: string[]): string {
  const registry = crates.map((crate) => {
    const [name, version] = crate.split('@');
    return `[[package]]\nname = "${name ?? ''}"\nversion = "${version ?? ''}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "00"\n`;
  });
  return `version = 4\n\n[[package]]\nname = "tendb"\nversion = "${app}"\ndependencies = [\n "serde",\n]\n\n${registry.join('\n')}`;
}

describe('the third-party notices dependency set', () => {
  it('is what the shipped npm packages pull in on an Apple Silicon Mac', () => {
    const base = npmDependencies(pnpmLock());
    expect(base.ids).toEqual([
      '@scope/orm@2.0.0',
      'mac-only@1.0.0',
      'not-windows@1.0.0',
      'peered@1.0.0',
      'real@3.0.0',
      'zod@4.0.0',
    ]);

    const added = '      added: { specifier: 1.0.0, version: 1.0.0 }';
    expect(npmDependencies(pnpmLock({ daemon: added })).digest).not.toBe(base.digest);
    expect(npmDependencies(pnpmLock({ daemonDev: added })).digest).toBe(base.digest);
  });

  it('is every Rust crate Cargo.lock takes from a registry, and not the app itself', () => {
    const base = cargoDependencies(cargoLock('0.1.0', ['serde@1.0.0', 'tauri@2.0.0']));
    expect(base.ids).toEqual(['serde@1.0.0', 'tauri@2.0.0']);

    expect(cargoDependencies(cargoLock('0.2.0', ['serde@1.0.0', 'tauri@2.0.0'])).digest).toBe(
      base.digest,
    );
    expect(cargoDependencies(cargoLock('0.1.0', ['serde@1.0.0'])).digest).not.toBe(base.digest);
  });
});
