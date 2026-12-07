// SPDX-License-Identifier: Apache-2.0
#include "tazyn/controller/config.hpp"
#include "tazyn/controller/state_machine.hpp"
#include "test_framework.hpp"

using namespace tazyn::controller;

TEST(config, defaults_are_valid) { CHECK(validate(TimingConfig{}).empty()); }

TEST(config, rejects_short_yellow) {
  TimingConfig c;
  c.yellow_ms = 1000;
  auto e = validate(c);
  REQUIRE(!e.empty());
  CHECK_EQ(e[0].field, std::string("yellow_ms"));
}

TEST(config, rejects_min_green_above_max_green) {
  TimingConfig c;
  c.min_green_ms = 50000;
  c.max_green_ms = 40000;
  CHECK(!validate(c).empty());
}

TEST(config, rejects_fixed_plan_outside_bounds) {
  TimingConfig c;
  c.fixed_green_ns_ms = 2000;
  CHECK(!validate(c).empty());
}

TEST(config, rejects_cycle_limit_below_fixed_cycle) {
  TimingConfig c;
  c.max_cycle_ms = 20000;
  CHECK(!validate(c).empty());
}

TEST(config, parses_valid_text) {
  TimingConfig c;
  std::vector<ConfigError> e;
  CHECK(parse_config("# demo\nyellow_ms = 4000\n min_green_ms=8000  # inline\nallow_fault_injection = true\n", c, e));
  CHECK(e.empty());
  CHECK_EQ(c.yellow_ms, 4000);
  CHECK_EQ(c.min_green_ms, 8000);
  CHECK(c.allow_fault_injection);
}

TEST(config, rejects_unknown_key_and_bad_number) {
  TimingConfig c;
  std::vector<ConfigError> e;
  CHECK(!parse_config("green_forever = 1\nyellow_ms = 3s\n", c, e));
  CHECK_EQ(e.size(), static_cast<std::size_t>(2));
}

TEST(config, rejects_duplicate_keys) {
  TimingConfig c;
  std::vector<ConfigError> e;
  CHECK(!parse_config("yellow_ms = 4000\nyellow_ms = 3000\n", c, e));
  REQUIRE(!e.empty());
  CHECK_EQ(e[0].field, std::string("yellow_ms"));
}

TEST(config, parse_applies_validation) {
  TimingConfig c;
  std::vector<ConfigError> e;
  CHECK(!parse_config("all_red_ms = 0\n", c, e));
  CHECK(!e.empty());
}

TEST(config, invalid_config_latches_fault_on_start) {
  TimingConfig c;
  c.yellow_ms = 100;  // invalid
  Controller ctl(c);
  ctl.start(0);
  CHECK(ctl.snapshot().state == State::FaultAllRed);
  CHECK_EQ(ctl.snapshot().fault_reason, std::string("invalid_config"));
}
