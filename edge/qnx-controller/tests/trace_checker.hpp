// SPDX-License-Identifier: Apache-2.0
// Independent trace checker: re-derives safety properties from the audit trail
// and per-tick outputs, WITHOUT using the controller's internal timing logic.
#pragma once

#include <map>
#include <sstream>
#include <string>
#include <vector>

#include "tazyn/controller/state_machine.hpp"

namespace tracecheck {

using namespace tazyn::controller;

inline std::map<std::string, std::string> fields(const std::string& detail) {
  std::map<std::string, std::string> m;
  std::stringstream ss(detail);
  std::string item;
  while (std::getline(ss, item, ',')) {
    auto eq = item.find('=');
    if (eq != std::string::npos) m[item.substr(0, eq)] = item.substr(eq + 1);
  }
  return m;
}

inline bool parse_state(const std::string& s, State& out) {
  for (int i = 0; i <= static_cast<int>(State::FaultAllRed); ++i) {
    if (to_string(static_cast<State>(i)) == s) { out = static_cast<State>(i); return true; }
  }
  return false;
}

struct Violation {
  Millis t;
  std::string what;
};

/// Checks: legal transitions only; yellow / all-red / startup intervals last AT LEAST
/// their configured duration (and at most `slack_ms` longer, slack = the largest gap
/// between evaluations in the run); min_green <= green <= max_green + slack.
/// Intervals cut short by a FAULT are exempt (the fault direction is always all-red).
inline std::vector<Violation> check_transitions(const std::vector<AuditEvent>& events, const TimingConfig& cfg,
                                                Millis slack_ms = 0) {
  auto within = [&](Millis d, Millis lo) { return d >= lo && d <= lo + slack_ms; };
  std::vector<Violation> v;
  bool have_prev = false;
  State cur = State::InitAllRed;
  Millis entered = 0;
  for (const auto& e : events) {
    if (e.type == "START") { have_prev = true; cur = State::InitAllRed; entered = e.t; continue; }
    if (e.type != "TRANSITION" && e.type != "FAULT") continue;
    auto f = fields(e.detail);
    State from{}, to{};
    if (!parse_state(f["from"], from)) { v.push_back({e.t, "unparseable from"}); continue; }
    if (e.type == "FAULT") { cur = State::FaultAllRed; entered = e.t; continue; }
    if (!parse_state(f["to"], to)) { v.push_back({e.t, "unparseable to"}); continue; }
    if (have_prev && from != cur) v.push_back({e.t, "transition from unexpected state " + f["from"]});
    if (!transition_allowed(from, to)) v.push_back({e.t, "illegal transition " + f["from"] + "->" + f["to"]});
    const Millis d = e.t - entered;
    switch (from) {
      case State::NsYellow:
      case State::EwYellow:
        if (!within(d, cfg.yellow_ms)) v.push_back({e.t, "yellow duration " + std::to_string(d)});
        break;
      case State::AllRedAfterNs:
      case State::AllRedAfterEw:
        if (!within(d, cfg.all_red_ms)) v.push_back({e.t, "all-red duration " + std::to_string(d)});
        break;
      case State::InitAllRed:
        if (to != State::InitAllRed && !within(d, cfg.startup_all_red_ms))
          v.push_back({e.t, "startup all-red duration " + std::to_string(d)});
        break;
      case State::NsGreen:
      case State::EwGreen:
        if (d < cfg.min_green_ms) v.push_back({e.t, "green shorter than min: " + std::to_string(d)});
        if (d > cfg.max_green_ms + slack_ms) v.push_back({e.t, "green longer than max: " + std::to_string(d)});
        break;
      case State::FaultAllRed:
        break;
    }
    cur = to;
    entered = e.t;
    have_prev = true;
  }
  return v;
}

}  // namespace tracecheck
