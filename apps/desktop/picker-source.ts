import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// Pick on Page spec §3: the picker runs in the Preview window's page, not in 10db's window, so it is
// bundled on its own into one script and handed to the main window as a string (`virtual:picker-source`),
// which passes it to the shell's `open_preview`. The reviewer's picker is a second bundle of its own entry,
// emitted as the asset `review-picker.js` by the served app's build (`reviewPickerAsset`).

const ID = 'virtual:picker-source';
const RESOLVED = `\0${ID}`;

/** Bundles one picker entry into one minified IIFE and the absolute paths it read. */
async function bundlePicker(entryUrl: URL): Promise<{ code: string; inputs: string[] }> {
  // Loaded here, not at the top: a config read under jsdom (a test of the window's policy) can't load it,
  // nor read its own folder, which isn't a file URL there.
  const { build } = await import('esbuild');
  const entry = fileURLToPath(entryUrl);
  const here = fileURLToPath(new URL('.', import.meta.url));
  const result = await build({
    absWorkingDir: here,
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    target: 'safari18',
    minify: true,
    write: false,
    metafile: true,
    legalComments: 'inline',
  });
  // Absolute: in dev Vite resolves each watched file as an import of this module, and a path relative
  // to esbuild's folder doesn't resolve from a virtual module.
  return {
    code: result.outputFiles[0]?.text ?? '',
    inputs: Object.keys(result.metafile.inputs).map((input) => resolve(here, input)),
  };
}

export function pickerSource(): Plugin {
  return {
    name: 'tendb-picker-source',
    resolveId: (id) => (id === ID ? RESOLVED : null),
    async load(id) {
      if (id !== RESOLVED) return null;
      const { code, inputs } = await bundlePicker(new URL('./src/picker/main.ts', import.meta.url));
      for (const input of inputs) this.addWatchFile(input);
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

/**
 * The picker for a plain browser tab (`tab-main.ts`) as the build's asset `tab-picker.js`, with no hash in
 * its name: the page that serves it reads it from the served app's folder and puts a config prefix first.
 */
export function tabPickerAsset(): Plugin {
  return {
    name: 'tendb-tab-picker-asset',
    async generateBundle() {
      const { code, inputs } = await bundlePicker(
        new URL('./src/picker/tab-main.ts', import.meta.url),
      );
      for (const input of inputs) this.addWatchFile(input);
      this.emitFile({ type: 'asset', fileName: 'tab-picker.js', source: code });
    },
  };
}

/**
 * The reviewer's picker (`browser-main.ts`) as the build's asset `review-picker.js`, with no hash in its
 * name: the daemon's review door reads it from the served app's folder and serves it as `picker.js`.
 */
export function reviewPickerAsset(): Plugin {
  return {
    name: 'tendb-review-picker-asset',
    async generateBundle() {
      const { code, inputs } = await bundlePicker(
        new URL('./src/picker/browser-main.ts', import.meta.url),
      );
      for (const input of inputs) this.addWatchFile(input);
      this.emitFile({ type: 'asset', fileName: 'review-picker.js', source: code });
    },
  };
}
