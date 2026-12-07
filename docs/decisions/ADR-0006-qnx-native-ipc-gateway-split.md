# ADR-0006: Separate QNX gateway process using native message passing

- **Status:** Accepted (implemented in source; not yet compiled or run on QNX)
- **Date:** 2026-12-06

## Context

On the QNX target, the controller must keep its periodic loop on time and must not be exposed to
network failure modes (socket handling, slow or malicious clients, partial reads, crashes in the
network stack path). Off-target components (orchestrator, API) still need to send commands to it
over the network for the hackathon demo. QNX provides synchronous native message passing
(`MsgSend`/`MsgReceive`/`MsgReply`) and name registration (`name_attach`/`name_open`) for local IPC.

## Decision

Split the target software into three processes (sources in `edge/qnx-controller/qnx/`):

| Process | Responsibility | Does not |
|---|---|---|
| `tazyn-controller` | Owns the `Controller`. Control thread: `SCHED_FIFO` (default priority 30), period default 50 ms, `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`, records lateness in `TimingStats`. Main thread: `name_attach(NULL, "tazyn_controller", 0)` server that passes each `LineRequest` to `wire::CommandProcessor` under a mutex and replies with the response lines. | Open any socket. |
| `tazyn-gateway` | Accepts one TCP client at a time (default `127.0.0.1:7300`), splits lines, checks each with the shared `wire::parse()` (parse errors answered locally), forwards valid lines with `MsgSend` to `tazyn_controller`, writes the reply back. Answers `QUIT` itself (decided on the parsed verb) and never forwards it. Reports `CONTROLLER_UNREACHABLE` and reconnects on the next line if the controller is gone. | Hold controller state or validate command content beyond the wire grammar (the controller does that). |
| `tazyn-ctl` | Local CLI: sends one line via `MsgSend`, prints the reply and the IPC round-trip time. | Use the network. |

The message format is `LineRequest` (type `_IO_MAX + 0x40`, subtype 1) carrying one wire-protocol v1
line ([EVENT_CONTRACTS.md section 6](../architecture/EVENT_CONTRACTS.md#6-qnx-ipc-message)).

## Consequences

- A gateway crash or network problem does not stop the control loop. If commands stop arriving, the
  controller's watchdog moves an `ADAPTIVE` controller to `FALLBACK`.
- A network client cannot terminate the controller (`QUIT` is not forwarded, including variants
  with leading spaces, because the check uses the parsed verb). A local process on the target can
  (`tazyn-ctl "QUIT v=1"`), which `on_target.sh` uses for shutdown.
- The same text protocol is used on every transport, so host tooling and tests apply unchanged.
- Each command costs one synchronous IPC round trip; `tazyn-ctl` reports it as
  `ipc_round_trip_us` for evidence collection. No QNX measurements exist yet.

Known gaps (open):

- **No authentication or encryption** on the TCP port. The gateway prints "NO AUTH - lab network
  only"; it must only be bound to an isolated lab network.
- No access control on the `tazyn_controller` name: any local process can connect and send any
  verb, including `QUIT`, `RESET` and `FAULT`.
- One client at a time; a second client waits in the listen backlog.
- The main (IPC server) thread parses and formats lines while holding the controller mutex; its
  scheduling priority and the interaction of client priority with the control thread have not been
  analysed on target.
- None of this has been compiled with `qcc` or run; QNX SDP 8.0 is not installed on the development
  machine. The sources pass a host-GCC syntax check against stub headers
  (`edge/qnx-tests/preflight/`), which is not a QNX build.

Resolved since the first version of this ADR (in source; not compiled with `qcc` or run):

- The broken `"BYE v=1"` string literal in the gateway's `QUIT` branch is fixed.
- The gateway's `QUIT` check used a raw-text prefix match that a leading space could bypass (T-05);
  it now validates every line with `wire::parse()` and compares the parsed verb.
- The controller's reply always ends with its terminal line; if more than 64 KiB of events is
  pending, the excess is replaced by one `EVENTS_TRUNCATED count=<n>` event.
- The gateway's `HELLO` now declares `clock=realtime`, and the host side can connect to the gateway
  from the live API session (`TAZYN_QNX_GATEWAY`).

## Alternatives considered

- **Sockets inside the controller process**: simpler deployment, but network handling would share
  the process (and failure domain) with the real-time loop.
- **POSIX message queues or shared memory**: possible on QNX, but native message passing gives a
  synchronous request/reply with bounded message size and is QNX's primary IPC mechanism.
- **QNX resource manager (`/dev/tazyn`) with read/write**: more idiomatic for file-like access, but
  more framework code for a request/reply protocol of single lines; may be reconsidered later.
- **TLS and authentication now**: necessary before any non-lab use; deferred to keep the first
  QNX bring-up minimal. Tracked as an open gap, not as an accepted risk for field use.
