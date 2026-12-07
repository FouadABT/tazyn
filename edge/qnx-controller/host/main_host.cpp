// SPDX-License-Identifier: Apache-2.0
// TAZYN Edge — HOST front-end for the portable controller core.
//
// THIS IS NOT THE QNX BUILD. It exists so the controller logic can be
// developed, tested and demonstrated on Linux/Windows/macOS hosts.
// Timing figures from this binary describe a general-purpose OS and must
// never be reported as QNX real-time measurements.
//
// Modes:
//   --sim (default)   deterministic: time advances only via `TICK v=1 now=<ms>`
//   --realtime        internal periodic loop on std::chrono::steady_clock
//
// I/O: one command per line on stdin, responses on stdout (wire protocol v1).
#include <atomic>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>

#include "tazyn/controller/config.hpp"
#include "tazyn/controller/state_machine.hpp"
#include "tazyn/controller/timing_stats.hpp"
#include "tazyn/controller/wire.hpp"

using namespace tazyn::controller;

namespace {

struct Args {
  std::string config_path;
  bool realtime = false;
  int period_ms = 100;
  bool fault_injection = false;
};

int usage() {
  std::cerr << "usage: tazyn-controller-host [--config FILE] [--sim | --realtime [--period-ms N]]\n"
               "                             [--allow-fault-injection]\n";
  return 2;
}

bool parse_args(int argc, char** argv, Args& a) {
  for (int i = 1; i < argc; ++i) {
    std::string s = argv[i];
    if (s == "--config" && i + 1 < argc) a.config_path = argv[++i];
    else if (s == "--sim") a.realtime = false;
    else if (s == "--realtime") a.realtime = true;
    else if (s == "--period-ms" && i + 1 < argc) a.period_ms = std::stoi(argv[++i]);
    else if (s == "--allow-fault-injection") a.fault_injection = true;
    else return false;
  }
  return a.period_ms >= 10 && a.period_ms <= 1000;
}

void emit_lines(const std::vector<std::string>& lines) {
  for (const auto& l : lines) std::cout << l << '\n';
  std::cout.flush();
}

}  // namespace

int main(int argc, char** argv) {
  std::ios::sync_with_stdio(false);
  Args args;
  if (!parse_args(argc, argv, args)) return usage();

  TimingConfig cfg;
  if (!args.config_path.empty()) {
    std::ifstream f(args.config_path);
    if (!f) { std::cerr << "cannot open config: " << args.config_path << '\n'; return 2; }
    std::stringstream buf;
    buf << f.rdbuf();
    std::vector<ConfigError> errs;
    if (!parse_config(buf.str(), cfg, errs)) {
      for (const auto& e : errs) std::cerr << "config error: " << e.field << ": " << e.message << '\n';
      return 3;
    }
  } else if (auto errs = validate(cfg); !errs.empty()) {
    return 3;
  }
  if (args.fault_injection) cfg.allow_fault_injection = true;

  Controller ctl(cfg);

  if (!args.realtime) {
    ctl.start(0);
    wire::CommandProcessor proc(ctl, wire::ClockMode::Simulation);
    std::cout << "HELLO v=1 impl=tazyn-controller-host platform=host clock=simulation\n";
    std::cout.flush();
    std::string line;
    while (!proc.quit_requested() && std::getline(std::cin, line)) emit_lines(proc.handle(line, 0));
    return 0;
  }

  // ---- realtime mode (host OS scheduling; best effort, NOT real-time) ----
  using Clock = std::chrono::steady_clock;
  const auto t0 = Clock::now();
  auto now_ms = [&] { return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - t0).count(); };
  const std::int64_t period_us = static_cast<std::int64_t>(args.period_ms) * 1000;
  TimingStats stats(period_us, period_us / 2);
  std::mutex mu;
  std::atomic<bool> running{true};

  {
    std::lock_guard<std::mutex> lk(mu);
    ctl.start(now_ms());
  }
  wire::CommandProcessor proc(ctl, wire::ClockMode::Realtime, [&] { return stats.format("host"); });

  std::thread loop([&] {
    auto next = Clock::now() + std::chrono::microseconds(period_us);
    while (running.load()) {
      std::this_thread::sleep_until(next);
      const auto woke = Clock::now();
      std::lock_guard<std::mutex> lk(mu);
      stats.record(std::chrono::duration_cast<std::chrono::microseconds>(woke - next).count());
      ctl.tick(now_ms());
      next += std::chrono::microseconds(period_us);
    }
  });

  std::cout << "HELLO v=1 impl=tazyn-controller-host platform=host clock=realtime period_ms=" << args.period_ms << '\n';
  std::cout.flush();
  std::string line;
  while (std::getline(std::cin, line)) {
    std::vector<std::string> out;
    {
      std::lock_guard<std::mutex> lk(mu);
      out = proc.handle(line, now_ms());
    }
    emit_lines(out);
    if (proc.quit_requested()) break;
  }
  running.store(false);
  loop.join();
  return 0;
}
