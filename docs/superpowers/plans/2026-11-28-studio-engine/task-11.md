# Task 11: the host says what it still needs, and a guide moves a project onto it

Read the index's Brief and Global Constraints first. Size: Feature (one Settings card and one guide). Goal task
`tsk_01a21a42-37b2-72e7-98ff-632e6e0d7f19`. Builds on task 10. No Rust, no daemon change.

**Files:** new `apps/desktop/src/views/settings/always-on-host-card.tsx`, mounted in
`remote-access-section.tsx`; `views/settings/AGENTS.md`; new `docs/moving-a-project-to-another-mac.md`; a link to
it from `remote-access-guide.tsx`.

**Calls:** `readOpenAtLogin`, `openAtLoginAvailable`, `SharingStatusDto.stayReachable`, `PowerFactsDto` (quoted
at the end of this card); the queries behind `GET /sharing` (state and
`stayReachable`), `GET /sharing/power`, GitHub's login status (`daemon/github-queries.ts`), the accounts list
(`daemon/account-queries.ts`) and `GET /admission` (`freeBytes` against `diskFloorBytes`).

**State-table rows:** none.

**The card, "Always-On Host",** under Remote Access's checklist, on the host's own window only (Remote Access is
not shown in a remote window, task 5). It is the builder's list for a Mac that hosts all day, apart from the
sharing state: the Ready state and the title bar's icon keep their meaning (the index's call 5).

| Row                              | Passes when                                  | Its fix                                              |
| -------------------------------- | -------------------------------------------- | ---------------------------------------------------- |
| Shared on your tailnet           | the sharing state is Ready                   | the checklist above                                  |
| Open at Login                    | the login item is on                         | the switch                                           |
| Stay Reachable                   | `stayReachable`                              | the switch                                           |
| Restarts after a power failure   | on, or the Mac has no such setting           | the command from task 10                             |
| GitHub signed in                 | a login is read                              | a link to Settings › Integrations                    |
| An account connected             | at least one account is ready                | a link to Settings › Billing                         |
| Free disk                        | free bytes are above the floor               | a link to Settings › Capacity                        |

- The card's head reads "Ready to host all day" only when every row passes; else "N things left". A row that
  can't be read says so and counts as not passing. FileVault is a line under the list, never a failing row: it is
  the builder's choice.
- In a browser build the Open at Login row says it is set in the installed app.

**The guide**, one page, plain steps, checked against what the app does today:

1. On the new Mac: install 10db, Tailscale and `gh`; sign in to each; turn on Remote Access, Open at Login and
   Stay Reachable.
2. Sign in to accounts there: keyed accounts in Settings › Billing; a ChatGPT or Claude plan on that Mac itself.
3. Clone the repository there, then Add Project with that Mac's path.
4. On the laptop: Add Host with the name and a code. On the phone: pair again with the new Mac's code and
   install its web app; the old Mac's stays until removed.
5. What comes along: the repository and its remote. What stays on the old Mac: its tasks, goals, history,
   Knowledge, settings, accounts and everything under `~/Library/Application Support/10db`. Moving that database
   is not built.
6. After a power cut with FileVault on: what to expect, and the two choices, in task 10's words.

**Tests.** None: the card draws readings that each have their own check. Click through it in the dev UI and put a
screenshot in the pull request. The goal's third criterion (a project added by typed path on the Studio runs a
task to a merged pull request with the Studio's own GitHub login) is today's behavior on any Mac and waits for
the Studio.

**Spec:** "3.1 Remote Access" (a Ready card waits for slice 4), "1. Decisions" (R1: nothing syncs).

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// packages/contracts/src/sharing.ts
SharingStatusDto: stayReachable: z.boolean().default(false) // added
export const StayReachableBody = z.object({ enabled: z.boolean() }); // PUT /sharing/stay-reachable, this Mac only
export const PowerFactsDto = z.object({ fileVault: z.boolean().nullable(),
  restartsAfterPowerFailure: z.boolean().nullable() }); // GET /sharing/power; null: unreadable or no such setting
// apps/desktop/src/desktop/open-at-login.ts
export function openAtLoginAvailable(): boolean; // the installed app, never a browser or a dev build
export function readOpenAtLogin(): Promise<boolean>;
export function setOpenAtLogin(on: boolean): Promise<void>;
```
