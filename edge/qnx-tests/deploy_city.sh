#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Start (or query, or stop) the 5 Taza crossroad controllers on a QNX 8.0 target.
#
#   sh edge/qnx-tests/deploy_city.sh <target-ip> start [build-dir]   # copy binaries, start 5 controller+gateway pairs
#   sh edge/qnx-tests/deploy_city.sh <target-ip> status              # QUERY + STATS of each controller (native IPC)
#   sh edge/qnx-tests/deploy_city.sh <target-ip> stop
#
# After `start`, run the API on the same lab host with the TAZYN_CITY_QNX value this script prints.
# Output: artifacts/evidence/qnx-city-<UTC timestamp>/ (git-ignored); copy reviewed logs to docs/qnx/evidence/.
# The gateways have NO authentication (T-01): isolated host-to-guest bridge only.
set -eu

TARGET="${1:?usage: deploy_city.sh <target-ip> start|status|stop [build-dir]}"
CMD="${2:?start | status | stop}"
BUILD="${3:-build/qnx-x86_64}"
# The target is used as the gateways' bind address and inside remote commands: dotted IPv4 only.
case "$TARGET" in
  *[!0-9.]* | "" | .* | *. | *..*) echo "target must be an IPv4 address (got '$TARGET')" >&2; exit 2 ;;
esac
USER_AT="${TAZYN_QNX_USER:-root}@${TARGET}"
REMOTE=/tmp/tazyn
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="artifacts/evidence/qnx-city-${STAMP}"
mkdir -p "$OUT"

case "$CMD" in
  start)
    for f in tazyn-controller tazyn-gateway tazyn-ctl; do
      [ -f "$BUILD/$f" ] || { echo "BLOCKED: $BUILD/$f missing — run qnx-build first" >&2; exit 3; }
    done
    { date -u; uname -a; file "$BUILD/tazyn-controller" 2>/dev/null || true; } > "$OUT/host.txt"
    ssh "$USER_AT" "mkdir -p $REMOTE; [ -f $REMOTE/city_on_target.sh ] && sh $REMOTE/city_on_target.sh $REMOTE stop >/dev/null 2>&1; true"
    scp "$BUILD/tazyn-controller" "$BUILD/tazyn-gateway" "$BUILD/tazyn-ctl" \
        edge/qnx-controller/config/demo_intersection.conf edge/qnx-tests/city_on_target.sh "$USER_AT:$REMOTE/"
    ssh "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE start $TARGET" 2>&1 | tee "$OUT/city_start.log"
    grep -q "RESULT city_start=PASS" "$OUT/city_start.log" || { echo "FAILED: the target did not report city_start=PASS (see $OUT/city_start.log)" >&2; exit 1; }
    echo
    echo "Run the API on this host with:"
    echo "  TAZYN_CITY_QNX=junction:mohammed-v-bir-anzaren=$TARGET:7301,junction:ibn-khaldoun-11-janvier=$TARGET:7302,junction:sidi-mohamed-el-wahda=$TARGET:7303,junction:rn29-anoual=$TARGET:7304,junction:sidi-mohamed-north=$TARGET:7305"
    ;;
  status)
    ssh "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE status" 2>&1 | tee "$OUT/city_status.log"
    grep -q "RESULT city_status=PASS" "$OUT/city_status.log" || { echo "FAILED: no city_status=PASS (see $OUT/city_status.log)" >&2; exit 1; }
    ;;
  stop)
    ssh "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE stop" 2>&1 | tee "$OUT/city_stop.log"
    grep -q "RESULT city_stop=PASS" "$OUT/city_stop.log" || { echo "FAILED: no city_stop=PASS (see $OUT/city_stop.log)" >&2; exit 1; }
    ;;
  *)
    echo "unknown command: $CMD" >&2
    exit 2
    ;;
esac
echo "Log in $OUT"
