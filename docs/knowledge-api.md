# The knowledge API

The builder's decisions and principles over HTTP, for a script or a skill that runs outside 10db (the builder's
`10db-knowledge` skill is the first). One request lists a project's decisions and principles together; the rest
record, supersede, retire and withdraw them, decide a principle proposal, and say where a record came from. A
script holding `agent-skill-token` reaches every one of them but the two that decide a proposal, marked **Refused to
agent-skill-token (403)**: those are the builder's, done in the Knowledge view or the Inbox. The 10db-builder MCP
([builder-mcp.md](builder-mcp.md)) holds the same token and reaches the same routes. A managed session reaches knowledge through its own MCP tools instead.

The decision behind the shapes is
[decisions/2026-11-03-knowledge-routes-name-a-place-and-take-a-source.md](architecture/decisions/2026-11-03-knowledge-routes-name-a-place-and-take-a-source.md);
what a target, a state and a withdrawal mean is
[decisions/2026-11-03-knowledge-records-have-a-target-and-a-derived-state.md](architecture/decisions/2026-11-03-knowledge-records-have-a-target-and-a-derived-state.md).

## Reaching the daemon

Every route needs `Authorization: Bearer <token>`. The app keeps two files in its data directory (macOS:
`~/Library/Application Support/10db`):

- `daemon.json`: `{ "pid", "port", "protocolVersion", "startedAt" }`. The daemon listens on `http://127.0.0.1:<port>`.
- `agent-skill-token`: your token, as plain text. Both change whenever 10db restarts, so read them on every run.

The daemon holds a call with this token as an agent's, never the builder's: `POST /inbox/:id/answer` takes its
answer as an agent's whatever headers it sends, and it reaches every route `GET /actions` doesn't give as the
builder's: those answer 403. What it writes there is recorded as an agent's
(`agent`), in effect at once like the builder's own. The installed app's window has a token of its own that no file
holds, so nothing you can read makes a call the builder's; the `ui-token` beside yours holds the same token as yours.
An app too old to write `agent-skill-token` has none: update or restart 10db.

A development daemon keeps its data in its own directory (`.dev/data` for `pnpm dev`).

Find the project from the repository you are in: `GET /projects` answers an array of projects, each with `id`,
`name`, `repoPath` and `areas` (`[{ "name", … }]`); take the one whose `repoPath` holds your working directory (a
lane's worktree lives elsewhere, but a builder session runs in the repository). Everything below takes that `id` (`prj_…`).

```sh
BASE="http://127.0.0.1:$(jq .port "$DATA/daemon.json")"
AUTH="Authorization: Bearer $(cat "$DATA/agent-skill-token")"
curl -s -H "$AUTH" "$BASE/projects"
```

Bodies are JSON with `Content-Type: application/json`. A POST with that header needs a body: send `{}` when you have
no fields, because an empty body is a 400. Times are ISO 8601 strings. Ids are `dec_…` (decision), `pri_…`
(principle), `prp_…` (proposal), `src_…` (source) and `prj_…` (project).

## Vocabulary

| Word       | Values                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scope`    | `you` (the builder's own: applies in every project), `project`, or `area` (one of the project's areas; `area` names it).                                                                                                                                                                                                                                                                     |
| `kind`     | An item is a `decision` or a `principle`. A principle's own kind, `principleKind`, is `policy` (must), `heuristic` (prefer) or `belief` (context).                                                                                                                                                                                                                                           |
| `state`    | Worked out on read: `current`, `superseded`, `retired` (principles), `withdrawn`, or `proposed` (a principle waiting in the Inbox).                                                                                                                                                                                                                                                          |
| `tags`     | What narrows a record in its scope: `{ "parts": ["apps/desktop"], "kinds": ["ui"], "stages": ["building"] }`. `parts` are folders or files of the repository, each with everything under it, for scope `project` only; `kinds` are task kinds by key; `stages` are `planning`, `building`, `reviewing` or `outside_tasks` (sessions a person runs by hand). A list left out or empty is any. |
| `topicKey` | A principle's key, such as `testing.no-sleeps`: lowercase words joined by `.` or `-`, at most 80 characters. One current principle holds a key per place.                                                                                                                                                                                                                                    |
| `source`   | Optional on every write: `{ "via": "claude_code", "sessionId": "…", "cwd": "…", "quote": "…" }`. Only `via` is required. See [Sources](#sources).                                                                                                                                                                                                                                            |
| `dryRun`   | Optional `true` on every create, supersede, retire, withdraw and accept: nothing is written, and the answer says what would be. See [Dry runs](#dry-runs).                                                                                                                                                                                                                                   |

A record's target is its `scope` plus `projectId` (null for `you`) and `area` (null unless scope is `area`). A write
names the place with `scope` and `area`; the project comes from the URL (a create) or from the record replaced.

A project change (`PATCH /projects/:id`) that removes or renames an area moves that area's current and proposed records
to scope `project`, with the area's folders as `tags.parts` (none, so the whole project, where they can't be named). A
record still under an area the project lacks is **lost**: no session gets it.

## Errors

Every refusal is JSON.

| Status | Body                                                             | Means                                                                                                                  |
| ------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 400    | `{ "error": "invalid", "message": "area: …" }`                   | A domain refusal. The message **starts with the field**: `area: Billing has no area named xx`, `projectId: …`.         |
| 400    | `{ "error": "invalid", "issues": [{ "path": "…", "message" }] }` | The body or query is malformed: `path` is the field (a misspelled one is named too, since unknown fields are refused). |
| 401    | `{ "error": "unauthorized" }`                                    | No or a wrong token. Read `agent-skill-token` again: 10db makes a new one at each start.                               |
| 403    | `{ "error": "forbidden", "message": "Only you can do this, …" }` | A route `agent-skill-token` doesn't reach: one marked **Refused to agent-skill-token** below. Nothing was written.     |
| 404    | `{ "error": "not_found", "message": "…" }`                       | No such project, decision, principle or proposal, at any `scope`: a `you` record still needs a project that exists.    |
| 409    | `{ "error": "conflict", "message": "…" }`                        | The record is not in a state for this. The message **says what to act on instead**; see below.                         |

A 409 is final for that request: nothing was written. When the record named is not current, the message ends with
one of these, so a script can match the bracket:

| Ending                                      | Means                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(the current one is dec_…)` or `pri_…`     | The record that is live in its place: the head of the chain for a superseded record, or for a withdrawn one the record that withdrawal made current again. Where a chain has ended (a retired head, or nothing left behind a withdrawn one), it is the current principle with that key at that target, if another has taken them. |
| `(none is current)`                         | Nothing replaced it. Every record of the chain is withdrawn, or the head is retired and no other principle holds the key: a retired head is never named as current, since acting on it would only be another 409.                                                                                                                 |
| `(accept or reject proposal prp_… instead)` | The principle is still proposed. The builder decides the proposal, on its Inbox card.                                                                                                                                                                                                                                             |

Two other 409s name the principle in the way (`Principle pri_c already holds the key … at that scope`, and `Principle
pri_c now holds the key … at the scope of pri_a …`). A proposal already decided answers `Proposal prp_… is already
accepted` (or `rejected`).

## List and search

`GET /projects/:projectId/knowledge`

One call answers a project's decisions and principles together, **builder-wide (`you`) records included**.

| Query        | Default        | Meaning                                                                                                                                                        |
| ------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`          | none           | Search text, read against a decision's question, choice and rationale, or a principle's statement and topic key. Best match first.                             |
| `match`      | `all_prefixes` | `all_prefixes`: every word of `q` starts a word of the record, so `que lib` finds "queue library". `any_word`: the record shares any whole word of `q`.        |
| `kind`       | both           | `decision`, `principle`, or one principle kind (`policy`, `heuristic`, `belief`; this leaves decisions out). Repeat it for several: `kind=policy&kind=belief`. |
| `scope`      | all            | `you`, `project` or `area`.                                                                                                                                    |
| `area`       | all            | One area's records. An area the project lacks is a 400 naming it.                                                                                              |
| `part`       | all            | Records that name this part of the repository, hold it or are in it: `part=apps/desktop`. Repeat it for several.                                               |
| `everywhere` | none           | `true`: only records of no part, which reach work anywhere in the project.                                                                                     |
| `shelf`      | `current`      | `current`; `past`: superseded, retired and withdrawn records, never proposed ones; `all`: every state, proposed included.                                      |
| `sort`       | none           | `createdAt`; `kind`: policies, heuristics, beliefs, then decisions; `scope`: `you`, `project`, then `area` by name; `state`: by the state's name.              |
| `dir`        | `asc`          | `asc` or `desc`, for `sort`.                                                                                                                                   |
| `page`       | `1`            | Which page, from 1. A page past the end answers the last page.                                                                                                 |
| `pageSize`   | `25`           | 1 to 100.                                                                                                                                                      |

Without `sort` or `q` the newest come first; with `q` the best matches of each kind alternate, so neither buries
the other. A `sort` applies with `q` too; ties go to the newest. A `q` with no letter or digit, such as `-`, is no
search. The daemon narrows, sorts, pages and counts in one query, so no page costs more than its records.

```json
{
  "items": [
    {
      "kind": "principle",
      "id": "pri_…",
      "projectId": "prj_…",
      "scope": "project",
      "area": null,
      "statement": "Tests never sleep; they wait on a condition.",
      "rationale": "A fixed sleep is slow when it is long and flaky when it is short.",
      "principleKind": "policy",
      "topicKey": "testing.no-sleeps",
      "status": "confirmed",
      "state": "current",
      "supersedesId": null,
      "supersededById": null,
      "sourceId": "src_…",
      "sourceQuote": "never sleep in a test",
      "speaker": "me",
      "confirmedBy": "me",
      "confirmedAt": "2026-11-03T10:00:00.000Z",
      "retiredAt": null,
      "retiredBy": null,
      "retiredReason": null,
      "withdrawnAt": null,
      "withdrawnBy": null,
      "withdrawnReason": null,
      "createdAt": "2026-11-03T10:00:00.000Z",
      "updatedAt": "2026-11-03T10:00:00.000Z"
    },
    {
      "kind": "decision",
      "id": "dec_…",
      "projectId": "prj_…",
      "scope": "area",
      "area": "api",
      "question": "How do routes name a project?",
      "choice": "In the path.",
      "rationale": "…",
      "decidedBy": "me",
      "supersedesId": null,
      "supersededById": null,
      "state": "current",
      "sourceId": "src_…",
      "withdrawnAt": null,
      "withdrawnBy": null,
      "withdrawnReason": null,
      "createdAt": "2026-11-03T09:00:00.000Z",
      "updatedAt": "2026-11-03T09:00:00.000Z"
    }
  ],
  "total": 2,
  "page": 1,
  "pageSize": 25,
  "search": { "available": true, "message": null }
}
```

Every item has `kind` (`decision` or `principle`), `id`, `scope`, `area`, `tags`, `state`, `createdAt` and its text: a
decision's `question`, `choice` and `rationale`; a principle's `statement`, `principleKind`, `topicKey` and
`rationale` (null when none was given). `projectId` is null for a `you` record. `total` is how many records match
on every page together, and `page` the page answered; ask for the next while `page × pageSize` is under `total`.
`me` in `decidedBy`, `speaker`, `confirmedBy`, `retiredBy` and `withdrawnBy` is the builder. `agent` is an agent that
called this API or the 10db-builder MCP, `agent:<session>` one of 10db's own sessions, and a decision that came from a Shape conversation has `decidedBy: "builder"`.

`GET /projects/:projectId/parts` answers the project's tree of parts, as the
Knowledge page draws it: `parts` (`path`, `name`, `parent`, and `changes`, the indexes of the recent changes that touched
it), `recentChanges`, `records` (each current record's `tags` and the parts its area covers) and `gone`, the parts a
record names that the repository no longer has. A record's `untagged` is true while nobody has said what it applies to,
and `lost` while its area is one the project no longer has.

`GET /projects/:projectId/paths` answers the repository's folders and files that
are not parts of that tree. With `within=<folder>` it lists the folder's direct children, at most 500; with `q=<text>` the
paths that hold that text, whatever its case, at most 50. Each of `paths` has its `path` and `file`; `more` counts those
left out.

`GET /projects/:projectId/applies` says which current records an agent gets and
why, from the code that writes a briefing. It takes `path=<folder or file>`, or `task=<id>&stage=building` (or
`planning`, `reviewing`). `applies`, `might`, `hidden` (a more specific principle on the same topic stands in) and
`leftOut` (a task's, when its briefing is full) each list records with their `words` and `because`. `searchOnly` counts
those that reach an agent only by a search or a task's words, `elsewhere` those for other work, and `found` is false for
a path the repository doesn't have.

`GET /knowledge/reach` says how often each current principle that targets every project (scope `you`) got into runs. `days` is the window
(30), and each of `principles` has its `id` and `projects`: a `projectId`, `runs` (the project's runs briefed in the
window since the principle was recorded) and `reached` (those with a briefing that held it). A principle with no run
since it was recorded is left out.

`POST /projects/:projectId/tag-suggestions` asks a model on the project's account
what records are about, and writes nothing. The body is `{ "text": "…", "ofProject": true }` for one being written, or
`{ "untagged": "principle" }` (or `"decision"`) for the newest 40 that nobody has said the place of, or
`{ "lost": "decision" }` (or `"principle"`) for the newest 80 lost ones. Each of `suggestions` has its `record` (null
for a text), `tags`, and `sure`, false for a guess. When the account can't answer, `unavailable` says why and the list
is empty, except for lost records: those are all listed, the ones with no answer unsure and with only their own
`kinds` and `stages`.

`PATCH /projects/:projectId/tags` sets the tags of up to 80 current records in
place, with no new version: `records` (each a `kind`, `id` and `tags`) and `suggested`, how many `sure` suggestions were
shown and how many were `kept` as they were (left out: none). A lost record given here also moves to scope `project`. It answers
`{ "tagged": 36 }`; a record replaced or withdrawn meanwhile is passed over, and so is
one given parts whose area exists again. With `"dryRun": true` it writes nothing and answers
`{ "dryRun": true, "wouldTag": 36 }`, or the refusal the write would meet.

**Search can be unavailable.** If a search index was damaged and the daemon could not rebuild it at start,
`search` is `{ "available": false, "message": "Search is unavailable: …" }` and a request with `q` answers an
empty `items`. A list without `q` still works. Say so to the person rather than reporting "nothing found".

## Interviews

An interview asks the builder what neither the code nor a record says, and its answers become records
([decision](architecture/decisions/2027-01-01-an-interview-asks-the-builder-what-the-code-cannot-say.md)).
`GET /projects/:projectId/interviews` lists them, `POST …/interviews/find` looks for subjects and `POST …/interviews`
with `{ about, parts }` starts one on a subject of its own. The last two answer at once while a model works on the
project's account: read the list until `finding` is false, or the interview's `busy` is null. `problem` says why one
came to nothing. Starting, answering, finishing, saving and discarding (`POST /interviews/:id/…`) are
**Refused to agent-skill-token (403)**: an answer is the builder's word.

## Decisions

### Record a decision

`POST /projects/:projectId/decisions` → **201** with the decision item (the shape above, `kind: "decision"`).

| Field       | Required             | Meaning                                                         |
| ----------- | -------------------- | --------------------------------------------------------------- |
| `question`  | yes                  | What was decided, 1 to 2000 characters.                         |
| `choice`    | yes                  | The answer, 1 to 2000.                                          |
| `rationale` | yes                  | Why, 1 to 4000.                                                 |
| `scope`     | no                   | `you`, `project` or `area`. Default `project`.                  |
| `area`      | with `scope: "area"` | The area's name. Refused (400, `area: …`) with any other scope. |
| `tags`      | no                   | Where, for what work and when it applies. Default: any.         |
| `source`    | no                   | See [Sources](#sources).                                        |
| `dryRun`    | no                   | See [Dry runs](#dry-runs).                                      |

A decision never replaces another on its own; to change one, supersede it.

### Supersede a decision (Edit)

`POST /decisions/:id/supersede` → **201** with the new decision, whose `supersedesId` is `:id`. The old one
becomes `superseded` and leaves the default list.

Name the fields to change; the rest are kept: `question`, `choice`, `rationale`, `scope`, `area`, `tags`,
`source`, `dryRun`. At least one of the first six is required (400 otherwise). `tags` replaces all three lists. Changing `scope` moves the decision: `scope:
"area"` needs `area`; moving a `you` decision into a project needs `projectId` (a `prj_…`) too.

409 if `:id` is not current, naming the current decision: `Decision dec_a is superseded; only a current decision can
be superseded (the current one is dec_b)`. A withdrawn decision says the same of the one that is current again.

### Withdraw a decision

`POST /decisions/:id/withdraw` → **200** with the decision item, now `withdrawn`, with `withdrawnAt`,
`withdrawnBy` (who) and `withdrawnReason`. Nothing is deleted: the tombstone shows with `shelf=past`.

| Field    | Required | Meaning                                                                   |
| -------- | -------- | ------------------------------------------------------------------------- |
| `reason` | yes      | Why, 1 to 2000 characters.                                                |
| `source` | no       | See [Sources](#sources).                                                  |
| `dryRun` | no       | See [Dry runs](#dry-runs); it says which decision would be current again. |

Only the current record of a chain can be withdrawn; withdrawing it makes the one before it current again. 409 if it
is already withdrawn (`Decision dec_b is already withdrawn (the current one is dec_a)`), or if a later decision
supersedes it (`A later decision (dec_b) supersedes this one; withdraw that one first (the current one is dec_c)`).

(Shape's `POST /shapes/:shapeId/decisions/:decisionId/withdraw` still works; it is the same store function.)

### Provenance of a decision

`GET /decisions/:id/provenance`: see [Provenance](#provenance).

## Principles

### Create a principle

`POST /projects/:projectId/principles` → **201** with the principle item (`kind: "principle"`). It is confirmed at
once, by the builder.

| Field                                       | Required | Meaning                                                            |
| ------------------------------------------- | -------- | ------------------------------------------------------------------ |
| `statement`                                 | yes      | One rule, phrased as an instruction, 1 to 500 characters.          |
| `kind`                                      | no       | `policy`, `heuristic` or `belief`. Default `heuristic`.            |
| `topicKey`                                  | no       | Default: made from the statement.                                  |
| `rationale`                                 | no       | Why the rule holds, 1 to 2000.                                     |
| `quote`                                     | no       | The builder's own words, up to 2000. Falls back to `source.quote`. |
| `scope`, `area`, `tags`, `source`, `dryRun` | no       | As for a decision.                                                 |

**A current principle with the same `topicKey` at the same target is replaced** by the new one, not refused: the
old becomes `superseded` and the new one's `supersedesId` names it. (A target is the scope, the project and, for
`area`, the area.) A dry run says which one it would replace.

### Supersede a principle (Edit)

`POST /principles/:id/supersede` → **201** with the new principle; its `supersedesId` is `:id`.

The successor may change `statement`, `kind` (the principle's kind), `topicKey`, `rationale`, `scope`, `area`
and `tags`; what the body leaves out is kept from the principle replaced. Name at least one of those. Moving a `you` principle
into a project needs `projectId`. Also `quote`, `source` and `dryRun`.

`quote` is not kept: it is the builder's words for this edit, so a successor with no `quote` and no `source.quote`
has none, and the earlier words stay on the record replaced (reach it through `supersedes` in provenance).

409 in two cases, each naming the record:

- `:id` is not current: `Principle pri_a is superseded; only a current principle can be superseded (the current one is pri_b)`.
- The successor's key already has a current principle at the new scope: `Principle pri_c already holds the key
  testing.no-sleeps at that scope; supersede or retire it first`. Edit or retire `pri_c` first.

### Retire a principle

`POST /principles/:id/retire` → **200** with the principle, now `retired` (`retiredAt`, `retiredBy`, `retiredReason`). A retired
principle is no longer injected anywhere, and stays in history. The principle it replaced stays `superseded`:
retiring ends a chain, where withdrawing rolls it back.

Body: `reason` (required, 1 to 2000 characters), `source` and `dryRun` (optional). 409 if it is not current, ending as
in [Errors](#errors).

### Withdraw a principle

`POST /principles/:id/withdraw` → **200** with the principle, `withdrawn`. For a mistaken record, not a changed mind
(that is retire or supersede). Withdrawing it makes the principle it replaced current again; a dry run says which.

Body: `reason` (required, 1 to 2000 characters), `source` and `dryRun` (optional).

409 if:

- it is already retired, superseded or withdrawn, ending as in [Errors](#errors);
- it is still proposed: `Principle pri_a is proposed; reject proposal prp_b instead`. A proposal is decided by
  [rejecting it](#proposals), which withdraws the principle and closes its Inbox card;
- withdrawing it would make an earlier principle current beside one that now holds its key (naming that one).

### Provenance of a principle

`GET /principles/:id/provenance`: see [Provenance](#provenance).

## Proposals

**Accepting and rejecting are refused to agent-skill-token (403).** A proposal is the builder's verdict, given on its
Inbox card only; the list below is open to it.

A managed session or 10db's answer detector can **propose** a principle. It waits in the Inbox as a proposal, state
`proposed`, and is injected nowhere until it is accepted.

- `GET /projects/:projectId/proposals?status=pending` (`pending` default, `accepted`, `rejected`) → an array of
  proposals: `{ id, projectId, kind: "principle", title, body, status, rationale, principle, sourceId, createdAt,
  updatedAt }`, where `principle` is the proposed principle (a `PrincipleDto`: `kind` there is `policy`,
  `heuristic` or `belief`). A proposal can name folders, in `principle.tags.parts`. Other proposal kinds are answered
  in the Inbox and are left out.
- `POST /proposals/:id/accept` (**Refused to agent-skill-token (403)**) → **200** with the proposal, now `accepted`, and its principle `confirmed`. Every
  field is optional, so send `{}` to accept as proposed. A field given replaces the proposal's before it is
  confirmed: `scope`, `area`, `tags`, `statement`, `kind`, `topicKey`. Also `note` (≤ 4000), `source` and `dryRun`. As on
  create, a current principle with the same key and target is replaced.
- `POST /proposals/:id/reject` (**Refused to agent-skill-token (403)**) → **200** with the proposal, `rejected`; its principle is withdrawn, with `note` as the
  reason. Every field is optional, so send `{}` to reject without a word: `note` (≤ 4000) and `source`. A reject has no
  dry run.

Either verdict closes the proposal's Inbox card. 409 if the proposal is not pending. 400 `proposal: …` for a proposal
that is not a principle's.

## Dry runs

With `agent-skill-token`, every dry run is reached but an accept's.

`"dryRun": true` on a create, supersede, retire, withdraw or accept runs every check the real write runs, then writes
nothing (not the record, not its source row). It answers **200**, as a retire and a withdrawal do and where a create
or supersede answers 201:

```json
{
  "dryRun": true,
  "wouldWrite": {
    "kind": "principle",
    "scope": "project",
    "area": null,
    "statement": "…",
    "principleKind": "policy",
    "topicKey": "testing.no-sleeps",
    "state": "current",
    "supersedesId": "pri_…",
    "…": "…"
  },
  "replaces": {
    "kind": "principle",
    "id": "pri_…",
    "state": "current",
    "statement": "…",
    "…": "…"
  },
  "restores": null
}
```

- `wouldWrite` is the item as it would be stored, without `id` or `sourceId`: on a retire or withdrawal, the record
  named with its new `state` and reason.
- `replaces` is the record that would stop being current, **as it is now**. On a supersede, retire or withdrawal that
  is the one `:id` names; on a create and an accept, the current principle with that topic key and target. It is
  `null` when no record stops being current.
- `restores` is the record a withdrawal would make current again, **as it would then be** (`state: "current"`), and
  `null` when there is none. It is `null` on every other write: retiring a principle leaves the one before it
  superseded.
- A write that would be refused answers the same 400, 404 or 409 a real one would, so a dry run is the way to ask
  "would this work, and what does it change?" before writing.

## Sources

`source` is an optional object on every write, with the same shape everywhere:

```json
{
  "via": "claude_code",
  "sessionId": "9c1f…",
  "cwd": "/Users/me/Projects/app",
  "quote": "never sleep in a test"
}
```

`via` (required, ≤ 60) names the tool; `sessionId` (≤ 200) is that tool's own session id, not one of 10db's; `cwd`
and `quote` (the builder's own words, ≤ 2000) are optional. Unknown fields are refused. The daemon stores them as
a `sources` row of kind `builder`, written in the same transaction as the write.

| Write                     | The source shows in provenance as                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A create or a supersede   | The record's own source: `sourceKind`, `sourceRef`, `origin`, `quote`. A write without `source` still gets a bare `builder` row, so every record has one. |
| Accepting a proposal      | `confirmedSource`. The principle keeps the proposal's source as its own.                                                                                  |
| A retire                  | `retired.source`.                                                                                                                                         |
| A withdrawal, a rejection | `withdrawn.source`. Rejecting a proposal withdraws its principle.                                                                                         |

These last three acts have a record already, so one without `source` writes no row and shows `null`.

## Provenance

`GET /decisions/:id/provenance` and `GET /principles/:id/provenance` answer where a record came from and what has
happened to it:

```json
{
  "id": "pri_…",
  "kind": "principle",
  "text": "Tests never sleep.",
  "state": "superseded",
  "sourceKind": "builder",
  "sourceRef": {
    "via": "claude_code",
    "sessionId": "9c1f…",
    "cwd": "/Users/me/Projects/app",
    "quote": "never sleep in a test"
  },
  "origin": { "via": "claude_code", "sessionId": "9c1f…", "cwd": "/Users/me/Projects/app" },
  "recordedAt": "2026-11-03T10:00:00.000Z",
  "by": "me",
  "quote": "never sleep in a test",
  "speaker": "me",
  "confirmedBy": "me",
  "confirmedAt": "2026-11-03T10:00:00.000Z",
  "confirmedSource": null,
  "supersedes": null,
  "supersededBy": "pri_…",
  "supersedesText": null,
  "supersededByText": "Tests never sleep; they wait on a condition.",
  "retired": null,
  "withdrawn": {
    "at": "2026-11-04T09:00:00.000Z",
    "by": "me",
    "reason": "Recorded in the wrong project.",
    "source": {
      "via": "claude_code",
      "sessionId": "9c1f…",
      "cwd": "/Users/me/Projects/app",
      "quote": "that was the wrong repo",
      "recordedAt": "2026-11-04T09:00:00.000Z"
    }
  },
  "inbox": null,
  "session": null
}
```

| Field                                | Meaning                                                                                                                                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`                               | The record in words: a principle's statement, or a decision's `question → choice`.                                                                                                                                                                       |
| `sourceKind`, `sourceRef`            | The `sources` row as stored. Kinds include `builder` (this API, and the builder's own screens), and others for answered cards and sessions.                                                                                                              |
| `origin`                             | For a builder source with a `via`: the tool, its `sessionId` and `cwd` (null when absent). Null for every other source.                                                                                                                                  |
| `recordedAt`, `by`                   | When the source was written, and who made the record (`me` for the builder, `agent`, or `agent:<session>`).                                                                                                                                              |
| `quote`, `speaker`                   | The words the record came from and who said them. A decision's quote is the source's `quote`.                                                                                                                                                            |
| `confirmedBy`, `confirmedAt`         | Principles: who confirmed it and when.                                                                                                                                                                                                                   |
| `confirmedSource`                    | Principles: the `source` the accept named, as `{ "via", "sessionId", "cwd", "quote", "recordedAt" }`. Null otherwise.                                                                                                                                    |
| `supersedes`, `supersededBy`         | The record this one replaced, and the one that replaced it (null when none).                                                                                                                                                                             |
| `supersedesText`, `supersededByText` | Those two records in words: a principle's statement, or a decision's `question → choice` (null when none).                                                                                                                                               |
| `retired`, `withdrawn`               | `{ "at", "by", "reason", "source" }` when it was retired or withdrawn; null otherwise. `source` has the shape above, or is null.                                                                                                                         |
| `inbox`                              | The Inbox card a record answers (`id`, `title`, `choice`, `note`); null otherwise.                                                                                                                                                                       |
| `session`                            | A 10db session (`id`, `workstreamId`, `shapeId`, `taskTitle`, `shapeTitle`) that wrote the record; null for a builder source. A lane session has `workstreamId` and `taskTitle`, a Shape session has `shapeId` and `shapeTitle`; the other pair is null. |
| `conversation`                       | The Plan conversation a record was converted from, as `{ "id", "title" }`: the `shapeId` in its source's ref. Null when the source names none, or one that no longer exists. `session` stays null for it.                                                |

## Recipes

Find what a project already decided about a topic, current records only:

```sh
curl -s -H "$AUTH" "$BASE/projects/$PRJ/knowledge?q=queue+retries"
```

Record a principle the builder just said, with where it came from, after checking what it would replace:

```sh
BODY=$(jq -n --arg s "$SESSION" --arg c "$PWD" '{statement: "Tests never sleep; they wait on a condition.",
  kind: "policy", topicKey: "testing.no-sleeps", rationale: "Sleeps are slow or flaky.",
  source: {via: "claude_code", sessionId: $s, cwd: $c, quote: "never sleep in a test"}}')
# What it would replace (200, nothing written):
echo "$BODY" | jq '. + {dryRun: true}' | curl -s -H "$AUTH" -H 'Content-Type: application/json' -d @- "$BASE/projects/$PRJ/principles"
# Write it (201):
echo "$BODY" | curl -s -H "$AUTH" -H 'Content-Type: application/json' -d @- "$BASE/projects/$PRJ/principles"
```

Change a principle's scope to one area and tighten its statement (the key stays):

```sh
curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"scope":"area","area":"api","statement":"API tests never sleep."}' "$BASE/principles/$PRI/supersede"
```

Retire and withdraw, with where the request came from:

```sh
curl -s -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"reason":"The queue was removed.","source":{"via":"claude_code","sessionId":"9c1f"}}' "$BASE/principles/$PRI/retire"
curl -s -H "$AUTH" -H 'Content-Type: application/json' -d '{"reason":"Recorded in the wrong project."}' "$BASE/decisions/$DEC/withdraw"
```

Ask what a withdrawal would bring back before making it (200, nothing written):

```sh
curl -s -H "$AUTH" -H 'Content-Type: application/json' -d '{"reason":"Reverted.","dryRun":true}' "$BASE/principles/$PRI/withdraw" | jq .restores
```

Accept a pending proposal as proposed, and reject one (**refused to agent-skill-token**: the builder does it on the
Inbox card):

```sh
curl -s -H "$AUTH" -H 'Content-Type: application/json' -d '{}' "$BASE/proposals/$PRP/accept"
curl -s -H "$AUTH" -H 'Content-Type: application/json' -d '{"note":"Too strict."}' "$BASE/proposals/$PRP/reject"
```

## At start

The daemon checks the decisions and principles search indexes against their tables when it starts. An index that
disagrees is logged (`daemon.log`) and rebuilt. If a rebuild fails the daemon logs that too and **keeps serving**:
the list route then reports `search.available: false` (see above). No Inbox card is raised, because the builder has
nothing to answer.
