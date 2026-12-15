#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Start (or query, or stop) the 5 Taza crossroad controllers on a QNX 8.0 target.
#
#   sh edge/qnx-tests/deploy_city.sh <target-ip> start [build-dir]   # copy binaries, start 5 controller+gateway pairs
#   sh edge/qnx-tests/deploy_city.sh <target-ip> status              # STATS of each controller: safe during a run
#   sh edge/qnx-tests/deploy_city.sh <target-ip> status-full         # QUERY + STATS: only before/after a run
#   sh edge/qnx-tests/deploy_city.sh <target-ip> link-cut [seconds]  # E11: block the gateway ports (pf, sudo)
#   sh edge/qnx-tests/deploy_city.sh <target-ip> link-restore
#   sh edge/qnx-tests/deploy_city.sh <target-ip> stop
#
# After `start`, run the API on the same lab host with the TAZYN_CITY_QNX value this script prints.
# Output: artifacts/evidence/qnx-city-<UTC timestamp>/ (git-ignored); copy reviewed logs to docs/qnx/evidence/.
# The gateways have NO authentication (T-01): isolated host-to-guest bridge only.
set -eu
. "$(dirname "$0")/remote_check.sh"

TARGET="${1:?usage: deploy_city.sh <target-ip> start [build-dir] | status | status-full | link-cut [s] | link-restore | stop}"
CMD="${2:?start | status | status-full | link-cut | link-restore | stop}"
BUILD="${3:-build/qnx-x86_64}"
# The target is used as the gateways' bind address and inside remote commands: dotted IPv4 only.
case "$TARGET" in
  *[!0-9.]* | "" | .* | *. | *..*) echo "target must be an IPv4 address (got '$TARGET')" >&2; exit 2 ;;
esac
USER_AT="${TAZYN_QNX_USER:-qnxuser}@${TARGET}"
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
    ssh "$USER_AT" "mkdir -p $REMOTE && if [ -f $REMOTE/city_on_target.sh ]; then sh $REMOTE/city_on_target.sh $REMOTE stop; fi"
    scp "$BUILD/tazyn-controller" "$BUILD/tazyn-gateway" "$BUILD/tazyn-ctl" \
        edge/qnx-controller/config/demo_intersection.conf edge/qnx-tests/city_on_target.sh "$USER_AT:$REMOTE/"
    remote_check "$OUT/city_start.log" city_start "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE start $TARGET"
    echo
    echo "Run the API on this host with:"
    echo "  TAZYN_CITY_QNX=junction:mohammed-v-bir-anzaren=$TARGET:7301,junction:ibn-khaldoun-11-janvier=$TARGET:7302,junction:sidi-mohamed-el-wahda=$TARGET:7303,junction:rn29-anoual=$TARGET:7304,junction:sidi-mohamed-north=$TARGET:7305"
    ;;
  status | status-full)
    remote_check "$OUT/city_status.log" city_status "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE $CMD"
    ;;
  link-cut)
    SECS="${3:-30}"
    case "$SECS" in *[!0-9]* | "") echo "seconds must be a number" >&2; exit 2 ;; esac
    remote_check "$OUT/link_cut.log" link_cut "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE link-cut $SECS"
    ;;
  link-restore)
    remote_check "$OUT/link_restore.log" link_restore "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE link-restore"
    ;;
  stop)
    remote_check "$OUT/city_stop.log" city_stop "$USER_AT" "sh $REMOTE/city_on_target.sh $REMOTE stop"
    ;;
  *)
    echo "unknown command: $CMD" >&2
    exit 2
    ;;
esac
echo "Log in $OUT"
