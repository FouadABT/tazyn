# Environment audit — founding development machine

**Audit date:** 2026-12-05/06 (UTC). **Method:** commands executed on the machine; versions copied from actual output.
Personal identifiers (user name, machine name, account names, home paths) are intentionally omitted because this
repository will be public. Re-run at any time with `python tools/tazyn.py doctor`.

## 1. Summary

| Area | Status | Consequence |
|---|---|---|
| Host development (C++, Python, Node, Docker) | **Ready** | Portable controller, simulator, optimizer, API and dashboard build and run locally. |
| QNX SDP 8.0 | **Not installed — BLOCKED** | No `qcc`, no `QNX_HOST`/`QNX_TARGET`. QNX builds cannot run here until the SDP is installed under a myQNX licence. |
| QEMU | **Installed 2026-12-06** (10.1.2 from source, in WSL2 Ubuntu 24.04) — see §8 | KVM acceleration verified; the QNX image itself is not installed (needs SDP/licence). |
| Ubuntu host for the QNX QEMU image | **WSL2 Ubuntu 24.04 prepared 2026-12-06** — see §8 | Official guide documents Ubuntu 22.04/24.04 hosts; running the QSTI image under WSL2 is **not documented by QNX and still unverified**. A native Ubuntu machine remains the fallback. |
| GitHub CLI (`gh`) | **Not installed** | Remote repository creation must be done by the maintainer (see [GITHUB_SETUP.md](GITHUB_SETUP.md)). |
| Git identity | **Not configured globally** | Commits need a repository-local identity (see §6). |

## 2. Hardware and operating system

| Item | Detected |
|---|---|
| OS | Microsoft Windows 11 Pro, version 10.0.26300 (build 26300.9974), 64-bit |
| CPU | Intel Core Ultra 7 155H — 16 cores / 22 logical processors, x86_64 |
| Virtualization | Hypervisor present (Hyper-V active). `VirtualizationFirmwareEnabled` reports False, which Windows commonly reports when Hyper-V already owns VT-x; nested virtualization for QEMU/KVM inside WSL2 was **not verified**. |
| RAM | 31.7 GiB total (34,044,334,080 bytes); ~4.6 GiB free at audit time |
| Disk (C:) | ~59.5 GiB free of ~952 GiB |
| WSL | WSL 2.5.10.0, kernel 6.6.87.2-1; distributions: `docker-desktop` only (no Ubuntu) |
| Shells | Git Bash (MINGW64), Windows PowerShell 5.1 |

## 3. Toolchains and package managers

| Tool | Version / path | Notes |
|---|---|---|
| Git | 2.47.0.windows.2 | Git Credential Manager 2.6.0 configured system-wide; two GitHub accounts stored (names omitted). |
| GitHub CLI | not found | |
| Docker | 29.1.2 (Linux engine), Compose v2.40.3-desktop.1 | Used for Linux GCC verification of the controller. |
| Python (system) | 3.12.6 (`C:\Python312`) | Repository pins 3.12 via `.python-version`. |
| uv | 0.9.8 | Manages the workspace `.venv` (Python 3.12.6). uv initially selected a managed 3.13.9; pinned to 3.12 for parity with CI. |
| pip | 24.2 | |
| Node.js / npm | v22.21.0 / 11.1.0 | No pnpm, yarn or bun. Note: jsdom ≥ 30 requires Node ≥ 22.22.2, so the dashboard pins jsdom 29. |
| C++ compiler | clang 22.1.8 (LLVM via a user package manager), target `x86_64-pc-windows-msvc` | No GCC on the host (GCC used via Docker). |
| MSVC | Visual Studio Community 2026 (18.9) with MSVC 14.51; VS Community 2022 (17.14) and VS Build Tools 2019 also installed | clang uses the MSVC 14.51 headers/libraries. |
| CMake / Ninja | not on PATH; **CMake 4.5.1 and Ninja 1.13.2 installed into the project `.venv`** via uv (no system install) | `tools/tazyn.py` prefers the venv binaries. |
| clang-format / clang-tidy | present with LLVM 22 | Not yet wired into checks. |
| gitleaks | 8.30.1 | Used by CI and recommended locally. |
| QEMU | not found (`qemu-system-x86_64`, `qemu-system-aarch64`) | |
| SUMO | not found | Internal simulator used instead (ADR-0005). |

## 4. QNX investigation

Sources consulted on 2026-12-05 (fetched pages; see [docs/qnx/QNX_SETUP.md](../qnx/QNX_SETUP.md) for details):

- https://www.qnx.com/getqnx — free QNX SDP 8.0 licence for **non-commercial** use; requires a myQNX account.
- QNX SDP 8.0 quick start (install_host, your_program pages) — install via QNX Software Center; x86 **Windows or Linux**
  hosts; not ARM hosts; not macOS. Exact supported host OS versions are in the SDP 8.0 release notes, which returned only a
  portal splash page to automated fetch (**not verified**).
- QNX Everywhere QSTI for QEMU getting-started page — host steps are written for **Ubuntu 22.04 / 24.04**, QEMU 10.1.2 built
  from source (QEMU 8/6 listed with caveats), bridge networking via `virbr0`, `mkqnximage --run/--getip/--stop`, x86_64 target.
- QNX 8.0 library reference pages for `ChannelCreate`, `ConnectAttach`, `MsgSend/Receive/Reply/Error`, `name_attach/open`,
  `clock_nanosleep`, `clock_gettime`, `ClockCycles`, `pthread_setschedparam`, `uname`, and the `qcc` utility page.
- https://qnx.devpost.com/ and /rules — **HTTP 403 to automated fetch. Hackathon rules are NOT verified by this audit.**

Findings:

| Check | Result |
|---|---|
| SDP installed (`~/qnx800`, `C:\qnx*`, `QNX_HOST`, `QNX_TARGET`, `qcc`) | **None found** |
| QNX licence present | Not checked beyond the absence of an SDP; no credentials were read |
| Can QNX be built here today? | **No — BLOCKED** (SDP absent) |
| Can the official QEMU target run here today? | **No** — no QEMU, no Ubuntu host; Windows/WSL2 is not the documented host for the QSTI image *(superseded 2026-12-06: QEMU 10.1.2 + KVM now in WSL2 Ubuntu, §8; the image itself is still missing)* |
| Recommended route | Install SDP 8.0 on a native **Ubuntu 22.04/24.04 x86_64** machine (or dual boot) for both cross-compilation and the QEMU target; Windows can host the SDP toolchain for cross-compilation only (unverified for QSTI) |

No QNX SDK files, images or licences were downloaded or placed in the repository.

## 5. Claude Code environment

| Item | Detected |
|---|---|
| Claude Code | 2.1.280 |
| User-level agents | none (`~/.claude/agents` absent) |
| User-level skills / plugins | many marketing, design, document and video skills and plugins; none specific to embedded or traffic work |
| MCP servers in user settings | none configured in `settings.json` (`mcpServers` empty) |
| MCP servers available in the session | Claude-hosted connectors (artifacts, docs) and IDE integration; one third-party connector awaiting authorization — none needed by this project |
| Project configuration created | `.claude/settings.json` (permissions + hooks), 8 agents, 8 skills — see [CLAUDE.md](../../CLAUDE.md) |

Claude Code documentation consulted (code.claude.com/docs/en/): sub-agents, skills, hooks, settings, permissions, mcp, memory.

## 6. Git state at initialization

- Working directory was empty; `git init -b main` created a new repository (no existing repository was overwritten).
- No global `user.name`/`user.email`. A **repository-local** identity is required to commit; the maintainer should set
  the identity they want associated with the public TAZYN history (see [GITHUB_SETUP.md](GITHUB_SETUP.md)).
- No remote configured; nothing pushed.

## 7. What this means for the hackathon

1. Host development is unblocked and verified (see [QUALITY_STATUS.md](QUALITY_STATUS.md)).
2. **Critical path:** obtain the free SDP 8.0 licence and set up an Ubuntu 22.04/24.04 x86_64 host → `qnx-build` →
   QEMU target → `edge/qnx-tests/deploy_and_test.sh` → evidence in [docs/qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md).
3. Read the official Devpost rules manually (automated access was refused) and update
   [docs/hackathon/SUBMISSION_CHECKLIST.md](../hackathon/SUBMISSION_CHECKLIST.md).

## 8. Update 2026-12-06 — Linux lab host in WSL2

Installed at the maintainer's request ("install all what you need"). Everything is reversible:
`wsl --unregister Ubuntu-24.04` removes the distribution and all of the below.

| Item | Result (executed) |
|---|---|
| Distribution | `Ubuntu-24.04` (24.04.5 LTS) via `wsl --install -d Ubuntu-24.04 --no-launch --web-download`; kernel 6.6.87.2-microsoft-standard-WSL2; 22 vCPU, 15 GiB RAM visible |
| `/etc/wsl.conf` | `systemd=true`, default user = a normal user (member of `sudo`, `kvm`; **no password set** — set it yourself with `wsl -d Ubuntu-24.04 -u root passwd <user>`), `appendWindowsPath=false` so Windows `node`/`uv`/`python` never shadow Linux tools |
| Nested virtualization | `/dev/kvm` present; `qemu-system-x86_64 -accel kvm` → monitor `info kvm` = **"kvm support: enabled"** |
| Lab host packages | [`infrastructure/scripts/setup_qnx_lab_host.sh`](../../infrastructure/scripts/setup_qnx_lab_host.sh) (log: `artifacts/setup_qnx_lab_host.log`): official 24.04 apt list (minus `sphinx`), QEMU **10.1.2** built from source with the official flags (`KVM YES`, `SDL YES 2.30.0`, `OpenGL YES`, `VirGL YES 1.0.0`, `slirp YES`), tarball sha256 `9d75f331…3f11479`; `/etc/qemu/bridge.conf` = `allow virbr0` (+ `/usr/local/etc/qemu` symlink); libvirt `default` network active/autostart → `virbr0` 192.168.122.1/24 |
| Deliberately **not** done | LunarG Vulkan SDK repo, kisak-mesa PPA, `apt upgrade`, virglrenderer 1.1.1 source build (graphics acceleration only; the official page says the default 720p/no-Vulkan run works without them); setuid on `qemu-bridge-helper` at first — later applied with QNX's own `mkqnximage/qemu/net.sh`, which QNX's `check-net` requires (lab distribution only) |
| Linux toolchain | GCC 13.3.0, CMake 3.28.3 (system) / 4.5.1 (venv), Ninja, Python 3.12.3, uv 0.13.13 (pipx), Node v22.23.5 (official nodejs.org tarball, SHA-256 verified, user-local) |
| Repository | clone of the local repository in the Linux home (`~/tazyn`) — the place to run `qnx-build`/`qnx-deploy` |
| `tazyn.py doctor` (Linux) | PASS for host prerequisites; `/dev/kvm` OK; `qemu-system-x86_64` OK; **QNX SDP BLOCKED** |
| `tazyn.py test` (Linux) | **PASS**: CTest 4/4, pytest 81 passed, vitest 3/3; QNX on-target BLOCKED (`artifacts/verify_wsl_ubuntu_test.log`) |
| `tazyn.py qnx-build` (Linux) | exit 3 **BLOCKED** (no SDP) — expected |

Still needs the maintainer (cannot be automated: personal account + licence acceptance): myQNX account → free
non-commercial SDP 8.0 licence → QNX Software Center **for Linux** installed inside the WSL distribution → SDP 8.0 +
`com.qnx.qnx800.quickstart.qemu`. Steps: [QNX_SETUP.md](../qnx/QNX_SETUP.md#3-install-sdp-80).
