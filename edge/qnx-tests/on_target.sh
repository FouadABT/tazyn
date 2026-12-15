#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Runs ON the QNX 8.0 target. Prints evidence to stdout; exits non-zero on failure.
#   sh on_target.sh /tmp/tazyn
set -u
D="${1:-/tmp/tazyn}"
cd "$D" || exit 3
rc=0
NAME="tazyn_check_$$"

# A successful MsgSend can still carry an ERR or an unexpected decision.
# Require both IPC success and the expected terminal line. Keep the transcript.
exchange() {
  if reply="$(./tazyn-ctl --name "$NAME" "$1")" && printf '%s\n' "$reply" | tail -n 1 | grep -Eq "$2"; then
    printf '%s\n' "$reply"
  else
    printf '%s\n' "$reply"
    echo "RESULT $3=FAIL"
    rc=1
  fi
}

echo "== target identity"
identity="$(uname -a)"
echo "$identity"
case "$identity" in
  "QNX "*" 8.0."*" x86_64") : ;;
  *) echo "RESULT target_identity=FAIL"; echo "RESULT overall=FAIL"; exit 1 ;;
esac
echo "date_utc=$(date -u 2>/dev/null)"
pidin info 2>/dev/null | head -20 || echo "pidin info unavailable"

echo "== 1. portable controller test-suite, cross-compiled, executed on QNX"
if TAZYN_GOLDEN="$D/golden_session.txt" ./tazyn_controller_tests; then echo "RESULT unit_tests=PASS"; else echo "RESULT unit_tests=FAIL"; rc=1; fi

echo "== 2. start tazyn-controller (SCHED_FIFO control loop, native IPC server)"
./tazyn-controller --config "$D/demo_intersection.conf" --period-ms 50 --priority 30 --name "$NAME" > "$D/controller.log" 2>&1 &
CPID=$!
sleep 2
cat "$D/controller.log"
pidin -p "$CPID" 2>/dev/null || true
if ! kill -0 "$CPID" 2>/dev/null || ! grep -q "^INFO name_attach ok name=$NAME " "$D/controller.log"; then
  echo "RESULT controller_start=FAIL"
  echo "RESULT overall=FAIL"
  exit 1
fi
if grep -q "^INFO control_thread policy=SCHED_FIFO priority=30 period_ms=50$" "$D/controller.log" &&
   ! grep -q "WARN pthread_setschedparam" "$D/controller.log"; then
  echo "RESULT sched_fifo=PASS"
else
  echo "RESULT sched_fifo=FAIL"
  rc=1
fi

echo "== 3. native message passing round trips (tazyn-ctl -> name_open/MsgSend)"
exchange "QUERY v=1" "^STATE v=1 .* mode=FIXED_TIME " initial_state
exchange "REC v=1 id=t1 seq=1 issued=0 ttl=1 ns=20000 ew=20000 conf=900" \
  "^ACK v=1 cmd=REC id=t1 result=REJECTED code=EXPIRED " expired
exchange "REC v=1 id=t2 seq=2 issued=1000 ttl=5000 ns=1000 ew=20000 conf=900" \
  "^ACK v=1 cmd=REC id=t2 result=REJECTED code=TIMING_OUT_OF_BOUNDS " bounds

echo "== 4. timing statistics after 60 s of the periodic loop"
sleep 60 || rc=1
exchange "STATS v=1" "^STATS v=1 available=true platform=qnx period_us=50000 budget_us=25000 samples=[1-9][0-9]* misses=[0-9]+ " timing

echo "== 5. watchdog: no optimizer input => controller must stay FIXED_TIME / never ADAPTIVE without input"
exchange "QUERY v=1" "^STATE v=1 .* mode=FIXED_TIME .* accepted=0 rejected=2 .* fault=none " fixed_time_without_input
if [ "$rc" -eq 0 ]; then echo "RESULT fixed_time_without_input=PASS"; fi

echo "== 6. shutdown"
exchange "QUIT v=1" "^BYE v=1$" quit
sleep 1
if kill -0 "$CPID" 2>/dev/null; then
  echo "RESULT shutdown=FAIL"
  rc=1
else
  wait "$CPID" || rc=1
fi
cat "$D/controller.log"
echo "RESULT overall=$([ $rc -eq 0 ] && echo PASS || echo FAIL)"
exit $rc
