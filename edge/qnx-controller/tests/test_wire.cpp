// SPDX-License-Identifier: Apache-2.0
// Wire protocol v1 tests, including the cross-language golden session shared
// with the Python adapter (packages/event-schemas/wire/v1/golden_session.txt).
#include <cstdlib>
#include <fstream>
#include <string>
#include <type_traits>

#include "../qnx/line_request.hpp"
#include "tazyn/controller/wire.hpp"
#include "test_framework.hpp"

using namespace tazyn::controller;
using namespace tazyn::controller::wire;

TEST(wire, ipc_request_bounds_cover_the_bytes_copied) {
  static_assert(std::is_trivial_v<tazyn::qnx::LineRequest>);
  static_assert(std::is_standard_layout_v<tazyn::qnx::LineRequest>);
  tazyn::qnx::LineRequest req{};
  REQUIRE(req.set_line(""));
  CHECK_EQ(req.length, 0U);
  CHECK_EQ(req.line[0], '\0');
  std::string bytes("QUERY v=1");
  bytes.resize(kMaxLineBytes, ' ');
  REQUIRE(req.set_line(bytes));
  CHECK_EQ(req.length, kMaxLineBytes);
  CHECK_EQ(std::string(req.line, req.length), bytes);
  CHECK_EQ(req.line[kMaxLineBytes], '\0');
  // The grammar parser tolerates a line ending. The IPC buffer must still
  // refuse an overlong input and preserve the previously valid request.
  Line parsed;
  std::string error;
  bytes.push_back('\r');
  REQUIRE(parse(bytes, parsed, error));
  CHECK(!req.set_line(bytes));
  CHECK(!req.set_line(std::string(kMaxLineBytes * 2, 'X')));
  CHECK_EQ(req.length, kMaxLineBytes);
  CHECK_EQ(req.line[0], 'Q');
  CHECK_EQ(req.line[kMaxLineBytes], '\0');
}

TEST(wire, parses_valid_line) {
  Line l;
  std::string err;
  REQUIRE(parse("REC v=1 id=r1 seq=3 issued=100 ttl=5000 ns=20000 ew=15000 conf=900\n", l, err));
  CHECK_EQ(l.verb, std::string("REC"));
  std::int64_t ns = 0;
  CHECK(get_i64(l, "ns", ns));
  CHECK_EQ(ns, 20000);
}

TEST(wire, rejects_malformed_lines) {
  Line l;
  std::string err;
  CHECK(!parse("", l, err));
  CHECK(!parse("rec v=1", l, err));                      // lowercase verb
  CHECK(!parse("REC id=r1", l, err));                    // missing v
  CHECK_EQ(err, std::string("MISSING_VERSION"));
  CHECK(!parse("REC v=2", l, err));
  CHECK_EQ(err, std::string("UNSUPPORTED_VERSION"));
  CHECK(!parse("REC v=1 v=1", l, err));
  CHECK_EQ(err, std::string("DUPLICATE_KEY"));
  CHECK(!parse("REC v=1 id", l, err));
  CHECK(!parse("REC v=1 ID=x", l, err));
  CHECK(!parse("REC v=1 id=a\tb", l, err));
  CHECK(!parse("EVT v=1 detail=green_ms=3000", l, err));  // "=" inside a value
  CHECK_EQ(err, std::string("BAD_VALUE"));
  CHECK(!parse(std::string(600, 'A'), l, err));
  CHECK_EQ(err, std::string("LINE_TOO_LONG"));
}

TEST(wire, integer_fields_are_strict) {
  Line l;
  std::string err;
  REQUIRE(parse("TICK v=1 now=12x", l, err));
  std::int64_t v = 0;
  CHECK(!get_i64(l, "now", v));
}

TEST(wire, every_command_yields_exactly_one_terminal_line) {
  Controller c{TimingConfig{}};
  c.start(0);
  CommandProcessor p(c, ClockMode::Simulation);
  const char* cmds[] = {"TICK v=1 now=5000", "QUERY v=1", "HB v=1", "garbage", "NOPE v=1",
                        "REC v=1 id=x seq=1 issued=5000 ttl=4000 ns=20000 ew=20000 conf=900",
                        "EMERG v=1 id=e1 group=XX issued=5000 ttl=1000", "STATS v=1", "TICK v=1"};
  for (const char* cmd : cmds) {
    auto out = p.handle(cmd, 0);
    REQUIRE(!out.empty());
    int terminals = 0;
    for (const auto& l : out) if (l.rfind("EVT ", 0) != 0) ++terminals;
    CHECK_EQ(terminals, 1);
    CHECK(out.back().rfind("EVT ", 0) != 0);
  }
}

TEST(wire, tick_refused_in_realtime_mode) {
  Controller c{TimingConfig{}};
  c.start(0);
  CommandProcessor p(c, ClockMode::Realtime);
  auto out = p.handle("TICK v=1 now=100", 50);
  CHECK(out.back().rfind("ERR v=1 code=NOT_PERMITTED", 0) == 0);
}

TEST(wire, golden_session_matches) {
  const char* env = std::getenv("TAZYN_GOLDEN");
#ifdef TAZYN_GOLDEN_PATH
  std::string path = env ? env : TAZYN_GOLDEN_PATH;
#else
  std::string path = env ? env : "";
#endif
  std::ifstream f(path);
  if (!f) {
    // Explicit, visible failure: a missing contract fixture is not a pass.
    tt::fail(__FILE__, __LINE__, "golden fixture not found: '" + path + "' (set TAZYN_GOLDEN)");
    return;
  }
  TimingConfig cfg;
  cfg.allow_fault_injection = true;
  Controller c(cfg);
  c.start(0);
  CommandProcessor p(c, ClockMode::Simulation);
  std::vector<std::string> expected, actual;
  std::string line;
  while (std::getline(f, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.rfind("> ", 0) == 0) {
      for (auto& o : p.handle(line.substr(2), 0)) {
        // Every outbound line must itself satisfy the v1 grammar.
        Line parsed;
        std::string perr;
        if (!parse(o, parsed, perr)) tt::fail(__FILE__, __LINE__, "outbound line violates v1 (" + perr + "): " + o);
        actual.push_back(o);
      }
    } else if (line.rfind("< ", 0) == 0) {
      expected.push_back(line.substr(2));
    }
  }
  REQUIRE(!expected.empty());  // an empty fixture must never pass vacuously
  CHECK_EQ(actual.size(), expected.size());
  for (std::size_t i = 0; i < std::min(actual.size(), expected.size()); ++i) {
    if (actual[i] != expected[i]) {
      tt::fail(__FILE__, __LINE__, "golden mismatch #" + std::to_string(i) + "\n    expected: " + expected[i] +
                                       "\n    actual:   " + actual[i]);
      break;
    }
  }
}
