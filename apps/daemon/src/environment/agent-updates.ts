import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { outboundFetch } from '../outbound';
import { agentRelease, AgentTool, registryDoc, type AgentPin } from './agent-pins';

/**
 * How 10db moves an agent CLI within a major by itself: a later minor or patch release on npm is
 * fetched, checked against the checksum the registry records for its download, run, tried on an
 * account, and then used for new sessions. A new major waits for a reviewed pin (`agent-pins.ts`).
 */

const triple = (version: string): [number, number, number] | null => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};

/** Whether `candidate` is a later release than `base`. A pre-release, or anything unreadable, is not. */
export function isNewerRelease(candidate: string, base: string): boolean {
  const a = triple(candidate);
  const b = triple(base);
  if (a === null || b === null) return false;
  for (const [i, part] of a.entries()) {
    const other = b[i] ?? 0;
    if (part !== other) return part > other;
  }
  return false;
}

/** The first number of a release: what a reviewed pin fixes. Codex's 0.x minors share major 0. */
export function majorOf(version: string): number | null {
  return triple(version)?.[0] ?? null;
}

export const UpdateDecision = { Adopt: 'adopt', NewerMajor: 'newer_major', None: 'none' } as const;
export type UpdateDecision = (typeof UpdateDecision)[keyof typeof UpdateDecision];

export interface UpdateFacts {
  /** The release new sessions run on now. */
  readonly running: string;
  /** The reviewed pin in the repository. */
  readonly pin: string;
  /** npm's newest release, when it has answered. */
  readonly latest: string | null;
  /** A release that failed its checks; it is not tried again until the builder asks. */
  readonly setAside: string | null;
  /** A release CI's live test failed (`agent-checks.ts`); it waits until a later run passes it. */
  readonly held: string | null;
}

/** What to do about npm's newest release. */
export function decideUpdate(facts: UpdateFacts): {
  readonly kind: UpdateDecision;
  readonly version: string | null;
} {
  const { latest } = facts;
  if (latest === null || !isNewerRelease(latest, facts.running))
    return { kind: UpdateDecision.None, version: null };
  if (majorOf(latest) !== majorOf(facts.pin))
    return { kind: UpdateDecision.NewerMajor, version: latest };
  if (latest === facts.setAside || latest === facts.held)
    return { kind: UpdateDecision.None, version: null };
  return { kind: UpdateDecision.Adopt, version: latest };
}

/**
 * The release new sessions run on: an adopted one only while it shares the pin's major and is newer
 * than the pin, so a reviewed bump in a 10db update always wins over what was adopted before it.
 */
export function effectiveRelease(
  pin: AgentPin,
  adopted: { readonly version: string; readonly sha512: string } | null,
): AgentPin {
  if (
    adopted === null ||
    majorOf(adopted.version) !== majorOf(pin.version) ||
    !isNewerRelease(adopted.version, pin.version)
  )
    return pin;
  return agentRelease(pin.tool, adopted.version, adopted.sha512);
}

const Release = z.object({ version: z.string(), sha512: z.string() });

const ToolUpdates = z.object({
  /**
   * The release adopted by itself and when; null runs the pin. Until a session on it goes well (`proven`),
   * the sessions it crashed are counted, so a restart does not forget them.
   */
  adopted: Release.extend({
    at: z.string(),
    proven: z.boolean().default(false),
    crashes: z.number().int().min(0).default(0),
  })
    .nullable()
    .default(null),
  /** The copy that ran before the adopted one, kept to go back to. */
  fallback: Release.nullable().default(null),
  /** A release that failed its checks or kept crashing sessions, and why. */
  setAside: z
    .object({ version: z.string(), reason: z.string(), at: z.string() })
    .nullable()
    .default(null),
});
export type ToolUpdates = z.infer<typeof ToolUpdates>;

const UpdatesFile = z.partialRecord(z.enum(AgentTool), ToolUpdates);
export type AgentUpdates = Partial<Record<AgentTool, ToolUpdates>>;

export const NO_UPDATES: ToolUpdates = { adopted: null, fallback: null, setAside: null };

/** Where the adopted releases are recorded, beside the copies themselves. */
export function updatesFile(dataDir: string): string {
  return join(dataDir, 'tools', 'adopted.json');
}

/** The recorded state; a missing or unreadable file is no adoption at all, so the pins run. */
export function readUpdates(dataDir: string): AgentUpdates {
  try {
    return UpdatesFile.parse(JSON.parse(readFileSync(updatesFile(dataDir), 'utf8')));
  } catch {
    return {};
  }
}

/** Writes the state through a temporary file and one rename, so a crash leaves the old or the new. */
export async function writeUpdates(dataDir: string, updates: AgentUpdates): Promise<void> {
  const file = updatesFile(dataDir);
  await mkdir(join(dataDir, 'tools'), { recursive: true, mode: 0o755 });
  const temp = `${file}.${randomBytes(6).toString('hex')}`;
  try {
    await writeFile(temp, `${JSON.stringify(updates, null, 2)}\n`, { mode: 0o644 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * The registry answered, and what it said can't be used: another version, or no sha512. Any other failure
 * of the read (no network, a timeout, a document not published yet) says nothing about the release.
 */
export class RegistryDocumentError extends Error {
  override readonly name = 'RegistryDocumentError';
}

/**
 * The checksum npm records for a release's darwin-arm64 download, read over TLS from the registry. Throws a
 * `RegistryDocumentError` for a document that was read and can't be used, and anything else when it
 * could not be read.
 */
export type FetchIntegrity = (tool: AgentTool, version: string) => Promise<string>;

const INTEGRITY_TIMEOUT_MS = 15_000;
/** npm's form of a sha512: `sha512-` and the base64 digest, which is what a copy's download is checked against. */
const SHA512_INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;

const RegistryDoc = z.object({
  version: z.string(),
  dist: z.object({ integrity: z.string() }),
});

export const fetchRegistryIntegrity: FetchIntegrity = async (tool, version) => {
  const doc = registryDoc(tool, version);
  const response = await outboundFetch(doc.url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(INTEGRITY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${doc.url} answered ${String(response.status)}`);
  const parsed = RegistryDoc.safeParse(await response.json());
  if (!parsed.success)
    throw new RegistryDocumentError(`${doc.url} is not a registry document 10db can read`);
  if (parsed.data.version !== doc.version)
    throw new RegistryDocumentError(
      `${doc.url} describes ${parsed.data.version}, not ${doc.version}`,
    );
  if (!SHA512_INTEGRITY.test(parsed.data.dist.integrity))
    throw new RegistryDocumentError(`${doc.url} records no sha512 checksum for its download`);
  return parsed.data.dist.integrity;
};
