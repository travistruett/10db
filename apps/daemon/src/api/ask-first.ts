import { CONFIRM_HEADER, ConfirmFirstDto } from '@10db/contracts';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { ACTIONS, type AskFirstRoute, createConfirmations, isAskFirst } from './actions';
import type { ApiEnv } from './request-context';

/** An agent's call to an action that asks first. */
export interface AskedCall {
  /** The ids in the path, by name. */
  readonly params: Readonly<Record<string, string>>;
  /** The body as the action's own schema reads it; null when it takes none. */
  readonly body: unknown;
  readonly signal: AbortSignal;
}

/**
 * What would go if the call ran: plain lines, each naming a thing or a count, and at least one. Throws the action's
 * own refusal for a call it would refuse.
 */
export type WhatGoes = (route: AskFirstRoute, call: AskedCall) => Promise<readonly string[]>;

export interface AskFirstDeps {
  readonly whatGoes: WhatGoes;
  readonly now: () => Date;
}

const MESSAGE =
  'Nothing has changed yet. This is what goes: make the same call again with the code within ten minutes to go ahead.';

/**
 * Has every action that asks first answer an agent's call with what would go and a code, and run it only for the same
 * call with that code. The code is spent before the action starts, so a call that fails half way is asked about
 * again. The builder's own call runs at once. Without `deps` no such action is open to an agent.
 */
export function askFirst(
  api: Hono<ApiEnv>,
  deps: AskFirstDeps | undefined,
  byBuilder: (c: Context<ApiEnv>) => boolean,
): void {
  const confirmations = deps === undefined ? null : createConfirmations(deps.now);
  for (const [route, { body: takes }] of Object.entries(ACTIONS)) {
    if (!isAskFirst(route)) continue;
    const [method = '', pattern = ''] = route.split(' ');
    const ask: MiddlewareHandler<ApiEnv> = async (c, next) => {
      if (byBuilder(c)) return next();
      if (deps === undefined || confirmations === null)
        return c.json(
          { error: 'not_implemented', message: "This daemon can't say what would go" },
          501,
        );
      const schema = takes?.kind === 'json' ? takes.schema : null;
      const text = await c.req.text();
      const sent: unknown = schema === null ? text : JSON.parse(text);
      const url = new URL(c.req.url);
      const call = { method: c.req.method, path: url.pathname, query: url.search, body: sent };
      const goes = await deps.whatGoes(route, {
        params: c.req.param(),
        body: schema === null ? null : schema.parse(sent),
        signal: c.req.raw.signal,
      });
      const code = c.req.header(CONFIRM_HEADER);
      if (code !== undefined && (await confirmations.spend(code, call, goes))) return next();
      return c.json(
        ConfirmFirstDto.parse({
          error: 'confirm',
          message: MESSAGE,
          goes,
          code: await confirmations.ask(call, goes),
        }),
        409,
      );
    };
    api.on(method, pattern, ask);
  }
}
