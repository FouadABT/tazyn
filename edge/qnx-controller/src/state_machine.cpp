// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — deterministic signal controller (portable core).
// See docs/safety/SAFETY_BOUNDARIES.md for the invariants enforced here.
#include "tazyn/controller/state_machine.hpp"

#include <algorithm>
#include <cstdlib>
#include <sstream>

namespace tazyn::controller {
namespace {

struct Edge {
  State from;
  State to;
};

// The complete transition table (excluding "any -> FaultAllRed", which is
// always permitted because it is the fail-safe direction).
// Note there is NO edge from a green to any other green, and NO edge that
// skips a yellow or an all-red clearance interval.
constexpr Edge kAllowedTransitions[] = {
    {State::InitAllRed, State::NsGreen},
    {State::NsGreen, State::NsYellow},
    {State::NsYellow, State::AllRedAfterNs},
    {State::AllRedAfterNs, State::EwGreen},
    {State::EwGreen, State::EwYellow},
    {State::EwYellow, State::AllRedAfterEw},
    {State::AllRedAfterEw, State::NsGreen},
    {State::FaultAllRed, State::InitAllRed},  // operator reset only
};

constexpr std::size_t kMaxIdLen = 64;
constexpr std::size_t kMaxReasonLen = 120;

bool valid_id(const std::string& id) {
  if (id.empty() || id.size() > kMaxIdLen) return false;
  return std::all_of(id.begin(), id.end(), [](char ch) {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
           ch == '.' || ch == '_' || ch == '-' || ch == ':';
  });
}

std::string sanitize_token(const std::string& s) {
  std::string out;
  out.reserve(std::min(s.size(), kMaxReasonLen));
  for (char ch : s) {
    if (out.size() >= kMaxReasonLen) break;
    bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
              ch == '.' || ch == '_' || ch == '-' || ch == ':';
    // '=' and ',' are structural on the wire; they are never allowed inside a value.
    out.push_back(ok ? ch : '_');
  }
  return out;
}

bool is_green(State s) { return s == State::NsGreen || s == State::EwGreen; }

SignalGroup group_of_green(State s) { return s == State::NsGreen ? SignalGroup::NS : SignalGroup::EW; }

std::string kv(std::initializer_list<std::pair<const char*, std::string>> items) {
  std::string out;
  for (const auto& [k, v] : items) {
    if (!out.empty()) out.push_back(',');
    out += k;
    out.push_back('=');
    out += v.empty() ? std::string("-") : v;  // empty values are not representable on the wire
  }
  return out;
}

std::string str(std::string_view v) { return std::string(v); }
std::string num(Millis v) { return std::to_string(v); }

}  // namespace

Outputs outputs_for(State s) {
  switch (s) {
    case State::NsGreen: return {Aspect::Green, Aspect::Red};
    case State::NsYellow: return {Aspect::Yellow, Aspect::Red};
    case State::EwGreen: return {Aspect::Red, Aspect::Green};
    case State::EwYellow: return {Aspect::Red, Aspect::Yellow};
    case State::FaultAllRed: return {Aspect::RedFlash, Aspect::RedFlash};
    case State::InitAllRed:
    case State::AllRedAfterNs:
    case State::AllRedAfterEw: return {Aspect::Red, Aspect::Red};
  }
  return {Aspect::RedFlash, Aspect::RedFlash};
}

bool outputs_conflict(const Outputs& o) {
  auto permissive = [](Aspect a) { return a == Aspect::Green || a == Aspect::Yellow; };
  return permissive(o.ns) && permissive(o.ew);
}

bool transition_allowed(State from, State to) {
  if (to == State::FaultAllRed) return true;
  for (const auto& e : kAllowedTransitions)
    if (e.from == from && e.to == to) return true;
  return false;
}

Controller::Controller(const TimingConfig& cfg) : cfg_(cfg), config_ok_(validate(cfg).empty()) {}

void Controller::start(Millis now) {
  started_ = true;
  last_eval_ms_ = now;
  state_entered_ms_ = now;
  state_ = State::InitAllRed;
  mode_ = Mode::FixedTime;
  emit(now, "START", kv({{"state", str(to_string(state_))}, {"mode", str(to_string(mode_))}}));
  if (!config_ok_) latch_fault("invalid_config", now);
}

void Controller::tick(Millis now) { advance(now); }

void Controller::advance(Millis now) {
  if (!started_ || state_ == State::FaultAllRed) {
    if (started_ && now > last_eval_ms_) last_eval_ms_ = now;
    return;
  }
  if (now < last_eval_ms_) {
    latch_fault("clock_regression", last_eval_ms_);
    return;
  }
  // A late evaluation (scheduling overrun, stalled loop, large simulation step)
  // is recorded. It never causes transitions to be "replayed" in the past.
  if (now - last_eval_ms_ > cfg_.max_evaluation_gap_ms) {
    ++late_evals_;
    emit(now, "LATE_EVALUATION",
         kv({{"gap_ms", num(now - last_eval_ms_)}, {"limit_ms", num(cfg_.max_evaluation_gap_ms)}}));
  }
  last_eval_ms_ = now;
  check_watchdog(now);
  check_emergency_expiry(now);
  // SAFETY: at most ONE transition per evaluation, taking effect at `now` — the
  // moment the new aspects are actually presented. Every interval (yellow,
  // all-red, min green) is therefore DISPLAYED for at least its configured
  // duration, even after a late evaluation. Transitions may occur up to one
  // evaluation period after their due time (the conservative direction).
  // A second transition in the same evaluation is impossible: every interval
  // is >= 1000 ms (validated in config.cpp) and starts at `now`.
  step_once(now);
}

Millis Controller::green_target(SignalGroup g, Millis /*now*/) const {
  Millis base = active_green_ms_;
  if (emergency_) {
    if (emergency_->group == g) {
      // Hold the requested green until cleared/expired, capped.
      Millis held_since = emergency_->held_since_ms >= 0 ? emergency_->held_since_ms : state_entered_ms_;
      Millis cap = (held_since - state_entered_ms_) + cfg_.emergency_max_hold_ms;
      // Invariant: no green interval ever exceeds max_green_ms, even when held.
      return std::max(base, std::min(cap, cfg_.max_green_ms));
    }
    // Conflicting green: end as soon as the minimum green is satisfied.
    return cfg_.min_green_ms;
  }
  return base;
}

bool Controller::step_once(Millis now) {
  Millis duration = 0;
  State next = state_;
  std::string why;
  switch (state_) {
    case State::InitAllRed:
      duration = cfg_.startup_all_red_ms; next = State::NsGreen; why = "startup_clearance_done"; break;
    case State::NsGreen:
      duration = green_target(SignalGroup::NS, now); next = State::NsYellow; why = "green_complete"; break;
    case State::NsYellow:
      duration = cfg_.yellow_ms; next = State::AllRedAfterNs; why = "yellow_complete"; break;
    case State::AllRedAfterNs:
      duration = cfg_.all_red_ms; next = State::EwGreen; why = "clearance_complete"; break;
    case State::EwGreen:
      duration = green_target(SignalGroup::EW, now); next = State::EwYellow; why = "green_complete"; break;
    case State::EwYellow:
      duration = cfg_.yellow_ms; next = State::AllRedAfterEw; why = "yellow_complete"; break;
    case State::AllRedAfterEw:
      duration = cfg_.all_red_ms; next = State::NsGreen; why = "clearance_complete"; break;
    case State::FaultAllRed:
      return false;
  }
  const Millis due = state_entered_ms_ + duration;
  if (now < due) return false;
  const Millis at = now;  // see advance(): transitions take effect when displayed
  if (is_green(state_) && emergency_ && emergency_->group != group_of_green(state_)) why = "preempted_by_emergency";
  if (is_green(state_) && emergency_ && emergency_->group == group_of_green(state_)) {
    why = "emergency_hold_cap";
    emit(at, "EMERG_CLEARED", kv({{"id", emergency_->id}, {"why", "hold_cap"}}));
    emergency_.reset();
  }
  enter(next, at, why);
  return true;
}

Controller::Plan Controller::effective_plan(Millis at) const {
  if (mode_ == Mode::Adaptive && adaptive_plan_ && at < adaptive_plan_expires_ms_)
    return *adaptive_plan_;
  return {cfg_.fixed_green_ns_ms, cfg_.fixed_green_ew_ms};
}

void Controller::enter(State next, Millis at, const std::string& why) {
  if (!transition_allowed(state_, next)) {
    latch_fault("illegal_transition_" + str(to_string(state_)) + "_to_" + str(to_string(next)), at);
    return;
  }
  const State prev = state_;
  state_ = next;
  state_entered_ms_ = at;
  active_green_ms_ = 0;
  if (is_green(next)) {
    Plan p = effective_plan(at);
    active_green_ms_ = next == State::NsGreen ? p.green_ns_ms : p.green_ew_ms;
    // Defense in depth: never run a green outside the configured bounds.
    active_green_ms_ = std::clamp(active_green_ms_, cfg_.min_green_ms, cfg_.max_green_ms);
    if (next == State::NsGreen) ++cycle_;
    if (emergency_ && emergency_->group == group_of_green(next)) emergency_->held_since_ms = at;
  }
  emit(at, "TRANSITION",
       kv({{"from", str(to_string(prev))}, {"to", str(to_string(next))}, {"why", why},
           {"green_ms", num(active_green_ms_)}}));
  // Runtime invariant check on the aspects we are about to present.
  if (outputs_conflict(outputs_for(state_))) latch_fault("conflicting_outputs", at);
}

void Controller::set_mode(Mode m, Millis at, const std::string& why) {
  if (m == mode_) return;
  emit(at, "MODE", kv({{"from", str(to_string(mode_))}, {"to", str(to_string(m))}, {"why", why}}));
  mode_ = m;
}

void Controller::latch_fault(const std::string& reason, Millis at) {
  const State prev = state_;
  state_ = State::FaultAllRed;
  state_entered_ms_ = at;
  active_green_ms_ = 0;
  fault_reason_ = sanitize_token(reason);
  emergency_.reset();
  adaptive_plan_.reset();
  emit(at, "FAULT", kv({{"from", str(to_string(prev))}, {"reason", fault_reason_}}));
  set_mode(Mode::Fault, at, "fault_latched");
}

void Controller::check_watchdog(Millis now) {
  if (mode_ != Mode::Adaptive || !seen_optimizer_) return;
  // Heartbeats alone never keep ADAPTIVE alive: without a valid plan the
  // controller runs the fixed plan and must say so.
  if (!adaptive_plan_ || now >= adaptive_plan_expires_ms_) {
    ++fallbacks_;
    adaptive_plan_.reset();
    emit(now, "WATCHDOG", kv({{"plan", "expired"}}));
    set_mode(Mode::Fallback, now, "recommendation_plan_expired");
    return;
  }
  if (now - last_contact_ms_ > cfg_.comm_timeout_ms) {
    ++fallbacks_;
    adaptive_plan_.reset();
    emit(now, "WATCHDOG", kv({{"silence_ms", num(now - last_contact_ms_)}, {"timeout_ms", num(cfg_.comm_timeout_ms)}}));
    set_mode(Mode::Fallback, now, "optimizer_contact_lost");
  }
}

void Controller::check_emergency_expiry(Millis now) {
  if (emergency_ && now >= emergency_->expires_ms) {
    emit(now, "EMERG_CLEARED", kv({{"id", emergency_->id}, {"why", "expired"}}));
    emergency_.reset();
  }
}

void Controller::emit(Millis t, std::string type, std::string detail) {
  if (events_.size() >= kMaxBufferedEvents) {  // bounded memory; loss is counted, never silent
    events_.pop_front();
    ++events_dropped_;
  }
  events_.push_back({t, std::move(type), std::move(detail)});
}

Decision Controller::reject(RejectCode code, std::string detail, Millis now, const char* evt) {
  ++rejected_;
  detail = sanitize_token(detail);
  emit(now, evt, kv({{"code", str(to_string(code))}, {"detail", detail}}));
  return {false, code, detail};
}

Decision Controller::submit(const Recommendation& rec, Millis now) {
  advance(now);
  constexpr const char* kEvt = "REC_REJECTED";
  if (rec.version != kProtocolVersion) return reject(RejectCode::BadVersion, "unsupported_version", now, kEvt);
  if (!valid_id(rec.id)) return reject(RejectCode::BadId, "invalid_id", now, kEvt);
  if (state_ == State::FaultAllRed) return reject(RejectCode::FaultLatched, "controller_in_fault", now, kEvt);
  if (rec.seq <= last_seq_) return reject(RejectCode::Replay, "seq_not_increasing", now, kEvt);
  if (rec.issued_ms > now + cfg_.max_clock_skew_ms) return reject(RejectCode::FutureTimestamp, "issued_in_future", now, kEvt);
  if (rec.ttl_ms <= 0 || rec.ttl_ms > cfg_.max_recommendation_ttl_ms) return reject(RejectCode::TtlOutOfRange, "ttl_out_of_range", now, kEvt);
  if (now >= rec.issued_ms + rec.ttl_ms) return reject(RejectCode::Expired, "age_ms:" + num(now - rec.issued_ms), now, kEvt);
  if (rec.confidence_permille < cfg_.min_confidence_permille || rec.confidence_permille > 1000)
    return reject(RejectCode::LowConfidence, "confidence:" + num(rec.confidence_permille), now, kEvt);
  for (Millis g : {rec.green_ns_ms, rec.green_ew_ms}) {
    if (g < cfg_.min_green_ms || g > cfg_.max_green_ms)
      return reject(RejectCode::TimingOutOfBounds, "green_ms:" + num(g), now, kEvt);
  }
  const Plan current = effective_plan(now);
  if (std::abs(rec.green_ns_ms - current.green_ns_ms) > cfg_.max_green_step_ms ||
      std::abs(rec.green_ew_ms - current.green_ew_ms) > cfg_.max_green_step_ms)
    return reject(RejectCode::StepTooLarge, "max_step_ms:" + num(cfg_.max_green_step_ms), now, kEvt);
  const Millis cycle = rec.green_ns_ms + rec.green_ew_ms + 2 * (cfg_.yellow_ms + cfg_.all_red_ms);
  if (cycle > cfg_.max_cycle_ms) return reject(RejectCode::CycleTooLong, "cycle_ms:" + num(cycle), now, kEvt);

  last_seq_ = rec.seq;
  seen_optimizer_ = true;
  last_contact_ms_ = now;
  adaptive_plan_ = Plan{rec.green_ns_ms, rec.green_ew_ms};
  adaptive_plan_expires_ms_ = rec.issued_ms + rec.ttl_ms;
  ++accepted_;
  set_mode(Mode::Adaptive, now, "recommendation_accepted");
  emit(now, "REC_ACCEPTED",
       kv({{"id", rec.id}, {"seq", std::to_string(rec.seq)}, {"ns_ms", num(rec.green_ns_ms)},
           {"ew_ms", num(rec.green_ew_ms)}, {"applies", "next_green"}, {"reason", sanitize_token(rec.reason)}}));
  advance(now);
  return {true, RejectCode::None, "applies_from_next_green"};
}

void Controller::heartbeat(Millis now) {
  advance(now);
  if (state_ == State::FaultAllRed) return;
  if (seen_optimizer_ || mode_ == Mode::Fallback) last_contact_ms_ = now;
}

Decision Controller::request_emergency(const EmergencyRequest& req, Millis now) {
  advance(now);
  constexpr const char* kEvt = "EMERG_REJECTED";
  if (req.version != kProtocolVersion) return reject(RejectCode::BadVersion, "unsupported_version", now, kEvt);
  if (!valid_id(req.id)) return reject(RejectCode::BadId, "invalid_id", now, kEvt);
  if (state_ == State::FaultAllRed) return reject(RejectCode::FaultLatched, "controller_in_fault", now, kEvt);
  if (req.issued_ms > now + cfg_.max_clock_skew_ms) return reject(RejectCode::FutureTimestamp, "issued_in_future", now, kEvt);
  if (req.ttl_ms <= 0 || req.ttl_ms > cfg_.max_emergency_ttl_ms) return reject(RejectCode::TtlOutOfRange, "ttl_out_of_range", now, kEvt);
  if (now >= req.issued_ms + req.ttl_ms) return reject(RejectCode::Expired, "age_ms:" + num(now - req.issued_ms), now, kEvt);
  if (emergency_ && emergency_->group != req.group)
    return reject(RejectCode::PreemptConflict, "active_for_" + str(to_string(emergency_->group)), now, kEvt);

  const bool refresh = emergency_.has_value();
  Millis held_since = -1;
  if (refresh) held_since = emergency_->held_since_ms;
  else if (is_green(state_) && group_of_green(state_) == req.group) held_since = now;
  emergency_ = ActiveEmergency{req.id, req.group, req.issued_ms + req.ttl_ms, held_since};
  emit(now, "EMERG_ACCEPTED",
       kv({{"id", req.id}, {"group", str(to_string(req.group))}, {"refresh", refresh ? "true" : "false"}}));
  advance(now);
  return {true, RejectCode::None, refresh ? "refreshed" : "preemption_scheduled_via_clearance"};
}

Decision Controller::clear_emergency(const std::string& id, Millis now) {
  advance(now);
  if (!emergency_ || emergency_->id != id)
    return reject(RejectCode::NotPermitted, "no_matching_emergency", now, "EMERG_REJECTED");
  emit(now, "EMERG_CLEARED", kv({{"id", id}, {"why", "cleared"}}));
  emergency_.reset();
  advance(now);
  return {true, RejectCode::None, "cleared"};
}

Decision Controller::operator_reset(Millis now) {
  if (now < last_eval_ms_) now = last_eval_ms_;
  if (!config_ok_) return reject(RejectCode::NotPermitted, "invalid_config", now, "RESET_REJECTED");
  if (state_ != State::FaultAllRed) return reject(RejectCode::NotPermitted, "not_in_fault", now, "RESET_REJECTED");
  emit(now, "RESET", kv({{"from_fault", fault_reason_}}));
  fault_reason_.clear();
  seen_optimizer_ = false;
  adaptive_plan_.reset();
  last_eval_ms_ = now;
  enter(State::InitAllRed, now, "operator_reset");
  set_mode(Mode::FixedTime, now, "operator_reset");
  return {true, RejectCode::None, "restarting_with_startup_clearance"};
}

Decision Controller::inject_fault(const std::string& reason, Millis now) {
  if (!cfg_.allow_fault_injection) return reject(RejectCode::NotPermitted, "fault_injection_disabled", now, "FAULT_REJECTED");
  advance(now);
  latch_fault("injected_" + reason, std::max(now, last_eval_ms_));
  return {true, RejectCode::None, "fault_latched"};
}

Snapshot Controller::snapshot() const {
  Snapshot s;
  s.now = last_eval_ms_;
  s.state = state_;
  s.mode = mode_;
  s.outputs = outputs_for(state_);
  s.state_elapsed_ms = last_eval_ms_ - state_entered_ms_;
  s.active_green_ms = active_green_ms_;
  Plan p = effective_plan(last_eval_ms_);
  s.plan_green_ns_ms = p.green_ns_ms;
  s.plan_green_ew_ms = p.green_ew_ms;
  s.cycle = cycle_;
  if (emergency_) s.preempt_group = emergency_->group;
  s.contact_age_ms = seen_optimizer_ ? last_eval_ms_ - last_contact_ms_ : -1;
  s.accepted_count = accepted_;
  s.rejected_count = rejected_;
  s.fallback_count = fallbacks_;
  s.fault_reason = fault_reason_;
  s.late_evaluations = late_evals_;
  s.events_dropped = events_dropped_;
  return s;
}

std::vector<AuditEvent> Controller::drain_events() {
  std::vector<AuditEvent> out(events_.begin(), events_.end());
  events_.clear();
  return out;
}

}  // namespace tazyn::controller
