import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The one program that stands for every executable of a fake 10db.app bundle: copied in as
 * tendb-desktop and tendb-node, it is a real binary at the bundle's path, which is what the installer
 * recognises the app by. FIXTURE_ROLE picks what it does:
 *
 * - window: starts the daemon (the tendb-node beside it) on a pipe and stays until the file named
 *   by STUB_WINDOW_UNTIL exists or a signal ends it, which closes the pipe;
 * - daemon: starts the install script (STUB_INSTALL_SCRIPT) as its child and exits when the pipe
 *   closes. With STUB_DAEMON_GIVES_PIDS the script is told its own pid and its parent's as
 *   --quit-pid, as the self-update does;
 * - idle: stays until a signal ends it.
 *
 * The window and daemon write their pid to `$STUB_STATE/<role>.pid`.
 */
const SOURCE = String.raw`
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

static void record_pid(const char *role) {
  const char *state = getenv("STUB_STATE");
  char path[4096];
  FILE *file;
  if (!state) return;
  snprintf(path, sizeof path, "%s/%s.pid", state, role);
  file = fopen(path, "w");
  if (!file) return;
  fprintf(file, "%d\n", (int)getpid());
  fclose(file);
}

static int window(char **argv) {
  const char *state = getenv("STUB_STATE");
  const char *until = getenv("STUB_WINDOW_UNTIL");
  char fifo[4096], daemon[4096];
  char *slash = strrchr(argv[0], '/');
  pid_t child;
  if (!state || !until || !slash) return 2;
  record_pid("window");
  snprintf(fifo, sizeof fifo, "%s/daemon-stdin", state);
  snprintf(daemon, sizeof daemon, "%.*s/tendb-node", (int)(slash - argv[0]), argv[0]);
  if (mkfifo(fifo, 0600) != 0) return 2;
  child = fork();
  if (child == 0) {
    int in = open(fifo, O_RDONLY);
    dup2(in, 0);
    close(in);
    setenv("FIXTURE_ROLE", "daemon", 1);
    argv[0] = daemon;
    execv(daemon, argv);
    _exit(127);
  }
  if (open(fifo, O_WRONLY) < 0) return 2;
  while (access(until, F_OK) != 0) usleep(50000);
  return 0;
}

static int daemon_role(int argc, char **argv) {
  const char *script = getenv("STUB_INSTALL_SCRIPT");
  char self[32], parent[32];
  char **args = calloc((size_t)argc + 7, sizeof *args);
  int n = 0, i;
  char buffer[256];
  pid_t child;
  if (!script || !args) return 2;
  record_pid("daemon");
  snprintf(self, sizeof self, "%d", (int)getpid());
  snprintf(parent, sizeof parent, "%d", (int)getppid());
  args[n++] = "/bin/bash";
  args[n++] = (char *)script;
  for (i = 1; i < argc; i++) args[n++] = argv[i];
  if (getenv("STUB_DAEMON_GIVES_PIDS")) {
    args[n++] = "--quit-pid";
    args[n++] = self;
    args[n++] = "--quit-pid";
    args[n++] = parent;
  }
  child = fork();
  if (child == 0) {
    int none = open("/dev/null", O_RDONLY);
    dup2(none, 0);
    close(none);
    unsetenv("FIXTURE_ROLE");
    execv("/bin/bash", args);
    _exit(127);
  }
  while (read(0, buffer, sizeof buffer) > 0) {}
  return 0;
}

int main(int argc, char **argv) {
  const char *role = getenv("FIXTURE_ROLE");
  if (role && strcmp(role, "window") == 0) return window(argv);
  if (role && strcmp(role, "daemon") == 0) return daemon_role(argc, argv);
  for (;;) pause();
}
`;

let built: { dir: string; executable: string } | undefined;

/**
 * Compiles the fixture program once per test process and returns its path. Only the tests that
 * start fixture processes call it, on a Mac with the command line tools.
 */
export function fixtureExecutable(): string {
  if (built) return built.executable;
  const dir = mkdtempSync(join(tmpdir(), 'app-fixture-'));
  const source = join(dir, 'fixture.c');
  const executable = join(dir, 'fixture');
  writeFileSync(source, SOURCE);
  const compiled = spawnSync('cc', ['-o', executable, source], { encoding: 'utf8' });
  if (compiled.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`cc could not build the app fixture: ${compiled.stderr}`);
  }
  built = { dir, executable };
  process.once('exit', () => {
    rmSync(dir, { recursive: true, force: true });
  });
  return executable;
}
