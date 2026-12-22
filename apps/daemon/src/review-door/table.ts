import { GuestBrowserHost, LinkRoute, ReviewLabel } from '@10db/contracts';
import { z } from 'zod';

/** The table's file name in the door's folder; the daemon replaces it whole, by rename. */
export const TABLE_FILE = 'table.json';

/** The picker's script in the door's folder, which the daemon puts there before each start. */
export const PICKER_FILE = 'picker.js';

/** Only Live and Draining generations are in the table; a Held one never is. */
export const GenerationState = { Live: 'live', Draining: 'draining' } as const;
export type GenerationState = (typeof GenerationState)[keyof typeof GenerationState];

/** `app`: the guest build lets the shell frame it. `rewrite`: the door sets the framing headers. */
export const Framing = { App: 'app', Rewrite: 'rewrite' } as const;
export type Framing = (typeof Framing)[keyof typeof Framing];

/** `inject`: the door adds the picker's script tag to the app's pages. `off`: it leaves them alone. */
export const PickerRule = { Inject: 'inject', Off: 'off' } as const;
export type PickerRule = (typeof PickerRule)[keyof typeof PickerRule];

/** Whether a request for a service-worker script reaches the app. */
export const ServiceWorkerRule = { Refuse: 'refuse', Allow: 'allow' } as const;
export type ServiceWorkerRule = (typeof ServiceWorkerRule)[keyof typeof ServiceWorkerRule];

/** The two addresses a program on this Mac listens at when only this Mac may reach it. */
export const LoopbackAddress = { V4: '127.0.0.1', V6: '::1' } as const;
export type LoopbackAddress = (typeof LoopbackAddress)[keyof typeof LoopbackAddress];

export interface DoorGeneration {
  number: number;
  state: GenerationState;
  /** The app's loopback address and port: the only place a request for this generation goes. */
  address: LoopbackAddress;
  port: number;
  /** The `Host` the app is sent. */
  host: string;
  /** Where `open` sends the reviewer: a path on the app's host. */
  route: string;
  /** `Set-Cookie` values `open` sends as given; host-only, so no `Domain`. */
  cookies: string[];
  /** The real path of the copy the app runs in: the only folder of this Mac a request may name. */
  folder: string;
}

export interface DoorLink {
  label: ReviewLabel;
  epoch: number;
  expiresAt: string;
  /** What the link may still send, in answer bytes, counted from `quotaFrom`. */
  quotaBytesLeft: number;
  /** ISO time: the door counts a label's bytes from zero whenever this changes. */
  quotaFrom: string;
  /** The review shell's origin, which `framing: rewrite` lets frame the app. */
  shellOrigin: string;
  /** The app's origin in the reviewer's browser, which the app is told is its own. */
  appOrigin: string;
  adapter: { framing: Framing; serviceWorker: ServiceWorkerRule; picker: PickerRule };
  /** Hosts the reviewer's browser may load from and call, beside the app's own origin. */
  browserHosts: string[];
  generations: DoorGeneration[];
}

export interface DoorTable {
  v: 1;
  version: number;
  links: DoorLink[];
}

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
  state: z.enum([GenerationState.Live, GenerationState.Draining]),
  address: z.enum(LoopbackAddress),
  port: z.int().min(1).max(65_535),
  host: z
    .string()
    .max(260)
    .regex(/^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]{1,5})?$/),
  // `open` sends it as `Location`: the contracts' one rule keeps it on the app's host.
  route: LinkRoute,
  cookies: DoorCookies,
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
  quotaBytesLeft: z.int().nonnegative(),
  quotaFrom: z.iso.datetime(),
  // It goes into a CSP header, so it holds no space, comma or semicolon.
  shellOrigin: HttpOrigin,
  appOrigin: HttpOrigin,
  adapter: z.strictObject({
    framing: z.enum([Framing.App, Framing.Rewrite]),
    serviceWorker: z.enum([ServiceWorkerRule.Refuse, ServiceWorkerRule.Allow]),
    picker: z.enum([PickerRule.Inject, PickerRule.Off]),
  }),
  // Each goes into a policy header: the contracts' host rule holds no space, comma, semicolon or quote.
  browserHosts: z.array(GuestBrowserHost).max(100),
  generations: z
    .array(Generation)
    .refine(
      (generations) => new Set(generations.map((g) => g.number)).size === generations.length,
      'a generation is in a link once',
    ),
});

/** What the door may forward to, written by the daemon and read from disk by the door. */
export const DoorTable: z.ZodType<DoorTable> = z.strictObject({
  v: z.literal(1),
  version: z.int().nonnegative(),
  links: z
    .array(Link)
    .refine(
      (links) => new Set(links.map((link) => link.label)).size === links.length,
      'a label is in the table once',
    ),
});
