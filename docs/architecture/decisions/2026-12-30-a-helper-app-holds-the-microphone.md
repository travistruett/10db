# A helper app holds the microphone, and records only for 10db

- **Date:** 2026-12-30

## Decision

10db records through `10db Dictation.app`, a helper in `Contents/Helpers` with an id and a microphone permission of
its own. 10db itself never gets the microphone: no `NSMicrophoneUsageDescription` in its Info.plist and no
`device.audio-input` entitlement on the app or its Node runtime. A repo test and `sign-app.sh` fail if either appears.

The shell opens the helper through Launch Services with one argument, a socket it made in a folder of the builder's
alone. The helper records only for the process at the other end, and only after, in this order:

1. that process's running code (by audit token, never the file at its path) is `app.10db.desktop`, signed with a
   Developer ID certificate of the helper's own team;
2. it sends back 32 fresh random bytes;
3. the socket still names the same program (pid and pid version) and holds nothing more.

The program is compared again before the microphone opens and before any words are sent. Every refusal and error ends
the helper with nothing written. A helper signed with no team answers nobody, except a test build
(`app.10db.desktop.dictation.dev...`), which proves no identity; the dev window resets that build's permission when it
opens and when it closes.

## Why

macOS counts what an agent runs as part of 10db, the helper's program run directly included, so any permission 10db
held would be an agent's too. Only the helper opened through Launch Services counts as itself. An agent allowed to
open apps (a lane's sandbox denies `lsopen`; a chat with Full access can) can open it, so it has to check who asked.

One look at the socket is not enough. macOS names the process that last used the other end, looked up when asked, so an
agent can say hello, then have that process run the real 10db in its place while another process keeps the socket
(measured, macOS 27.2). The challenge makes the process that holds the socket use it again before the second look.
"Uses" includes reading, writing, and even waiting on the socket with `poll` or `kqueue`, so 10db must never read or
watch a descriptor it inherited: a program started with this socket as its input that did would pass as its holder.
10db reads nothing from its standard input, and what it writes to standard error is caught by the third check.

An agent allowed Accessibility could press the real dictation button, as it can press fn-fn today. macOS's orange
microphone dot names 10db Dictation.

Turned down: giving 10db the permission (every agent inherits it), and an XPC service (it takes the app's identity,
so it shares the app's permission).
