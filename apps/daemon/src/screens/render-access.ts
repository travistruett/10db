// Shape spec §5.5. A screen is drawn by the app's own window under a render token, and the daemon
// holds that token to reading what the screen shows. The 2026-11-02 design review ran the UI through
// a proxy that allowed only GET and refused GET /goals/:id/digest, because that read moves a goal's
// last-opened mark. This is that proxy as a rule inside the daemon. The rule is that a screen changes
// nothing, not that no read may touch git: of the other GETs that are not plain reads, one is allowed
// because it writes nothing and Plan's screen needs it (see RENDER_READS), and the rest are refused.
//
// Every GET the daemon serves is named below, allowed or refused, and a test fails for one that is
// in neither, so a new route has to be decided before a screen can reach it.

/**
 * A route a screen may read. None writes anything. Each is a database read, but for `/shapes/:shapeId`:
 * its view also lists the repository's tracked files with `git ls-files`, a read of the checkout.
 */
export const RENDER_READS: readonly { readonly route: string }[] = [
  { route: '/projects' },
  { route: '/projects/:projectId/tasks' },
  // A task's drawer draws it whole: its description and criteria, which the project's list leaves out.
  // A database read.
  { route: '/tasks/:taskId' },
  { route: '/projects/:projectId/batches' },
  { route: '/projects/:projectId/goals' },
  // The goal page and Factory draw a goal's or a project's QA checklist: a database read. Ticking a step is
  // a PATCH, which a screen cannot send.
  { route: '/projects/:projectId/qa-checklist' },
  { route: '/projects/:projectId/shapes' },
  { route: '/projects/:projectId/board-columns' },
  // Every screen's project tile draws the project's icon: one file read from the data directory.
  { route: '/projects/:projectId/icon' },
  { route: '/goals/:goalId' },
  { route: '/goals/:goalId/shape' },
  { route: '/tasks/:taskId/shape' },
  { route: '/tasks/:taskId/step-plan' },
  { route: '/shapes/:shapeId' },
  // A mock-up the builder dropped into Plan: one file read from the data directory, drawn as an <img>.
  { route: '/shapes/:shapeId/attachments/:attachmentId/image' },
  // Plan's transcript and what it streams: database and memory reads.
  { route: '/conversations/:conversationId' },
  { route: '/conversations/:conversationId/items' },
  { route: '/conversations/:conversationId/live' },
  { route: '/workstreams' },
  // One run with its steps: what the run list leaves out, read as the list was before.
  { route: '/workstreams/:id' },
  { route: '/inbox' },
  // The Inbox panel's rows and counts for Open, Waiting and Resolved: one page of rows. A database read.
  { route: '/inbox/page' },
  // The Inbox's Activity list and a task's notices: one page of notice events. A database read.
  { route: '/activity/page' },
  // Whether the Activity icon shows its dot: one app setting. A database read; clearing it is a separate write.
  { route: '/activity/attention' },
  // A selected question's last messages. A database read.
  { route: '/inbox/:id/context' },
  { route: '/projects/:projectId/proposals' },
  // Factory draws it: cards per task and minutes work waited on a person, per day. Database reads only.
  { route: '/projects/:projectId/human-touch' },
  // Factory draws it: per Inbox card type, how many were raised, acted on, dismissed and withdrawn.
  // Database reads only.
  { route: '/projects/:projectId/card-types' },
  // Factory draws it: the work per done task by rigor over a period. Database reads only.
  { route: '/projects/:projectId/rigor-figures' },
  { route: '/projects/:projectId/acceptance-figures' },
  // Evals draws them: eval files at HEAD (git's object store) and result files from the project's checkout,
  // never a link out of it, kept in memory. Nothing is written or run.
  { route: '/projects/:projectId/evals' },
  { route: '/projects/:projectId/evals/:suiteKey' },
  { route: '/projects/:projectId/eval-models' },
  // Evals draws a suite's Run window and its recent live runs: a database read, the manifest's own fields and
  // the last result's cost. Who the run bills is a separate read, refused below.
  { route: '/projects/:projectId/evals/:suiteKey/live' },
  // Evals draws a suite's models to try: the catalogue's OpenRouter entries and the suite's own results.
  // Nothing is written or run.
  { route: '/projects/:projectId/evals/:suiteKey/candidates' },
  { route: '/projects/:projectId/evals/live/runs' },
  // Evals draws a sweep's window: a database read of its row.
  { route: '/projects/:projectId/evals/:suiteKey/sweeps/latest' },
  { route: '/projects/:projectId/evals/sweeps/:sweepId' },
];

/** A GET a screen may not read, with why. A route nothing draws is refused as well: less to reach. */
export const RENDER_REFUSED_READS: Readonly<Record<string, string>> = {
  '/projects/:projectId/integrations/linear/reads':
    "A saved Linear credential's workspace and viewer are kept to the builder's Settings.",
  '/projects/:projectId/linear/issues':
    "Linear's open issues are read with the project's key for the 10db app's import list only.",
  '/shapes/:shapeId/start-counts': "Only the 10db app's Accept confirm reads it.",
  '/tasks/:taskId/session': "A task's session is read only by its tab; no screen draws it.",
  '/app-runtime':
    "The copy apps and this Mac's memory are read by the 10db app's own asks; no screen draws them.",
  '/conversations/:conversationId/takeover':
    "A chat's takeover is read from its folder of files, which the builder's terminal agent can write.",
  '/conversations/:conversationId/takeover/preview':
    "The takeover preview reads Your folder's changes with git.",
  '/goals/:goalId/digest':
    "Reading a goal's digest moves the goal's last-opened mark, which is a write.",
  '/accounts/:accountId/identity':
    "Reading an account's identity runs a command against the account's login.",
  '/accounts/:accountId/signin':
    "The sign-in command is for the builder's own terminal, not for a screen; a screen can't start a sign-in either (POST /accounts/:accountId/connect).",
  '/system':
    'A system check probes the machine and runs commands; ?recheck=1 runs them again on every read.',
  '/workstreams/:id/changes':
    "A lane's changes are read by running git in its copy, and a screen draws without them.",
  '/workstreams/:id/skips':
    'What a lane skipped holds the commands it tried, which only the builder reads; no screen draws them.',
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
  '/shapes/:shapeId/screens/:name':
    "A kept screenshot is for the conversation's transcript, not for a screen.",
  '/tasks/:taskId/linear-posts':
    "A task's Linear updates are for the task's drawer, not for a screen.",
  '/tasks/:taskId/attachments':
    "A task's attached files are for the task's drawer and its lanes, not for a screen.",
  '/tasks/:taskId/attachments/:attachmentId/thumbnail':
    "An attached file's thumbnail shows what the builder handed a task, kept to the task's drawer.",
  '/tasks/:taskId/links':
    "A task's linked files name paths in the builder's home, kept to the task's drawer.",
  '/tasks/:taskId/screens':
    "A picture of the builder's app is for the UI Workbench and the drawer, not for a screen.",
  '/tasks/:taskId/picture-summary': 'Only the 10db-task skill reads it; no screen draws it.',
  '/tasks/:taskId/design-checks':
    "A design check shows the builder's app to the task's drawer, not to a screen.",
  '/projects/:projectId/app':
    "Whether the project's scratch app runs is asked of the app over HTTP, for Open the App, not for a screen.",
  '/tasks/:taskId/preview':
    "Whether a task's copy app runs is asked of the app over HTTP, for the card's Open Preview, not for a screen.",
  '/design-checks/:checkId/mockup':
    "A design check's pictures are for the task's drawer, not for a screen.",
  '/design-checks/:checkId/shots/:index':
    "A design check's pictures are for the task's drawer, not for a screen.",
  '/screens/:screenId':
    "A picture of the builder's app is for the UI Workbench and the drawer, not for a screen.",
  '/projects/:projectId/pictures':
    "The browser for pictures and its sign-in are Settings' own line, and no screen Plan draws shows them.",
  '/projects/:projectId/commands':
    "The app commands' last runs are Settings' own, and no screen Plan draws shows them.",
  '/projects/:projectId/commands/shot':
    "The signed-in picture shows the builder's app to Settings, not to a screen.",
  '/projects/:projectId/branches':
    "A project's branches are Settings' own picker, and no screen Plan draws shows them.",
  '/projects/:projectId/onboarding':
    "What 10db worked out of a project's app is the checklist's own, and no screen Plan draws shows it.",
  '/projects/:projectId/onboarding/picture':
    "The proof's picture is the checklist's own, and no screen Plan draws shows it.",
  '/projects/:projectId/onboarding/file':
    "The draft file is the checklist's own, and no screen Plan draws shows it.",
  '/projects/:projectId/onboarding/log':
    "A run's live log is the checklist's own, and no screen Plan draws shows it.",
  '/app-status':
    "Whether each project's app is being worked out is the sidebar's own, and no screen Plan draws shows it.",
  '/conversations/:conversationId/files/:fileId':
    "A picture sent with a message is for that conversation's transcript, not for a screen.",
  '/events': 'The event log is not a screen; the window draws once and does not follow it.',
  '/conversations/:conversationId/items/:itemId/full':
    "A call's whole output is for the card that expands it, not for a screen.",
  '/shapes/:shapeId/record':
    "A Plan's record is read in the Record view, and no screen Plan draws shows it.",
  '/shapes/:shapeId/record/:list':
    "A Plan's record is read in the Record view, and no screen Plan draws shows it.",
  '/shapes/:shapeId/documents/:documentId/revisions/:number':
    "A Plan's documents are read in the Record view, and no screen Plan draws shows them.",
  '/tasks/:taskId/plan-context':
    "What a lane's brief carried is for the task drawer, and no screen Plan draws shows it.",
  '/events/head': 'The event log is not a screen; the window draws once and does not follow it.',
  '/events/stream':
    'The live stream is not a screen; the window draws once and does not follow it.',
  '/projects/:projectId/shape-jev': 'No screen draws a setting.',
  '/projects/:projectId/one-way-paths': 'No screen draws a setting.',
  '/projects/:projectId/network-hosts': 'No screen draws a setting.',
  '/projects/:projectId/area-overlaps': 'No screen draws a setting.',
  '/projects/:projectId/hazard-assessment': 'No screen draws a setting.',
  '/projects/:projectId/small-proposal-limit': 'No screen draws a setting.',
  '/projects/:projectId/routing-rules': 'No screen draws a setting.',
  '/projects/:projectId/auto-ceiling': 'No screen draws a setting.',
  '/projects/:projectId/precedents': 'No screen draws a setting.',
  '/projects/:projectId/candidates': 'No screen draws what Run next would pick.',
  '/passes/:passId': 'Only the UI Workbench draws a pass, and it is not a screen.',
  '/passes': 'Only the UI Workbench draws a pass, and it is not a screen.',
  '/pass-turns/:turnId/activity': 'Only the UI Workbench draws a pass, and it is not a screen.',
  '/goals/:goalId/pass-pages': "A goal's pass pages are read from its tasks' commits with git.",
  '/tasks/:taskId/turns':
    "A page's turns list the files each changed, read from its kept commits with git.",
  '/tasks/:taskId/turns/:turnId/diff':
    "A turn's file diff is the code it changed, read from its kept commits with git.",
  '/projects/:projectId/pass-start':
    "Start Pass's preview reads Your folder with git: its changed files, its branch and the base.",
  '/passes/:passId/tasks/:taskId/take-out':
    "A take-out's shared changes are read by running git in Your folder, and no screen draws them.",
  '/passes/:passId/copy-log':
    "A pass's copy log is a running command's output, and only the UI Workbench draws it.",
  '/passes/:passId/close':
    "A pass's close lists are read by running git in Your folder, and only the UI Workbench draws them.",
  '/passes/:passId/pull-request':
    "Reading a pass's pull request asks gh whether it is signed in, and only the UI Workbench draws it.",
  '/shape-measures': 'No screen draws a measure.',
  '/accounts': 'No screen draws an account.',
  '/accounts/pauses': 'No screen draws an account.',
  '/accounts/connecting': 'No screen draws an account.',
  '/accounts/:accountId/usage': 'No screen draws an account.',
  '/personas': 'No screen draws a setting.',
  '/people': 'No screen draws a setting.',
  '/github': 'No screen draws a setting.',
  '/slack': 'No screen draws a setting.',
  '/projects/:projectId/integrations': 'No screen draws a setting.',
  '/projects/:projectId/slack-sharing': 'No screen draws a setting.',
  '/projects/:projectId/slack/channels':
    "The workspace's channels are read from Slack, and no screen draws them.",
  '/projects/archived': 'No screen draws archived projects.',
  '/settings/sign-ins/linear': 'No screen draws a setting.',
  '/settings/sign-ins/figma': 'No screen draws a setting.',
  '/slack/members': "The workspace's people are read from Slack, and no screen draws them.",
  '/stakeholders/timers': 'No screen draws a setting.',
  '/tasks/:taskId/question-routes': 'No screen draws who answers a task.',
  '/inbox/:id/compose': "A drafted message is for the builder's own window, not for a screen.",
  '/model-profiles': 'No screen draws a setting.',
  '/kinds': 'No screen draws a setting.',
  '/playbook': 'No screen draws a setting.',
  '/playbook/move-report': 'No screen draws a setting.',
  '/projects/:projectId/playbook': 'No screen draws a setting.',
  '/judge': 'No screen draws a setting.',
  '/judge/calls': 'No screen draws a setting.',
  '/judge/calls/page': 'No screen draws a setting.',
  '/judge/decisions': 'No screen draws a setting.',
  '/judge/replay': 'No screen draws a setting.',
  '/judge/replays': 'No screen draws a setting.',
  '/rules/stats': 'No screen draws a setting.',
  '/judge/models': 'No screen draws a setting.',
  '/benchmarks/status': 'No screen draws a benchmark.',
  '/benchmarks/models': 'No screen draws a benchmark.',
  '/models': 'No screen draws the model list.',
  '/models/picks': 'No screen draws the model list.',
  '/models/measures': 'No screen draws the model list.',
  '/models/offers': 'No screen draws the model list.',
  '/models/status': 'No screen draws the model list.',
  '/status': 'No screen draws the status line.',
  '/settings/keep-awake': 'No screen draws a setting.',
  '/settings/band-trial': 'No screen draws a setting.',
  '/settings/offsite-backup': 'No screen draws a setting.',
  '/settings/missing-repos': 'It reads which repository folders are on this Mac, for one notice.',
  '/settings/watchpoints': 'No screen draws a setting.',
  '/projects/:projectId/watchpoints': 'No screen draws a setting.',
  '/projects/:projectId/eval-suggest': "No screen draws the New Eval wizard's suggestion status.",
  '/projects/:projectId/evals/:suiteKey/live/billing':
    "A Run's billing reads an account's key and calls OpenRouter with it; only the 10db app's Run window asks.",
  '/projects/:projectId/eval-markers': 'No screen draws a task marker.',
  '/tasks/:taskId/eval-coverage': 'No screen draws a task marker.',
  '/projects/:projectId/watchpoints/cost': 'No screen draws a setting.',
  '/projects/:projectId/watchpoints/coverage': 'No screen draws a setting.',
  '/settings/watchpoints/coverage': 'No screen draws a setting.',
  '/settings/watchpoints/cost': 'No screen draws a setting.',
  '/workstreams/:id/watchpoint-hits':
    "A run's hunks and the agent's notes are lane-written text, which no screen draws.",
  '/settings/cleanup': 'No screen draws a setting.',
  '/settings/agent-skill': 'No screen draws a setting.',
  '/agent-skill': 'No screen draws a setting.',
  '/settings/lane-permissions': 'No screen draws a setting.',
  '/settings/inbox-delegation': 'No screen draws a setting.',
  '/settings/trust': 'No screen draws a setting.',
  '/settings/trust/mcp-sign-ins': 'No screen draws a setting.',
  '/projects/:projectId/trust': 'No screen draws a setting.',
  '/projects/:projectId/live-systems': 'No screen draws a setting.',
  '/projects/:projectId/live-systems/proposals': 'No screen draws a setting.',
  '/projects/:projectId/repo-mcp-servers': 'No screen draws a setting.',
  '/projects/:projectId/trust-grants': 'No screen draws a setting.',
  '/settings/self-update': 'No screen draws a setting.',
  '/settings/codex-features': 'No screen draws a setting.',
  '/projects/:projectId/knowledge': 'Only the Knowledge view draws it, and it is not a screen.',
  '/projects/:projectId/parts': 'Only the Knowledge view draws it, and it is not a screen.',
  '/projects/:projectId/paths': 'Only the Knowledge view draws it, and it is not a screen.',
  '/projects/:projectId/applies': 'Only the Knowledge view draws it, and it is not a screen.',
  '/radar/runs': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/runs/:id': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/findings/:id': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/topics': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/topics/:id': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/run-target': 'Only the Radar view draws it, and it is not a screen.',
  '/radar/search-status': 'Only Settings and the Radar view draw it, and neither is a screen.',
  '/radar/search': 'Only the Radar panel draws it, and it is not a screen.',
  '/radar/recommendations': 'Only New Topic draws it, and it is not a screen.',
  '/settings/radar': 'No screen draws a setting.',
  '/tasks/:taskId/radar-finding': 'Only the task drawer draws it, and it is not a screen.',
  '/tasks/:taskId/open-checks': 'Only the task drawer draws it, and it is not a screen.',
  '/tasks/:taskId/ship-together': 'Only the task drawer draws it, and it is not a screen.',
  '/dev-ui/connection': "The dev UI's token is for the app's Open Page, not for a screen.",
  '/decisions/:id/provenance': 'Only the Knowledge view draws it, and it is not a screen.',
  '/principles/:id/provenance': 'Only the Knowledge view draws it, and it is not a screen.',
  '/chats': "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/chats/recent':
    "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/chats/search':
    "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/tasks/:taskId/discussion':
    "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/inbox/:id/discussion':
    "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/chats/:chatId':
    "A chat is the builder's own words to an agent, and no screen Plan draws shows it.",
  '/chats/:chatId/files':
    "A session's files are the builder's own, and no screen Plan draws shows them.",
  '/second-opinions/:id':
    "A second opinion is the builder's own brief to another model, and no screen Plan draws shows it.",
  '/chats/:chatId/work':
    "A session's git state reads its checkout, and no screen Plan draws shows it.",
  '/chats/:chatId/changes':
    "A session's changes read its checkout with git, and no screen Plan draws shows it.",
  '/chats/:chatId/full-access/preview':
    "The Full access preview reads the chat's account and its config folder; only the 10db app's confirmation shows it.",
  '/conversations/:conversationId/files': 'The `@` list reads the checkout with git.',
  '/projects/:projectId/chat-models': 'No screen draws the model list.',
  '/projects/:projectId/folder': 'Only Sessions draws who holds Your folder, in the 10db app.',
  '/settings/sessions': 'No screen draws a setting.',
  '/settings/capacity': 'No screen draws a setting.',
  '/settings/capacity/machine': "No screen draws the Mac's cores and memory.",
  '/night-report': 'No screen draws the night report; it is read from the CLI and saved as a file.',
  '/updates': "Only the Inbox's Updates draw it, in the 10db app.",
  '/admission': 'No screen draws the machine-wide admission gate.',
};

const PARAM = '[A-Za-z0-9_-]+';

const allowed: readonly RegExp[] = RENDER_READS.map(
  ({ route }) => new RegExp(`^${route.replace(/:[A-Za-z]+/g, PARAM)}$`),
);

/**
 * Whether a render token may make this request: a GET of a route a screen shows, by its exact path
 * (the query is not part of it). Any other method, any other path and any near miss is refused.
 */
export function renderMayRead(method: string, path: string): boolean {
  return method === 'GET' && allowed.some((pattern) => pattern.test(path));
}
