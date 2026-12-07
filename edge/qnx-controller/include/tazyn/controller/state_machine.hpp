// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — deterministic signal controller (portable core).
//
// The controller is the ONLY component allowed to decide signal aspects.
// Everything it receives (recommendations, emergency requests, heartbeats) is
// treated as untrusted input and validated here.
//
// Determinism: the controller never reads a clock. Every call receives `now`
// on the controller's monotonic time base, so identical inputs produce
// identical outputs and audit trails on every platform.
#pragma once

#include <cstdint>
#include <deque>
#include <optional>
#include <string>
#include <vector>

#include "tazyn/controller/config.hpp"
#include "tazyn/controller/types.hpp"

namespace tazyn::controller {

struct Recommendation {
  int version = kProtocolVersion;
  std::string id;
  std::uint64_t seq = 0;          // strictly increasing per optimizer session
  Millis issued_ms = 0;           // on the controller time base
  Millis ttl_ms = 0;
  Millis green_ns_ms = 0;
  Millis green_ew_ms = 0;
  int confidence_permille = 0;    // 0..1000
  std::string reason;             // free-text token from the optimizer (audited)
};

struct EmergencyRequest {
  int version = kProtocolVersion;
  std::string id;
  SignalGroup group = SignalGroup::NS;
  Millis issued_ms = 0;
  Millis ttl_ms = 0;
};

struct Decision {
  bool accepted = false;
  RejectCode code = RejectCode::None;
  std::string detail;
};

struct AuditEvent {
  Millis t = 0;
  std::string type;     // TRANSITION, MODE, REC_ACCEPTED, REC_REJECTED, EMERG_*, WATCHDOG, FAULT, RESET
  std::string detail;   // space-free tokens joined with ',' (wire-safe)
};

struct Snapshot {
  Millis now = 0;
  State state = State::InitAllRed;
  Mode mode = Mode::FixedTime;
  Outputs outputs{};
  Millis state_elapsed_ms = 0;
  Millis active_green_ms = 0;      // duration locked for the current green (0 if not green)
  Millis plan_green_ns_ms = 0;     // plan that the NEXT greens will use
  Millis plan_green_ew_ms = 0;
  std::uint64_t cycle = 0;
  std::optional<SignalGroup> preempt_group;
  Millis contact_age_ms = -1;      // -1 = optimizer never seen
  std::uint64_t accepted_count = 0;
  std::uint64_t rejected_count = 0;
  std::uint64_t fallback_count = 0;
  std::string fault_reason;
  std::uint64_t late_evaluations = 0;  // evaluations later than max_evaluation_gap_ms
  std::uint64_t events_dropped = 0;    // audit events lost to the bounded buffer
};

/// Pure helper: aspects implied by a state. Used by the controller and by tests.
Outputs outputs_for(State s);

/// True iff the aspect pair violates the NS/EW conflict (both not red).
bool outputs_conflict(const Outputs& o);

/// True iff `from -> to` is in the controller's transition table.
bool transition_allowed(State from, State to);

class Controller {
 public:
  /// Precondition: validate(cfg) returned no errors (checked; violation => FaultAllRed).
  explicit Controller(const TimingConfig& cfg);

  /// Deterministic start. Enters InitAllRed at `now`.
  void start(Millis now);

  /// Advance the state machine to `now`. `now` must not decrease; a
  /// regression latches a fault (clock integrity is a safety precondition).
  /// At most one transition happens per call, effective at `now`.
  void tick(Millis now);

  Decision submit(const Recommendation& rec, Millis now);
  Decision request_emergency(const EmergencyRequest& req, Millis now);
  Decision clear_emergency(const std::string& id, Millis now);
  void heartbeat(Millis now);

  /// Operator reset out of FaultAllRed. Restarts with the startup sequence.
  Decision operator_reset(Millis now);

  /// Fault injection (only if cfg.allow_fault_injection).
  Decision inject_fault(const std::string& reason, Millis now);

  Snapshot snapshot() const;
  std::vector<AuditEvent> drain_events();
  const TimingConfig& config() const { return cfg_; }

 private:
  struct Plan {
    Millis green_ns_ms;
    Millis green_ew_ms;
  };
  struct ActiveEmergency {
    std::string id;
    SignalGroup group;
    Millis expires_ms;
    Millis held_since_ms;  // -1 until its green is being held
  };

  void advance(Millis now);
  bool step_once(Millis now);  // returns true if a transition happened
  void enter(State next, Millis at, const std::string& why);
  void set_mode(Mode m, Millis at, const std::string& why);
  void latch_fault(const std::string& reason, Millis at);
  void check_watchdog(Millis now);
  void check_emergency_expiry(Millis now);
  Millis green_target(SignalGroup g, Millis now) const;
  Plan effective_plan(Millis at) const;
  void emit(Millis t, std::string type, std::string detail);
  Decision reject(RejectCode code, std::string detail, Millis now, const char* evt);

  TimingConfig cfg_;
  bool config_ok_ = false;
  bool started_ = false;
  State state_ = State::InitAllRed;
  Mode mode_ = Mode::FixedTime;
  Millis state_entered_ms_ = 0;
  Millis last_eval_ms_ = 0;
  Millis active_green_ms_ = 0;
  std::uint64_t cycle_ = 0;

  std::optional<Plan> adaptive_plan_;
  Millis adaptive_plan_expires_ms_ = 0;
  std::uint64_t last_seq_ = 0;
  bool seen_optimizer_ = false;
  Millis last_contact_ms_ = 0;

  std::optional<ActiveEmergency> emergency_;
  std::string fault_reason_;

  std::uint64_t accepted_ = 0;
  std::uint64_t rejected_ = 0;
  std::uint64_t fallbacks_ = 0;
  std::uint64_t late_evals_ = 0;
  std::uint64_t events_dropped_ = 0;

  std::deque<AuditEvent> events_;
  static constexpr std::size_t kMaxBufferedEvents = 4096;
};

}  // namespace tazyn::controller
