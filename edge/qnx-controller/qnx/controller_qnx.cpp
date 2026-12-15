// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — QNX real-time controller process (tazyn-controller).
//
// Threads:
//   control  : periodic loop, SCHED_FIFO at --priority, absolute-deadline sleeps
//              with clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME); records
//              wake-up lateness and deadline misses (TimingStats).
//   main     : native message-passing server (name_attach + MsgReceive/MsgReply)
//              that feeds wire-protocol lines to the portable CommandProcessor.
//
// The controller process does not open any network socket. Network access is
// isolated in tazyn-gateway, which forwards lines with MsgSend(). If the
// gateway crashes, this process keeps running and the watchdog moves the
// controller to FALLBACK when recommendations stop.
//
// STATUS: cross-compiled with qcc (QNX SDP 8.0) and run on the QNX 8.0 QEMU target; the evidence
// and its limits (virtual lab target, not certification) are in docs/qnx/QNX_VALIDATION.md.
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <sys/dispatch.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>

#include "qnx_ipc.hpp"
#include "tazyn/controller/config.hpp"
#include "tazyn/controller/state_machine.hpp"
#include "tazyn/controller/timing_stats.hpp"
#include "tazyn/controller/wire.hpp"

using namespace tazyn::controller;

namespace {

struct Options {
  std::string config_path;
  int period_ms = 50;
  int priority = 30;  // SCHED_FIFO priority of the control thread (see QNX_BUILD.md)
  bool fault_injection = false;
  std::string name = tazyn::qnx::kServiceName;  // name_attach() name; one per crossroad on a shared target
};

std::int64_t timespec_ns(const timespec& t) {
  return static_cast<std::int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

timespec ns_timespec(std::int64_t ns) {
  timespec t{};
  t.tv_sec = static_cast<time_t>(ns / 1000000000LL);
  t.tv_nsec = static_cast<long>(ns % 1000000000LL);
  return t;
}

std::int64_t monotonic_ns() {
  timespec t{};
  clock_gettime(CLOCK_MONOTONIC, &t);
  return timespec_ns(t);
}

struct Shared {
  pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;  // QNX mutexes use priority inheritance
  Controller* ctl = nullptr;
  TimingStats* stats = nullptr;
  std::int64_t t0_ns = 0;
  std::atomic<bool> running{true};
  Options opt;
};

Millis now_ms(const Shared& s) { return (monotonic_ns() - s.t0_ns) / 1000000LL; }

void* control_thread(void* arg) {
  auto* s = static_cast<Shared*>(arg);

  sched_param sp{};
  sp.sched_priority = s->opt.priority;
  int rc = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
  if (rc != EOK) {
    // Typically EPERM without PROCMGR_AID_PRIORITY. We continue, but report it:
    // timing evidence collected in this state is not representative.
    std::fprintf(stderr, "WARN pthread_setschedparam(SCHED_FIFO,%d) failed: %s\n", s->opt.priority, std::strerror(rc));
  }
  int policy = 0;
  sched_param actual{};
  pthread_getschedparam(pthread_self(), &policy, &actual);
  std::printf("INFO control_thread policy=%s priority=%d period_ms=%d\n",
              policy == SCHED_FIFO ? "SCHED_FIFO" : (policy == SCHED_RR ? "SCHED_RR" : "OTHER"),
              actual.sched_priority, s->opt.period_ms);
  std::fflush(stdout);

  const std::int64_t period_ns = static_cast<std::int64_t>(s->opt.period_ms) * 1000000LL;
  std::int64_t next_ns = monotonic_ns() + period_ns;
  while (s->running.load()) {
    timespec deadline = ns_timespec(next_ns);
    int err = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &deadline, nullptr);
    if (err == EINTR) continue;
    const std::int64_t woke_ns = monotonic_ns();
    pthread_mutex_lock(&s->mu);
    // Wake-up lateness, measured at the wake-up. It does not include the wait for the lock (a command being
    // evaluated); that wait is bounded by one command evaluation and is not in STATS (safety review E11, 6).
    s->stats->record((woke_ns - next_ns) / 1000LL);
    // The evaluation time is read INSIDE the lock, like the message thread's (now_ms under s->mu). Read before
    // the lock, it could be older than a command evaluated on another CPU in between, and the controller would
    // latch "clock_regression" (seen on the 5-controller QEMU target, 2026-12-11). Under the lock, the times
    // given to the controller by both threads never go backwards.
    s->ctl->tick(now_ms(*s));
    pthread_mutex_unlock(&s->mu);
    next_ns += period_ns;
    // If we fell more than one period behind, resynchronise instead of bursting.
    if (woke_ns - next_ns > period_ns) next_ns = woke_ns + period_ns;
  }
  return nullptr;
}

bool load_config(const Options& o, TimingConfig& cfg) {
  if (o.config_path.empty()) return validate(cfg).empty();
  std::ifstream f(o.config_path);
  if (!f) { std::fprintf(stderr, "ERROR cannot open config %s\n", o.config_path.c_str()); return false; }
  std::stringstream b;
  b << f.rdbuf();
  std::vector<ConfigError> errs;
  if (!parse_config(b.str(), cfg, errs)) {
    for (const auto& e : errs) std::fprintf(stderr, "ERROR config %s: %s\n", e.field.c_str(), e.message.c_str());
    return false;
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  Shared s;
  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    if (a == "--config" && i + 1 < argc) s.opt.config_path = argv[++i];
    else if (a == "--period-ms" && i + 1 < argc) {
      if (!tazyn::qnx::parse_int_arg(argv[++i], 10, 1000, s.opt.period_ms)) { std::fprintf(stderr, "ERROR --period-ms must be 10..1000\n"); return 2; }
    } else if (a == "--priority" && i + 1 < argc) {
      if (!tazyn::qnx::parse_int_arg(argv[++i], 1, 255, s.opt.priority)) { std::fprintf(stderr, "ERROR --priority must be a number\n"); return 2; }
    }
    else if (a == "--name" && i + 1 < argc) s.opt.name = argv[++i];
    else if (a == "--allow-fault-injection") s.opt.fault_injection = true;
    else {
      std::fprintf(stderr, "usage: tazyn-controller [--config FILE] [--period-ms 10..1000] [--priority N] [--name tazyn_<slug>] [--allow-fault-injection]\n");
      return 2;
    }
  }
  if (!tazyn::qnx::valid_service_name(s.opt.name.c_str())) { std::fprintf(stderr, "ERROR --name must match tazyn_[a-z0-9_]+ (max 48)\n"); return 2; }
  if (s.opt.period_ms < 10 || s.opt.period_ms > 1000) { std::fprintf(stderr, "ERROR period out of range\n"); return 2; }

  TimingConfig cfg;
  if (!load_config(s.opt, cfg)) return 3;
  if (s.opt.fault_injection) cfg.allow_fault_injection = true;

  utsname u{};
  if (uname(&u) == 0)
    std::printf("HELLO v=1 impl=tazyn-controller platform=qnx sysname=%s release=%s version=%s machine=%s\n",
                u.sysname, u.release, u.version, u.machine);

  Controller ctl(cfg);
  TimingStats stats(static_cast<std::int64_t>(s.opt.period_ms) * 1000, static_cast<std::int64_t>(s.opt.period_ms) * 500);
  s.ctl = &ctl;
  s.stats = &stats;
  s.t0_ns = monotonic_ns();
  ctl.start(0);
  wire::CommandProcessor proc(ctl, wire::ClockMode::Realtime, [&] { return stats.format("qnx"); });

  name_attach_t* attach = name_attach(nullptr, s.opt.name.c_str(), 0);
  if (attach == nullptr) {
    std::fprintf(stderr, "ERROR name_attach(%s): %s\n", s.opt.name.c_str(), std::strerror(errno));
    return 4;
  }
  std::printf("INFO name_attach ok name=%s chid=%d\n", s.opt.name.c_str(), attach->chid);
  std::fflush(stdout);

  pthread_t tid;
  if (int rc = pthread_create(&tid, nullptr, control_thread, &s); rc != EOK) {
    std::fprintf(stderr, "ERROR pthread_create: %s\n", std::strerror(rc));
    name_detach(attach, 0);
    return 5;
  }

  union {
    struct _pulse pulse;
    struct {
      std::uint16_t type;
      std::uint16_t subtype;
    } hdr;
    tazyn::qnx::LineRequest req;
  } msg;
  static char reply[tazyn::qnx::kMaxReplyBytes];

  while (!proc.quit_requested()) {
    std::memset(&msg, 0, sizeof msg);
    rcvid_t rcvid = MsgReceive(attach->chid, &msg, sizeof msg, nullptr);
    if (rcvid == -1) {
      if (errno == EINTR) continue;
      std::fprintf(stderr, "ERROR MsgReceive: %s\n", std::strerror(errno));
      break;
    }
    if (rcvid == 0) {  // pulse
      if (msg.pulse.code == _PULSE_CODE_DISCONNECT) ConnectDetach(msg.pulse.scoid);
      continue;  // never reply to a pulse
    }
    if (msg.hdr.type == _IO_CONNECT) {  // sent by name_open()
      MsgReply(rcvid, EOK, nullptr, 0);
      continue;
    }
    if (msg.hdr.type > _IO_BASE && msg.hdr.type <= _IO_MAX) {
      MsgError(rcvid, ENOSYS);
      continue;
    }
    if (msg.hdr.type != tazyn::qnx::kMsgTypeLine || msg.req.subtype != tazyn::qnx::kMsgSubtypeV1 ||
        msg.req.length > wire::kMaxLineBytes) {
      MsgError(rcvid, EINVAL);
      continue;
    }
    msg.req.line[msg.req.length] = '\0';

    std::vector<std::string> lines;
    pthread_mutex_lock(&s.mu);
    lines = proc.handle(std::string_view(msg.req.line, msg.req.length), now_ms(s));
    pthread_mutex_unlock(&s.mu);

    // Bounded reply that ALWAYS ends with the terminal line (protocol rule: exactly
    // one terminal line per command). If the EVT backlog does not fit, the excess
    // is replaced by one EVENTS_TRUNCATED event so the loss is visible, not silent.
    std::size_t n = 0;
    auto put = [&](const std::string& l) {
      std::memcpy(reply + n, l.data(), l.size());
      n += l.size();
      reply[n++] = '\n';
    };
    const std::string& terminal = lines.back();
    const std::size_t reserve = terminal.size() + 1 + 96;  // terminal + truncation notice
    std::size_t truncated = 0;
    for (std::size_t i = 0; i + 1 < lines.size(); ++i) {
      if (n + lines[i].size() + 1 + reserve > sizeof reply) {
        truncated = lines.size() - 1 - i;
        break;
      }
      put(lines[i]);
    }
    if (truncated > 0) {
      // Built with append(): `"literal" + std::string` trips a GCC 12 -Warray-bounds
      // false positive inside QNX libc++ (see CMakeLists.txt).
      std::string evt("EVT v=1 t=");
      evt.append(std::to_string(now_ms(s))).append(" type=EVENTS_TRUNCATED count=").append(std::to_string(truncated));
      put(evt);
    }
    put(terminal);
    MsgReply(rcvid, static_cast<long>(n), reply, n);
  }

  s.running.store(false);
  pthread_join(tid, nullptr);
  name_detach(attach, 0);
  std::printf("INFO shutdown %s\n", stats.format("qnx").c_str());
  return 0;
}
