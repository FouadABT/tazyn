---
name: run-demo
description: Start the TAZYN live demo (API + Command dashboard) with a chosen scenario, and stop it afterwards. Use when asked to run, show or record the demo.
argument-hint: "[scenario-id] [queue-weighted|fixed-time]"
disable-model-invocation: true
allowed-tools: Bash(python tools/tazyn.py *) Bash(curl *)
---
# Run the demo

**Trigger:** the user runs `/run-demo`. **Scope:** local processes only (loopback).

## Steps
1. `python tools/tazyn.py doctor` - stop if required prerequisites are missing.
2. `python tools/tazyn.py dev` - starts the API on 127.0.0.1:8000 and the dashboard on 127.0.0.1:5310.
3. Start a session (default s2-unequal-demand, queue-weighted, speed 4):
   `curl -s -X POST 127.0.0.1:8000/api/session/start -H "content-type: application/json" -d '{"scenario_id":"<id>","strategy":"<strategy>","speed":4}'`
4. Tell the user to open http://127.0.0.1:5310 and which tabs show what (Overview, Digital Twin, Optimization, Safety & Diagnostics, Benchmarks).
5. State the controller source shown in the banner. With the host controller it is "Host controller - NOT QNX"; only a QNX target connection may be presented as QNX.
6. When done: `python tools/tazyn.py stop`.

## Output
URLs, running scenario/strategy, controller source, and the stop command.
