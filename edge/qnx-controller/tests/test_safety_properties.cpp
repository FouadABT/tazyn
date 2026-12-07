// SPDX-License-Identifier: Apache-2.0
// Randomised property tests for the safety invariants (docs/safety/SAFETY_TEST_PLAN.md).
// A deterministic LCG drives adversarial command sequences; every tick and the
// full audit trail are checked by an independent trace checker.
#include <algorithm>
#include <cstdint>

#include "tazyn/controller/state_machine.hpp"
#include "test_framework.hpp"
#include "trace_checker.hpp"

using namespace tazyn::controller;

namespace {

struct Lcg {
  std::uint64_t s;
  std::uint32_t next() {
    s = s * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<std::uint32_t>(s >> 33);
  }
  std::int64_t range(std::int64_t lo, std::int64_t hi) { return lo + static_cast<std::int64_t>(next() % static_cast<std::uint32_t>(hi - lo + 1)); }
  bool chance(int percent) { return static_cast<int>(next() % 100) < percent; }
};

struct RunResult {
  std::vector<AuditEvent> events;
  int conflicts = 0;
  int ticks = 0;
  int skipped_displays = 0;  // displayed state changed by more than one legal step between ticks
  Millis max_gap = 0;
};

RunResult fuzz_run(std::uint64_t seed, const TimingConfig& cfg, Millis duration_ms) {
  Lcg r{seed};
  Controller c(cfg);
  RunResult out;
  c.start(0);
  std::uint64_t seq = 0;
  int emerg_n = 0;
  State shown = c.snapshot().state;
  Millis prev_t = 0;
  for (Millis t = 0; t <= duration_ms; t += (r.chance(2) ? r.range(500, 15000) : 100)) {
    out.max_gap = std::max(out.max_gap, t - prev_t);
    prev_t = t;
    if (r.chance(3)) {
      Recommendation rec;
      rec.id = "f" + std::to_string(seq);
      rec.seq = r.chance(10) ? seq : ++seq;                       // some replays
      rec.issued_ms = t - (r.chance(10) ? r.range(0, 40000) : 0); // some stale
      rec.ttl_ms = r.chance(5) ? r.range(-100, 400000) : r.range(1000, 20000);
      rec.green_ns_ms = r.chance(10) ? r.range(-5000, 200000) : r.range(7000, 60000);
      rec.green_ew_ms = r.chance(10) ? r.range(-5000, 200000) : r.range(7000, 60000);
      rec.confidence_permille = static_cast<int>(r.range(0, 1000));
      c.submit(rec, t);
    }
    if (r.chance(1)) {
      EmergencyRequest e{kProtocolVersion, "e" + std::to_string(++emerg_n),
                         r.chance(50) ? SignalGroup::NS : SignalGroup::EW, t, r.range(1000, 70000)};
      c.request_emergency(e, t);
    }
    if (r.chance(1)) c.clear_emergency("e" + std::to_string(emerg_n), t);
    if (r.chance(20)) c.heartbeat(t);
    c.tick(t);
    ++out.ticks;
    if (outputs_conflict(c.snapshot().outputs)) ++out.conflicts;
    // What was DISPLAYED at consecutive ticks must be identical or one legal step apart.
    const State now_shown = c.snapshot().state;
    if (now_shown != shown && !transition_allowed(shown, now_shown)) ++out.skipped_displays;
    shown = now_shown;
    auto ev = c.drain_events();
    out.events.insert(out.events.end(), ev.begin(), ev.end());
  }
  return out;
}

}  // namespace

// INV-1 (no conflicting greens/yellows), INV-2 (clearance intervals),
// INV-3 (timing bounds) under adversarial input.
TEST(safety, invariants_hold_under_randomised_adversarial_input) {
  TimingConfig cfg;
  for (std::uint64_t seed = 1; seed <= 40; ++seed) {
    auto res = fuzz_run(seed, cfg, 30 * 60 * 1000);  // 30 simulated minutes per seed
    CHECK_EQ(res.conflicts, 0);
    CHECK_EQ(res.skipped_displays, 0);
    auto v = tracecheck::check_transitions(res.events, cfg, res.max_gap);
    if (!v.empty()) {
      std::fprintf(stderr, "  seed %llu first violation at t=%lld: %s\n", static_cast<unsigned long long>(seed),
                   static_cast<long long>(v.front().t), v.front().what.c_str());
    }
    CHECK(v.empty());
    // No fault should be triggered by input alone: invalid input is rejected, not fatal.
    for (const auto& e : res.events) CHECK(e.type != "FAULT");
  }
}

// INV-8: deterministic behaviour (identical inputs => identical audit trail).
TEST(safety, identical_inputs_produce_identical_audit_trail) {
  TimingConfig cfg;
  auto a = fuzz_run(4242, cfg, 10 * 60 * 1000);
  auto b = fuzz_run(4242, cfg, 10 * 60 * 1000);
  REQUIRE(a.events.size() == b.events.size());
  for (std::size_t i = 0; i < a.events.size(); ++i) {
    CHECK(a.events[i].t == b.events[i].t);
    CHECK(a.events[i].type == b.events[i].type);
    CHECK(a.events[i].detail == b.events[i].detail);
  }
}

// INV-1 at the level of the static model: every state's aspects are conflict-free.
TEST(safety, no_state_presents_conflicting_aspects) {
  for (int i = 0; i <= static_cast<int>(State::FaultAllRed); ++i)
    CHECK(!outputs_conflict(outputs_for(static_cast<State>(i))));
}

// INV-2 at the level of the transition table: no green->green, no skipped clearance.
TEST(safety, transition_table_has_no_unsafe_edges) {
  auto green = [](State s) { return s == State::NsGreen || s == State::EwGreen; };
  for (int a = 0; a <= static_cast<int>(State::FaultAllRed); ++a) {
    for (int b = 0; b <= static_cast<int>(State::FaultAllRed); ++b) {
      State from = static_cast<State>(a), to = static_cast<State>(b);
      if (!transition_allowed(from, to)) continue;
      CHECK(!(green(from) && green(to)));
      if (green(from)) CHECK(to == State::NsYellow || to == State::EwYellow || to == State::FaultAllRed);
      if (green(to)) CHECK(from == State::InitAllRed || from == State::AllRedAfterNs || from == State::AllRedAfterEw);
    }
  }
}

// INV-6/INV-10: with zero valid optimizer input the controller keeps cycling
// the fixed plan safely and never enters ADAPTIVE.
TEST(safety, no_optimizer_input_runs_fixed_plan) {
  TimingConfig cfg;
  Controller c(cfg);
  c.start(0);
  for (Millis t = 0; t <= 600000; t += 100) {
    c.tick(t);
    CHECK(c.snapshot().mode == Mode::FixedTime);
  }
  CHECK(tracecheck::check_transitions(c.drain_events(), cfg).empty());
}
