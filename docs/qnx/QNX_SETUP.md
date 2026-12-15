# QNX SDP 8.0 setup

How to get a QNX 8.0 toolchain for building the TAZYN edge controller
(`edge/qnx-controller`). Official facts below were fetched on 2026-12-05; follow the
linked pages if anything has changed since.

> **December 13, 2026.** The lab runs QNX SDP 8.0 and QCC 12.2.0 in WSL2
> Ubuntu 24.04 with a QEMU/KVM x86_64 guest. See [the validation record](QNX_VALIDATION.md).
> The SDK and guest image require a separate local installation. If the SDK is
> installed, go directly to [activating the environment](#4-activate-the-environment-every-new-shell).

## 1. License and account

- QNX offers "Free Access to QNX SDP 8.0 for Non-Commercial Use":
  <https://www.qnx.com/getqnx>.
- You need a **myQNX account** and must **accept the non-commercial license terms**.
- The license file and your myQNX credentials are personal. Never commit them, paste them
  into issues or logs, or show them in a recording.

## 2. Host machine

What the official docs say
([install_host](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/install_host.html)):

- SDP needs an **x86 Windows or Linux** host.
- "QNX SDP isn't supported on host systems that use ARM processors."
- "QNX SDP 8.0 doesn't support macOS."
- The exact supported host OS versions are in the SDP 8.0 release notes. **We have not
  retrieved those**; check them before you install.

Recommended host for this project:

| Host | Use for | Status |
|---|---|---|
| **Native Ubuntu 22.04 or 24.04, x86_64** (dedicated machine or dual boot) | SDP toolchain **and** the QEMU target image | Recommended. The official QEMU quick-start image docs give Ubuntu 22.04/24.04 commands ([QNX_QEMU.md](QNX_QEMU.md)). |
| Windows 11 x64 | Windows cross-compile or Ubuntu lab under WSL2 | The project tested its QEMU quick-start guest inside WSL2. This configuration is outside the native Ubuntu instructions. |
| macOS, any ARM host | — | Not supported by SDP 8.0. |

The project uses a **WSL2 Ubuntu 24.04** lab prepared with
[`setup_qnx_lab_host.sh`](../../infrastructure/scripts/setup_qnx_lab_host.sh)
(QEMU 10.1.2, `/dev/kvm`, `virbr0`). A native Ubuntu host is an alternative.

### Installing into the WSL2 distribution (maintainer, ~30 min)

```bash
wsl -d Ubuntu-24.04 -u root passwd <your-linux-user>   # once, from Windows: set a sudo password
wsl -d Ubuntu-24.04                                    # open the lab shell (WSLg shows Linux GUI apps)
```

1. Sign in at <https://www.qnx.com/getqnx>, accept the non-commercial licence, and download the
   **QNX Software Center for Linux** installer. Save it under `~/Downloads` *inside* the distribution
   (not in the repository).
2. Run the installer (`chmod +x qnx-setup-*.run && ./qnx-setup-*.run`). If the GUI fails to start,
   install the missing library it names with `sudo apt install <lib>`.
3. In QSC: sign in, create an **SDP 8.0** installation at `~/qnx800`, then add the package
   `com.qnx.qnx800.quickstart.qemu`.
4. `source ~/qnx800/qnxsdp-env.sh && cd ~/tazyn && python3 tools/tazyn.py doctor` — the QNX section
   must turn `OK`. Then continue with [QNX_BUILD.md](QNX_BUILD.md) and [QNX_QEMU.md](QNX_QEMU.md).

## 3. Install SDP 8.0

From the [install_host](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/install_host.html) page:

1. Install **QNX Software Center (QSC)**.
2. In QSC, sign in with your myQNX account and **create an SDP 8 installation**.
3. Optional: install the **Momentics IDE** or the **QNX Toolkit for VS Code**. TAZYN does
   not need either; it builds with CMake + Ninja.

The examples in this repository assume the install base is `~/qnx800` on Linux. Use your
own path if it differs.

## 4. Activate the environment (every new shell)

From [your_program](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.qnxsdp.quickstart/topic/your_program.html):

```bash
# Linux
source ~/qnx800/qnxsdp-env.sh
```

```bat
:: Windows (cmd.exe)
<base>\qnxsdp-env.bat
```

This sets `QNX_HOST` and `QNX_TARGET` and puts `qcc`/`q++` on `PATH`. Check:

```bash
echo "$QNX_HOST" "$QNX_TARGET"
qcc -V        # lists targets and defaults (see QNX_BUILD.md)
```

`qcc` exit statuses 129–133 are license related
([qcc reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/q/qcc.html)).
If you see one, fix the license in QSC before debugging anything else.

## 5. Check readiness with the task runner

```bash
python tools/tazyn.py doctor
```

The "QNX 8.0 environment" section reports `OK` only when `QNX_HOST`, `QNX_TARGET` and
`qcc` are all present. Otherwise it reports `BLOCKED`. On Linux it also checks
`/dev/kvm` and `qemu-system-x86_64`.

`qnx-build` and `qnx-deploy` exit with **code 3 (BLOCKED)** when the environment is not
active. That means the environment is missing. It is not a QNX build result, pass or
fail.

## 6. Never commit SDK files

The SDK, license files and target images are proprietary. The root `.gitignore` excludes
`qnx800/`, `*.qlic`, `*.ifs`, `*.qcow2`, `*.img`, `*.vmdk`, `.qnx/` and `images/qemu/`, and the
CI `hygiene` job fails if `qnx800/`, `*.qlic`, `*.ifs` or `*.qcow2` files are tracked. An SDP installed under another directory
name is **not** covered by these patterns, so do not install the SDP inside the repository,
and do not `git add -f` any of these files.

## Next

- Build: [QNX_BUILD.md](QNX_BUILD.md)
- Run on QEMU: [QNX_QEMU.md](QNX_QEMU.md)
- Record evidence: [QNX_VALIDATION.md](QNX_VALIDATION.md)
