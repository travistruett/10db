import {
  addressWithoutKeys,
  HIDDEN_VALUE,
  HOOK_APPROVAL_DETAIL,
  HookApprovalDetail,
  type HookReview,
  hookWithoutKeys,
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
// answer is never sent untrimmed (`UntrimmedAnswerError`).

type Trim = (answer: unknown) => unknown;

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
  const names = Object.fromEntries(Object.keys(env.data).map((name) => [name, HIDDEN_VALUE]));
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
  entries.map((entry) => ({ ...entry, value: HIDDEN_VALUE }));

const Server = z.looseObject({ args: z.array(z.string()), url: z.string().nullable() });
const server = ({ args, url, ...rest }: z.infer<typeof Server>) => ({
  ...rest,
  args: args.map(() => HIDDEN_VALUE),
  url: url === null ? null : addressWithoutKeys(url),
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

const hookReview = (review: HookReview): HookReview => ({
  ...review,
  shown: hookWithoutKeys(review.shown),
});

/** A line of a hook card that spells out one hook: its event, its matcher and the whole hook. */
const HOOK_LINE = /^(\W*\w+(?: \(.*\))?: )(\{.*\})$/;
const withoutHookKeys = (text: string): string =>
  text
    .split('\n')
    .map((line) =>
      line.replace(HOOK_LINE, (_, where: string, hook: string) => where + hookWithoutKeys(hook)),
    )
    .join('\n');

/** The card about a repo's MCP server shows its whole config, and the one about its hooks each hook whole. */
const card = each(
  z.looseObject({ body: z.string(), detail: z.record(z.string(), z.unknown()).nullable() }),
  (item) => {
    const config = item.detail?.[MCP_APPROVAL_DETAIL];
    if (config !== undefined)
      return {
        ...item,
        body: withoutConfigLines(item.body),
        detail: { ...item.detail, [MCP_APPROVAL_DETAIL]: repoServer(RepoServer.parse(config)) },
      };
    const hooks = item.detail?.[HOOK_APPROVAL_DETAIL];
    if (hooks === undefined) return item;
    const { pending, leftOut } = HookApprovalDetail.parse(hooks);
    return {
      ...item,
      body: withoutHookKeys(item.body),
      detail: {
        ...item.detail,
        [HOOK_APPROVAL_DETAIL]: {
          pending: pending.map(hookReview),
          leftOut: leftOut.map(hookReview),
        },
      },
    };
  },
);

/** What comes along into a project's sessions, with the hooks the builder approved or keeps off. */
const Hooks = z.array(z.looseObject({ summary: z.string() }));
const hookSummaries = (hooks: z.infer<typeof Hooks>) =>
  hooks.map((hook) => ({ ...hook, summary: hookWithoutKeys(hook.summary) }));
const projectTrust = each(
  z.looseObject({ approvedHooks: Hooks, keptOffHooks: Hooks }),
  ({ approvedHooks, keptOffHooks, ...rest }) => ({
    ...rest,
    approvedHooks: hookSummaries(approvedHooks),
    keptOffHooks: hookSummaries(keptOffHooks),
  }),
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
  'GET /projects/:projectId/trust': projectTrust,
  'DELETE /projects/:projectId/hook-approvals/:hash': projectTrust,
  'DELETE /projects/:projectId/kept-off-hooks/:hash': projectTrust,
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
    text: withoutHookKeys(withoutConfigLines(text)),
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

/**
 * An answer 10db couldn't take the secrets out of, so nobody is sent it. The route has already run. `found` says what
 * the trim met without quoting the answer: a parser's own error can hold the text it failed on.
 */
export class UntrimmedAnswerError extends Error {
  override readonly name = 'UntrimmedAnswerError';
  readonly route: string;
  readonly found: string;
  constructor(route: string, thrown: unknown) {
    super(
      route.startsWith('GET ')
        ? "10db couldn't check this answer for secrets, so it isn't shown."
        : "This may have run: 10db couldn't check its answer for secrets, so the answer isn't shown. Read how it stands before trying again.",
    );
    this.route = route;
    this.found =
      thrown instanceof z.ZodError
        ? thrown.issues.map((issue) => `${issue.path.join('.')}: ${issue.code}`).join(', ')
        : thrown instanceof Error
          ? thrown.name
          : 'no error';
  }
}

/** An answer as an agent may see it. The first route matched past the global middleware is the one that gave it. */
export async function trimmedForAgent(
  matched: readonly MatchedRoute[],
  answer: Response,
): Promise<Response> {
  const route = matched.find((r) => !isGlobalMiddleware(r));
  if (route === undefined || !answer.ok) return answer;
  const key = routeKey(route);
  const trims: Readonly<Record<string, Trim | undefined>> = TRIMS;
  const trim = trims[key];
  if (trim === undefined) return answer;
  let trimmed: unknown;
  try {
    trimmed = trim(await answer.json());
  } catch (error) {
    throw new UntrimmedAnswerError(key, error);
  }
  return Response.json(trimmed, { status: answer.status, headers: answer.headers });
}
