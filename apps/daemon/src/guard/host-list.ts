import { z } from 'zod';

const HostList = z.looseObject({ allowed_domains: z.array(z.unknown()).min(1) });

/** The entries a command's `allowed_domains` names, as the agent wrote them; none without a list. */
export function hostListOf(input: unknown): readonly unknown[] {
  return HostList.safeParse(input).data?.allowed_domains ?? [];
}

const BRACKETED = /^(\[[^\]]*\])(?::\d+)?$/;
const WITH_PORT = /^([^:]*):\d+$/;

/**
 * The host an `allowed_domains` entry names, as a network rule stores it: lowercase, without the port
 * Claude Code lets it carry. An unbracketed IPv6 address has no port. Null for anything but text.
 */
export function listedHostName(entry: unknown): string | null {
  if (typeof entry !== 'string') return null;
  const host = entry.trim().toLowerCase();
  return (BRACKETED.exec(host) ?? WITH_PORT.exec(host))?.[1] ?? host;
}
