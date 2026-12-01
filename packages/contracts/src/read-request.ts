import { z } from 'zod';

// A session that needs a folder outside its copy asks for it through `request_read`: 10db shows the
// builder the Read card a Claude lane's Read tool raises, and Allow for project stores the same project
// Read rule, which every later session's sandbox opens. A ChatGPT/Codex session reads with shell
// commands, which raise no card when the sandbox refuses them, so this is how it asks.

/** The tool a session asks the builder to read a folder outside its copy through. */
export const REQUEST_READ_TOOL = 'request_read';

export const RequestReadInput = z.object({
  path: z
    .string()
    .min(1)
    .max(4096)
    .describe(
      'The absolute path (or ~/ path) of the folder or file outside your copy you need to read. Ask for the folder that holds what you need.',
    ),
  why: z
    .string()
    .min(1)
    .max(300)
    .describe('One line the builder reads on the card: what you need it for.'),
});
export type RequestReadInput = z.infer<typeof RequestReadInput>;

export const REQUEST_READ_DESCRIPTION =
  "Asks the builder to let this project's sessions read a folder outside your copy. 10db shows the builder one Read card; if they allow it for the project, every later session of the project reads everything under it. This session doesn't gain it and must not wait: carry on without it and say in your handoff what it held up. Protected paths, other sessions' copies and secrets are refused with no card.";
