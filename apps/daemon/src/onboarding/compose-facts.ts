import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// What a compose file says that Notice records: its stack name, each service's published ports and
// profiles, and the volumes that outlive a copy. Pure; the file is the repository's text, so its shape is checked.

export interface ComposeFact {
  readonly name: string | null;
  readonly services: readonly {
    readonly name: string;
    readonly ports: readonly number[];
    readonly profiles: readonly string[];
  }[];
  /** Volumes that outlive a copy: `external: true` or a fixed `name:`. */
  readonly sharedVolumes: readonly string[];
  /** The shared volumes compose still deletes with a stack's own: a fixed `name:` and not external. */
  readonly deletableVolumes: readonly { readonly key: string; readonly name: string }[];
  /** The keys of the volumes this file names for the copy, as a copy's override of the project's file does. */
  readonly copyVolumes: readonly string[];
  /** It takes in other compose files, whose volumes this fact does not hold. */
  readonly includes: boolean;
}

// Every field is read as tolerantly as compose does: an empty `volumes:` or an odd `profiles` entry loses that
// field, never the file, since a file lost whole is a stack name Notice never saw.
const Service = z
  .looseObject({
    ports: z.array(z.unknown()).catch([]).optional(),
    profiles: z.array(z.unknown()).catch([]).optional(),
  })
  .nullable()
  .catch(null);

const ComposeFile = z.looseObject({
  name: z.string().catch('').optional(),
  services: z.record(z.string(), Service).catch({}).optional(),
  volumes: z.record(z.string(), z.unknown()).catch({}).optional(),
  include: z.unknown().optional(),
});

const Volume = z.looseObject({ external: z.unknown().optional(), name: z.string().optional() });

/** `${PORT:-8080}` and `8080` as 8080; any other text is no fixed port. */
function portNumber(text: string): number | null {
  const fallback = /^\$\{[^}:]*:?-(\d+)\}$/.exec(text);
  const digits = fallback?.[1] ?? text;
  return /^\d{1,5}$/.test(digits) ? Number(digits) : null;
}

/** The host port a `ports` entry publishes; null when it leaves the host port to Docker or is a range. */
function publishedPort(entry: unknown): number | null {
  if (typeof entry === 'string') {
    // A colon inside `${PORT:-8080}` belongs to its variable, not to the entry.
    const parts = entry.split('/', 1)[0]?.match(/(?:\$\{[^}]*\}|[^:])+/g) ?? [];
    const host = parts.length >= 2 ? parts[parts.length - 2] : undefined;
    return host === undefined ? null : portNumber(host);
  }
  const parsed = z
    .looseObject({ published: z.union([z.string(), z.number()]).optional() })
    .safeParse(entry);
  const published = parsed.success ? parsed.data.published : undefined;
  return published === undefined ? null : portNumber(String(published));
}

/** A volume name built from one of 10db's variables, or from the stack's own name, is the copy's own, not shared. */
const COPY_OWN = /(?<!\$)\$\{?(?:TENDB_|COMPOSE_PROJECT_NAME\b)/;

function parsed(text: string): z.infer<typeof ComposeFile> | null {
  try {
    const result = ComposeFile.safeParse(parseYaml(text, { merge: true }));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** The compose file's facts; null when it is not YAML of a compose file's shape. */
export function composeFact(text: string): ComposeFact | null {
  const file = parsed(text);
  if (file === null) return null;
  const named = Object.entries(file.volumes ?? {}).flatMap(([key, value]) => {
    const volume = Volume.safeParse(value);
    if (!volume.success) return [];
    const external = volume.data.external !== undefined && volume.data.external !== false;
    const fixed = volume.data.name;
    if (!external && fixed === undefined) return [];
    const name = fixed ?? key;
    return [{ key, name, external, copyOwn: COPY_OWN.test(name) }];
  });
  const shared = named.filter((v) => !v.copyOwn);
  return {
    name: file.name === undefined || file.name === '' ? null : file.name,
    services: Object.entries(file.services ?? {}).map(([name, service]) => ({
      name,
      ports: (service?.ports ?? []).flatMap((p) => publishedPort(p) ?? []),
      profiles: (service?.profiles ?? []).filter((p): p is string => typeof p === 'string'),
    })),
    sharedVolumes: shared.map((v) => v.name),
    deletableVolumes: shared.filter((v) => !v.external).map(({ key, name }) => ({ key, name })),
    copyVolumes: named.filter((v) => v.copyOwn).map((v) => v.key),
    includes: file.include != null,
  };
}

/**
 * The stack name a compose file's text gives, read line by line so a file that is not valid YAML or too odd
 * for `composeFact` still yields its top-level `name:` (quoted or not, with a space before the colon).
 */
export function composeNameIn(text: string): string | null {
  const found = /^["']?name["']?[ \t]*:[ \t]*["']?([^\s"'#,]+)/m.exec(text);
  const value = found?.[1];
  if (value === undefined) return null;
  // `${VAR:-amps}` is one name, whole; a flow-style `{name: shop}` closes with a brace that is not part of it.
  return value.includes('${') ? value : value.replace(/}+$/, '');
}

/** Every value `COMPOSE_PROJECT_NAME` is set to in a text, in a file, a Makefile, a recipe or a script. */
export function projectNamesIn(text: string): string[] {
  return [...text.matchAll(/\bCOMPOSE_PROJECT_NAME[ \t]*[:?]?=[ \t]*["']?([^\s"';]+)/g)].flatMap(
    (m) => m[1] ?? [],
  );
}
