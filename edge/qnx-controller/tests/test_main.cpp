// SPDX-License-Identifier: Apache-2.0
#include <cstring>

#include "test_framework.hpp"

int main(int argc, char** argv) {
  const char* only_suite = nullptr;
  for (int i = 1; i < argc; ++i) {
    if (std::strcmp(argv[i], "--suite") == 0 && i + 1 < argc) only_suite = argv[++i];
    else if (std::strcmp(argv[i], "--list") == 0) {
      for (const auto& c : tt::registry()) std::printf("%s.%s\n", c.suite, c.name);
      return 0;
    }
  }
  int run = 0;
  for (const auto& c : tt::registry()) {
    if (only_suite && std::strcmp(only_suite, c.suite) != 0) continue;
    const int before = tt::failures();
    c.fn();
    ++run;
    std::printf("[%s] %s.%s\n", tt::failures() == before ? " OK " : "FAIL", c.suite, c.name);
  }
  std::printf("%d test(s) run, %d failed check(s)\n", run, tt::failures());
  if (run == 0) {
    std::fprintf(stderr, "no tests matched\n");
    return 2;
  }
  return tt::failures() == 0 ? 0 : 1;
}
