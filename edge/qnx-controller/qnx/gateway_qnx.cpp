// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — QNX network gateway (tazyn-gateway).
//
// Accepts ONE TCP client at a time, reads wire-protocol v1 lines and forwards
// each one to tazyn-controller with MsgSend(). It holds no control logic and
// no controller state; all validation happens in the controller.
//
// One gateway serves exactly ONE controller, chosen at start with --target
// (default tazyn_controller). A network client cannot choose or change the
// target: a city with several crossroads runs one gateway per controller, each
// on its own port.
//
// A client that sends nothing for kClientIdleMs is dropped. When the link to
// the host is cut, the old connection never sees a FIN; without this the
// gateway would wait on it forever and never accept the bridge's reconnection
// (E11). The bridge polls several times a second, so only a gone client idles.
//
// SECURITY: there is no authentication or encryption yet (see
// docs/safety/THREAT_MODEL.md, T-01). Bind only to an isolated lab network.
// Never expose this port to a public or municipal network.
//
// STATUS: cross-compiled with qcc (QNX SDP 8.0) and run on the QNX 8.0 QEMU target; the evidence
// and its limits (virtual lab target, not certification) are in docs/qnx/QNX_VALIDATION.md.
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/dispatch.h>
#include <sys/neutrino.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "qnx_ipc.hpp"

namespace {

constexpr int kClientIdleMs = 15000;

bool send_all(int fd, const char* p, std::size_t n) {
  while (n > 0) {
    ssize_t w = ::send(fd, p, n, 0);
    if (w < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    p += w;
    n -= static_cast<std::size_t>(w);
  }
  return true;
}

// Returns false if the controller cannot be reached (caller reports and retries).
bool forward(const char* target, int& coid, const tazyn::qnx::LineRequest& req, std::string& out) {
  if (coid < 0) {
    coid = name_open(target, 0);
    if (coid < 0) return false;
  }
  static char reply[tazyn::qnx::kMaxReplyBytes];
  long n = MsgSend(coid, &req, sizeof req, reply, sizeof reply);
  if (n < 0) {
    name_close(coid);
    coid = -1;
    return false;
  }
  out.assign(reply, static_cast<std::size_t>(std::min<long>(n, static_cast<long>(sizeof reply))));
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  const char* bind_addr = "127.0.0.1";
  int port = 7300;
  const char* target = tazyn::qnx::kServiceName;
  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    if (a == "--bind" && i + 1 < argc) bind_addr = argv[++i];
    else if (a == "--port" && i + 1 < argc) {
      if (!tazyn::qnx::parse_int_arg(argv[++i], 1024, 65535, port)) { std::fprintf(stderr, "ERROR --port must be 1024..65535\n"); return 2; }
    }
    else if (a == "--target" && i + 1 < argc) target = argv[++i];
    else {
      std::fprintf(stderr, "usage: tazyn-gateway [--bind ADDR] [--port N] [--target tazyn_<slug>]\n");
      return 2;
    }
  }
  // A client that gives up (0.5 s reply timeout in the city bridge) may have reset the connection by the time
  // the reply is sent: send() must then fail with EPIPE, not kill the gateway (safety review E11, finding 3).
  std::signal(SIGPIPE, SIG_IGN);
  if (!tazyn::qnx::valid_service_name(target)) { std::fprintf(stderr, "ERROR --target must match tazyn_[a-z0-9_]+ (max 48)\n"); return 2; }

  int srv = ::socket(AF_INET, SOCK_STREAM, 0);
  if (srv < 0) { std::perror("socket"); return 3; }
  int one = 1;
  ::setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<std::uint16_t>(port));
  if (::inet_pton(AF_INET, bind_addr, &addr.sin_addr) != 1) { std::fprintf(stderr, "ERROR bad --bind\n"); return 2; }
  if (::bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof addr) < 0) { std::perror("bind"); return 3; }
  if (::listen(srv, 1) < 0) { std::perror("listen"); return 3; }
  std::printf("INFO tazyn-gateway listening on %s:%d target=%s (NO AUTH — lab network only)\n", bind_addr, port, target);
  std::fflush(stdout);

  int coid = -1;
  for (;;) {
    int cli = ::accept(srv, nullptr, nullptr);
    if (cli < 0) {
      if (errno == EINTR) continue;
      std::perror("accept");
      break;
    }
    std::printf("INFO client connected\n");
    std::fflush(stdout);
    const char* hello = "HELLO v=1 impl=tazyn-gateway platform=qnx clock=realtime transport=tcp\n";
    send_all(cli, hello, std::strlen(hello));
    std::string buf;
    char chunk[1024];
    bool open = true;
    const char* why = "closed";
    while (open) {
      pollfd pfd{};
      pfd.fd = cli;
      pfd.events = POLLIN;
      int pr = ::poll(&pfd, 1, kClientIdleMs);
      if (pr < 0) {
        if (errno == EINTR) continue;
        why = "poll_error";
        break;
      }
      if (pr == 0) {
        why = "idle_timeout";
        break;
      }
      ssize_t r = ::recv(cli, chunk, sizeof chunk, 0);
      if (r <= 0) break;
      buf.append(chunk, static_cast<std::size_t>(r));
      std::size_t nl;
      while ((nl = buf.find('\n')) != std::string::npos) {
        std::string line = buf.substr(0, nl);
        buf.erase(0, nl + 1);
        if (!line.empty() && line.back() == '\r') line.pop_back();
        std::string out;
        // Validate with the same strict v1 parser the controller uses. The verb
        // check must happen on the PARSED line: the parser skips leading spaces,
        // so a prefix test on the raw text could be bypassed (" QUIT v=1").
        tazyn::controller::wire::Line parsed;
        std::string perr;
        tazyn::qnx::LineRequest req{};
        req.type = tazyn::qnx::kMsgTypeLine;
        req.subtype = tazyn::qnx::kMsgSubtypeV1;
        if (!req.set_line(line)) {
          out = "ERR v=1 code=PARSE detail=LINE_TOO_LONG\n";
        } else if (!tazyn::controller::wire::parse(line, parsed, perr)) {
          out.assign("ERR v=1 code=PARSE detail=").append(perr).append("\n");  // append(): see CMakeLists.txt
        } else if (parsed.verb == "QUIT") {
          // QUIT ends this TCP session only. It is never forwarded: a network
          // client must not be able to stop the controller process.
          const char* bye = "BYE v=1\n";
          send_all(cli, bye, std::strlen(bye));
          why = "quit";
          open = false;
          break;
        } else if (!forward(target, coid, req, out)) {
          out = "ERR v=1 code=CONTROLLER_UNREACHABLE detail=-\n";
        }
        if (!send_all(cli, out.data(), out.size())) { open = false; break; }
      }
      if (buf.size() > tazyn::controller::wire::kMaxLineBytes * 2) {  // no newline in sight: drop client
        const char* e = "ERR v=1 code=PARSE detail=LINE_TOO_LONG\n";
        send_all(cli, e, std::strlen(e));
        why = "line_too_long";
        break;
      }
    }
    ::close(cli);
    std::printf("INFO client disconnected reason=%s\n", why);
    std::fflush(stdout);
  }
  if (coid >= 0) name_close(coid);
  ::close(srv);
  return 0;
}
