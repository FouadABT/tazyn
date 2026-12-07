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
#include <cstring>
#include <string>

#include "tazyn/controller/wire.hpp"

namespace tazyn::qnx {

/// Name registered with name_attach() by tazyn-controller (local node only).
inline constexpr const char* kServiceName = "tazyn_controller";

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

}  // namespace tazyn::qnx
