// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — QNX native message-passing contract between the gateway / CLI
// and the real-time controller process. QNX-ONLY: compiled only when the
// target is QNX (see CMakeLists.txt, TAZYN_IS_QNX).
//
// API references (QNX SDP 8.0 library reference):
//   name_attach / name_open : https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/n/name_attach.html
//   MsgSend / MsgReceive / MsgReply / MsgError : .../topic/m/msgsend.html etc.
#pragma once

#if !defined(__QNX__) && !defined(__QNXNTO__)
#error "qnx_ipc.hpp is QNX-only. The host build uses host/main_host.cpp."
#endif

#include <sys/iomsg.h>
#include <sys/neutrino.h>

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>

#include "tazyn/controller/wire.hpp"

namespace tazyn::qnx {

/// Name registered with name_attach() by tazyn-controller (local node only).
/// Default name. A target that runs several controllers (one per crossroad) gives each its own name
/// with `tazyn-controller --name tazyn_<slug>`; the gateway and CLI pick one with `--target` / `--name`.
inline constexpr const char* kServiceName = "tazyn_controller";

/// Names are restricted to `tazyn_[a-z0-9_]+` (at most 48 bytes) so a command line cannot make a
/// TAZYN process attach or connect to another service's name. The name selects WHICH controller a
/// line goes to; it carries no control data and every line is still validated by that controller.
inline bool valid_service_name(const char* name) {
  static constexpr char prefix[] = "tazyn_";
  const std::size_t n = std::strlen(name);
  if (n <= sizeof prefix - 1 || n > 48 || std::strncmp(name, prefix, sizeof prefix - 1) != 0) return false;
  for (std::size_t i = 0; i < n; ++i) {
    const char c = name[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
  }
  return true;
}

/// Private message type. QNX reserves the I/O message range
/// [_IO_BASE, _IO_MAX]; private messages are placed above _IO_MAX.
inline constexpr std::uint16_t kMsgTypeLine = static_cast<std::uint16_t>(_IO_MAX + 0x40);
inline constexpr std::uint16_t kMsgSubtypeV1 = 1;

/// Request: one wire-protocol v1 line, NUL-terminated.
struct LineRequest {
  std::uint16_t type;     // kMsgTypeLine — first field, like every QNX message header
  std::uint16_t subtype;  // kMsgSubtypeV1
  std::uint32_t length;   // bytes in `line`, excluding the NUL
  char line[controller::wire::kMaxLineBytes + 1];
};

/// Reply payload: newline-separated response lines (EVT* then one terminal line).
inline constexpr std::size_t kMaxReplyBytes = 64 * 1024;

/// Strict decimal argument: the whole string must be a number in [lo, hi] ("7301x" is refused).
inline bool parse_int_arg(const char* text, long lo, long hi, int& out) {
  char* end = nullptr;
  const long v = std::strtol(text, &end, 10);
  if (end == text || *end != '\0' || v < lo || v > hi) return false;
  out = static_cast<int>(v);
  return true;
}

}  // namespace tazyn::qnx
