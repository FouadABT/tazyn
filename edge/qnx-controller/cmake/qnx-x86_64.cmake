# SPDX-License-Identifier: Apache-2.0
# CMake toolchain for QNX SDP 8.0, x86_64 target (QEMU / x86 hardware).
#
# Prerequisite: the QNX SDP environment is sourced so that QNX_HOST and
# QNX_TARGET are set and qcc/q++ are on PATH:
#   Linux:   source ~/qnx800/qnxsdp-env.sh
#   Windows: <SDP>\qnxsdp-env.bat
#
# Based on CMake's documented QNX cross-compiling support
# (cmake-toolchains(7), "Cross Compiling for QNX") and the qcc -V targets
# documented for SDP 8.0 (gcc_ntox86_64 / gcc_ntoaarch64le).
# VERIFY on first use with a real SDP: record the result in docs/qnx/QNX_VALIDATION.md.
if(NOT DEFINED ENV{QNX_HOST} OR NOT DEFINED ENV{QNX_TARGET})
  message(FATAL_ERROR
    "QNX SDP environment not found (QNX_HOST/QNX_TARGET unset). "
    "Source qnxsdp-env.sh (Linux) or run qnxsdp-env.bat (Windows) first. "
    "This is an environment blocker, not a build failure of TAZYN.")
endif()

set(CMAKE_SYSTEM_NAME QNX)
set(CMAKE_SYSTEM_PROCESSOR x86_64)
set(TAZYN_QNX_ARCH gcc_ntox86_64)

set(CMAKE_C_COMPILER qcc)
set(CMAKE_C_COMPILER_TARGET ${TAZYN_QNX_ARCH})
set(CMAKE_CXX_COMPILER q++)
# VERIFY: qcc also documents C++-specific variants (gcc_ntox86_64_cxx = LLVM libc++,
# gcc_ntox86_64_gpp = GNU libstdc++). If the plain target fails for C++, use the _cxx variant.
set(CMAKE_CXX_COMPILER_TARGET ${TAZYN_QNX_ARCH})
set(CMAKE_SYSROOT $ENV{QNX_TARGET})

set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
