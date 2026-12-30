// Stands in for the real 10db, started in place of an agent's process: it says it is running and then
// does nothing with the socket it inherited.
#include <unistd.h>

int main(void) {
  alarm(20);
  write(1, "r", 1);
  sleep(20);
  return 0;
}
