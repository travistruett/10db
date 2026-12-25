import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

/**
 * One answer of the fake model: JavaScript for Codex's code-mode `exec` tool, which calls tools such
 * as `tools.exec_command({ cmd })` and `tools.apply_patch(patch)` and reports with `text(...)`, or a
 * message that ends the turn.
 */
export type FakeStep =
  | { readonly js: string }
  | { readonly say: string }
  /** A raw response item, such as a hosted tool's `web_search_call`, and the message that follows it in the same response. */
  | { readonly item: Readonly<Record<string, unknown>>; readonly say?: string };

/** What the model was sent in one request for a script. */
export interface FakeRequest {
  /** The text of every user message in the input, the whole thread's. */
  readonly userTexts: readonly string[];
  /** The request's `instructions` and the text of every developer message in its input. */
  readonly developerTexts: readonly string[];
  /** How many pictures the user messages of the input carry, the whole thread's. */
  readonly images: number;
  /**
   * How many pictures the tool call outputs after the script's prompt carry (`input_image` parts of a
   * `function_call_output` or `custom_tool_call_output` whose `output` is a content list), in order.
   */
  readonly outputImages: number;
  /** The text each `exec` call returned since the script's prompt, in order. */
  readonly outputs: readonly string[];
  /**
   * Every tool the request offers the model, in its `tools` or an `additional_tools` input item, by
   * name (a hosted tool by its type), a namespace's as `namespace.tool`, sorted.
   */
  readonly tools: readonly string[];
  /** The tools code mode's `exec` names for its scripts (`tools.<name>`), sorted. */
  readonly execTools: readonly string[];
}

/** A stand-in for the Responses API that a Codex `model_providers` entry points at. */
export interface FakeResponses {
  /** The provider's `base_url`. */
  readonly baseUrl: string;
  /** Holds `steps` and returns the prompt that plays them: each request answers with the next step. */
  script(steps: readonly FakeStep[]): string;
  /** The latest request for the script `prompt` plays, once one came. */
  lastRequest(prompt: string): FakeRequest | undefined;
  close(): Promise<void>;
}

const MARKER = /FAKE-STEPS:([0-9a-f-]{36})/;

const Content = z.union([
  z.string(),
  z.array(z.looseObject({ type: z.string().optional(), text: z.string().optional() })),
]);

/** The pictures in a message's content: its `input_image` parts. */
function imagesOf(content: z.infer<typeof Content> | undefined): number {
  if (content === undefined || typeof content === 'string') return 0;
  return content.filter((part) => part.type === 'input_image').length;
}
const InputItem = z.looseObject({
  type: z.string().optional(),
  role: z.string().optional(),
  content: Content.optional(),
  output: Content.optional(),
});
interface Tool {
  readonly type?: string | undefined;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly tools?: readonly Tool[] | undefined;
}
const Tool: z.ZodType<Tool> = z.lazy(() =>
  z.looseObject({
    type: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    tools: z.array(Tool).optional(),
  }),
);
const ResponsesBody = z.looseObject({
  instructions: z.string().optional(),
  input: z.array(InputItem).default([]),
  tools: z.array(Tool).default([]),
});
/** The input item Codex offers its tools in, beside or instead of the body's `tools`. */
const ToolsItem = z.looseObject({ type: z.literal('additional_tools'), tools: z.array(Tool) });
type InputItem = z.infer<typeof InputItem>;

/** Each tool with its name, or its type when it has none; a namespace's tools under its name. */
function namedTools(tools: readonly Tool[], under = ''): { name: string; tool: Tool }[] {
  return tools.flatMap((tool) => {
    const name = `${under}${tool.name ?? tool.type ?? '?'}`;
    return tool.type === 'namespace' ? namedTools(tool.tools ?? [], `${name}.`) : [{ name, tool }];
  });
}

/** The nested tools code mode's `exec` describes, one ``### `name` `` heading each. */
function execToolsOf(tools: readonly Tool[]): string[] {
  const exec = tools.find((tool) => tool.name === 'exec');
  return [...(exec?.description ?? '').matchAll(/^### `([A-Za-z0-9_]+)`/gm)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

function textOf(content: z.infer<typeof Content> | undefined): string {
  if (content === undefined) return '';
  if (typeof content === 'string') return content;
  return content.map((part) => part.text ?? '').join('\n');
}

const isUserMessage = (item: InputItem): boolean =>
  (item.type === undefined || item.type === 'message') && item.role === 'user';

const isDeveloperMessage = (item: InputItem): boolean =>
  (item.type === undefined || item.type === 'message') && item.role === 'developer';

const isCallOutput = (item: InputItem): boolean => item.type?.endsWith('_call_output') === true;

/** The SSE stream of one response: the step's item (a message in pieces), then a completion with token usage. */
function answer(res: ServerResponse, step: FakeStep, n: number): void {
  const send = (event: Record<string, unknown> & { readonly type: string }): void => {
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const id = `resp_${String(n)}`;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send({ type: 'response.created', response: { id } });
  if ('item' in step) {
    send({ type: 'response.output_item.added', output_index: 0, item: step.item });
    send({ type: 'response.output_item.done', output_index: 0, item: step.item });
    if (step.say !== undefined) {
      const message = {
        type: 'message',
        role: 'assistant',
        id: `msg_${String(n)}`,
        content: [{ type: 'output_text', text: step.say }],
      };
      send({
        type: 'response.output_item.added',
        output_index: 1,
        item: { ...message, content: [] },
      });
      send({ type: 'response.output_item.done', output_index: 1, item: message });
    }
    send({
      type: 'response.completed',
      response: { id, usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } },
    });
    res.end();
    return;
  }
  const item =
    'js' in step
      ? {
          type: 'custom_tool_call',
          id: `ctc_${String(n)}`,
          call_id: `call_${String(n)}`,
          name: 'exec',
          input: step.js,
        }
      : {
          type: 'message',
          role: 'assistant',
          id: `msg_${String(n)}`,
          content: [{ type: 'output_text', text: step.say }],
        };
  if (!('js' in step)) {
    // A message streams as the Responses API sends it: the item, its text in two pieces, then the item done.
    send({ type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } });
    const half = Math.floor(step.say.length / 2);
    for (const delta of [step.say.slice(0, half), step.say.slice(half)])
      if (delta !== '')
        send({
          type: 'response.output_text.delta',
          item_id: item.id,
          output_index: 0,
          content_index: 0,
          delta,
        });
  }
  send({ type: 'response.output_item.done', item });
  send({
    type: 'response.completed',
    response: {
      id,
      usage: {
        input_tokens: 100,
        input_tokens_details: { cached_tokens: 10 },
        output_tokens: 20,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 120,
      },
    },
  });
  res.end();
}

export async function readBody(req: IncomingMessage): Promise<string> {
  req.setEncoding('utf8');
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return body;
}

/** Serves `handle` on a free loopback port; a request it fails answers 500, and `close` drops the rest. */
export async function serveLoopback(
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
): Promise<{ readonly port: number; readonly close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  // A listening TCP server's address is always an AddressInfo.
  const { port } = server.address() as AddressInfo;
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

/**
 * Starts the stand-in on a free loopback port. A request plays the script whose marker is in the
 * thread's latest prompt that names one, at the step after the tool outputs that followed it; a
 * request that names no script, or runs past its end, is answered with a message.
 */
export async function startFakeResponses(): Promise<FakeResponses> {
  const scripts = new Map<string, readonly FakeStep[]>();
  const latest = new Map<string, FakeRequest>();
  let served = 0;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const body = await readBody(req);
    if (req.method !== 'POST' || req.url?.endsWith('/responses') !== true) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    const parsed = ResponsesBody.safeParse(JSON.parse(body));
    const items = parsed.success ? parsed.data.input : [];
    const offered = namedTools([
      ...(parsed.success ? parsed.data.tools : []),
      ...items.flatMap((item) => {
        const tools = ToolsItem.safeParse(item);
        return tools.success ? tools.data.tools : [];
      }),
    ]);
    served += 1;
    let at = -1;
    let marker: string | null = null;
    for (const [index, item] of items.entries()) {
      const found = isUserMessage(item) ? MARKER.exec(textOf(item.content)) : null;
      if (found?.[1] !== undefined) {
        at = index;
        marker = found[1];
      }
    }
    const outputs = items
      .slice(at + 1)
      .filter(isCallOutput)
      .map((item) => textOf(item.output));
    const steps = marker === null ? undefined : scripts.get(marker);
    if (marker !== null) {
      latest.set(marker, {
        userTexts: items.filter(isUserMessage).map((item) => textOf(item.content)),
        developerTexts: [
          ...(parsed.success && parsed.data.instructions !== undefined
            ? [parsed.data.instructions]
            : []),
          ...items.filter(isDeveloperMessage).map((item) => textOf(item.content)),
        ],
        images: items.filter(isUserMessage).reduce((sum, item) => sum + imagesOf(item.content), 0),
        outputImages: items
          .slice(at + 1)
          .filter(isCallOutput)
          .reduce((sum, item) => sum + imagesOf(item.output), 0),
        outputs,
        tools: offered.map(({ name }) => name).sort(),
        execTools: execToolsOf(offered.map(({ tool }) => tool)).sort(),
      });
    }
    answer(res, steps?.[outputs.length] ?? { say: 'finished' }, served);
  };

  const { port, close } = await serveLoopback(handle);
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    script(steps) {
      const id = randomUUID();
      scripts.set(id, steps);
      return `FAKE-STEPS:${id}`;
    },
    lastRequest(prompt) {
      const id = MARKER.exec(prompt)?.[1];
      return id === undefined ? undefined : latest.get(id);
    },
    close,
  };
}
