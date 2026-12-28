import { z } from 'zod';

/** The files a session spec's project starts with, for an @ mention to find. */
export const FILES: Readonly<Record<string, string>> = {
  'src/login.ts': 'export const login = () => null;\n',
  'docs/a b.md': '# Notes\n',
};

/** A real 1×1 PNG: the daemon reads the bytes, not the name. */
export const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

export const Tasks = z.array(z.looseObject({ id: z.string(), title: z.string() }));
export const Workstreams = z.array(z.looseObject({ id: z.string(), projectId: z.string() }));
