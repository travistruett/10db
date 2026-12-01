import { REQUEST_READ_DESCRIPTION, REQUEST_READ_TOOL, RequestReadInput } from '@10db/contracts';
import type { ReadRequest } from '../inbox';

// A session that needs a folder outside its copy names it here, and 10db shows the builder the Read
// card; the session is answered at once and never waits on it.

/** The tool as the lane and chat endpoints register it. */
export function requestReadTool(readRequest: ReadRequest): {
  readonly name: string;
  readonly description: string;
  readonly schema: typeof RequestReadInput;
  run(input: unknown): Promise<string>;
} {
  return {
    name: REQUEST_READ_TOOL,
    description: REQUEST_READ_DESCRIPTION,
    schema: RequestReadInput,
    run: (input) => Promise.resolve(readRequest(RequestReadInput.parse(input))),
  };
}
