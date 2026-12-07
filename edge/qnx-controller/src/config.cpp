// SPDX-License-Identifier: Apache-2.0
#include "tazyn/controller/config.hpp"

#include <algorithm>
#include <cctype>
#include <charconv>
#include <sstream>
#include <string_view>

namespace tazyn::controller {
namespace {

void check_range(std::vector<ConfigError>& errs, const char* field, Millis v, Millis lo, Millis hi) {
  if (v < lo || v > hi) {
    std::ostringstream os;
    os << "value " << v << " outside [" << lo << ", " << hi << "]";
    errs.push_back({field, os.str()});
  }
}

std::string_view trim(std::string_view s) {
  while (!s.empty() && std::isspace(static_cast<unsigned char>(s.front()))) s.remove_prefix(1);
  while (!s.empty() && std::isspace(static_cast<unsigned char>(s.back()))) s.remove_suffix(1);
  return s;
}

bool parse_i64(std::string_view s, std::int64_t& out) {
  const char* b = s.data();
  const char* e = s.data() + s.size();
  auto [p, ec] = std::from_chars(b, e, out);
  return ec == std::errc{} && p == e;
}

struct MillisField {
  const char* name;
  Millis TimingConfig::*member;
};

constexpr MillisField kMillisFields[] = {
    {"startup_all_red_ms", &TimingConfig::startup_all_red_ms},
    {"min_green_ms", &TimingConfig::min_green_ms},
    {"max_green_ms", &TimingConfig::max_green_ms},
    {"yellow_ms", &TimingConfig::yellow_ms},
    {"all_red_ms", &TimingConfig::all_red_ms},
    {"fixed_green_ns_ms", &TimingConfig::fixed_green_ns_ms},
    {"fixed_green_ew_ms", &TimingConfig::fixed_green_ew_ms},
    {"max_cycle_ms", &TimingConfig::max_cycle_ms},
    {"max_recommendation_ttl_ms", &TimingConfig::max_recommendation_ttl_ms},
    {"max_clock_skew_ms", &TimingConfig::max_clock_skew_ms},
    {"max_green_step_ms", &TimingConfig::max_green_step_ms},
    {"comm_timeout_ms", &TimingConfig::comm_timeout_ms},
    {"max_evaluation_gap_ms", &TimingConfig::max_evaluation_gap_ms},
    {"max_emergency_ttl_ms", &TimingConfig::max_emergency_ttl_ms},
    {"emergency_max_hold_ms", &TimingConfig::emergency_max_hold_ms},
};

}  // namespace

// Bounds are conservative sanity limits for the SIMULATED demo intersection.
// They are not a substitute for an engineering timing study.
std::vector<ConfigError> validate(const TimingConfig& c) {
  std::vector<ConfigError> e;
  check_range(e, "startup_all_red_ms", c.startup_all_red_ms, 1000, 30000);
  check_range(e, "min_green_ms", c.min_green_ms, 5000, 60000);
  check_range(e, "max_green_ms", c.max_green_ms, c.min_green_ms, 180000);
  check_range(e, "yellow_ms", c.yellow_ms, 3000, 6000);
  check_range(e, "all_red_ms", c.all_red_ms, 1000, 6000);
  check_range(e, "fixed_green_ns_ms", c.fixed_green_ns_ms, c.min_green_ms, c.max_green_ms);
  check_range(e, "fixed_green_ew_ms", c.fixed_green_ew_ms, c.min_green_ms, c.max_green_ms);
  const Millis clearance = 2 * (c.yellow_ms + c.all_red_ms);
  check_range(e, "max_cycle_ms", c.max_cycle_ms,
              c.fixed_green_ns_ms + c.fixed_green_ew_ms + clearance, 300000);
  check_range(e, "max_recommendation_ttl_ms", c.max_recommendation_ttl_ms, 1000, 300000);
  check_range(e, "max_clock_skew_ms", c.max_clock_skew_ms, 0, 5000);
  check_range(e, "max_green_step_ms", c.max_green_step_ms, 1000, c.max_green_ms);
  check_range(e, "min_confidence_permille", c.min_confidence_permille, 0, 1000);
  check_range(e, "comm_timeout_ms", c.comm_timeout_ms, 1000, 60000);
  check_range(e, "max_evaluation_gap_ms", c.max_evaluation_gap_ms, 10, 10000);
  check_range(e, "max_emergency_ttl_ms", c.max_emergency_ttl_ms, 1000, 300000);
  check_range(e, "emergency_max_hold_ms", c.emergency_max_hold_ms, c.min_green_ms, c.max_green_ms);
  return e;
}

bool parse_config(const std::string& text, TimingConfig& out, std::vector<ConfigError>& errors) {
  TimingConfig cfg;  // start from defaults
  std::istringstream in(text);
  std::string raw;
  int line_no = 0;
  std::vector<std::string> seen;
  while (std::getline(in, raw)) {
    ++line_no;
    std::string_view line = raw;
    if (auto hash = line.find('#'); hash != std::string_view::npos) line = line.substr(0, hash);
    line = trim(line);
    if (line.empty()) continue;
    auto eq = line.find('=');
    if (eq == std::string_view::npos) {
      errors.push_back({"line " + std::to_string(line_no), "expected key = value"});
      continue;
    }
    std::string key(trim(line.substr(0, eq)));
    std::string_view val = trim(line.substr(eq + 1));
    if (std::find(seen.begin(), seen.end(), key) != seen.end()) {
      errors.push_back({key, "duplicate key (line " + std::to_string(line_no) + ")"});
      continue;
    }
    seen.push_back(key);

    bool known = false;
    for (const auto& f : kMillisFields) {
      if (key == f.name) {
        known = true;
        std::int64_t v = 0;
        if (!parse_i64(val, v)) errors.push_back({key, "not an integer"});
        else cfg.*(f.member) = v;
      }
    }
    if (key == "min_confidence_permille") {
      known = true;
      std::int64_t v = 0;
      if (!parse_i64(val, v)) errors.push_back({key, "not an integer"});
      else cfg.min_confidence_permille = static_cast<int>(v);
    } else if (key == "allow_fault_injection") {
      known = true;
      if (val == "true") cfg.allow_fault_injection = true;
      else if (val == "false") cfg.allow_fault_injection = false;
      else errors.push_back({key, "expected true or false"});
    }
    if (!known) errors.push_back({key, "unknown configuration key"});
  }
  if (!errors.empty()) return false;
  auto v = validate(cfg);
  if (!v.empty()) {
    errors.insert(errors.end(), v.begin(), v.end());
    return false;
  }
  out = cfg;
  return true;
}

}  // namespace tazyn::controller
