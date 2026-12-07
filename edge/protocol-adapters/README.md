# protocol-adapters (`tazyn_wire`)

Python codec and transports for controller wire protocol v1 (stdlib only): `parse_line`/`format_line`,
`SubprocessTransport` (host binary over stdin/stdout), `TcpTransport` (tazyn-gateway on QNX; no auth — lab network only),
and `ControllerClient`. Mirrors `edge/qnx-controller/src/wire.cpp`; both pass the golden session.
