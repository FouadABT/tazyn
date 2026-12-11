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
> cd ~/tazyn && TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-deploy <guest-ip>
> mkqnximage --stop                       # from the same directory
> ```
> Notes: the unpacked `output/disk-qemu` is a 48 GB raw file; `fallocate --dig-holes` made it
> 4.9 GB on disk without changing its content. QNX's `check-net` requires `qemu-bridge-helper`
> to be setuid root; its own `qemu/net.sh` sets that (run once as root).

## 1. Host

The official page gives commands for **Ubuntu 22.04 and 24.04**, so use a native Ubuntu
x86_64 host ([QNX_SETUP.md](QNX_SETUP.md#2-host-machine)). Running the image on Windows
or inside WSL2 is not covered by those docs and is **unverified**.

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
IP=$(mkqnximage --getip)
ssh root@"$IP" uname -a          # must print QNX ... x86_64
scp /etc/hostname root@"$IP":/tmp/
```

The QNX quick-start example uses the same pattern: `qcc -o hello hello.c` then
`scp hello root@<ip>:/tmp`.

## 6. Deploy and run TAZYN

```bash
python tools/tazyn.py qnx-build
python tools/tazyn.py qnx-deploy "$IP"     # wraps: sh edge/qnx-tests/deploy_and_test.sh "$IP" build/qnx-x86_64
```

Details and what to collect: [QNX_VALIDATION.md](QNX_VALIDATION.md).

## 7. Verify host-to-guest TCP (gateway)

`tazyn-gateway` binds to `127.0.0.1:7300` by default, which the host cannot reach. To test
from the host, start it on the guest's own address:

```sh
# on the target (ssh root@$IP)
cd /tmp/tazyn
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

Then, on the host, point the API at the gateway (evidence item E9; never done yet):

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

```bash
# lab host (WSL2 Ubuntu), SDP sourced, VM booted, from the repository root
python3 tools/tazyn.py qnx-build
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> start    # prints the TAZYN_CITY_QNX value
TAZYN_CITY_QNX=<value printed above> uv run python -m tazyn_api            # API inside WSL (reaches virbr0)
# dashboard on Windows: cd apps/command-center && npm run dev  ->  http://127.0.0.1:5310, start a run at x1
python edge/qnx-tests/record_city_run.py --minutes 11 --out artifacts/evidence/E10   # evidence recorder
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> status   # QUERY + STATS per controller
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-city <guest-ip> stop
```

- The run is pinned to ×1 (the controllers use real time). Each crossroad panel reads "QNX target
  (gateway-reported)": the platform is what the gateway says about itself, the on-target log is the proof.
- If the host stalls (SUMO or the API stops for seconds), the QNX controllers stop receiving advice, fall back to
  their safe fixed plan on their own clock and the display monitor reports what the frozen display missed. Do not
  load the host during a recording (the first `/api/city/network` request builds the map and is heavy).
- The five gateways have no authentication and listen on the guest's lab address (T-01): host-to-guest bridge only.
