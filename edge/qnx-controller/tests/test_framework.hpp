// SPDX-License-Identifier: Apache-2.0
// Minimal dependency-free test harness. Chosen over GoogleTest/Catch2 so the
// SAME test binary can be cross-compiled with qcc and run on a QNX target
// without porting a third-party framework.
#pragma once

#include <cstdio>
#include <cstdlib>
#include <functional>
#include <string>
#include <vector>

namespace tt {

struct Case {
  const char* suite;
  const char* name;
  std::function<void()> fn;
};

inline std::vector<Case>& registry() {
  static std::vector<Case> r;
  return r;
}

inline int& failures() {
  static int f = 0;
  return f;
}

struct Registrar {
  Registrar(const char* suite, const char* name, std::function<void()> fn) {
    registry().push_back({suite, name, std::move(fn)});
  }
};

inline void fail(const char* file, int line, const std::string& msg) {
  ++failures();
  std::fprintf(stderr, "  FAIL %s:%d: %s\n", file, line, msg.c_str());
}

}  // namespace tt

#define TT_CAT2(a, b) a##b
#define TT_CAT(a, b) TT_CAT2(a, b)
#define TEST(suite, name)                                                        \
  static void TT_CAT(test_, TT_CAT(suite, TT_CAT(_, name)))();                   \
  static tt::Registrar TT_CAT(reg_, TT_CAT(suite, TT_CAT(_, name)))(             \
      #suite, #name, TT_CAT(test_, TT_CAT(suite, TT_CAT(_, name))));             \
  static void TT_CAT(test_, TT_CAT(suite, TT_CAT(_, name)))()

#define CHECK(cond)                                         \
  do {                                                      \
    if (!(cond)) tt::fail(__FILE__, __LINE__, "CHECK(" #cond ")"); \
  } while (0)

#define CHECK_EQ(a, b)                                                                        \
  do {                                                                                        \
    auto _va = (a);                                                                           \
    auto _vb = (b);                                                                           \
    if (!(_va == _vb))                                                                        \
      tt::fail(__FILE__, __LINE__, std::string("CHECK_EQ(" #a ", " #b ") values differ"));    \
  } while (0)

#define REQUIRE(cond)                                                    \
  do {                                                                   \
    if (!(cond)) { tt::fail(__FILE__, __LINE__, "REQUIRE(" #cond ")"); return; } \
  } while (0)
