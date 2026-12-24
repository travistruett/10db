# A full folder memory keeps what it has

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-17-a-chat-start-lists-only-the-folders-that-changed.md` (how many folders the
  memory holds and what it does when full; what a walk looks for and denies is unchanged)

## Decision

The memory of folder listings (`sandbox/directory-listings.ts`) holds at most 250,000 folders. When it is full:

- It keeps what it has. A folder it doesn't know is listed on every walk, with no timestamps read first.
- A folder no walk has reached for a day may be forgotten to make room. The memory is searched for those at most
  once an hour, and only when it is full and a walk meets a folder it doesn't know.

## Why

The limit was 100,000, and a full memory forgot the folder walked longest ago. The builder's projects hold 126,901
folders, so each was forgotten just before the next walk needed it. Nothing was ever remembered, and every chat's
start paid for reading the timestamps, listing every folder and forgetting: 7.8 and 9.7 s, against 3.8 s for the
first walk.

Measured with `pnpm --filter @10db/daemon measure:open-reads`, on a made-up tree of 130,000 folders in five projects:

| Walk                                  | Time        | Folders listed |
| ------------------------------------- | ----------- | -------------- |
| Nothing remembered                    | 2.0-2.1 s   | 130,000        |
| 250,000 limit, first                  | 2.55 s      | 130,000        |
| 250,000 limit, second and third       | 0.58 s      | 0              |
| After a `.env` is added to one folder | 0.59 s      | 1              |
| 65,000 limit, first                   | 2.21 s      | 130,000        |
| 65,000 limit, each later one          | 1.29-1.32 s | 65,000         |

An earlier run on a busier Mac gave slower and more scattered times, with the same counts. The memory of 130,000
folders took about 50 MB, so a full one should take about 100 MB.

- **The walk that fills the memory costs more than remembering nothing**, one timestamp read for each folder it
  stores. The background walk at launch usually pays it.
- **Turned down: a higher limit alone.** The same cliff comes back once the projects outgrow it.
- **Turned down: a limit that follows the folder count.** The daemon's memory would have no upper limit.
- **Turned down: skipping more dependency folders.** A secret file inside one would stay readable.
- Cost if wrong: a memory full of recent lane copies leaves a newly added project unremembered for up to about a
  day. Its folders are listed on every walk, so a start is slower but no secret file is missed. After a day with no
  chat, a full memory can also forget project folders, and one start lists them again.
