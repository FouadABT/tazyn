#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Runs ON the QNX 8.0 target: one tazyn-controller + one tazyn-gateway per Taza smart crossroad.
#
#   sh city_on_target.sh /tmp/tazyn start <bind-ip>   # 5 controllers (native IPC names) + 5 gateways (7301..7305)
#   sh city_on_target.sh /tmp/tazyn status            # STATS of each controller over native IPC: safe during a run
#   sh city_on_target.sh /tmp/tazyn status-full       # QUERY + STATS: only BEFORE or AFTER a monitored run
#       (a QUERY takes the controller's pending events, so the bridge's safety monitor would miss them and
#       report a false trace violation; STATS does not touch the events)
#   sh city_on_target.sh /tmp/tazyn link-cut [seconds] # E11: drop TCP 7301..7305 with pf (needs sudo); restores
#                                                       # itself after [seconds] (default 30, max 300)
#   sh city_on_target.sh /tmp/tazyn link-restore
#   sh city_on_target.sh /tmp/tazyn stop
#
# The gateways have NO authentication (threat T-01): <bind-ip> must be on the isolated host-to-guest
# lab bridge, never a shared or public network. Field equipment is always simulated.
# link-cut only touches pf when pf is disabled (the image's default); link-restore flushes the rules it loaded
# and disables pf again. It blocks the gateway ports only, so SSH stays usable during the cut.
set -u
D="${1:?usage: city_on_target.sh <dir> start <bind-ip> | status | status-full | link-cut [s] | link-restore | stop}"
CMD="${2:?start | status | status-full | link-cut | link-restore | stop}"
cd "$D" || exit 3

# port:slug — keep in step with simulations/cities/taza/city.toml and deploy_city.sh.
PAIRS="7301:mohammed_v_bir_anzaren 7302:ibn_khaldoun_11_janvier 7303:sidi_mohamed_el_wahda 7304:rn29_anoual 7305:sidi_mohamed_north"

# Kill a gateway only if the saved pid still belongs to a tazyn-gateway (a stale pid file must never
# take down another process).
stop_all() {
  for pair in $PAIRS; do
    slug="${pair#*:}"
    if [ -f "gw_$slug.pid" ]; then
      pid="$(cat "gw_$slug.pid")"
      pidin -p "$pid" -F "%n" 2>/dev/null | grep -q "tazyn-gateway" && kill "$pid" 2>/dev/null
      rm -f "gw_$slug.pid"
    fi
    ./tazyn-ctl --name "tazyn_$slug" "QUIT v=1" >/dev/null 2>&1
  done
}

# Number of tazyn-controller / tazyn-gateway processes still on the target.
remaining() {
  pidin -F "%a %n" 2>/dev/null | grep -E "tazyn-(controller|gateway)" | awk '{print $1}' | sort -u | wc -l
}

query_ok() {  # $1 = slug: the controller must answer QUERY with a STATE line
  out="$(./tazyn-ctl --name "tazyn_$1" "QUERY v=1" 2>&1)"
  echo "$out"
  echo "$out" | grep -q "^STATE v=1 "
}

stats_all() {  # STATS of every controller; never drains events. Returns non-zero if one does not answer.
  src=0
  echo "date=$(date 2>/dev/null)"
  for pair in $PAIRS; do
    slug="${pair#*:}"
    echo "== tazyn_$slug"
    ./tazyn-ctl --name "tazyn_$slug" "STATS v=1" 2>&1 | grep "^STATS v=1 " || src=1
  done
  return $src
}

pf_enabled() { sudo -n pfctl -s info 2>/dev/null | grep -q "Status: Enabled"; }

link_restore() {  # $1 (optional): the cut id of an automatic restore; it never ends a later cut
  if [ -n "${1:-}" ] && [ -f pf_cut.marker ] && [ "$(cat pf_cut.marker)" != "$1" ]; then
    echo "RESULT link_restore=PASS (cut $1 already ended; a later cut is active and was left alone)"
    return 0
  fi
  if [ ! -f pf_cut.marker ]; then
    if pf_enabled; then echo "RESULT link_restore=FAIL (pf enabled but not by this script: not touched)"; return 1; fi
    echo "RESULT link_restore=PASS (no cut active)"
    return 0
  fi
  sudo -n pfctl -F rules >/dev/null 2>&1
  sudo -n pfctl -d >/dev/null 2>&1
  rm -f pf_cut.marker
  if pf_enabled; then echo "RESULT link_restore=FAIL (pf still enabled)"; return 1; fi
  echo "date=$(date 2>/dev/null)"
  echo "RESULT link_restore=PASS"
}

case "$CMD" in
  start)
    BIND="${3:?start needs the bind address (the lab IP of this target)}"
    stop_all
    sleep 1
    left="$(remaining)"
    [ "$left" -eq 0 ] || { echo "RESULT city_start=FAIL ($left old tazyn processes still running)"; exit 1; }
    echo "== target identity"
    uname -a
    echo "date_utc=$(date -u 2>/dev/null)"
    rc=0
    for pair in $PAIRS; do
      port="${pair%%:*}"
      slug="${pair#*:}"
      ./tazyn-controller --config "$D/demo_intersection.conf" --period-ms 50 --priority 30 --name "tazyn_$slug" \
        > "controller_$slug.log" 2>&1 < /dev/null &
    done
    sleep 2
    for pair in $PAIRS; do
      port="${pair%%:*}"
      slug="${pair#*:}"
      ./tazyn-gateway --bind "$BIND" --port "$port" --target "tazyn_$slug" > "gateway_$slug.log" 2>&1 < /dev/null &
      echo $! > "gw_$slug.pid"
    done
    sleep 1
    for pair in $PAIRS; do
      port="${pair%%:*}"
      slug="${pair#*:}"
      echo "== tazyn_$slug"
      cat "controller_$slug.log" "gateway_$slug.log"
      grep -q "policy=SCHED_FIFO priority=30" "controller_$slug.log" || { echo "RESULT sched_fifo_$slug=FAIL"; rc=1; }
      grep -q "WARN pthread_setschedparam" "controller_$slug.log" && { echo "RESULT sched_fifo_$slug=FAIL"; rc=1; }
      if grep -q "listening on $BIND:$port target=tazyn_$slug " "gateway_$slug.log" && kill -0 "$(cat "gw_$slug.pid")" 2>/dev/null; then
        :
      else
        echo "RESULT gateway_$slug=FAIL"
        rm -f "gw_$slug.pid"
        rc=1
      fi
      query_ok "$slug" || { echo "RESULT ipc_$slug=FAIL"; rc=1; }
    done
    echo "== processes"
    pidin -P tazyn-controller 2>/dev/null || true
    pidin -P tazyn-gateway 2>/dev/null || true
    echo "RESULT city_start=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
    exit $rc
    ;;
  status)
    rc=0
    stats_all || rc=1
    echo "RESULT city_status=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
    exit $rc
    ;;
  status-full)
    rc=0
    echo "date=$(date 2>/dev/null)"
    for pair in $PAIRS; do
      slug="${pair#*:}"
      echo "== tazyn_$slug"
      query_ok "$slug" || rc=1
      ./tazyn-ctl --name "tazyn_$slug" "STATS v=1" 2>&1 | grep "^STATS v=1 " || rc=1
    done
    echo "RESULT city_status=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
    exit $rc
    ;;
  link-cut)
    SECS="${3:-30}"
    case "$SECS" in ''|*[!0-9]*) echo "RESULT link_cut=FAIL (seconds must be a number)"; exit 2;; esac
    if [ "$SECS" -lt 5 ] || [ "$SECS" -gt 300 ]; then echo "RESULT link_cut=FAIL (seconds must be 5..300)"; exit 2; fi
    if [ -f pf_cut.marker ] || pf_enabled; then echo "RESULT link_cut=FAIL (pf already enabled: not touched)"; exit 1; fi
    # link-restore flushes all filter rules: only cut when there are none to lose.
    if [ -n "$(sudo -n pfctl -s rules 2>/dev/null)" ]; then echo "RESULT link_cut=FAIL (pf has rules loaded: not touched)"; exit 1; fi
    CUT_ID="cut-$$-$(date +%s 2>/dev/null)"
    printf '%s\n' "block drop quick proto tcp from any to any port 7301:7305" \
      "block drop quick proto tcp from any port 7301:7305 to any" > e11_block.pf
    # -R: filter rules only, -o none: no rule optimizer. A plain -f also loads OS fingerprints and fails on
    # this image (no /etc/pf.os); -R alone loads nothing ("Must enable table loading for optimizations").
    sudo -n pfctl -o none -R -f e11_block.pf 2>&1
    echo "$CUT_ID" > pf_cut.marker
    n="$(sudo -n pfctl -s rules 2>/dev/null | grep -c "port 7301:7305")"
    if [ "$n" -ne 2 ]; then link_restore; echo "RESULT link_cut=FAIL ($n of 2 rules loaded)"; exit 1; fi
    sudo -n pfctl -e >/dev/null 2>&1
    if ! pf_enabled; then link_restore; echo "RESULT link_cut=FAIL (pf did not enable)"; exit 1; fi
    echo "date=$(date 2>/dev/null)"
    sudo -n pfctl -s rules 2>&1
    # Backstop: the cut always ends, even if the caller never comes back.
    nohup sh -c "sleep $SECS; cd '$D' && sh '$D/city_on_target.sh' '$D' link-restore '$CUT_ID'" > link_autorestore.log 2>&1 < /dev/null &
    echo "RESULT link_cut=PASS (auto-restore in ${SECS}s)"
    ;;
  link-restore)
    link_restore "${3:-}"
    exit $?
    ;;
  stop)
    [ -f pf_cut.marker ] && link_restore
    stop_all
    sleep 1
    left="$(remaining)"
    if [ "$left" -eq 0 ]; then echo "RESULT city_stop=PASS"; else echo "RESULT city_stop=FAIL ($left tazyn processes still running)"; exit 1; fi
    ;;
  *)
    echo "unknown command: $CMD" >&2
    exit 2
    ;;
esac
