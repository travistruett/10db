import { z } from 'zod';

/** The files a session spec's project starts with, for an @ mention to find. */
export const FILES: Readonly<Record<string, string>> = {
  'src/login.ts': 'export const login = () => null;\n',
  'docs/a b.md': '# Notes\n',
};

export const Tasks = z.array(z.looseObject({ id: z.string(), title: z.string() }));
export const Workstreams = z.array(z.looseObject({ id: z.string(), projectId: z.string() }));
