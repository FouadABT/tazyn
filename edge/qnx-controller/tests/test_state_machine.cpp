// SPDX-License-Identifier: Apache-2.0
// Behavioural tests of the controller state machine.
#include <algorithm>

#include "tazyn/controller/state_machine.hpp"
#include "test_framework.hpp"
#include "trace_checker.hpp"

using namespace tazyn::controller;

namespace {

TimingConfig cfg() { return TimingConfig{}; }  // illustrative defaults

// A periodic control loop: evaluates every 100 ms, like the real front-ends.
// (Since evaluations take effect when displayed, tests must not jump across
// several intervals with one tick unless they test late evaluation.)
struct Loop {
  Controller& c;
  Millis t = 0;
  void to(Millis target) {
    while (t < target) {
      t = std::min(t + 100, target);
      c.tick(t);
    }
  }
};

Recommendation rec(std::uint64_t seq, Millis issued, Millis ns, Millis ew) {
  Recommendation r;
  r.id = "rec-" + std::to_string(seq);
  r.seq = seq;
  r.issued_ms = issued;
  r.ttl_ms = 10000;
  r.green_ns_ms = ns;
  r.green_ew_ms = ew;
  r.confidence_permille = 900;
  r.reason = "test";
  return r;
}

}  // namespace

TEST(state_machine, deterministic_startup_sequence) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  CHECK(c.snapshot().state == State::InitAllRed);
  CHECK(c.snapshot().outputs.ns == Aspect::Red && c.snapshot().outputs.ew == Aspect::Red);
  L.to(3999);
  CHECK(c.snapshot().state == State::InitAllRed);
  L.to(4000);
  CHECK(c.snapshot().state == State::NsGreen);
  CHECK(c.snapshot().mode == Mode::FixedTime);
  CHECK_EQ(c.snapshot().active_green_ms, 20000);
}

TEST(state_machine, full_fixed_cycle_timing) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(4000);                       // NS green
  L.to(24000);                      // 20 s green -> NS yellow
  CHECK(c.snapshot().state == State::NsYellow);
  L.to(27500);                      // 3.5 s yellow -> all red
  CHECK(c.snapshot().state == State::AllRedAfterNs);
  L.to(29500);                      // 2 s all-red -> EW green
  CHECK(c.snapshot().state == State::EwGreen);
  L.to(49500);
  CHECK(c.snapshot().state == State::EwYellow);
  L.to(53000);
  CHECK(c.snapshot().state == State::AllRedAfterEw);
  L.to(55000);
  CHECK(c.snapshot().state == State::NsGreen);
  CHECK_EQ(c.snapshot().cycle, static_cast<std::uint64_t>(2));
}

TEST(state_machine, late_tick_never_skips_a_displayed_clearance) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(4000);
  REQUIRE(c.snapshot().state == State::NsGreen);
  // The loop stalls for 26 s. NS green was due to end at 24000, but the yellow
  // was never shown: it must be shown NOW, for its full duration, not replayed.
  c.tick(30000);
  CHECK(c.snapshot().state == State::NsYellow);
  CHECK_EQ(c.snapshot().state_elapsed_ms, 0);
  CHECK_EQ(c.snapshot().late_evaluations, static_cast<std::uint64_t>(1));
  c.tick(33400);
  CHECK(c.snapshot().state == State::NsYellow);
  c.tick(33500);
  CHECK(c.snapshot().state == State::AllRedAfterNs);
  c.tick(35400);
  CHECK(c.snapshot().state == State::AllRedAfterNs);
  c.tick(35500);
  CHECK(c.snapshot().state == State::EwGreen);
  bool late_event = false;
  for (const auto& e : c.drain_events()) late_event |= e.type == "LATE_EVALUATION";
  CHECK(late_event);
}

TEST(state_machine, plan_expiry_forces_fallback_even_with_heartbeats) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(5000);
  CHECK(c.submit(rec(1, 5000, 25000, 15000), 5000).accepted);  // valid until 15000
  for (Millis t = 6000; t <= 16000; t += 1000) {
    c.heartbeat(t);  // optimizer alive but sends no fresh plan
    c.tick(t);
  }
  CHECK(c.snapshot().mode == Mode::Fallback);
  CHECK_EQ(c.snapshot().plan_green_ns_ms, 20000);
}

TEST(state_machine, accepted_recommendation_applies_from_next_green_only) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(22000);  // in NS green (20 s locked, started at 4000)
  auto d = c.submit(rec(1, 22000, 30000, 12000), 22000);  // valid until 32000
  CHECK(d.accepted);
  CHECK(c.snapshot().mode == Mode::Adaptive);
  CHECK_EQ(c.snapshot().active_green_ms, 20000);  // running green unchanged
  L.to(24000);
  CHECK(c.snapshot().state == State::NsYellow);
  // keep the optimizer alive and verify the EW green uses the new plan
  L.to(26000);
  c.heartbeat(26000);
  L.to(29500);
  CHECK(c.snapshot().state == State::EwGreen);
  CHECK_EQ(c.snapshot().active_green_ms, 12000);
}

TEST(state_machine, watchdog_moves_to_fallback_and_recovers) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(5000);
  CHECK(c.submit(rec(1, 5000, 25000, 15000), 5000).accepted);
  L.to(10000);
  CHECK(c.snapshot().mode == Mode::Adaptive);
  L.to(10100);  // 5100 ms of silence > 5000 ms timeout
  CHECK(c.snapshot().mode == Mode::Fallback);
  CHECK_EQ(c.snapshot().fallback_count, static_cast<std::uint64_t>(1));
  CHECK_EQ(c.snapshot().plan_green_ns_ms, 20000);  // fixed plan again
  CHECK(c.submit(rec(2, 11000, 25000, 15000), 11000).accepted);
  CHECK(c.snapshot().mode == Mode::Adaptive);
}

TEST(state_machine, rejects_each_invalid_recommendation_class) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(5000);
  auto expect = [&](Recommendation r, RejectCode code) {
    auto d = c.submit(r, 5000);
    CHECK(!d.accepted);
    CHECK(d.code == code);
  };
  auto ok = rec(10, 5000, 20000, 20000);
  { auto r = ok; r.version = 2; expect(r, RejectCode::BadVersion); }
  { auto r = ok; r.id = "has space"; expect(r, RejectCode::BadId); }
  { auto r = ok; r.issued_ms = 9000; expect(r, RejectCode::FutureTimestamp); }
  { auto r = ok; r.ttl_ms = 0; expect(r, RejectCode::TtlOutOfRange); }
  { auto r = ok; r.ttl_ms = 999999; expect(r, RejectCode::TtlOutOfRange); }
  { auto r = ok; r.issued_ms = 0; r.ttl_ms = 4000; expect(r, RejectCode::Expired); }
  { auto r = ok; r.confidence_permille = 100; expect(r, RejectCode::LowConfidence); }
  { auto r = ok; r.green_ns_ms = 1000; expect(r, RejectCode::TimingOutOfBounds); }
  { auto r = ok; r.green_ew_ms = 600000; expect(r, RejectCode::TimingOutOfBounds); }
  { auto r = ok; r.green_ns_ms = 40000; expect(r, RejectCode::StepTooLarge); }
  CHECK(c.submit(ok, 5000).accepted);
  expect(ok, RejectCode::Replay);  // same seq again
  CHECK(c.snapshot().mode == Mode::Adaptive);
  CHECK_EQ(c.snapshot().rejected_count, static_cast<std::uint64_t>(11));
}

TEST(state_machine, cycle_limit_enforced) {
  TimingConfig t = cfg();
  t.max_cycle_ms = 60000;  // fixed cycle = 20+20+2*(3.5+2) = 51 s
  t.max_green_step_ms = 20000;
  Controller c(t);
  c.start(0);
  auto d = c.submit(rec(1, 0, 30000, 30000), 0);
  CHECK(!d.accepted);
  CHECK(d.code == RejectCode::CycleTooLong);
}

TEST(state_machine, emergency_for_conflicting_group_uses_clearance) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(5000);  // NS green since 4000
  EmergencyRequest e{kProtocolVersion, "amb-1", SignalGroup::EW, 5000, 60000};
  CHECK(c.request_emergency(e, 5000).accepted);
  // NS must still respect min green (7 s from 4000 => 11000)
  L.to(10900);
  CHECK(c.snapshot().state == State::NsGreen);
  L.to(11000);
  CHECK(c.snapshot().state == State::NsYellow);
  L.to(14500);
  CHECK(c.snapshot().state == State::AllRedAfterNs);
  L.to(16500);
  CHECK(c.snapshot().state == State::EwGreen);
  // held beyond its normal 20 s (would end at 36500) while the emergency is active
  L.to(38000);
  CHECK(c.snapshot().state == State::EwGreen);
  // clearing ends the held green immediately (it is already past its planned length)
  CHECK(c.clear_emergency("amb-1", 38000).accepted);
  CHECK(c.snapshot().state == State::EwYellow);
  auto v = tracecheck::check_transitions(c.drain_events(), cfg());
  CHECK(v.empty());
}

TEST(state_machine, emergency_received_late_in_green_ends_at_request_time) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(19000);  // NS green elapsed 15 s (> min green)
  EmergencyRequest e{kProtocolVersion, "amb-2", SignalGroup::EW, 19000, 30000};
  CHECK(c.request_emergency(e, 19000).accepted);
  CHECK(c.snapshot().state == State::NsYellow);
  CHECK_EQ(c.snapshot().state_elapsed_ms, 0);  // not back-dated
}

TEST(state_machine, emergency_hold_never_exceeds_max_green) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(4000);
  EmergencyRequest e{kProtocolVersion, "amb-3", SignalGroup::NS, 4000, 60000};
  CHECK(c.request_emergency(e, 4000).accepted);
  L.to(70000);
  auto v = tracecheck::check_transitions(c.drain_events(), cfg());
  CHECK(v.empty());
  CHECK(c.snapshot().state != State::NsGreen || c.snapshot().state_elapsed_ms <= 60000);
}

TEST(state_machine, cleared_emergency_lets_green_finish_its_plan) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(4000);  // NS green, planned 20 s
  CHECK(c.request_emergency({kProtocolVersion, "amb-4", SignalGroup::NS, 4000, 30000}, 4000).accepted);
  L.to(10000);
  CHECK(c.clear_emergency("amb-4", 10000).accepted);
  CHECK(c.snapshot().state == State::NsGreen);  // not truncated by the clear
  L.to(24000);
  CHECK(c.snapshot().state == State::NsYellow);
}

TEST(state_machine, conflicting_emergency_rejected) {
  Controller c(cfg());
  c.start(0);
  CHECK(c.request_emergency({kProtocolVersion, "a", SignalGroup::NS, 0, 20000}, 0).accepted);
  auto d = c.request_emergency({kProtocolVersion, "b", SignalGroup::EW, 0, 20000}, 0);
  CHECK(!d.accepted);
  CHECK(d.code == RejectCode::PreemptConflict);
}

TEST(state_machine, clock_regression_latches_fault) {
  Controller c(cfg());
  c.start(0);
  Loop L{c};
  L.to(10000);
  c.tick(9000);
  CHECK(c.snapshot().state == State::FaultAllRed);
  CHECK(c.snapshot().mode == Mode::Fault);
  CHECK(c.snapshot().outputs.ns == Aspect::RedFlash && c.snapshot().outputs.ew == Aspect::RedFlash);
  CHECK(!c.submit(rec(1, 10000, 20000, 20000), 10000).accepted);
}

TEST(state_machine, operator_reset_restarts_with_clearance) {
  TimingConfig t = cfg();
  t.allow_fault_injection = true;
  Controller c(t);
  c.start(0);
  Loop L{c};
  L.to(6000);
  CHECK(c.inject_fault("demo", 6000).accepted);
  CHECK(c.snapshot().state == State::FaultAllRed);
  L.to(9000);
  CHECK(c.snapshot().state == State::FaultAllRed);  // latched
  CHECK(c.operator_reset(9000).accepted);
  CHECK(c.snapshot().state == State::InitAllRed);
  CHECK(c.snapshot().mode == Mode::FixedTime);
  L.to(13000);
  CHECK(c.snapshot().state == State::NsGreen);
}

TEST(state_machine, fault_injection_disabled_by_default) {
  Controller c(cfg());
  c.start(0);
  CHECK(!c.inject_fault("x", 0).accepted);
  CHECK(c.snapshot().state == State::InitAllRed);
}

TEST(state_machine, reset_refused_when_not_in_fault) {
  Controller c(cfg());
  c.start(0);
  CHECK(!c.operator_reset(100).accepted);
}
