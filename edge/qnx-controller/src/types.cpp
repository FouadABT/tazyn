// SPDX-License-Identifier: Apache-2.0
#include "tazyn/controller/types.hpp"

namespace tazyn::controller {

std::string_view to_string(SignalGroup g) { return g == SignalGroup::NS ? "NS" : "EW"; }

std::string_view to_string(Aspect a) {
  switch (a) {
    case Aspect::Red: return "R";
    case Aspect::Yellow: return "Y";
    case Aspect::Green: return "G";
    case Aspect::RedFlash: return "RF";
  }
  return "?";
}

std::string_view to_string(State s) {
  switch (s) {
    case State::InitAllRed: return "INIT_ALL_RED";
    case State::NsGreen: return "NS_GREEN";
    case State::NsYellow: return "NS_YELLOW";
    case State::AllRedAfterNs: return "ALL_RED_AFTER_NS";
    case State::EwGreen: return "EW_GREEN";
    case State::EwYellow: return "EW_YELLOW";
    case State::AllRedAfterEw: return "ALL_RED_AFTER_EW";
    case State::FaultAllRed: return "FAULT_ALL_RED";
  }
  return "?";
}

std::string_view to_string(Mode m) {
  switch (m) {
    case Mode::FixedTime: return "FIXED_TIME";
    case Mode::Adaptive: return "ADAPTIVE";
    case Mode::Fallback: return "FALLBACK";
    case Mode::Fault: return "FAULT";
  }
  return "?";
}

std::string_view to_string(RejectCode c) {
  switch (c) {
    case RejectCode::None: return "NONE";
    case RejectCode::BadVersion: return "BAD_VERSION";
    case RejectCode::BadId: return "BAD_ID";
    case RejectCode::FaultLatched: return "FAULT_LATCHED";
    case RejectCode::Replay: return "REPLAY";
    case RejectCode::FutureTimestamp: return "FUTURE_TIMESTAMP";
    case RejectCode::Expired: return "EXPIRED";
    case RejectCode::TtlOutOfRange: return "TTL_OUT_OF_RANGE";
    case RejectCode::LowConfidence: return "LOW_CONFIDENCE";
    case RejectCode::TimingOutOfBounds: return "TIMING_OUT_OF_BOUNDS";
    case RejectCode::StepTooLarge: return "STEP_TOO_LARGE";
    case RejectCode::CycleTooLong: return "CYCLE_TOO_LONG";
    case RejectCode::BadApproach: return "BAD_APPROACH";
    case RejectCode::PreemptConflict: return "PREEMPT_CONFLICT";
    case RejectCode::NotPermitted: return "NOT_PERMITTED";
  }
  return "?";
}

}  // namespace tazyn::controller
