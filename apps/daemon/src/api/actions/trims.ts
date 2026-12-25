import {
  LinearReadsDto,
  MCP_APPROVAL_DETAIL,
  parseClaudeHarnessSettings,
  TaskPreviewOpenDto,
} from '@10db/contracts';
import { z } from 'zod';
import { isGlobalMiddleware, type MatchedRoute, routeKey } from './gate';
import type { ACTIONS } from './table';

// What an agent's answer leaves out, by the route that gives it. The entry's `trims` says it in words. A trim
// names only what it hides and passes the rest on, and one that meets a shape it doesn't know throws, so an
// answer is never sent untrimmed.

type Trim = (answer: unknown) => unknown;

const HIDDEN = '(hidden)';

/** A trim of an object, or of each object in a list. */
const each =
  <T>(shape: z.ZodType<T>, trim: (found: T) => unknown): Trim =>
  (answer) =>
    Array.isArray(answer) ? answer.map((one) => trim(shape.parse(one))) : trim(shape.parse(answer));

/** Claude Code settings with the names their `env` sets, and no value. */
function withoutEnvValues(text: string): string {
  const settings = parseClaudeHarnessSettings(text);
  const env = z.record(z.string(), z.unknown()).safeParse(settings['env']);
  if (!env.success) return text;
  const names = Object.fromEntries(Object.keys(env.data).map((name) => [name, HIDDEN]));
  return JSON.stringify({ ...settings, env: names }, null, 2);
}

const project = each(
  z.looseObject({ claudeHarnessSettings: z.string().nullable() }),
  ({ claudeHarnessSettings: settings, ...rest }) => ({
    ...rest,
    claudeHarnessSettings: settings === null ? null : withoutEnvValues(settings),
  }),
);

const Values = z.array(z.looseObject({ name: z.string() }));
const namesOnly = (entries: z.infer<typeof Values>) =>
  entries.map((entry) => ({ ...entry, value: HIDDEN }));

/** An address without what can carry a key: its user, its query and its fragment. */
function withoutKeys(address: string): string {
  if (!URL.canParse(address)) return HIDDEN;
  const { origin, protocol, host, pathname } = new URL(address);
  return `${origin === 'null' ? `${protocol}//${host}` : origin}${pathname}`;
}

const Server = z.looseObject({ args: z.array(z.string()), url: z.string().nullable() });
const server = ({ args, url, ...rest }: z.infer<typeof Server>) => ({
  ...rest,
  args: args.map(() => HIDDEN),
  url: url === null ? null : withoutKeys(url),
});

/** One of the builder's own MCP servers. */
const YourServer = Server.extend({ shownEnv: Values });
const yourServer = ({ shownEnv, ...rest }: z.infer<typeof YourServer>) => ({
  ...server(rest),
  shownEnv: namesOnly(shownEnv),
});

/** A server of a repo's `.mcp.json`. */
const RepoServer = Server.extend({ env: Values, headers: Values });
const repoServer = ({ env, headers, ...rest }: z.infer<typeof RepoServer>) => ({
  ...server(rest),
  env: namesOnly(env),
  headers: namesOnly(headers),
});

/** The lines of an approval card that spell out a repo server's config. */
const CONFIG_LINE = /^\W*(?:Runs|Sets|Connects to|Sends headers): /;
const withoutConfigLines = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !CONFIG_LINE.test(line))
    .join('\n');

/** The card that asks about a repo's MCP server shows its whole config; every other card is as it is. */
const card = each(
  z.looseObject({ body: z.string(), detail: z.record(z.string(), z.unknown()).nullable() }),
  (item) => {
    const config = item.detail?.[MCP_APPROVAL_DETAIL];
    if (config === undefined) return item;
    return {
      ...item,
      body: withoutConfigLines(item.body),
      detail: { ...item.detail, [MCP_APPROVAL_DETAIL]: repoServer(RepoServer.parse(config)) },
    };
  },
);

/** The label is the part of a link's address that a row keeps. */
const reviewLink = each(z.looseObject({ label: z.string() }), (link) => ({
  ...link,
  label: undefined,
}));

/** An app that opened, at its plain address: a sign-in link signs whoever opens it in. */
const openedApp: Trim = (answer) => {
  const opened = TaskPreviewOpenDto.parse(answer);
  return opened.ok
    ? {
        ...opened,
        url: `${new URL(opened.url).origin}/`,
        signedIn: false,
        signedOutBecause: null,
      }
    : opened;
};

const TRIMS: Partial<Record<keyof typeof ACTIONS, Trim>> = {
  'GET /projects': project,
  'GET /projects/archived': project,
  'POST /projects': project,
  'PATCH /projects/:projectId': project,
  'PUT /projects/:projectId/icon': project,
  'DELETE /projects/:projectId/icon': project,
  'POST /projects/:projectId/app': openedApp,
  'POST /tasks/:taskId/preview': openedApp,
  'GET /settings/trust': each(
    z.looseObject({ mcpServers: z.array(YourServer) }),
    ({ mcpServers, ...rest }) => ({ ...rest, mcpServers: mcpServers.map(yourServer) }),
  ),
  'GET /projects/:projectId/repo-mcp-servers': each(
    z.looseObject({ servers: z.array(RepoServer.extend({ body: z.string() })) }),
    ({ servers, ...rest }) => ({
      ...rest,
      servers: servers.map(({ body, ...found }) => ({
        ...repoServer(found),
        body: withoutConfigLines(body),
      })),
    }),
  ),
  'POST /projects/:projectId/mcp-servers/review': each(RepoServer, repoServer),
  'GET /inbox': card,
  'GET /inbox/page': each(z.looseObject({ items: z.unknown() }), ({ items, ...rest }) => ({
    ...rest,
    items: card(items),
  })),
  'GET /inbox/:id/compose': each(z.looseObject({ text: z.string() }), ({ text, ...rest }) => ({
    ...rest,
    text: withoutConfigLines(text),
  })),
  'POST /inbox/:id/answer': card,
  'POST /inbox/:id/take-back': card,
  'POST /inbox/:id/keep-waiting': card,
  'GET /projects/:projectId/integrations/linear/reads': (answer) => ({
    connected: LinearReadsDto.parse(answer).current !== null,
  }),
  'GET /review-links': reviewLink,
  'GET /review-links/:id': reviewLink,
  'DELETE /review-links/:id': reviewLink,
  'POST /review-links/:id/end-sessions': reviewLink,
  'POST /review-links/revoke-all': reviewLink,
};

/** An answer as an agent may see it. The first route matched past the global middleware is the one that gave it. */
export async function trimmedForAgent(
  matched: readonly MatchedRoute[],
  answer: Response,
): Promise<Response> {
  const route = matched.find((r) => !isGlobalMiddleware(r));
  const trims: Readonly<Record<string, Trim | undefined>> = TRIMS;
  const trim = route === undefined ? undefined : trims[routeKey(route)];
  if (trim === undefined || !answer.ok) return answer;
  return Response.json(trim(await answer.json()), {
    status: answer.status,
    headers: answer.headers,
  });
}
