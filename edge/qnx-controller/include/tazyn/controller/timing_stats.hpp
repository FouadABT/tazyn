// SPDX-License-Identifier: Apache-2.0
// Periodic-loop timing statistics (portable, allocation-free after construction).
// Lateness = actual wake-up time - scheduled wake-up time, in microseconds.
#pragma once

#include <array>
#include <cstdint>
#include <limits>
#include <sstream>
#include <string>

namespace tazyn::controller {

class TimingStats {
 public:
  // Histogram upper bounds (us). The last bucket is open-ended.
  static constexpr std::array<std::int64_t, 6> kBucketsUs{10, 50, 100, 500, 1000, 5000};

  TimingStats(std::int64_t period_us, std::int64_t deadline_budget_us)
      : period_us_(period_us), budget_us_(deadline_budget_us) {}

  void record(std::int64_t lateness_us) {
    if (lateness_us < 0) lateness_us = 0;  // early wake-ups count as on time
    ++count_;
    sum_ += lateness_us;
    if (lateness_us > max_) max_ = lateness_us;
    if (lateness_us < min_) min_ = lateness_us;
    if (lateness_us > budget_us_) ++misses_;
    std::size_t i = 0;
    while (i < kBucketsUs.size() && lateness_us >= kBucketsUs[i]) ++i;
    ++hist_[i];
  }

  std::uint64_t count() const { return count_; }
  std::uint64_t misses() const { return misses_; }
  std::int64_t max_us() const { return count_ ? max_ : 0; }

  /// Wire format: `STATS v=1 ...` (see EVENT_CONTRACTS.md).
  std::string format(const char* platform) const {
    std::ostringstream os;
    os << "STATS v=1 available=true platform=" << platform << " period_us=" << period_us_
       << " budget_us=" << budget_us_ << " samples=" << count_ << " misses=" << misses_
       << " late_min_us=" << (count_ ? min_ : 0) << " late_max_us=" << max_us()
       << " late_mean_us=" << (count_ ? sum_ / static_cast<std::int64_t>(count_) : 0) << " hist=";
    for (std::size_t i = 0; i < hist_.size(); ++i) os << (i ? ":" : "") << hist_[i];
    return os.str();
  }

 private:
  std::int64_t period_us_;
  std::int64_t budget_us_;
  std::uint64_t count_ = 0;
  std::uint64_t misses_ = 0;
  std::int64_t sum_ = 0;
  std::int64_t max_ = 0;
  std::int64_t min_ = std::numeric_limits<std::int64_t>::max();
  std::array<std::uint64_t, kBucketsUs.size() + 1> hist_{};
};

}  // namespace tazyn::controller
