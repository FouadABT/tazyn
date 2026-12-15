// SPDX-License-Identifier: Apache-2.0
// Native IPC request layout shared by the QNX programs. No OS dependency so
// its byte bounds are tested by the same binary on host and target.
#pragma once

#include <algorithm>
#include <cstdint>
#include <string_view>

#include "tazyn/controller/wire.hpp"

namespace tazyn::qnx {

struct LineRequest {
  std::uint16_t type;     // kMsgTypeLine — first field, like every QNX message header
  std::uint16_t subtype;  // kMsgSubtypeV1
  std::uint32_t length;   // bytes in line, excluding the NUL
  char line[controller::wire::kMaxLineBytes + 1];

  // The parser normalises line endings. Check the actual bytes being copied
  // independently, leaving room for the terminating NUL even at the limit.
  bool set_line(std::string_view bytes) noexcept {
    if (bytes.size() >= sizeof line) return false;
    length = static_cast<std::uint32_t>(bytes.size());
    std::copy(bytes.begin(), bytes.end(), line);
    line[length] = '\0';
    return true;
  }
};

}  // namespace tazyn::qnx
