import { z } from 'zod';

/**
 * The fields of a `package.json` that decide how a web package is served: its scripts, the package manager
 * it names and its workspaces. Read from repository files, so a field of another shape fails the parse.
 */
export const PackageJsonFields = z.looseObject({
  scripts: z.record(z.string(), z.string()).optional(),
  packageManager: z.string().optional(),
  workspaces: z
    .union([z.array(z.string()), z.looseObject({ packages: z.array(z.string()).optional() })])
    .optional(),
});
export type PackageJsonFields = z.infer<typeof PackageJsonFields>;
