#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Deploy TAZYN QNX binaries to a QNX 8.0 target and collect GENUINE on-target evidence.
#
#   sh edge/qnx-tests/deploy_and_test.sh <target-ip> [build-dir]
#
# Requirements: binaries built by `python tools/tazyn.py qnx-build`, ssh/scp access
# to the target (QNX QEMU quick-start image: user root; see docs/qnx/QNX_QEMU.md).
# Output: artifacts/evidence/qnx-<UTC timestamp>/ (git-ignored). After review and redaction, copy the
# logs worth keeping into docs/qnx/evidence/<date>/ and reference them from docs/qnx/QNX_VALIDATION.md.
set -eu

TARGET="${1:?usage: deploy_and_test.sh <target-ip> [build-dir]}"
BUILD="${2:-build/qnx-x86_64}"
USER_AT="${TAZYN_QNX_USER:-root}@${TARGET}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="artifacts/evidence/qnx-${STAMP}"
REMOTE=/tmp/tazyn
mkdir -p "$OUT"

for f in tazyn-controller tazyn-gateway tazyn-ctl tazyn_controller_tests; do
  [ -f "$BUILD/$f" ] || { echo "BLOCKED: $BUILD/$f missing — run qnx-build first" >&2; exit 3; }
done

echo "== host side" | tee "$OUT/host.txt"
{ date -u; uname -a; file "$BUILD/tazyn-controller" 2>/dev/null || true; } >> "$OUT/host.txt"

ssh "$USER_AT" "mkdir -p $REMOTE"
scp "$BUILD/tazyn-controller" "$BUILD/tazyn-gateway" "$BUILD/tazyn-ctl" "$BUILD/tazyn_controller_tests" \
    edge/qnx-controller/config/demo_intersection.conf \
    packages/event-schemas/wire/v1/golden_session.txt "$USER_AT:$REMOTE/"
scp edge/qnx-tests/on_target.sh "$USER_AT:$REMOTE/"

# Run on target; everything it prints is the evidence log.
ssh "$USER_AT" "sh $REMOTE/on_target.sh $REMOTE" 2>&1 | tee "$OUT/on_target.log"
echo "Evidence written to $OUT - review/redact, copy kept logs to docs/qnx/evidence/, update docs/qnx/QNX_VALIDATION.md"
