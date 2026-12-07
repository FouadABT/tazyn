#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# QNX PREFLIGHT — syntax/type check of the QNX front-end with a host GCC/Clang
# against HAND-WRITTEN declarations of documented QNX APIs (stubs/sys/*.h).
#
# This is NOT a QNX build and NOT evidence of QNX execution. It only catches
# ordinary C++ errors before a real qcc build. Run from the repository root:
#   sh edge/qnx-tests/preflight/syntax_check.sh
set -eu
CXX="${CXX:-g++}"
cd edge/qnx-controller
rc=0
for f in qnx/controller_qnx.cpp qnx/gateway_qnx.cpp qnx/ctl_qnx.cpp; do
  if "$CXX" -std=c++20 -fsyntax-only -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wno-sign-conversion -Werror \
       -D__QNX__ -I../qnx-tests/preflight/stubs -Iinclude -Iqnx "$f"; then
    echo "PREFLIGHT-OK (stub headers; NOT a QNX build): $f"
  else
    echo "PREFLIGHT-FAIL: $f"; rc=1
  fi
done
exit $rc
