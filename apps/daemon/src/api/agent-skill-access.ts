// The builder-side routes the 10db-task skill's token is refused on the main listener. The skill's
// token passes the auth matrix like the window's, so a route that hands out a credential, decides
// who can reach this Mac, or changes what agents may do is named here and answered 403.
//
// Refused elsewhere, so not named here: `/sharing/certificate`, `/sharing/connect`,
// `/sharing/stay-reachable` and the review router's three writes answer only the window (`this_mac`);
// review links and the inbox delegation PUT answer only the builder (`fromBuilder`); `/screens/claim`
// is refused by the auth matrix. `GET /review-router` holds no credential, so the skill may read it.
//
// A request is refused when any route Hono matched for it is named, not only the one that answers,
// so a route a broader pattern shadows (`/devices/me` under `/devices/:deviceId`) is refused too.
// Keys are `<METHOD> <path as registered>`; a HEAD is matched as its GET.

export const AGENT_SKILL_REFUSED = {
  // Credentials, and who can reach this Mac.
  'GET /sharing': "This Mac's sharing state and address",
  'PUT /sharing': 'Turns sharing this Mac on or off',
  'GET /sharing/power': 'Whether this Mac stays awake for its paired devices',
  'GET /devices': 'The devices paired to this Mac',
  'POST /devices/pairing-code': 'A code that pairs a new device, which then acts as the builder',
  'DELETE /devices/:deviceId': 'Revokes a paired device',
  'GET /dev-ui/connection': "The dev UI's address and token",

  // What agents may do.
  'PUT /settings/trust': 'What agents may run and reach',
  'POST /settings/trust/mcp-servers/approve': "Approves one of the builder's MCP servers",
  'POST /settings/trust/mcp-sign-ins': "Signs in to one of the builder's MCP servers",
  'POST /settings/connect/:service':
    "Adds a service's MCP server to the builder's own config, approves it and signs in",
  'PUT /settings/lane-permissions': 'Turns auto mode on or off for every lane',
  'PUT /settings/agent-skill': 'Where agents may use the 10db-task skill',
  'PATCH /judge': 'Which model judges what agents ask to do',
  'PUT /projects/:projectId/trust': "A project's trust settings",
  'PUT /projects/:projectId/live-systems': 'The production systems the judge refuses writes to',
  'PUT /projects/:projectId/repo-mcp-servers/:name': "Approves a repository's MCP server",
  'DELETE /projects/:projectId/trust-grants/:grantId': 'Removes a standing trust grant',
  'POST /projects/:projectId/precedents/answer': "Answers the judge's question as the builder",
  'PATCH /projects/:projectId/precedents/:precedentId': 'Changes a standing judge precedent',
  'POST /projects/:projectId/network-hosts': 'Lets lanes reach a network host',
  'DELETE /projects/:projectId/network-hosts/:host': 'Changes which hosts lanes may reach',
  'POST /workstreams/:id/skips/run': 'Runs calls the judge skipped, and can make them a routine',
  'PATCH /chats/:chatId': "A chat's settings, among them Full access outside the sandbox",

  // A window's answer to a screen it was asked to draw.
  'POST /screens/:requestId/image': 'A drawn screen, as only a window sends it',
  'POST /screens/:requestId/refuse': "A window's refusal to draw a screen",
} as const satisfies Record<string, string>;

/** Whether the skill's token may reach a request, given every route Hono matched for it. */
export function agentSkillMay(matched: readonly { method: string; path: string }[]): boolean {
  return !matched.some((route) =>
    Object.hasOwn(AGENT_SKILL_REFUSED, `${route.method} ${route.path}`),
  );
}
