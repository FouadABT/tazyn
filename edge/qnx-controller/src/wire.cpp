// SPDX-License-Identifier: Apache-2.0
#include "tazyn/controller/wire.hpp"

#include <algorithm>
#include <charconv>
#include <sstream>

namespace tazyn::controller::wire {
namespace {

bool is_verb_char(char c) { return (c >= 'A' && c <= 'Z') || c == '_'; }
bool is_key_char(char c) { return (c >= 'a' && c <= 'z') || c == '_'; }
bool is_value_char(char c) { return c > 0x20 && c < 0x7f && c != '='; }

std::vector<std::string_view> split_spaces(std::string_view s) {
  std::vector<std::string_view> out;
  std::size_t i = 0;
  while (i < s.size()) {
    while (i < s.size() && s[i] == ' ') ++i;
    std::size_t j = i;
    while (j < s.size() && s[j] != ' ') ++j;
    if (j > i) out.push_back(s.substr(i, j - i));
    i = j;
  }
  return out;
}

std::string sv(std::string_view v) { return std::string(v); }

}  // namespace

bool parse(std::string_view text, Line& out, std::string& error) {
  out = {};
  while (!text.empty() && (text.back() == '\n' || text.back() == '\r')) text.remove_suffix(1);
  if (text.size() > kMaxLineBytes) { error = "LINE_TOO_LONG"; return false; }
  for (char c : text) {
    if (c == '\t' || static_cast<unsigned char>(c) < 0x20 || static_cast<unsigned char>(c) >= 0x7f) {
      error = "NON_ASCII_OR_CONTROL";
      return false;
    }
  }
  auto tokens = split_spaces(text);
  if (tokens.empty()) { error = "EMPTY"; return false; }
  for (char c : tokens[0]) if (!is_verb_char(c)) { error = "BAD_VERB"; return false; }
  out.verb = sv(tokens[0]);
  for (std::size_t i = 1; i < tokens.size(); ++i) {
    auto t = tokens[i];
    auto eq = t.find('=');
    if (eq == std::string_view::npos || eq == 0 || eq + 1 >= t.size()) { error = "BAD_FIELD"; return false; }
    auto key = t.substr(0, eq);
    auto val = t.substr(eq + 1);
    for (char c : key) if (!is_key_char(c)) { error = "BAD_KEY"; return false; }
    if (val.size() > kMaxValueBytes) { error = "VALUE_TOO_LONG"; return false; }
    for (char c : val) if (!is_value_char(c)) { error = "BAD_VALUE"; return false; }
    if (!out.fields.emplace(sv(key), sv(val)).second) { error = "DUPLICATE_KEY"; return false; }
  }
  auto v = out.fields.find("v");
  if (v == out.fields.end()) { error = "MISSING_VERSION"; return false; }
  if (v->second != std::to_string(kProtocolVersion)) { error = "UNSUPPORTED_VERSION"; return false; }
  return true;
}

bool get_i64(const Line& l, const char* key, std::int64_t& out) {
  auto it = l.fields.find(key);
  if (it == l.fields.end()) return false;
  const auto& s = it->second;
  auto [p, ec] = std::from_chars(s.data(), s.data() + s.size(), out);
  return ec == std::errc{} && p == s.data() + s.size();
}

bool get_u64(const Line& l, const char* key, std::uint64_t& out) {
  auto it = l.fields.find(key);
  if (it == l.fields.end()) return false;
  const auto& s = it->second;
  auto [p, ec] = std::from_chars(s.data(), s.data() + s.size(), out);
  return ec == std::errc{} && p == s.data() + s.size();
}

std::string format_state(const Snapshot& s) {
  std::ostringstream os;
  os << "STATE v=" << kProtocolVersion << " t=" << s.now << " state=" << to_string(s.state)
     << " mode=" << to_string(s.mode) << " ns=" << to_string(s.outputs.ns) << " ew=" << to_string(s.outputs.ew)
     << " elapsed=" << s.state_elapsed_ms << " green=" << s.active_green_ms << " plan_ns=" << s.plan_green_ns_ms
     << " plan_ew=" << s.plan_green_ew_ms << " cycle=" << s.cycle
     << " preempt=" << (s.preempt_group ? std::string(to_string(*s.preempt_group)) : std::string("none"))
     << " contact_age=" << s.contact_age_ms << " accepted=" << s.accepted_count << " rejected=" << s.rejected_count
     << " fallbacks=" << s.fallback_count << " fault=" << (s.fault_reason.empty() ? "none" : s.fault_reason)
     << " late=" << s.late_evaluations << " dropped=" << s.events_dropped;
  return os.str();
}

std::string format_event(const AuditEvent& e) {
  std::string detail = e.detail;
  for (char& c : detail) if (c == ',') c = ' ';
  std::ostringstream os;
  os << "EVT v=" << kProtocolVersion << " t=" << e.t << " type=" << e.type;
  if (!detail.empty()) os << ' ' << detail;
  return os.str();
}

std::string format_ack(std::string_view cmd, std::string_view id, const Decision& d) {
  std::ostringstream os;
  os << "ACK v=" << kProtocolVersion << " cmd=" << cmd << " id=" << (id.empty() ? "-" : id)
     << " result=" << (d.accepted ? "ACCEPTED" : "REJECTED") << " code=" << to_string(d.code)
     << " detail=" << (d.detail.empty() ? "-" : d.detail);
  return os.str();
}

std::string format_error(std::string_view code, std::string_view detail) {
  std::ostringstream os;
  os << "ERR v=" << kProtocolVersion << " code=" << code << " detail=" << (detail.empty() ? "-" : detail);
  return os.str();
}

CommandProcessor::CommandProcessor(Controller& c, ClockMode mode, StatsProvider stats)
    : ctl_(c), mode_(mode), stats_(std::move(stats)) {}

void CommandProcessor::append_events(std::vector<std::string>& out) {
  for (const auto& e : ctl_.drain_events()) out.push_back(format_event(e));
}

std::vector<std::string> CommandProcessor::handle(std::string_view text, Millis realtime_now) {
  std::vector<std::string> out;
  Line l;
  std::string err;
  if (!parse(text, l, err)) {
    out.push_back(format_error("PARSE", err));
    return out;
  }
  // Time base for this command.
  const Millis now = mode_ == ClockMode::Realtime ? realtime_now : ctl_.snapshot().now;
  auto id_of = [&]() -> std::string {
    auto it = l.fields.find("id");
    return it == l.fields.end() ? std::string() : it->second;
  };
  auto missing = [&](const char* what) { out.push_back(format_error("MISSING_FIELD", what)); };

  if (l.verb == "TICK") {
    if (mode_ != ClockMode::Simulation) { out.push_back(format_error("NOT_PERMITTED", "tick_only_in_simulation")); return out; }
    std::int64_t t = 0;
    if (!get_i64(l, "now", t)) { missing("now"); return out; }
    ctl_.tick(t);
    append_events(out);
    out.push_back(format_state(ctl_.snapshot()));
  } else if (l.verb == "QUERY") {
    if (mode_ == ClockMode::Realtime) ctl_.tick(now);
    append_events(out);
    out.push_back(format_state(ctl_.snapshot()));
  } else if (l.verb == "REC") {
    Recommendation r;
    r.id = id_of();
    std::int64_t conf = 0;
    if (!get_u64(l, "seq", r.seq)) { missing("seq"); return out; }
    if (!get_i64(l, "issued", r.issued_ms)) { missing("issued"); return out; }
    if (!get_i64(l, "ttl", r.ttl_ms)) { missing("ttl"); return out; }
    if (!get_i64(l, "ns", r.green_ns_ms)) { missing("ns"); return out; }
    if (!get_i64(l, "ew", r.green_ew_ms)) { missing("ew"); return out; }
    if (!get_i64(l, "conf", conf)) { missing("conf"); return out; }
    r.confidence_permille = static_cast<int>(std::max<std::int64_t>(-1, std::min<std::int64_t>(conf, 100000)));
    if (auto it = l.fields.find("reason"); it != l.fields.end()) r.reason = it->second;
    Decision d = ctl_.submit(r, now);
    append_events(out);
    out.push_back(format_ack("REC", r.id, d));
  } else if (l.verb == "HB") {
    ctl_.heartbeat(now);
    append_events(out);
    out.push_back(format_ack("HB", "", {true, RejectCode::None, "ok"}));
  } else if (l.verb == "EMERG") {
    EmergencyRequest e;
    e.id = id_of();
    auto g = l.fields.find("group");
    if (g == l.fields.end()) { missing("group"); return out; }
    if (!get_i64(l, "issued", e.issued_ms)) { missing("issued"); return out; }
    if (!get_i64(l, "ttl", e.ttl_ms)) { missing("ttl"); return out; }
    Decision d;
    if (g->second == "NS") e.group = SignalGroup::NS;
    else if (g->second == "EW") e.group = SignalGroup::EW;
    else d = {false, RejectCode::BadApproach, "group_must_be_NS_or_EW"};
    if (d.code != RejectCode::BadApproach) d = ctl_.request_emergency(e, now);
    append_events(out);
    out.push_back(format_ack("EMERG", e.id, d));
  } else if (l.verb == "EMERG_CLEAR") {
    Decision d = ctl_.clear_emergency(id_of(), now);
    append_events(out);
    out.push_back(format_ack("EMERG_CLEAR", id_of(), d));
  } else if (l.verb == "RESET") {
    Decision d = ctl_.operator_reset(now);
    append_events(out);
    out.push_back(format_ack("RESET", "", d));
  } else if (l.verb == "FAULT") {
    auto it = l.fields.find("reason");
    Decision d = ctl_.inject_fault(it == l.fields.end() ? "unspecified" : it->second, now);
    append_events(out);
    out.push_back(format_ack("FAULT", "", d));
  } else if (l.verb == "STATS") {
    out.push_back(stats_ ? stats_() : std::string("STATS v=1 available=false"));
  } else if (l.verb == "QUIT") {
    quit_ = true;
    out.push_back("BYE v=1");
  } else {
    out.push_back(format_error("UNKNOWN_VERB", l.verb));
  }
  return out;
}

}  // namespace tazyn::controller::wire
