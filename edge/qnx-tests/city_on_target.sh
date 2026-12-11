#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Runs ON the QNX 8.0 target: one tazyn-controller + one tazyn-gateway per Taza smart crossroad.
#
#   sh city_on_target.sh /tmp/tazyn start <bind-ip>   # 5 controllers (native IPC names) + 5 gateways (7301..7305)
#   sh city_on_target.sh /tmp/tazyn status            # QUERY + STATS of each controller over native IPC
#       (only before or after a monitored run: a query takes the controller's pending events, so the
#       bridge's safety monitor would miss them and report a false trace violation)
#   sh city_on_target.sh /tmp/tazyn stop
#
# The gateways have NO authentication (threat T-01): <bind-ip> must be on the isolated host-to-guest
# lab bridge, never a shared or public network. Field equipment is always simulated.
set -u
D="${1:?usage: city_on_target.sh <dir> start <bind-ip> | status | stop}"
CMD="${2:?start | status | stop}"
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
    echo "date_utc=$(date -u 2>/dev/null)"
    for pair in $PAIRS; do
      slug="${pair#*:}"
      echo "== tazyn_$slug"
      query_ok "$slug" || rc=1
      ./tazyn-ctl --name "tazyn_$slug" "STATS v=1" 2>&1 | grep "^STATS v=1 " || rc=1
    done
    echo "RESULT city_status=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
    exit $rc
    ;;
  stop)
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
