#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Runs ON the QNX 8.0 target. Prints evidence to stdout; exits non-zero on failure.
#   sh on_target.sh /tmp/tazyn
set -u
D="${1:-/tmp/tazyn}"
cd "$D" || exit 3
rc=0

echo "== target identity"
uname -a
echo "date_utc=$(date -u 2>/dev/null)"
pidin info 2>/dev/null | head -20 || echo "pidin info unavailable"

echo "== 1. portable controller test-suite, cross-compiled, executed on QNX"
if TAZYN_GOLDEN="$D/golden_session.txt" ./tazyn_controller_tests; then echo "RESULT unit_tests=PASS"; else echo "RESULT unit_tests=FAIL"; rc=1; fi

echo "== 2. start tazyn-controller (SCHED_FIFO control loop, native IPC server)"
./tazyn-controller --config "$D/demo_intersection.conf" --period-ms 50 --priority 30 > "$D/controller.log" 2>&1 &
CPID=$!
sleep 2
cat "$D/controller.log"
pidin -p "$CPID" 2>/dev/null || true

echo "== 3. native message passing round trips (tazyn-ctl -> name_open/MsgSend)"
./tazyn-ctl "QUERY v=1" || rc=1
./tazyn-ctl "REC v=1 id=t1 seq=1 issued=0 ttl=1 ns=20000 ew=20000 conf=900" || rc=1   # expected: REJECTED (expired)
./tazyn-ctl "REC v=1 id=t2 seq=2 issued=1000 ttl=5000 ns=1000 ew=20000 conf=900" || rc=1 # expected: REJECTED (bounds)

echo "== 4. timing statistics after 60 s of the periodic loop"
sleep 60
./tazyn-ctl "STATS v=1" || rc=1
./tazyn-ctl "QUERY v=1" || rc=1

echo "== 5. watchdog: no optimizer input => controller must stay FIXED_TIME / never ADAPTIVE without input"
./tazyn-ctl "QUERY v=1" | grep -q "mode=FIXED_TIME" && echo "RESULT fixed_time_without_input=PASS" || { echo "RESULT fixed_time_without_input=FAIL"; rc=1; }

echo "== 6. shutdown"
./tazyn-ctl "QUIT v=1" || true
sleep 1
cat "$D/controller.log"
echo "RESULT overall=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
exit $rc
