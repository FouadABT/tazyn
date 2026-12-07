// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — portable traffic controller core: shared types.
//
// This header is platform-neutral. It must compile with any C++20 compiler
// (host GCC/Clang/MSVC and QNX qcc/q++). No OS headers here.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace tazyn::controller {

/// Milliseconds on the controller's monotonic time base.
/// In simulation mode the time base is the simulation clock (driven by TICK).
/// In realtime mode it is CLOCK_MONOTONIC (QNX) or std::chrono::steady_clock (host).
using Millis = std::int64_t;

/// The wire/schema version this controller understands.
inline constexpr int kProtocolVersion = 1;

/// Signal groups of the two-phase four-way intersection.
/// NS = north+south approaches, EW = east+west approaches. They conflict.
enum class SignalGroup : std::uint8_t { NS = 0, EW = 1 };
inline constexpr int kSignalGroupCount = 2;

/// Aspect shown by a signal group.
enum class Aspect : std::uint8_t { Red, Yellow, Green, RedFlash };

/// Finite-state machine states. Every legal transition is listed in
/// state_machine.cpp (kAllowedTransitions); anything else is a fault.
enum class State : std::uint8_t {
  InitAllRed,      // startup clearance, deterministic entry point
  NsGreen,
  NsYellow,
  AllRedAfterNs,   // clearance before EW green
  EwGreen,
  EwYellow,
  AllRedAfterEw,   // clearance before NS green
  FaultAllRed,     // latched fail-safe; only an operator RESET leaves it
};

/// Operating mode (orthogonal to the signal state).
enum class Mode : std::uint8_t {
  FixedTime,   // no optimizer contact yet: configured fixed plan
  Adaptive,    // fresh validated recommendations are being applied
  Fallback,    // optimizer contact lost: fixed plan until contact resumes
  Fault,       // fail-safe all-red, latched
};

/// Why a command was rejected. Stable identifiers: they appear in audit logs
/// and on the wire, so never renumber or rename existing values.
enum class RejectCode : std::uint8_t {
  None,
  BadVersion,
  BadId,
  FaultLatched,
  Replay,
  FutureTimestamp,
  Expired,
  TtlOutOfRange,
  LowConfidence,
  TimingOutOfBounds,
  StepTooLarge,
  CycleTooLong,
  BadApproach,
  PreemptConflict,
  NotPermitted,
};

std::string_view to_string(SignalGroup g);
std::string_view to_string(Aspect a);
std::string_view to_string(State s);
std::string_view to_string(Mode m);
std::string_view to_string(RejectCode c);

/// Aspect pair of the whole intersection.
struct Outputs {
  Aspect ns = Aspect::Red;
  Aspect ew = Aspect::Red;
  Aspect of(SignalGroup g) const { return g == SignalGroup::NS ? ns : ew; }
};

}  // namespace tazyn::controller
