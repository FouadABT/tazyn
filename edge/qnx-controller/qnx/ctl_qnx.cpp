// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — tazyn-ctl: local QNX CLI that sends ONE wire-protocol line to
// tazyn-controller over native message passing and prints the reply.
// Used to demonstrate and test QNX IPC on the target without any network.
//
//   tazyn-ctl "QUERY v=1"
//   tazyn-ctl "STATS v=1"
//   tazyn-ctl --name tazyn_rn29_anoual "QUERY v=1"     (one controller per crossroad)
//
// STATUS: cross-compiled with qcc (QNX SDP 8.0) and run on the QNX 8.0 QEMU target; the evidence
// and its limits (virtual lab target, not certification) are in docs/qnx/QNX_VALIDATION.md.
#include <errno.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <time.h>

#include <cstdio>
#include <cstring>
#include <string>

#include "qnx_ipc.hpp"

int main(int argc, char** argv) {
  const char* name = tazyn::qnx::kServiceName;
  if (argc == 4 && std::strcmp(argv[1], "--name") == 0) {
    name = argv[2];
    argv += 2;
    argc -= 2;
  }
  // A leftover option ("tazyn-ctl --name", "--help") must never be sent to a controller as a line.
  if (argc != 2 || std::strncmp(argv[1], "--", 2) == 0 || !tazyn::qnx::valid_service_name(name)) {
    std::fprintf(stderr, "usage: tazyn-ctl [--name tazyn_<slug>] \"<VERB> v=1 ...\"\n");
    return 2;
  }
  std::string line = argv[1];
  if (line.size() > tazyn::controller::wire::kMaxLineBytes) {
    std::fprintf(stderr, "ERROR line too long\n");
    return 2;
  }
  int coid = name_open(name, 0);
  if (coid < 0) {
    std::fprintf(stderr, "ERROR name_open(%s): %s (is tazyn-controller running?)\n", name, std::strerror(errno));
    return 3;
  }
  tazyn::qnx::LineRequest req{};
  req.type = tazyn::qnx::kMsgTypeLine;
  req.subtype = tazyn::qnx::kMsgSubtypeV1;
  req.length = static_cast<std::uint32_t>(line.size());
  std::memcpy(req.line, line.data(), line.size());

  static char reply[tazyn::qnx::kMaxReplyBytes + 1];
  timespec a{}, b{};
  clock_gettime(CLOCK_MONOTONIC, &a);
  long n = MsgSend(coid, &req, sizeof req, reply, tazyn::qnx::kMaxReplyBytes);
  clock_gettime(CLOCK_MONOTONIC, &b);
  if (n < 0) {
    std::fprintf(stderr, "ERROR MsgSend: %s\n", std::strerror(errno));
    name_close(coid);
    return 4;
  }
  reply[n] = '\0';
  std::fputs(reply, stdout);
  // Flush before the stderr INFO line: when both streams share one pipe (ssh ... 2>&1),
  // buffered stdout and unbuffered stderr otherwise interleave mid-line in evidence logs.
  std::fflush(stdout);
  const long long rtt_ns = (static_cast<long long>(b.tv_sec) - a.tv_sec) * 1000000000LL + (b.tv_nsec - a.tv_nsec);
  std::fprintf(stderr, "INFO ipc_round_trip_us=%lld\n", rtt_ns / 1000);
  name_close(coid);
  return 0;
}
