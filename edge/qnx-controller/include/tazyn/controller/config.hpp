// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — controller timing configuration and its validation.
//
// IMPORTANT: every default below is an ILLUSTRATIVE DEMO VALUE for a simulated
// intersection. Real signal timings are set by a qualified traffic engineer
// from local regulations, approach speeds, geometry and pedestrian needs.
#pragma once

#include <string>
#include <vector>

#include "tazyn/controller/types.hpp"

namespace tazyn::controller {

struct TimingConfig {
  // Signal timing (ms)
  Millis startup_all_red_ms = 4000;
  Millis min_green_ms = 7000;
  Millis max_green_ms = 60000;
  Millis yellow_ms = 3500;
  Millis all_red_ms = 2000;
  Millis fixed_green_ns_ms = 20000;   // fixed-time plan, used in FixedTime/Fallback
  Millis fixed_green_ew_ms = 20000;
  Millis max_cycle_ms = 150000;

  // Recommendation acceptance policy
  Millis max_recommendation_ttl_ms = 30000;
  Millis max_clock_skew_ms = 500;       // tolerated "issued in the future"
  Millis max_green_step_ms = 15000;     // largest change vs. current plan
  int min_confidence_permille = 600;

  // Evaluation monitoring: a gap between evaluations larger than this is
  // recorded as LATE_EVALUATION (the control loop or simulation step overran).
  Millis max_evaluation_gap_ms = 1000;

  // Watchdog
  Millis comm_timeout_ms = 5000;        // optimizer silence => Fallback

  // Emergency preemption
  Millis max_emergency_ttl_ms = 60000;
  Millis emergency_max_hold_ms = 45000; // hard cap on a held green

  // Demo-only: allows the FAULT wire command (fault-injection demos).
  bool allow_fault_injection = false;
};

struct ConfigError {
  std::string field;
  std::string message;
};

/// Validates static bounds and internal consistency. A controller must never be
/// constructed from a config that returns a non-empty error list.
std::vector<ConfigError> validate(const TimingConfig& c);

/// Parses "key = value" lines ('#' comments allowed). Unknown keys are errors.
/// Returns false and fills `errors` on failure; `out` is only valid on success.
bool parse_config(const std::string& text, TimingConfig& out, std::vector<ConfigError>& errors);

}  // namespace tazyn::controller
