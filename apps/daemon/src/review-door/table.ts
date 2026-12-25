import { GuestAdapter, GuestBrowserHost, LinkRoute, ReviewLabel } from '@10db/contracts';
import { z } from 'zod';

/** The table's file name in the door's folder; the daemon replaces it whole, by rename. */
export const TABLE_FILE = 'table.json';

/** The picker's script in the door's folder, which the daemon puts there before each start. */
export const PICKER_FILE = 'picker.js';

/** The two addresses a program on this Mac listens at when only this Mac may reach it. */
export const LoopbackAddress = { V4: '127.0.0.1', V6: '::1' } as const;
export type LoopbackAddress = (typeof LoopbackAddress)[keyof typeof LoopbackAddress];

/** A `Set-Cookie` value: printable, named, and with no `Domain`, so it stays on the app's host. */
const HostOnlyCookie = z
  .string()
  .max(4096)
  .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+=[\x20-\x7e]*$/, 'expected a Set-Cookie value')
  .refine((value) => !/;\s*domain\s*=/i.test(value), 'a cookie the door sets is host-only');

/** The cookies `open` sends for one generation: the door's cookie rule alone, for a writer to check first. */
export const DoorCookies = z.array(HostOnlyCookie).max(32);

const Generation = z.strictObject({
  number: z.int().min(1),
  // The app's loopback address and port: the only place a request for this generation goes.
  address: z.enum(LoopbackAddress),
  port: z.int().min(1).max(65_535),
  // The `Host` the app is sent.
  host: z
    .string()
    .max(260)
    .regex(/^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]{1,5})?$/),
  // Where `open` sends the reviewer, as `Location`: the contracts' one rule keeps it on the app's host.
  route: LinkRoute,
  // `Set-Cookie` values `open` sends as given; host-only, so no `Domain`.
  cookies: DoorCookies,
  // The real path of the copy the app runs in: the only folder of this Mac a request may name.
  folder: z
    .string()
    .max(4_096)
    .regex(/^\/[^/]/, 'expected an absolute path'),
});

const HttpOrigin = z.string().regex(/^https?:\/\/[a-z0-9.-]+(:[0-9]{1,5})?$/);

const Link = z.strictObject({
  label: ReviewLabel,
  epoch: z.int().nonnegative(),
  expiresAt: z.iso.datetime(),
  // What the link may still send, in answer bytes, counted from `quotaFrom`.
  quotaBytesLeft: z.int().nonnegative(),
  // ISO time: the door counts a label's bytes from zero whenever this changes.
  quotaFrom: z.iso.datetime(),
  // The review shell's origin, which `framing: rewrite` lets frame the app. It goes into a CSP header,
  // so it holds no space, comma or semicolon.
  shellOrigin: HttpOrigin,
  // The app's origin in the reviewer's browser, which the app is told is its own.
  appOrigin: HttpOrigin,
  adapter: GuestAdapter.omit({ data: true }),
  // Hosts the reviewer's browser may load from and call, beside the app's own origin. Each goes into a
  // policy header: the contracts' host rule holds no space, comma, semicolon or quote.
  browserHosts: z.array(GuestBrowserHost).max(100),
  generations: z
    .array(Generation)
    .refine(
      (generations) => new Set(generations.map((g) => g.number)).size === generations.length,
      'a generation is in a link once',
    ),
});

/** What the door may forward to, written by the daemon and read from disk by the door. */
export const DoorTable = z.strictObject({
  v: z.literal(1),
  version: z.int().nonnegative(),
  links: z
    .array(Link)
    .refine(
      (links) => new Set(links.map((link) => link.label)).size === links.length,
      'a label is in the table once',
    ),
});

export type DoorGeneration = z.infer<typeof Generation>;
export type DoorLink = z.infer<typeof Link>;
export type DoorTable = z.infer<typeof DoorTable>;
