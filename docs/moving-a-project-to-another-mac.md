# Moving a project to another Mac

A project moves to another Mac, such as a Mac that hosts all day, by setting it up there again. Nothing syncs
between two 10db installs: each Mac keeps its own database, and the laptop then drives the new Mac as a window.

1. **On the new Mac, install and sign in.** Install 10db, Tailscale and GitHub's `gh`, and sign in to each. In
   10db open Settings › Remote Access: finish the checklist and Share, then turn on Open at Login and Stay
   Reachable. The Always-On Host card on that page lists what is still left.
2. **Sign in to accounts on the new Mac.** A keyed account (an Anthropic API key, Bedrock, OpenRouter) is typed
   into Settings › Accounts, from that Mac or from the laptop's window. A ChatGPT or Claude plan signs in on the new
   Mac itself: its sign-in finishes in a browser or terminal there.
3. **Clone the repository on the new Mac,** then choose New Project and give it that Mac's path (Choose Folder,
   or type the path).
4. **Point your devices at it.** On the laptop, Add Host with the new Mac's tailnet name and the code from its
   Settings › Devices › Pair a Device. On the phone, pair again with a code from the new Mac and install its web
   app; the old Mac's web app stays until you remove it.
5. **Know what comes along.** The repository and its remote come along, so the project's branches and pull
   requests are all there. What stays on the old Mac: its tasks, goals, history, Knowledge, settings, accounts
   and everything under `~/Library/Application Support/10db`. To take all of 10db's data with you, or to replace
   a lost Mac from the nightly copy in Google Drive, follow
   [Restoring 10db from a backup](restoring-10db-from-a-backup.md). That replaces the data on the new Mac rather
   than adding one project to it.
6. **Know what a power cut does.** With FileVault on, after a restart the new Mac waits at the macOS login
   screen, and 10db stays down until someone signs in. FileVault on keeps the disk encrypted and needs your
   password after every restart: at the Mac, or over SSH if Remote Login is on (macOS 26 or later). Screen
   Sharing works only once the disk is unlocked; sign in with it then to start 10db. Until someone has signed
   in to macOS, the Tailscale app isn't connected, so SSH and Screen Sharing work only from the same local
   network. FileVault off allows automatic login and leaves the disk readable to whoever holds the Mac. Remote
   Access shows which this Mac has, and whether it restarts by itself when the power comes back; turning that on
   is one command it shows, run once in Terminal.
