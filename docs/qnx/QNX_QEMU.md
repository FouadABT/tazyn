# Running TAZYN on the QNX 8.0 QEMU target

This uses the official **QNX Everywhere QEMU quick-start target image (QSTI)**. Source pages:

- Intro: <https://www.qnx.com/developers/docs/qnxeverywhere/introduction.html>
- QEMU getting started:
  <https://www.qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/getting_started.html>

> **Status (2026-12-06): working under WSL2.** The quick-start image boots under QEMU 10.1.2 +
> KVM inside WSL2 Ubuntu 24.04 (not an officially documented host, but verified here), gets a
> DHCP address on `virbr0` and runs the full TAZYN on-target suite — evidence E3–E9 in
> [QNX_VALIDATION.md](QNX_VALIDATION.md). Host prepared with
> [`setup_qnx_lab_host.sh`](../../infrastructure/scripts/setup_qnx_lab_host.sh).
>
> **Quick start (as run on 2026-12-06), from the WSL shell:**
> ```bash
> source ~/qnx800/qnxsdp-env.sh
> cd ~/qnx800/images/qemu/qemu            # created by unpack_qemu_image.sh
> MKQNXIMAGE_NOPROMPT=1 mkqnximage --run=-h   # headless; serial log in output/qemu.out
> virsh -c qemu:///system net-dhcp-leases default   # guest IP (mkqnximage --getip hung here)
> ssh qnxuser@<guest-ip>                  # password qnxuser; root/root is refused
> (cd ~/tazyn && TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-deploy <guest-ip>)
> mkqnximage --stop                       # from the image directory, when finished
> ```
> Notes: the unpacked `output/disk-qemu` is a 48 GB raw file; `fallocate --dig-holes` made it
> 4.9 GB on disk without changing its content. QNX's `check-net` requires `qemu-bridge-helper`
> to be setuid root; its own `qemu/net.sh` sets that (run once as root).

## 1. Host

The official page gives commands for **Ubuntu 22.04 and 24.04**, so use a native Ubuntu
x86_64 host ([QNX_SETUP.md](QNX_SETUP.md#2-host-machine)). The project also tested
Ubuntu 24.04 under WSL2 using nested KVM in a virtual lab.

## 2. Install QEMU

Follow the "getting started" page exactly. It:

- lists the Ubuntu 22.04/24.04 `apt` packages to install,
- builds **QEMU 10.1.2 from source** with
  `./configure --enable-kvm --enable-opengl --enable-sdl --enable-virglrenderer`,
- lists QEMU 8 and QEMU 6 as usable, with caveats (see the page).

We do not copy the package list here because it may change. Then check:

```bash
python tools/tazyn.py doctor   # on Linux: checks /dev/kvm and qemu-system-x86_64
```

## 3. Install and unpack the target image

1. In QNX Software Center, install the package **`com.qnx.qnx800.quickstart.qemu`**. It
   lands under `~/qnx800/images/qemu`.
2. Run `unpack_qemu_image.sh` from that package (see the official page for its location).
3. `source ~/qnx800/qnxsdp-env.sh`.

The image is proprietary. Keep it outside the repository; `.gitignore` excludes
`images/qemu/`, `*.ifs`, `*.qcow2` and `*.img`.

## 4. Networking

The official page uses a **bridge**: `-netdev bridge,br=virbr0`, with
`/etc/qemu/bridge.conf` containing:

```text
allow virbr0
```

Set this up as described on the page. Then confirm on the host that the bridge exists
(for example `ip addr show virbr0`).

## 5. Boot, find the IP, log in

```bash
mkqnximage --run      # defaults per docs: 8 CPUs, 4 GB RAM, 720p
mkqnximage --getip    # prints the guest IP
```

- Target architecture: **x86_64**, which matches `build/qnx-x86_64`.
- Login (verified 2026-12-06 on the 20260902 image): **`qnxuser` / `qnxuser`** over SSH (member of
  `sudo`). `root`/`root` is refused over SSH. Users come from `OPT_USERS` in `local/options`.
- Exit the VM with **Ctrl+A** then **x**, or `mkqnximage --stop`.

Check SSH/SCP from the host (the deploy script needs both):

```bash
IP=$(mkqnximage --getip)    # or set IP from the matching virsh DHCP lease above
ssh qnxuser@"$IP" uname -a  # must print QNX ... x86_64
```

Confirm this is the intended isolated guest before copying binaries. The deploy
scripts use `qnxuser` by default. Set `TAZYN_QNX_USER` to override it.

## 6. Deploy and run TAZYN

The check deploys into its own private guest directory and uses a separate IPC
name. This keeps its test controller independent from any active city session.

```mermaid
sequenceDiagram
  participant H as Ubuntu deployment script
  participant T as QNX guest test script
  participant C as Test controller
  H->>T: Upload binaries, config and golden session
  T->>T: Verify QNX identity and run controller tests
  T->>C: Start isolated service and check FIFO policy
  T->>C: QUERY and two invalid recommendations via native IPC
  C-->>T: STATE and expected rejection codes
  T->>C: Read STATS and fixed-time state after 60 s
  C-->>T: Wake-up counters and STATE
  T->>C: QUIT isolated service
  T-->>H: Complete transcript and SSH exit status
  H->>H: Require exit 0 and final overall PASS
```

```bash
python3 tools/tazyn.py qnx-build
python3 tools/tazyn.py qnx-deploy "$IP"     # wraps sh edge/qnx-tests/deploy_and_test.sh "$IP" build/qnx-x86_64
```

Details and what to collect: [QNX_VALIDATION.md](QNX_VALIDATION.md).

## 7. Verify host-to-guest TCP (gateway)

`tazyn-gateway` binds to `127.0.0.1:7300` by default, which the host cannot reach. To test
from the host, start it on the guest's own address:

```sh
# On the target via ssh qnxuser@$IP. Use the directory printed by qnx-deploy.
cd /tmp/tazyn-check-<timestamp>-<pid>
./tazyn-controller --config demo_intersection.conf > controller.log 2>&1 &
./tazyn-gateway --bind <guest-ip> --port 7300 &
```

```bash
# on the host
nc <guest-ip> 7300
# expect first line:  HELLO v=1 impl=tazyn-gateway platform=qnx clock=realtime transport=tcp
# type:               QUERY v=1      -> one STATE v=1 ... line
# type:               QUIT v=1       -> BYE v=1 (ends this TCP session only; the controller keeps running)
```

(`telnet <guest-ip> 7300` works too.) Record the transcript as evidence item E8.

Then, on the host, point the API at the gateway ([evidence item E9](QNX_VALIDATION.md)):

```bash
TAZYN_QNX_GATEWAY=<guest-ip>:7300 uv run python -m tazyn_api
# /api/health must report "qnx_gateway_configured": true, and after a session is started
# "qnx_controller_connected": true; the dashboard banner must read "QNX 8.0 target controller (lab)".
```

With a realtime controller clock the session runs at speed 1.

**WSL2 note.** `virbr0` lives inside the WSL distribution, so the guest IP (192.168.122.x) is
reachable from WSL but not from Windows. Run the API *inside WSL* (`cd ~/tazyn && TAZYN_QNX_GATEWAY=…
uv run python -m tazyn_api`); WSL2 forwards its `127.0.0.1:8000` to Windows, so the dashboard on
Windows (dashboard only: `cd apps/command-center && npm run dev`; do **not** use `tazyn.py dev`, which
starts a second API on the same port) keeps working at `http://127.0.0.1:5310`. Verify this.

The gateway has **no authentication or encryption**. Only use it on the isolated
host-to-guest bridge, never on a shared or public network.

## 8. Troubleshooting

| Symptom | Likely cause / action |
|---|---|
| `mkqnximage: command not found` | SDP environment not sourced in this shell. |
| VM very slow or fails to start | `/dev/kvm` missing (`doctor` warns). Enable virtualization in the BIOS and check KVM permissions. |
| QEMU bridge-helper / ACL errors at start | `/etc/qemu/bridge.conf` missing `allow virbr0`, or `virbr0` does not exist (`virsh net-start default`). |
| `failed to create tun device: Operation not permitted` (non-root) | QEMU built from source installs `/usr/local/libexec/qemu-bridge-helper` **without** setuid. Either run `mkqnximage --run` with `sudo -E`, or (your decision; it lets local users attach taps to `virbr0`) `sudo chmod u+s /usr/local/libexec/qemu-bridge-helper`. The setup script does neither. |
| `mkqnximage --getip` prints nothing | Guest not fully booted, or the bridge/DHCP is not working. Wait, then check the bridge. |
| `ssh` refused / times out | Check the IP, that sshd is running on the image, and the login (`qnxuser`/`qnxuser`; `root`/`root` is refused). |
| No DHCP lease; `tcpdump -i virbr0` silent; no `dnsmasq` process | libvirt autostart failed after a WSL restart ("Network is already in use by interface virbr0"). As root: `mkqnximage --stop`, `virsh net-destroy default`, `ip link del virbr0`, `virsh net-start default`, then boot again. |
| Live session reports `deterministic_startup: NOT OBSERVED` | The session attached to an already-running controller. Restart `tazyn-controller` (and the gateway) right before starting the session. |
| `nc` to 7300 refused | Gateway bound to `127.0.0.1` (default). Restart it with `--bind <guest-ip>`. |
| `ERR v=1 code=CONTROLLER_UNREACHABLE` | Gateway up but `tazyn-controller` not running, or `name_open("tazyn_controller")` failed. Check `controller.log`. |
| Controller exits with code 4 | `name_attach` failed. The message names the errno. Check permissions (`PROCMGR_AID_PUBLIC_CHANNEL`). |
| `WARN pthread_setschedparam(SCHED_FIFO,30) failed` | Missing `PROCMGR_AID_PRIORITY` or priority out of range. Timing evidence is not valid until fixed. |
| `qnx-deploy` says BLOCKED on Windows | Expected. The deploy script needs a POSIX shell with `ssh`/`scp`. Run it from the Linux host. |

## 9. The Taza city on the QNX target

One `tazyn-controller` per smart crossroad (own `name_attach` name, own `SCHED_FIFO` control thread) and one
`tazyn-gateway` per controller (ports 7301–7305). The wire protocol is unchanged; SUMO, the optimizer, the API
and the dashboard run on the lab host and only display or advise.

Use a dedicated lab guest for the following commands. The standard city start command
replaces any existing five-pair deployment in `/tmp/tazyn`. It refuses to proceed if
the previous stop failed. The host checks the SSH exit status and the terminal result
line for every city operation. For the live map's **QNX timing** panel, follow
[§9.2](#92-optional-qnx-timing) before launching the API.

```bash
# lab host (WSL2 Ubuntu), SDP sourced, VM booted, from the repository root
python3 tools/tazyn.py qnx-build
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> start    # prints the TAZYN_CITY_QNX value
TAZYN_CITY_QNX=<value printed above> uv run python -m tazyn_api            # API inside WSL (reaches virbr0)
# dashboard on Windows: cd apps/command-center && npm run dev  ->  http://127.0.0.1:5310, start a run at x1
python edge/qnx-tests/record_city_run.py --minutes 11 --out artifacts/evidence/E10   # evidence recorder
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> status       # STATS only: safe during a run
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> status-full  # + QUERY: before/after a run only
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> stop
```

### 9.1 Failure cases (E11)

Start the city as above and wait until every crossroad is ADAPTIVE (about 3 minutes). Then, one at a time:

```bash
python3 edge/qnx-tests/record_fault_demo.py --case advice --out artifacts/evidence/e11/E11a_advice
TAZYN_QNX_USER=qnxuser python3 edge/qnx-tests/record_fault_demo.py --case link --target <guest-ip> \
    --cut-s 30 --out artifacts/evidence/e11/E11b_link
python3 edge/qnx-tests/record_fault_demo.py --case ambulance --junction junction:rn29-anoual \
    --out artifacts/evidence/e11/E11c_ambulance
```

For simulated advice and ambulance requests, select a junction in
[**Live map → 3D → Signals**](../product/COMMAND.md#qnx-and-signals).
The manual `qnx-city <guest-ip> link-cut 30` command blocks TCP 7301–7305 on the target with pf.
It needs `sudo` on the target. SSH keeps working and `link-restore` opens the ports again.

- `link-cut` only acts if pf is disabled (the image's default), loads exactly two rules and checks them, and
  schedules its own restore after the given seconds (5–300) in case nobody comes back. `link-restore` and `stop`
  flush those rules and disable pf again.
- While the link is down each crossroad shows all red ("Link to controller lost"). The QNX controllers keep
  running on their own and fall back to their fixed plan. After the link returns, a crossroad stays all red
  until its controller's next clearance, then follows it again.
- The ambulance is a simulated vehicle. Within 300 m of a smart crossroad the bridge *requests* preemption for
  its approach's signal group; the controller validates the request and decides when the group gets green, always
  through yellow and all red. The request is cleared once the ambulance is past (it also expires after 30 s).
  During a recorded ambulance case, use **Follow ambulance** without sending a second vehicle. The recorder waits
  for a new trip and checks the controller's accepted emergency event against that trip's request ID and group.
  A previously arrived vehicle cannot complete another drill. Wait for active trips to end before repeating.

- The run is pinned to ×1 because the controllers use real time. The gateway reports the **QNX**
  label in each junction row. Verify the target with the on-target log.
- If the host stalls (SUMO or the API stops for seconds), the QNX controllers stop receiving advice, fall back to
  their safe fixed plan on their own clock and the display monitor reports what the frozen display missed. Do not
  load the host during a recording (the first `/api/city/network` request builds the map and is heavy).
- The five gateways have no authentication and listen on the guest's lab address (T-01): host-to-guest bridge only.

### Running a timing trial

Finish large builds and host test suites before recording a session on a shared VM host.
Start with the 3D network prepared. Keep the city at 1×. Run `record_city_run.py` for the whole
trial and record the guest STATS before and after. Use the [separate observer](#92-optional-qnx-timing)
during the run. A second QUERY client can consume audit events that belong to the city.

Check controller and display violations, link losses, simulation stalls and guest budget misses
separately. If a simulated clearance was compressed, a withheld release stays red until the
controller reaches its next all-red. This is a recorded finding even when no conflicting green
was shown. See [ADR-0020](../decisions/ADR-0020-realtime-city-polling.md). After a target clock
reset start a new simulation session.

### 9.2 Optional QNX timing

To show wake-up measurements on the live map, start the [observer](../../edge/qnx-tests/observe_city_timing.py)
after deploying the five controllers in §9. Use a dedicated output directory per guest. On the lab host, verify the
guest's SSH host key and configure non-interactive login for `qnxuser` first. The observer requires a private IPv4
address, strict host-key checking and batch mode. Run both terminals from the same repository root.

**Observer terminal**

```bash
read -rp "Private guest IPv4 address " guest
python3 edge/qnx-tests/observe_city_timing.py "$guest" --out "$PWD/artifacts/qnx-observer"
```

Use `--user` and `--guest-dir` for a deployment outside the defaults of `qnxuser` and `/tmp/tazyn`.
Add `--once` for one poll. Otherwise the observer waits five seconds between polls. Ctrl+C stops observation
and leaves the controllers running. During a monitored run use only `status` for timing. The `QUERY` in
`status-full` consumes events that the simulation monitor needs.

**City API terminal** — use this launch in place of the API command in §9. If the API is already running
without the variable, configure it for its next launch.

```bash
read -rp "Paste the TAZYN_CITY_QNX value printed at deployment " TAZYN_CITY_QNX
export TAZYN_CITY_QNX
export TAZYN_QNX_TIMING_FILE="$PWD/artifacts/qnx-observer/qnx-timing.json"
uv run python -m tazyn_api
```

Check `GET http://127.0.0.1:8000/api/city/qnx-timing` from the lab host. The [API](../../services/city-api/src/tazyn_api/qnx_timing.py)
requires an absolute file path. It accepts up to 8 KiB and omits invalid controller rows. The observer
records the UTC poll start and atomically replaces the file after a successful five-controller report.
A failed poll leaves the prior timestamp unchanged. Check SSH access, the file path and host clock if
the [panel](../product/COMMAND.md#qnx-and-signals) stays unavailable. The timing file has no run identifier.
[ADR-0019](../decisions/ADR-0019-qnx-observer.md) explains the separation from control traffic.
