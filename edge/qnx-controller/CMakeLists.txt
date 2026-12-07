# SPDX-License-Identifier: Apache-2.0
# TAZYN Edge — traffic controller (portable core + host and QNX front-ends).
#
# Host build (Linux/Windows/macOS):
#   cmake -S edge/qnx-controller -B build/host -G Ninja && cmake --build build/host && ctest --test-dir build/host
# QNX build (requires QNX SDP 8.0 environment sourced; see docs/qnx/QNX_BUILD.md):
#   cmake -S edge/qnx-controller -B build/qnx-x86_64 -G Ninja \
#         -DCMAKE_TOOLCHAIN_FILE=$PWD/edge/qnx-controller/cmake/qnx-x86_64.cmake   (absolute path)
cmake_minimum_required(VERSION 3.21)
project(tazyn_controller VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(TAZYN_BUILD_TESTS "Build controller unit/property tests" ON)
option(TAZYN_WARNINGS_AS_ERRORS "Treat compiler warnings as errors" ON)

if(CMAKE_SYSTEM_NAME STREQUAL "QNX")
  set(TAZYN_IS_QNX ON)
else()
  set(TAZYN_IS_QNX OFF)
endif()

# ---- portable core (no OS dependencies) -------------------------------------
add_library(tazyn_controller_core STATIC
  src/types.cpp
  src/config.cpp
  src/state_machine.cpp
  src/wire.cpp)
target_include_directories(tazyn_controller_core PUBLIC include)

if(MSVC)
  target_compile_options(tazyn_controller_core PUBLIC /W4 /permissive- /utf-8)
  if(TAZYN_WARNINGS_AS_ERRORS)
    target_compile_options(tazyn_controller_core PUBLIC /WX)
  endif()
else()
  target_compile_options(tazyn_controller_core PUBLIC -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wno-sign-conversion)
  if(TAZYN_WARNINGS_AS_ERRORS)
    target_compile_options(tazyn_controller_core PUBLIC -Werror)
  endif()
endif()

# ---- front-ends -------------------------------------------------------------
if(TAZYN_IS_QNX)
  # Real QNX front-end: native message passing + SCHED_FIFO periodic loop.
  add_executable(tazyn-controller qnx/controller_qnx.cpp)
  target_link_libraries(tazyn-controller PRIVATE tazyn_controller_core)
  add_executable(tazyn-gateway qnx/gateway_qnx.cpp)
  target_link_libraries(tazyn-gateway PRIVATE tazyn_controller_core socket)
  add_executable(tazyn-ctl qnx/ctl_qnx.cpp)
  target_link_libraries(tazyn-ctl PRIVATE tazyn_controller_core)
  # Strict -std=c++20 (no GNU extensions) defines no feature-test macro, and the QNX 8.0
  # headers then hide POSIX/QNX declarations (clock_gettime, clock_nanosleep, close,
  # inet_pton...; gated in <sys/platform.h>). _QNX_SOURCE enables them. Verified with
  # qcc 12.2.0 / SDP 8.0 on 2026-12-06. The portable core does not need it.
  foreach(tgt tazyn-controller tazyn-gateway tazyn-ctl)
    target_compile_definitions(${tgt} PRIVATE _QNX_SOURCE)
  endforeach()
  install(TARGETS tazyn-controller tazyn-gateway tazyn-ctl RUNTIME DESTINATION bin)
else()
  find_package(Threads REQUIRED)
  add_executable(tazyn-controller-host host/main_host.cpp)
  target_link_libraries(tazyn-controller-host PRIVATE tazyn_controller_core Threads::Threads)
  install(TARGETS tazyn-controller-host RUNTIME DESTINATION bin)
endif()

# ---- tests (also cross-compiled for QNX and run on target) -------------------
if(TAZYN_BUILD_TESTS)
  enable_testing()
  add_executable(tazyn_controller_tests
    tests/test_main.cpp
    tests/test_config.cpp
    tests/test_state_machine.cpp
    tests/test_safety_properties.cpp
    tests/test_wire.cpp)
  target_link_libraries(tazyn_controller_tests PRIVATE tazyn_controller_core)
  if(WIN32)
    target_compile_definitions(tazyn_controller_tests PRIVATE _CRT_SECURE_NO_WARNINGS)
  endif()
  set(TAZYN_GOLDEN "${CMAKE_CURRENT_SOURCE_DIR}/../../packages/event-schemas/wire/v1/golden_session.txt")
  if(NOT TAZYN_IS_QNX)
    target_compile_definitions(tazyn_controller_tests PRIVATE TAZYN_GOLDEN_PATH="${TAZYN_GOLDEN}")
  endif()
  if(TAZYN_IS_QNX)
    # qcc 12.2.0 (GCC 12) + QNX libc++ at -O3 reports -Warray-bounds inside libc++'s own
    # std::string operator+ (constexpr_c_functions.h) for test-only diagnostic strings: a
    # known GCC 12 false positive. Kept visible as a warning, not an error, and only for the
    # tests; the core and the QNX front-ends stay fully -Werror.
    target_compile_options(tazyn_controller_tests PRIVATE -Wno-error=array-bounds)
    install(TARGETS tazyn_controller_tests RUNTIME DESTINATION bin)
    install(FILES "${TAZYN_GOLDEN}" DESTINATION share/tazyn)
  endif()
  foreach(suite config state_machine safety wire)
    add_test(NAME controller.${suite} COMMAND tazyn_controller_tests --suite ${suite})
  endforeach()
endif()
