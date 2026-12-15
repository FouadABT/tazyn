#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Sourced by the host-side deploy scripts. POSIX sh pipelines return the status
# of the last command, so capture SSH's status directly before printing the log.
remote_check() {
  logfile=$1
  result=$2
  shift 2
  ssh_status=0
  ssh "$@" > "$logfile" 2>&1 || ssh_status=$?
  cat "$logfile" || return 1
  if [ "$ssh_status" -ne 0 ]; then
    echo "FAILED: remote command exited $ssh_status (see $logfile)" >&2
    return "$ssh_status"
  fi
  # Some city commands append a parenthesised explanation to their PASS.
  if ! tail -n 1 "$logfile" | grep -Eq "^RESULT ${result}=PASS( [(].*[)])?$"; then
    echo "FAILED: missing final RESULT ${result}=PASS (see $logfile)" >&2
    return 1
  fi
}
