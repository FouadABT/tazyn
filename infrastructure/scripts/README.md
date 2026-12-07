# scripts

Developer automation lives in [`tools/tazyn.py`](../../tools/tazyn.py) (cross-platform, stdlib only) and
`tools/regen_golden.py`. QNX deployment scripts are in `edge/qnx-tests/`. Add infrastructure scripts here only when
they are not developer tasks (e.g. lab network setup), and document prerequisites in the script header.
