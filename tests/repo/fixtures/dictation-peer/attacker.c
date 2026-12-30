// An agent that owns the helper's socket, then turns the process the helper is about to look at into
// the real app while another process keeps the socket.
//
//   attacker <socket path> <genuine program> silent|answers
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/event.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc != 4) return 2;
  alarm(20);
  setvbuf(stdout, NULL, _IOLBF, 0);
  struct sockaddr_un address = {.sun_family = AF_UNIX};
  strncpy(address.sun_path, argv[1], sizeof address.sun_path - 1);
  int listener = socket(AF_UNIX, SOCK_STREAM, 0);
  if (bind(listener, (struct sockaddr *)&address, sizeof address) || listen(listener, 1)) return 2;
  puts("listening");
  int connection = accept(listener, NULL, NULL);
  pid_t helper;
  socklen_t size = sizeof helper;
  if (getsockopt(connection, SOL_LOCAL, LOCAL_PEERPID, &helper, &size)) return 2;

  // Whoever uses the socket last is who the helper finds. Watching it for the challenge counts as
  // using it, so the watch is set before the real program's turn and only the queue is read after.
  int queue = kqueue();
  struct kevent watch, arrived;
  EV_SET(&watch, connection, EVFILT_READ, EV_ADD, 0, 0, NULL);
  if (kevent(queue, &watch, 1, NULL, 0, NULL)) return 2;
  struct timespec deadline = {.tv_sec = 10};

  // The helper is held until the real program runs, so that its first look always finds it.
  kill(helper, SIGSTOP);
  int running[2];
  if (pipe(running)) return 2;
  pid_t child = fork();
  if (child == 0) {
    dup2(running[1], 1);
    write(connection, "H", 1);
    execl(argv[2], argv[2], (char *)NULL);
    _exit(2);
  }
  char byte;
  ssize_t started = read(running[0], &byte, 1);
  kill(helper, SIGCONT);
  if (started != 1) return 2;

  // The challenge arriving shows that first look has passed.
  if (kevent(queue, NULL, 0, &arrived, 1, &deadline) != 1) return 2;
  char challenge[32];
  if (recv(connection, challenge, sizeof challenge, MSG_WAITALL) != sizeof challenge) return 2;
  puts("challenged");
  int answers = strcmp(argv[3], "answers") == 0;
  if (answers) write(connection, challenge, sizeof challenge);

  // Whatever the helper says next is what it gave the attack.
  char heard[256] = {0};
  struct pollfd said = {.fd = connection, .events = POLLIN};
  ssize_t count = 0;
  if (poll(&said, 1, answers ? 10000 : 1000) == 1)
    count = recv(connection, heard, sizeof heard - 1, 0);
  printf("heard:%s\n", count > 0 ? heard : "");

  kill(child, SIGKILL);
  waitpid(child, NULL, 0);
  return 0;
}
