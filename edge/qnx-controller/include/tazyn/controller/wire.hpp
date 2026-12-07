// SPDX-License-Identifier: Apache-2.0
// TAZYN wire protocol v1 — line-oriented, ASCII, versioned.
// Specification: docs/architecture/EVENT_CONTRACTS.md ("Controller wire protocol v1").
//
//   <VERB> v=1 key=value key=value ...\n
//
// Every inbound line yields zero or more `EVT` lines followed by exactly one
// terminal line: ACK, STATE, STATS, ERR or BYE.
#pragma once

#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <vector>

#include "tazyn/controller/state_machine.hpp"

namespace tazyn::controller::wire {

inline constexpr std::size_t kMaxLineBytes = 512;
inline constexpr std::size_t kMaxValueBytes = 128;

struct Line {
  std::string verb;
  std::map<std::string, std::string> fields;
};

/// Strict parser. Rejects oversize lines, bad tokens, duplicate keys,
/// missing/unsupported `v`. Returns false with a short machine-readable error.
bool parse(std::string_view text, Line& out, std::string& error);

bool get_i64(const Line& l, const char* key, std::int64_t& out);
bool get_u64(const Line& l, const char* key, std::uint64_t& out);

std::string format_state(const Snapshot& s);
std::string format_event(const AuditEvent& e);
std::string format_ack(std::string_view cmd, std::string_view id, const Decision& d);
std::string format_error(std::string_view code, std::string_view detail);

enum class ClockMode { Simulation, Realtime };

/// Glue between text commands and the Controller. Portable; used by the host
/// front-end (stdin/stdout) and the QNX front-end (native message passing).
class CommandProcessor {
 public:
  using StatsProvider = std::function<std::string()>;

  CommandProcessor(Controller& c, ClockMode mode, StatsProvider stats = {});

  /// Handle one inbound line. `realtime_now` is used only in Realtime mode;
  /// in Simulation mode time only moves via TICK.
  std::vector<std::string> handle(std::string_view line, Millis realtime_now);

  bool quit_requested() const { return quit_; }

 private:
  void append_events(std::vector<std::string>& out);

  Controller& ctl_;
  ClockMode mode_;
  StatsProvider stats_;
  bool quit_ = false;
};

}  // namespace tazyn::controller::wire
