# ADR-0009: Apache-2.0 license

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

TAZYN's code is intended to be shared publicly (hackathon submission, potential municipal and
academic partners), while the company may later build commercial components. The repository
targets QNX, whose SDK, libraries and target images are licensed by QNX under separate terms and
may not be redistributed here. Contributors need clarity on what they may add.

## Decision

1. Original TAZYN code and documentation in this repository are licensed under the **Apache License
   2.0** (root `LICENSE`). C++ sources and shell scripts carry `SPDX-License-Identifier: Apache-2.0`
   headers; Python packages declare `license = "Apache-2.0"` in `pyproject.toml`; the dashboard
   declares `"license": "Apache-2.0"` in `package.json`. Python and TypeScript source files do not
   carry SPDX headers yet.
2. **No QNX SDK content in the repository**: no SDP headers, libraries, toolchains, target images,
   QEMU disk images, license keys or built QNX binaries. The build expects a locally installed SDP
   (`QNX_HOST`, `QNX_TARGET`); QNX binaries are produced in `build/qnx-x86_64/` and copied to a target
   by `edge/qnx-tests/deploy_and_test.sh`, never committed.
3. Third-party dependencies must have licenses compatible with Apache-2.0; they are pulled by package
   managers (uv, npm), not vendored.
4. Future proprietary components (if any) live in **separate repositories** and depend on this one,
   never the other way round.
5. Third-party names (QNX, SUMO and others) are used only to identify compatibility or planned
   integration; no affiliation or endorsement is implied.

## Consequences

- Apache-2.0 includes an explicit patent grant and permits commercial use, which suits municipal and
  industry partners.
- Contributions are accepted under the same license (Apache-2.0 section 5).
- There is no automated license scan of dependencies yet; compatibility is checked manually when a
  dependency is added (System Architect role).
- The root `.gitignore` ignores `build/` (which could contain QNX binaries after a QNX build),
  `artifacts/`, `.venv/`, `node_modules/`, `*.log`, `.env` and QNX SDK, license and image files
  (`qnx800/`, `*.qlic`, `*.ifs`, `*.qcow2`, `*.img`, `*.vmdk`, `.qnx/`, `images/qemu/`), which supports
  point 2. The CI `hygiene` job additionally fails if `qnx800/`, `*.qlic`, `*.ifs`, `*.qcow2`, `.env`, key or
  binary files are tracked.

## Alternatives considered

- **MIT**: similarly permissive but without an explicit patent grant.
- **GPL-3.0 / AGPL-3.0**: copyleft could deter municipal integrators and complicate a later
  commercial offering combined with proprietary components.
- **Proprietary / source-available**: conflicts with the goal of public review of the safety
  boundary.
