#!/usr/bin/env node
// THIRD-PARTY-NOTICES.txt: the license and copyright text of every npm package and Rust crate that
// ships in the app, which the app bundle carries (apps/desktop/src-tauri/tauri.conf.json).
//
// Usage:
//   node scripts/notices.mjs          write the file, the same on any system. Needs the Mac's
//                                     packages (`pnpm install`, with --os=darwin --cpu=arm64
//                                     anywhere but an Apple Silicon Mac), and cargo for the crates'
//                                     sources (CARGO names another cargo). On a Renovate branch
//                                     .github/workflows/renovate-notices.yml runs it.
//   node scripts/notices.mjs --check  fail unless the file was written for the dependencies the
//                                     lockfiles name now. Reads the lockfiles only.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { cargoDependencies, npmDependencies } from '../tests/repo/src/notices-set.ts';

const root = resolve(import.meta.dirname, '..');
const NOTICES = 'THIRD-PARTY-NOTICES.txt';
const CARGO_DIR = 'apps/desktop/src-tauri';

/** Files that hold a license's terms. */
const LICENSE_FILE = /^(?:un)?licen[cs]e|^copying|[-_.]licen[cs]e(?:[-_.]|$)/i;
/** Files whose whole text is passed on as it is. */
const NOTICE_FILE = /^notice|third[-_ ]?party/i;
/** Source, and the header template a project stamps on its own files. */
const NOT_A_TEXT = /^\.|template|\.(?:[cm]?[jt]sx?|json|rs|map)$/i;
/**
 * A line that states who holds a copyright. The wrapped sentences of a license that happen to start
 * with the word ("copyright notice that is…", "COPYRIGHT HOLDERS BE LIABLE") are not one.
 */
const COPYRIGHT_LINE =
  /^\s*(?:[#*>]\s*)?(?:Portions\s+)?(?:Copyright\s+(?:\([cC]\)|©|\d{4}|by\s|(?!Notice|Holder|Owner|License|Law|Statement|Disclaimer|Permission|And\b)[A-Z])|copyright\s+(?:\([cC]\)|©|\d{4})|©|\([cC]\)\s*(?:Copyright|\d{4}))/;

const read = (/** @type {string} */ path) => readFileSync(join(root, path), 'utf8');

function dependencySets() {
  const npm = npmDependencies(read('pnpm-lock.yaml'));
  const rust = cargoDependencies(read(`${CARGO_DIR}/Cargo.lock`));
  return { npm, rust, line: `Dependency set: npm ${npm.digest} rust ${rust.digest}` };
}

function check() {
  const { line } = dependencySets();
  const written = existsSync(join(root, NOTICES)) ? read(NOTICES).split('\n') : [];
  if (written.includes(line)) return;
  console.error(
    `${NOTICES} is missing or was written for other dependencies. Run: node scripts/notices.mjs`,
  );
  process.exit(1);
}

/** A file's text with LF endings, no trailing space and no line the pre-commit hook reads as a conflict. */
function textOf(/** @type {string} */ path) {
  return readFileSync(path, 'utf8')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/^={7}$/gm, '========')
    .replace(/^\n+|\n+$/g, '');
}

/** The license and notice files at the top of a package, in name order. */
function textFiles(/** @type {string} */ dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => LICENSE_FILE.test(entry.name) || NOTICE_FILE.test(entry.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (!entry.isDirectory()) return NOT_A_TEXT.test(entry.name) ? [] : [path];
      return readdirSync(path).map((name) => join(path, name));
    })
    .sort();
}

/** `Name <mail> (url)` and `{ name }` alike, as the name alone. */
function authorName(/** @type {unknown} */ author) {
  const text =
    typeof author === 'string'
      ? author
      : /** @type {{ name?: unknown } | null | undefined} */ (author)?.name;
  return typeof text === 'string' ? text.replace(/\s*[<(].*$/, '').trim() : '';
}

/**
 * @typedef {{ id: string, name: string, version: string, license: string | undefined,
 *   authors: string[], dir: string, licenseFile: string | undefined }} Package
 */

/**
 * The shipped npm packages, found where pnpm unpacked them.
 * @param {string[]} ids
 * @returns {Package[]}
 */
function npmPackages(ids) {
  const store = join(root, 'node_modules/.pnpm');
  /** @type {Map<string, Package>} */
  const found = new Map();
  for (const folder of readdirSync(store).sort()) {
    const modules = join(store, folder, 'node_modules');
    if (!existsSync(modules)) continue;
    const names = readdirSync(modules).flatMap((name) =>
      name.startsWith('@')
        ? readdirSync(join(modules, name)).map((child) => `${name}/${child}`)
        : [name],
    );
    for (const name of names) {
      const dir = join(modules, name);
      // A package's own folder is real; its dependencies beside it are links.
      if (!lstatSync(dir).isDirectory() || !existsSync(join(dir, 'package.json'))) continue;
      const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      const id = `${String(json.name)}@${String(json.version)}`;
      const license =
        json.license?.type ??
        json.license ??
        json.licenses?.map((/** @type {{ type: string }} */ one) => one.type).join(' OR ');
      const authors = [json.author, ...(json.contributors ?? [])].map(authorName).filter(Boolean);
      const named = /^SEE LICENSE IN (.+)$/i.exec(String(license))?.[1];
      found.set(id, {
        id,
        name: json.name,
        version: json.version,
        license: typeof license === 'string' && license !== '' ? license : undefined,
        authors,
        dir,
        licenseFile: named && existsSync(join(dir, named)) ? named : undefined,
      });
    }
  }
  return ids.map((id) => {
    const one = found.get(id);
    if (!one)
      throw new Error(
        `${id} is not installed here; run pnpm install --frozen-lockfile --os=darwin --cpu=arm64`,
      );
    return one;
  });
}

/**
 * The crates cargo builds for the app on an Apple Silicon Mac. Cargo.lock also locks the crates of
 * other platforms, which are not in the app.
 * @returns {Package[]}
 */
function rustCrates() {
  const output = execFileSync(
    process.env['CARGO'] ?? 'cargo',
    [
      'metadata',
      '--locked',
      '--format-version',
      '1',
      '--filter-platform',
      'aarch64-apple-darwin',
      '--manifest-path',
      join(root, CARGO_DIR, 'Cargo.toml'),
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const metadata = JSON.parse(output);
  const built = new Set(
    metadata.resolve.nodes.map((/** @type {{ id: string }} */ node) => node.id),
  );
  return metadata.packages
    .filter((/** @type {any} */ crate) => crate.source !== null && built.has(crate.id))
    .map((/** @type {any} */ crate) => ({
      id: `${crate.name}@${crate.version}`,
      name: crate.name,
      version: crate.version,
      license: crate.license ?? (crate.license_file ? 'see the license text' : undefined),
      authors: crate.authors.map(authorName).filter(Boolean),
      dir: dirname(crate.manifest_path),
      licenseFile: crate.license_file ?? undefined,
    }))
    .sort((/** @type {Package} */ a, /** @type {Package} */ b) => (a.id < b.id ? -1 : 1));
}

/** The license texts, each distinct one numbered once in the order it is first used. */
function textStore() {
  /** @type {Map<string, { number: number, body: string }>} */
  const texts = new Map();
  return {
    add(/** @type {string} */ body) {
      const key = createHash('sha256').update(body.replace(/\s+/g, ' ').trim()).digest('hex');
      const known = texts.get(key) ?? { number: texts.size + 1, body };
      texts.set(key, known);
      return known.number;
    },
    print() {
      return [...texts.values()].map(
        ({ number, body }) => `---- [${String(number)}] ----\n\n${body}`,
      );
    },
  };
}

/**
 * A license text without its copyright lines, so that packages under one license share it. A text
 * with copyright lines in more than one place is several licenses in one file, where each line
 * belongs to its part, and is kept whole.
 */
function sharedText(/** @type {string} */ text) {
  const lines = text.split('\n');
  const stated = lines.flatMap((line, index) => (COPYRIGHT_LINE.test(line) ? [index] : []));
  const oneBlock = lines
    .slice(stated[0], stated.at(-1))
    .every((line) => /^\s*(?:all rights reserved\.?)?$/i.test(line) || COPYRIGHT_LINE.test(line));
  if (stated.length > 0 && !oneBlock) return text;
  const body = lines
    .filter((line) => !COPYRIGHT_LINE.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
  return body === '' ? text : body;
}

/**
 * A package's entry: its license, its copyright lines and the numbers of its texts.
 * @param {Package} one
 * @param {ReturnType<typeof textStore>} texts
 */
function entry(one, texts) {
  const files = textFiles(one.dir);
  const isTerms = (/** @type {string} */ path) => !NOTICE_FILE.test(basename(path));
  // The file a manifest names stands in where the package has no license file of its own.
  if (one.licenseFile && !files.some(isTerms)) files.push(join(one.dir, one.licenseFile));
  /** @type {Set<string>} */
  const copyright = new Set();
  /** @type {Set<number>} */
  const numbers = new Set();
  let terms = false;
  for (const path of files) {
    const text = textOf(path);
    if (path.endsWith('.spdx')) {
      const holder = /^PackageCopyrightText:\s*(.+)$/m.exec(text)?.[1];
      if (holder) copyright.add(`Copyright ${holder.replace(/^(?:<text>)?Copyright\s*/i, '')}`);
      continue;
    }
    if (isTerms(path)) terms = true;
    // Notices, and the terms of a license of the package's own, are passed on whole.
    if (!isTerms(path) || one.licenseFile) {
      numbers.add(texts.add(text));
      continue;
    }
    for (const line of text.split('\n')) {
      if (COPYRIGHT_LINE.test(line)) copyright.add(line.trim().replace(/^[#*>]\s*/, ''));
    }
    numbers.add(texts.add(sharedText(text)));
  }
  if (!terms) {
    if (!one.license) throw new Error(`${one.id} has no license file and declares no license`);
    numbers.add(texts.add(standardText(one)));
  }
  const holders =
    copyright.size > 0
      ? [...copyright]
      : one.authors.length > 0
        ? [`Authors: ${[...new Set(one.authors)].join(', ')}`]
        : [];
  return [
    `${one.name} ${one.version} (${one.license?.replace(/^\((.*)\)$/, '$1') ?? 'see the license text'})`,
    ...holders.map((line) => `  ${line}`),
    `  License text: ${[...numbers].map((number) => `[${String(number)}]`).join(' ')}`,
  ].join('\n');
}

/**
 * The text of a license for a package that ships none: of an `A OR B` choice, the first license
 * 10db has the text of.
 * @param {Package} one
 */
function standardText(one) {
  for (const id of String(one.license).split(/\s+OR\s+|\s*\/\s*/)) {
    const name = id.replace(/[()]/g, '').trim();
    const path = join(root, 'scripts/license-texts', `${name}.txt`);
    if (existsSync(path)) return textOf(path);
  }
  throw new Error(
    `${one.id} has no license file; add the text of ${String(one.license)} to scripts/license-texts/`,
  );
}

function write() {
  const { npm, rust, line } = dependencySets();
  const texts = textStore();
  /** @type {string[]} */
  const problems = [];
  const entries = (/** @type {Package[]} */ list) =>
    list.flatMap((one) => {
      try {
        return [entry(one, texts)];
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
        return [];
      }
    });
  const packages = entries(npmPackages(npm.ids));
  const crates = entries(rustCrates());
  // Every problem at once, and no file: a notices file never leaves a package out.
  if (problems.length > 0) throw new Error(`${NOTICES} not written:\n${problems.join('\n')}`);
  const rule = '='.repeat(80);
  const section = (/** @type {string} */ title) => `${rule}\n${title}\n${rule}`;
  const parts = [
    [
      'Third-party notices for 10db',
      '',
      "10db's desktop app and daemon include the npm packages and Rust crates below, each under its",
      'own license. Under each are its copyright lines and the numbers of its license texts, which',
      'follow the lists. The Rust crates are those built for Apple Silicon Macs.',
      '',
      'Generated by `node scripts/notices.mjs`; do not edit.',
      line,
    ].join('\n'),
    section(`npm packages (${String(packages.length)})`),
    ...packages,
    section(`Rust crates (${String(crates.length)})`),
    ...crates,
    section('License texts'),
    ...texts.print(),
  ];
  const output = `${parts.join('\n\n')}\n`;
  writeFileSync(join(root, NOTICES), output);
  console.log(
    `${NOTICES}: ${String(packages.length)} of ${String(npm.ids.length)} npm packages, ${String(crates.length)} Rust crates (Cargo.lock locks ${String(rust.ids.length)} for all platforms), ${String(Buffer.byteLength(output))} bytes`,
  );
}

if (process.argv.includes('--check')) check();
else write();
