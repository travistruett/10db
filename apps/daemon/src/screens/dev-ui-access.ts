import { RENDER_READS } from './render-access';

// Decision 2026-11-11-10db-runs-the-preview-while-a-pass-is-open: 10db's own dev UI is code a pass's
// agents may be editing, so the token Open Page hands it reads and nothing else. It is deny by
// default: a GET is allowed only when named below, every GET the daemon serves is named allowed or
// refused (`api/render-reads.test.ts` fails on one that is in neither), and every other method is refused.
// What writes or acts is done in the 10db app, over its own token.

/** The reads a screen may make, and the further database reads the dev UI's other views draw. */
export const DEV_UI_READS: readonly string[] = [
  ...RENDER_READS.map((r) => r.route),
  '/tasks/:taskId/screens',
  '/tasks/:taskId/linear-posts',
  // A task's attached files as rows: names, sizes and one-line descriptions. A database read.
  '/tasks/:taskId/attachments',
  // The drawer's chips: a kept thumbnail, and the linked paths as rows.
  '/tasks/:taskId/attachments/:attachmentId/thumbnail',
  '/tasks/:taskId/links',
  '/screens/:screenId',
  '/tasks/:taskId/design-checks',
  '/design-checks/:checkId/mockup',
  '/design-checks/:checkId/shots/:index',
  '/shapes/:shapeId/screens/:name',
  // A call's whole output, read from its file: the dev UI's transcript expands it as the app's does.
  '/conversations/:conversationId/items/:itemId/full',
  '/projects/:projectId/pictures',
  // A database read and a kept picture, as a task's pictures are.
  '/projects/:projectId/commands',
  '/projects/:projectId/commands/shot',
  // A project's branches: one `git for-each-ref` in its folder.
  '/projects/:projectId/branches',
  // The run Notice and Prove keep, and each project's status: database reads.
  '/projects/:projectId/onboarding',
  '/projects/:projectId/onboarding/picture',
  '/projects/:projectId/onboarding/file',
  '/projects/:projectId/onboarding/log',
  '/app-status',
  '/events',
  '/events/head',
  '/events/stream',
  '/projects/:projectId/shape-jev',
  '/projects/:projectId/one-way-paths',
  '/projects/:projectId/live-systems',
  '/projects/:projectId/trust-grants',
  '/projects/:projectId/network-hosts',
  '/projects/:projectId/area-overlaps',
  '/projects/:projectId/hazard-assessment',
  '/projects/:projectId/small-proposal-limit',
  '/projects/:projectId/routing-rules',
  '/projects/:projectId/auto-ceiling',
  '/projects/:projectId/candidates',
  '/projects/:projectId/knowledge',
  '/projects/:projectId/parts',
  '/radar/runs',
  '/radar/runs/:id',
  '/radar/findings/:id',
  '/radar/topics',
  '/radar/topics/:id',
  '/radar/run-target',
  '/radar/search-status',
  '/radar/search',
  '/settings/radar',
  '/tasks/:taskId/radar-finding',
  '/tasks/:taskId/open-checks',
  '/tasks/:taskId/ship-together',
  '/passes',
  '/passes/:passId',
  '/pass-turns/:turnId/activity',
  '/shape-measures',
  '/accounts',
  '/accounts/pauses',
  '/accounts/connecting',
  '/accounts/:accountId/usage',
  '/personas',
  '/people',
  '/slack',
  '/stakeholders/timers',
  '/projects/:projectId/integrations',
  '/projects/:projectId/slack-sharing',
  '/projects/archived',
  '/tasks/:taskId/question-routes',
  '/inbox/:id/compose',
  '/model-profiles',
  '/kinds',
  '/playbook',
  '/playbook/move-report',
  '/projects/:projectId/playbook',
  '/judge',
  '/judge/calls',
  '/judge/calls/page',
  '/judge/decisions',
  '/judge/replay',
  '/judge/replays',
  '/rules/stats',
  '/judge/models',
  '/benchmarks/status',
  '/benchmarks/models',
  '/models',
  '/models/picks',
  '/models/measures',
  '/models/offers',
  '/models/status',
  // The header's status line: what pauses work, with process names and no command lines. Memory only.
  '/status',
  '/settings/keep-awake',
  // Settings › Lanes: each handoff arm's share and counts of finished tasks. A database read.
  '/settings/band-trial',
  '/settings/offsite-backup',
  // A folder path, and how many principles one file in it names.
  '/settings/agent-os',
  // Project names and folder paths, which the project list already answers.
  '/settings/missing-repos',
  '/settings/watchpoints',
  '/projects/:projectId/watchpoints',
  '/projects/:projectId/watchpoints/cost',
  '/settings/watchpoints/cost',
  '/settings/cleanup',
  '/settings/agent-skill',
  '/agent-skill',
  '/settings/lane-permissions',
  '/settings/inbox-delegation',
  '/settings/self-update',
  '/settings/codex-features',
  '/decisions/:id/provenance',
  '/principles/:id/provenance',
  '/shapes/:shapeId/record',
  '/shapes/:shapeId/record/:list',
  '/shapes/:shapeId/documents/:documentId/revisions/:number',
  '/tasks/:taskId/plan-context',
  '/tasks/:taskId/session',
];

/** The GETs the dev UI may not make, with why: each writes, runs a command, or hands out a token. */
export const DEV_UI_REFUSED_READS: Readonly<Record<string, string>> = {
  '/projects/:projectId/integrations/linear/reads':
    "A saved Linear credential's workspace and viewer are kept to the builder's app.",
  '/projects/:projectId/linear/issues':
    "Linear's open issues are read with the project's key for the builder's app only.",
  '/tasks/:taskId/picture-summary': 'Only the 10db-task skill reads it; no screen draws it.',
  '/projects/:projectId/app':
    "Whether the project's scratch app runs is asked of the app over HTTP, which only the 10db app's Open the App does.",
  '/tasks/:taskId/preview':
    "Whether a task's copy app runs is asked of the app over HTTP, which only the 10db app's Open Preview does.",
  '/projects/:projectId/live-systems/proposals':
    "Production proposals are read from the project's checkout with git, which only the 10db app does.",
  '/projects/:projectId/repo-mcp-servers':
    "The repo's MCP servers carry their literal env and header values and the config hash an approval names; kept to the 10db app.",
  '/shapes/:shapeId/start-counts': "Only the 10db app's Accept confirm reads it.",
  '/conversations/:conversationId/takeover':
    "A chat's takeover is read from its folder of files, which the builder's terminal agent can write.",
  '/conversations/:conversationId/takeover/preview':
    "The takeover preview reads Your folder's changes with git.",
  '/goals/:goalId/digest': "Reading a goal's digest moves its last-opened mark, which is a write.",
  '/accounts/:accountId/identity':
    "Reading an account's identity runs a command against its login.",
  '/accounts/:accountId/signin': 'The sign-in command is for the builder, in the 10db app.',
  '/system': 'A system check runs commands on the machine.',
  '/github': 'A GitHub status check runs gh on the machine.',
  '/workstreams/:id/changes': "A lane's changes are read by running git in its copy.",
  '/radar/recommendations':
    "Recommendations read the project's manifests with git, which only the 10db app does.",
  '/projects/:projectId/eval-suggest':
    "Only the 10db app's New Eval wizard asks whether the project has a model to ask.",
  '/projects/:projectId/evals/:suiteKey/live/billing':
    "A Run's billing reads an account's key and calls OpenRouter with it, which only the 10db app's Run window does.",
  '/projects/:projectId/eval-markers':
    "A task's suites are read from result files in the checkout, which a lane's pass may be writing.",
  '/tasks/:taskId/eval-coverage':
    "A task's suites are read from result files in the checkout, which a lane's pass may be writing.",
  '/projects/:projectId/watchpoints/coverage':
    "The counts read HEAD's objects and say whether text in the checkout matches a pattern, with example file names.",
  '/settings/watchpoints/coverage':
    "The counts read each project's HEAD objects and say whether text in its checkout matches a pattern, with example file names.",
  '/workstreams/:id/watchpoint-hits':
    "A run's hunks and the agent's notes are text the lane wrote, which the preview's agent-editable code must not read.",
  '/workstreams/:id/skips':
    "What a lane skipped holds the commands it tried, which the preview's agent-editable code must not read.",
  '/goals/:goalId/pass-pages': "A goal's pass pages are read from its tasks' commits with git.",
  '/tasks/:taskId/turns': "A page's turns are read from its kept commits with git.",
  '/tasks/:taskId/turns/:turnId/diff': "A turn's file diff is read from its kept commits with git.",
  '/projects/:projectId/pass-start': "Start Pass's preview reads Your folder with git.",
  '/passes/:passId/tasks/:taskId/take-out': "A take-out's shared changes are read with git.",
  '/passes/:passId/close': "A pass's close lists are read with git.",
  '/passes/:passId/copy-log': "A pass's copy log is a running command's output.",
  '/passes/:passId/pull-request': "Reading a pass's pull request runs gh.",
  '/dev-ui/connection': "The dev UI's own token is for the 10db app's Open Page.",
  '/slack/members': "The workspace's people are read from Slack, which the dev UI never reaches.",
  '/projects/:projectId/slack/channels':
    "The workspace's channels are read from Slack, which the dev UI never reaches.",
  '/settings/trust/mcp-sign-ins':
    "Sign-in rows start Codex to read each account's sign-ins, which only the 10db app does.",
  '/settings/sign-ins/linear':
    "Linear's sign-in rows can start Codex to read each account's sign-ins, which only the 10db app does.",
  '/settings/sign-ins/figma':
    "Figma's sign-in rows can start Codex to read each account's sign-ins, which only the 10db app does.",
  '/settings/trust': "Trust lists the plugins installed in the builder's home.",
  '/projects/:projectId/precedents':
    "A project's precedents are the builder's own trust answers, kept to the 10db app.",
  '/projects/:projectId/trust':
    "Trust's preview runs git in every checkout and lists the builder's home.",
  '/health': 'Open to every caller; it needs no token.',
  '/sharing': "Sharing's status names the tailnet name and the host's login, kept to the 10db app.",
  '/sharing/power': "Whether the Mac's disk is encrypted is kept to the 10db app.",
  '/review-router':
    "The review router's status names the router and the tunnel's hostname, kept to the 10db app.",
  '/review-router/setup':
    "The setup's status holds the address of a Cloudflare sign-in under way, kept to the 10db window on this Mac.",
  '/review-links':
    "A review link names a link's hostname and who it was shared with, kept to the builder's clients.",
  '/review-links/:id':
    "A review link names a link's hostname and who it was shared with, kept to the builder's clients.",
  '/review-links/:id/url':
    "A review link's address is the key to the build, kept to the builder's clients.",
  '/review-links/:id/notes':
    "A reviewer's notes are words a person wrote about the build, kept to the builder's clients.",
  '/review-share':
    "What stops a page being shared names the project's settings, kept to the builder's clients.",
  '/devices': 'The paired devices are kept to the 10db app.',
  '/push/key': "The host's push key is for a paired phone's subscribe, not for a screen.",
  '/app': "The phone app's page is served to the share listener's devices, not to a screen.",
  '/app/*': "The phone app's files are served to the share listener's devices, not to a screen.",
  '/chats': "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/chats/recent': "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/chats/search': "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/tasks/:taskId/discussion':
    "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/inbox/:id/discussion': "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/chats/:chatId': "A chat is the builder's own words to an agent, kept to the 10db app.",
  '/chats/:chatId/files': "A session's files are the builder's own, kept to the 10db app.",
  '/second-opinions/:id':
    "A second opinion is the builder's own brief to another model, kept to the 10db app.",
  '/chats/:chatId/work': "A session's git state reads its checkout, kept to the 10db app.",
  '/chats/:chatId/changes': "A session's changes read its checkout with git, kept to the 10db app.",
  '/chats/:chatId/full-access/preview':
    "The Full access preview reads the chat's account and its config folder, kept to the 10db app.",
  '/conversations/:conversationId/files': 'The `@` list reads the checkout with git.',
  '/conversations/:conversationId/files/:fileId':
    "A picture the builder sent is the builder's own, kept to the 10db app.",
  '/projects/:projectId/folder': 'Only Sessions draws who holds Your folder, in the 10db app.',
  '/projects/:projectId/chat-models': 'Only Sessions draws it, in the 10db app.',
  '/settings/sessions': 'Only Settings draws it, in the 10db app.',
  '/settings/capacity': 'Only Settings draws it, in the 10db app.',
  '/settings/capacity/machine': "This Mac's cores and memory are for the 10db app's Settings.",
  '/app-runtime': "The copy apps and this Mac's memory are for the 10db app.",
  '/night-report':
    "The night report is about 10db's own work, read from the CLI and the saved file.",
  '/updates': "Updates are about 10db's own work, drawn only in the 10db app's Inbox.",
  '/admission': "The machine's load, free disk and lane count are for the 10db app.",
};

const PARAM = '[A-Za-z0-9_-]+';
const allowed = DEV_UI_READS.map((route) => new RegExp(`^${route.replace(/:[A-Za-z]+/g, PARAM)}$`));

/**
 * Whether the dev UI's token may make this request: a GET of a route named as a read, and the one POST
 * that asks for a stream ticket. A ticket only opens the stream this token already reads.
 */
export function devUiMayRead(method: string, path: string): boolean {
  if (method === 'POST' && path === '/events/ticket') return true;
  return method === 'GET' && allowed.some((pattern) => pattern.test(path));
}
