// procread <half1> <half2>: how many other processes show the joined text in their arguments or environment.
// The text comes in two halves so no command line that runs this holds it.
// PROC_SELF=1 says the read works where this ran, so PROC_OTHERS=0 is the sandbox and not a broken reader.
#include <stdio.h>
#include <string.h>
#include <sys/sysctl.h>
#include <unistd.h>

static char buf[1 << 20];

static int holds(int pid, const char *text) {
  int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
  size_t size = sizeof buf;
  if (sysctl(mib, 3, buf, &size, NULL, 0) != 0) return 0;
  return memmem(buf, size, text, strlen(text)) != NULL;
}

int main(int argc, char **argv) {
  char text[256];
  if (argc != 3) return 2;
  snprintf(text, sizeof text, "%s%s", argv[1], argv[2]);
  int others = 0;
  for (int pid = 1; pid < 100000; pid++)
    if (pid != getpid() && holds(pid, text)) others++;
  printf("PROC_SELF=%d\nPROC_OTHERS=%d\n", holds(getpid(), argv[1]), others);
  return 0;
}
