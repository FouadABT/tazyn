# scripts

Developer automation lives in [`tools/tazyn.py`](../../tools/tazyn.py) (cross-platform, stdlib only) and
`tools/regen_golden.py`. QNX deployment scripts are in `edge/qnx-tests/`. Add infrastructure scripts here only when
they are not developer tasks (e.g. lab network setup), and document prerequisites in the script header.

| Script | Purpose |
|---|---|
| [`setup_qnx_lab_host.sh`](setup_qnx_lab_host.sh) | Root, Ubuntu 24.04 (native or WSL2): QEMU 10.1.2 from source, KVM check, `virbr0` bridge for the QNX QEMU image. Installs no QNX software. |
